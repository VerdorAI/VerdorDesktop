/**
 * `[Main]` 直连端点前置 SSRF 硬过滤、ECDSA P-256 `direct_meta_sig` 验签与离线
 * `verdor://direct/pair` 魔术配对链接解析模块（`design/0082`）。
 *
 * @remarks
 * 本模块仅使用 Node 标准库（`node:crypto`、`node:net`），严格遵循 `spec/0009` 零新增依赖约束，
 * 与 `VerdorDaemon/internal/config/tls.go` 的 `SignDirectMetadata` 保持字节级规范原文一致。
 */

import crypto from 'node:crypto';
import net from 'node:net';
import type { DirectEndpointHintDto, DirectLinkKind } from '../../shared/types/connection';
import { isValidSha256Hex, normalizeSha256Hex } from '../transport/direct-tls';

// ==============================
// 导出常量、错误类与结果契约
// ==============================

/** 单台设备允许拨号或缓存的直连候选端点硬上限。 */
export const MAX_SAFE_DIRECT_ENDPOINTS = 8;

/** 直连候选端点最小合法端口号（拒绝 0..1023 特权端口）。 */
export const MIN_SAFE_DIRECT_PORT = 1024;

/** 直连候选端点最大合法端口号。 */
export const MAX_SAFE_DIRECT_PORT = 65535;

/** `direct_meta_sig` 时间戳允许的最大时钟偏差（默认 10 分钟）。 */
export const DEFAULT_DIRECT_META_MAX_CLOCK_SKEW_MS = 10 * 60_000;

/** 规范化签名域分隔前缀（与 `VerdorDaemon/internal/config/tls.go` 精确对齐）。 */
export const DIRECT_META_SIGN_DOMAIN = 'verdor-direct-meta-v1';

/** 校验直连端点过滤行为的可选配置。 */
export interface FilterSafeDirectEndpointsOptions {
  /** 返回条数上限，内部自动钳制为 `<= 8`。 */
  readonly maxCount?: number;
  /** 是否允许 `kind === 'custom'` 的非本机合法 DNS 主机名（默认 `false`，仅放行严格 IPv4/IPv6）。 */
  readonly allowCustomHostnames?: boolean;
}

/** 校验 `direct_meta_sig` 的入参。 */
export interface VerifyDirectMetadataSignatureParams {
  readonly daemonId: string;
  readonly tsMs: number;
  readonly certSha256: string;
  readonly endpoints: readonly DirectEndpointHintDto[];
  /** ASN.1 DER 编码的 ECDSA P-256 签名（原始字节或标准 Base64 字符串）。 */
  readonly signature: Uint8Array | Buffer | string;
  /** 经 E2EE 或离线高熵配对钉扎的 ECDSA P-256 SPKI DER 公钥（原始字节或标准 Base64 字符串）。 */
  readonly spkiDer: Uint8Array | Buffer | string;
  /** 可选当前时钟（Unix 毫秒，默认 `Date.now()`）。 */
  readonly nowMs?: number;
  /** 可选最大允许时钟偏差（毫秒，默认 10 分钟）。 */
  readonly maxClockSkewMs?: number;
  /** 可选单调防重放水位：若提供且 `tsMs < lastAcceptedTsMs` 则拒绝。 */
  readonly lastAcceptedTsMs?: number;
}

/** `direct_meta_sig` 验签结果。 */
export type VerifyDirectMetadataSignatureResult =
  | {
      readonly ok: true;
      readonly canonicalPayload: string;
    }
  | {
      readonly ok: false;
      readonly reason:
        | 'invalid_argument'
        | 'stale_timestamp'
        | 'replay_timestamp'
        | 'invalid_public_key'
        | 'invalid_signature';
      readonly message: string;
    };

/** 解析并完成 SSRF 过滤后的离线 `verdor://direct/pair` 配对载荷。 */
export interface ParsedDirectPairUri {
  readonly daemonId: string;
  readonly certSha256: string;
  readonly endpoints: readonly DirectEndpointHintDto[];
  readonly addrs: readonly string[];
  readonly pairCode: string;
  readonly pairCodePrefix: string;
  readonly label?: string;
}

/** 解析 `verdor://direct/pair` 失败时的结构化错误。 */
export class DirectPairUriError extends Error {
  public readonly code:
    | 'INVALID_URI'
    | 'LONG_TERM_TOKEN_FORBIDDEN'
    | 'MISSING_DAEMON_ID'
    | 'INVALID_FINGERPRINT'
    | 'INVALID_PAIR_CODE'
    | 'NO_SAFE_ENDPOINTS';

  constructor(
    code: DirectPairUriError['code'],
    message: string,
  ) {
    super(`[DIRECT_PAIR_URI_${code}] ${message}`);
    this.name = 'DirectPairUriError';
    this.code = code;
  }
}

// ==============================
// 导出前置 SSRF 硬过滤接口
// ==============================

/**
 * `[Main]` 解析并严格校验单个直连端点地址（支持 IPv4 `a.b.c.d:port` 与 IPv6 `[addr]:port`）。
 *
 * @returns 合法且通过 SSRF 检查时返回归一化地址与分类信息，否则返回 `null`
 */
export function parseAndCheckSafeDirectAddr(
  rawAddr: string,
  opts?: { readonly allowHostname?: boolean },
): {
  readonly host: string;
  readonly port: number;
  readonly normalizedAddr: string;
  readonly ipVersion: 4 | 6 | 0;
} | null {
  const trimmed = (rawAddr ?? '').trim();
  if (!trimmed || trimmed.length > 128 || /[\s\r\n\0/?#@]/.test(trimmed)) {
    return null;
  }

  let host: string;
  let portStr: string;

  if (trimmed.startsWith('[')) {
    const endBracket = trimmed.indexOf(']');
    if (endBracket <= 1 || trimmed[endBracket + 1] !== ':') {
      return null;
    }
    host = trimmed.slice(1, endBracket);
    portStr = trimmed.slice(endBracket + 2);
  } else {
    const colonIdx = trimmed.lastIndexOf(':');
    if (colonIdx <= 0 || trimmed.indexOf(':') !== colonIdx) {
      return null;
    }
    host = trimmed.slice(0, colonIdx);
    portStr = trimmed.slice(colonIdx + 1);
  }

  if (!/^\d{4,5}$/.test(portStr)) {
    return null;
  }
  const port = Number.parseInt(portStr, 10);
  if (!Number.isInteger(port) || port < MIN_SAFE_DIRECT_PORT || port > MAX_SAFE_DIRECT_PORT) {
    return null;
  }

  // 显式拦截 localhost 变体与 IPv6 zone-id 绕过（如 fe80::1%en0）
  if (host.includes('%')) {
    return null;
  }
  const lowerHost = host.toLowerCase();
  if (
    lowerHost === 'localhost' ||
    lowerHost.endsWith('.localhost') ||
    lowerHost === 'ip6-localhost' ||
    lowerHost === 'ip6-loopback'
  ) {
    return null;
  }

  const ipv4Octets = parseStrictIpv4Octets(host);
  if (ipv4Octets) {
    if (!isSafeIpv4Octets(ipv4Octets)) {
      return null;
    }
    const canonicalIp = ipv4Octets.join('.');
    return {
      host: canonicalIp,
      port,
      normalizedAddr: `${canonicalIp}:${port}`,
      ipVersion: 4,
    };
  }

  if (net.isIPv6(host)) {
    const groups = parseIpv6Groups(host);
    if (!groups || !isSafeIpv6Groups(groups)) {
      return null;
    }
    return {
      host: lowerHost,
      port,
      normalizedAddr: `[${lowerHost}]:${port}`,
      ipVersion: 6,
    };
  }

  if (!opts?.allowHostname) {
    return null;
  }

  // 仅在显式允许 custom 主机名时放行合法 DNS 域名，严格拒绝纯数字/八进制/十六进制 IP 绕过
  if (!isSafeCustomHostname(lowerHost)) {
    return null;
  }
  return {
    host: lowerHost,
    port,
    normalizedAddr: `${lowerHost}:${port}`,
    ipVersion: 0,
  };
}

/**
 * `[Main]` 判断单个 `host:port` 地址是否通过拨号前置 SSRF 安全过滤。
 */
export function isSafeDirectEndpointAddr(rawAddr: string): boolean {
  return parseAndCheckSafeDirectAddr(rawAddr) !== null;
}

/**
 * `[Main]` 对候选直连端点执行拨号前置 SSRF 硬过滤、去重并截断至最多 8 条（`design/0082`）。
 *
 * @remarks
 * 拒绝以下全部危险或无效目标：
 * - 非法语法或端口 `< 1024` / `> 65535`；
 * - Loopback（`127.0.0.0/8`、`::1`、`localhost`、IPv4-mapped `::ffff:127.0.0.0/8`）；
 * - Link-Local / 云元数据（`169.254.0.0/16`、`fe80::/10`、`::ffff:169.254.0.0/16`）；
 * - Multicast（`224.0.0.0/4`、`ff00::/8`）、Broadcast（`255.255.255.255`）与未指定地址（`0.0.0.0/8`、`::`）。
 */
export function filterSafeDirectEndpoints(
  endpoints: readonly DirectEndpointHintDto[],
  opts?: FilterSafeDirectEndpointsOptions,
): DirectEndpointHintDto[] {
  const maxCount = Math.min(
    MAX_SAFE_DIRECT_ENDPOINTS,
    Math.max(0, Math.floor(opts?.maxCount ?? MAX_SAFE_DIRECT_ENDPOINTS)),
  );
  if (maxCount === 0 || !Array.isArray(endpoints)) {
    return [];
  }

  const out: DirectEndpointHintDto[] = [];
  const seenAddr = new Set<string>();

  for (const item of endpoints) {
    if (out.length >= maxCount) {
      break;
    }
    if (!item || typeof item !== 'object') {
      continue;
    }
    const kind: DirectLinkKind | null =
      item.kind === 'lan' || item.kind === 'tailscale' || item.kind === 'custom'
        ? item.kind
        : null;
    if (!kind) {
      continue;
    }
    const parsed = parseAndCheckSafeDirectAddr(item.addr, {
      allowHostname: Boolean(opts?.allowCustomHostnames) && kind === 'custom',
    });
    if (!parsed) {
      continue;
    }
    if (seenAddr.has(parsed.normalizedAddr)) {
      continue;
    }
    seenAddr.add(parsed.normalizedAddr);
    out.push({
      kind,
      addr: parsed.normalizedAddr,
    });
  }

  return out;
}

/**
 * `[Main]` 按 IP 网段推断单条已通过 SSRF 校验地址的默认链路分类（用于解析离线配对多 `addr`）。
 */
export function classifyDirectEndpointKind(rawAddr: string): DirectLinkKind {
  const parsed = parseAndCheckSafeDirectAddr(rawAddr);
  if (!parsed) {
    return 'custom';
  }
  if (parsed.ipVersion === 4) {
    const octets = parseStrictIpv4Octets(parsed.host);
    if (octets) {
      // Tailscale CGNAT 100.64.0.0/10
      if (octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127) {
        return 'tailscale';
      }
      // RFC1918 LAN
      if (
        octets[0] === 10 ||
        (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
        (octets[0] === 192 && octets[1] === 168)
      ) {
        return 'lan';
      }
    }
    return 'custom';
  }
  if (parsed.ipVersion === 6) {
    const groups = parseIpv6Groups(parsed.host);
    if (groups) {
      // Tailscale IPv6 fd7a:115c:a1e0::/48
      if (groups[0] === 0xfd7a && groups[1] === 0x115c && groups[2] === 0xa1e0) {
        return 'tailscale';
      }
      // RFC4193 ULA fc00::/7
      if ((groups[0] & 0xfe00) === 0xfc00) {
        return 'lan';
      }
    }
  }
  return 'custom';
}

// ==============================
// 导出 ECDSA P-256 直连元数据验签接口
// ==============================

/**
 * `[Main]` 构造与 `VerdorDaemon/internal/config/tls.go` 字节级一致的规范化直连元数据验签原文。
 */
export function buildDirectMetadataCanonicalPayload(params: {
  readonly daemonId: string;
  readonly tsMs: number;
  readonly certSha256: string;
  readonly endpoints: readonly DirectEndpointHintDto[];
}): string {
  const lines = params.endpoints.map(
    (ep) => `${String(ep.kind ?? '').trim()}|${String(ep.addr ?? '').trim()}`,
  );
  // 与 Go sort.Strings 一致的码位字典序排列
  lines.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const canonicalEndpoints = lines.join('\n');
  return [
    DIRECT_META_SIGN_DOMAIN,
    params.daemonId.trim(),
    String(Math.trunc(params.tsMs)),
    params.certSha256.trim().toLowerCase(),
    canonicalEndpoints,
  ].join('\n');
}

/**
 * `[Main]` 使用本地已钉扎的 ECDSA P-256 SPKI DER 公钥验签 Hub 透传的 `direct_meta_sig`，
 * 并核对时间戳新鲜度与单调防重放水位。
 */
export function verifyDirectMetadataSignature(
  params: VerifyDirectMetadataSignatureParams,
): VerifyDirectMetadataSignatureResult {
  const daemonId = params.daemonId?.trim() ?? '';
  const certSha256 = normalizeSha256Hex(params.certSha256 ?? '');
  if (!daemonId) {
    return {
      ok: false,
      reason: 'invalid_argument',
      message: 'daemonId is required for direct metadata signature verification',
    };
  }
  if (!isValidSha256Hex(certSha256)) {
    return {
      ok: false,
      reason: 'invalid_argument',
      message: 'certSha256 must be a valid 64-char hex SHA-256 fingerprint',
    };
  }
  if (typeof params.tsMs !== 'number' || !Number.isFinite(params.tsMs) || params.tsMs <= 0) {
    return {
      ok: false,
      reason: 'stale_timestamp',
      message: 'direct_meta_ts_ms must be a positive finite Unix millisecond timestamp',
    };
  }

  const nowMs = params.nowMs ?? Date.now();
  const maxSkew =
    typeof params.maxClockSkewMs === 'number' && params.maxClockSkewMs >= 0
      ? params.maxClockSkewMs
      : DEFAULT_DIRECT_META_MAX_CLOCK_SKEW_MS;

  if (Math.abs(nowMs - params.tsMs) > maxSkew) {
    return {
      ok: false,
      reason: 'stale_timestamp',
      message: `direct_meta_ts_ms (${params.tsMs}) exceeds allowed clock skew (${maxSkew}ms)`,
    };
  }

  if (
    typeof params.lastAcceptedTsMs === 'number' &&
    Number.isFinite(params.lastAcceptedTsMs) &&
    params.tsMs < params.lastAcceptedTsMs
  ) {
    return {
      ok: false,
      reason: 'replay_timestamp',
      message: `direct_meta_ts_ms (${params.tsMs}) is older than last accepted timestamp (${params.lastAcceptedTsMs})`,
    };
  }

  const spkiBuf = toBuffer(params.spkiDer);
  const sigBuf = toBuffer(params.signature);
  if (!spkiBuf || spkiBuf.length === 0) {
    return {
      ok: false,
      reason: 'invalid_public_key',
      message: 'Pinned ECDSA P-256 SPKI DER public key is empty',
    };
  }
  if (!sigBuf || sigBuf.length === 0 || sigBuf.length > 512) {
    return {
      ok: false,
      reason: 'invalid_signature',
      message: 'direct_meta_sig is empty or exceeds maximum length',
    };
  }

  let pubKey: crypto.KeyObject;
  try {
    pubKey = crypto.createPublicKey({
      key: spkiBuf,
      format: 'der',
      type: 'spki',
    });
  } catch (err) {
    return {
      ok: false,
      reason: 'invalid_public_key',
      message: `Failed to parse SPKI DER public key: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (
    pubKey.asymmetricKeyType !== 'ec' ||
    pubKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1'
  ) {
    return {
      ok: false,
      reason: 'invalid_public_key',
      message: 'Pinned direct metadata public key must be ECDSA P-256 (prime256v1)',
    };
  }

  const canonicalPayload = buildDirectMetadataCanonicalPayload({
    daemonId,
    tsMs: params.tsMs,
    certSha256,
    endpoints: params.endpoints,
  });

  let verified = false;
  try {
    verified = crypto.verify(
      'sha256',
      Buffer.from(canonicalPayload, 'utf8'),
      pubKey,
      sigBuf,
    );
  } catch {
    verified = false;
  }

  if (!verified) {
    return {
      ok: false,
      reason: 'invalid_signature',
      message: 'ECDSA P-256 direct_meta_sig verification failed',
    };
  }

  return {
    ok: true,
    canonicalPayload,
  };
}

/**
 * `[Main]` 按 `daemonId` 维护单调递增的直连元数据时间戳水位，防范旧快照重放攻击。
 */
export class DirectMetadataReplayGuard {
  private readonly lastTsByDaemon = new Map<string, number>();

  public getLastAcceptedTsMs(daemonId: string): number | undefined {
    return this.lastTsByDaemon.get(daemonId.trim());
  }

  public recordAcceptedTsMs(daemonId: string, tsMs: number): void {
    const key = daemonId.trim();
    if (!key || !Number.isFinite(tsMs)) return;
    const prev = this.lastTsByDaemon.get(key) ?? 0;
    if (tsMs > prev) {
      this.lastTsByDaemon.set(key, Math.trunc(tsMs));
    }
  }

  public reset(daemonId?: string): void {
    if (daemonId) {
      this.lastTsByDaemon.delete(daemonId.trim());
    } else {
      this.lastTsByDaemon.clear();
    }
  }
}

// ==============================
// 导出离线 `verdor://direct/pair` 解析接口
// ==============================

const FORBIDDEN_LONG_TERM_TOKEN_RE = /(?:vdir|vhub)_[A-Za-z0-9_.-]+/i;
const VALID_PAIR_CODE_RE = /^vpair_[A-Za-z0-9_-]{16,128}$/;

/**
 * `[Main]` 严格解析离线高熵配对魔术地址 `verdor://direct/pair?...#vpair_...`。
 *
 * @remarks
 * - 强制校验协议为 `verdor://direct/pair`；
 * - 绝不允许 URI 任何位置出现长期令牌 `vdir_` 或 `vhub_`；
 * - 支持通过重复 `?addr=` 承载多网卡候选地址，并自动执行 {@link filterSafeDirectEndpoints} SSRF 过滤；
 * - 优先从 `#fragment` 读取一次性 `vpair_` 配对码，兼容回退 `?code=vpair_...`。
 *
 * @throws {@link DirectPairUriError} 当格式、指纹、配对码非法、含长期令牌或无合法安全候选地址时抛出
 */
export function parseDirectPairUri(rawUri: string): ParsedDirectPairUri {
  const trimmed = (rawUri ?? '').trim();
  if (!trimmed) {
    throw new DirectPairUriError('INVALID_URI', '离线直连配对链接不能为空');
  }

  if (FORBIDDEN_LONG_TERM_TOKEN_RE.test(trimmed)) {
    throw new DirectPairUriError(
      'LONG_TERM_TOKEN_FORBIDDEN',
      '配对链接严禁携带长期令牌（vdir_ / vhub_），仅允许一次性 vpair_ 配对码',
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new DirectPairUriError('INVALID_URI', '无效的 verdor://direct/pair 链接格式');
  }

  const proto = parsed.protocol.toLowerCase();
  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname.replace(/\/+$/, '');
  if (proto !== 'verdor:' || host !== 'direct' || pathname !== '/pair') {
    throw new DirectPairUriError(
      'INVALID_URI',
      '离线配对链接必须以 verdor://direct/pair 开头',
    );
  }

  const daemonId = (parsed.searchParams.get('id') ?? '').trim();
  if (!daemonId || daemonId.length > 128 || /[\s\r\n\0]/.test(daemonId)) {
    throw new DirectPairUriError('MISSING_DAEMON_ID', '配对链接缺少有效的设备标识（id）');
  }

  const certSha256 = normalizeSha256Hex(parsed.searchParams.get('fp') ?? '');
  if (!isValidSha256Hex(certSha256)) {
    throw new DirectPairUriError(
      'INVALID_FINGERPRINT',
      '配对链接缺少有效的 64 位 SHA-256 证书指纹（fp）',
    );
  }

  // 优先读取 #fragment（不经 HTTP/历史泄露），兼容回退 ?code=
  let rawPairCode = parsed.hash ? parsed.hash.slice(1) : '';
  if (rawPairCode) {
    try {
      rawPairCode = decodeURIComponent(rawPairCode);
    } catch {
      // 保留原始片段进入格式校验
    }
  }
  if (!rawPairCode) {
    rawPairCode = (parsed.searchParams.get('code') ?? '').trim();
  }
  rawPairCode = rawPairCode.trim();

  if (FORBIDDEN_LONG_TERM_TOKEN_RE.test(rawPairCode)) {
    throw new DirectPairUriError(
      'LONG_TERM_TOKEN_FORBIDDEN',
      '配对码字段严禁传入长期令牌（vdir_ / vhub_）',
    );
  }
  if (!VALID_PAIR_CODE_RE.test(rawPairCode)) {
    throw new DirectPairUriError(
      'INVALID_PAIR_CODE',
      '配对链接缺少有效的一次性 vpair_ 高熵配对码',
    );
  }

  const rawAddrs = parsed.searchParams.getAll('addr');
  const candidateHints: DirectEndpointHintDto[] = rawAddrs.map((addr) => ({
    kind: classifyDirectEndpointKind(addr),
    addr: addr.trim(),
  }));
  const endpoints = filterSafeDirectEndpoints(candidateHints);
  if (endpoints.length === 0) {
    throw new DirectPairUriError(
      'NO_SAFE_ENDPOINTS',
      '配对链接不包含任何通过安全校验的可用候选直连地址',
    );
  }

  const rawLabel = (parsed.searchParams.get('label') ?? '').replace(/[\r\n\0]/g, '').trim().slice(0, 64);

  return {
    daemonId,
    certSha256,
    endpoints,
    addrs: endpoints.map((e) => e.addr),
    pairCode: rawPairCode,
    pairCodePrefix: rawPairCode.slice(0, Math.min(14, rawPairCode.length)),
    ...(rawLabel ? { label: rawLabel } : {}),
  };
}

// ==============================
// 私有 IPv4 / IPv6 与字节解码辅助
// ==============================

function parseStrictIpv4Octets(host: string): [number, number, number, number] | null {
  const parts = host.split('.');
  if (parts.length !== 4) {
    return null;
  }
  const nums: number[] = [];
  for (const part of parts) {
    // 严格拒绝前导零（如 0177.0.0.1 八进制绕过）、空段与非十进制字符
    if (!/^(?:0|[1-9]\d{0,2})$/.test(part)) {
      return null;
    }
    const n = Number.parseInt(part, 10);
    if (n < 0 || n > 255) {
      return null;
    }
    nums.push(n);
  }
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
}

function isSafeIpv4Octets(octets: readonly [number, number, number, number]): boolean {
  const [a, b, c, d] = octets;
  // Unspecified / current network: 0.0.0.0/8
  if (a === 0) return false;
  // Loopback: 127.0.0.0/8
  if (a === 127) return false;
  // Link-local / Cloud Metadata: 169.254.0.0/16
  if (a === 169 && b === 254) return false;
  // Multicast: 224.0.0.0/4 (224..239)
  if (a >= 224 && a <= 239) return false;
  // Broadcast: 255.255.255.255
  if (a === 255 && b === 255 && c === 255 && d === 255) return false;
  // Reserved future use: 240.0.0.0/4
  if (a >= 240) return false;
  return true;
}

function parseIpv6Groups(host: string): Uint16Array | null {
  let normalized = host.toLowerCase();
  // 处理 IPv4 尾段（如 ::ffff:127.0.0.1 或 ::ffff:192.168.1.5）
  const lastColon = normalized.lastIndexOf(':');
  if (lastColon !== -1 && normalized.slice(lastColon + 1).includes('.')) {
    const v4 = parseStrictIpv4Octets(normalized.slice(lastColon + 1));
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    normalized = `${normalized.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = normalized.split('::');
  if (halves.length > 2) {
    return null;
  }

  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) {
    return null;
  }
  if (halves.length === 2 && missing < 1) {
    return null;
  }

  const allHex = [...left, ...Array<string>(Math.max(0, missing)).fill('0'), ...right];
  if (allHex.length !== 8) {
    return null;
  }

  const groups = new Uint16Array(8);
  for (let i = 0; i < 8; i += 1) {
    const part = allHex[i]!;
    if (!/^[0-9a-f]{1,4}$/.test(part)) {
      return null;
    }
    groups[i] = Number.parseInt(part, 16);
  }
  return groups;
}

function isSafeIpv6Groups(groups: Uint16Array): boolean {
  const allZeroPrefix =
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0;

  // Unspecified :: (0:0:0:0:0:0:0:0)
  if (allZeroPrefix && groups[5] === 0 && groups[6] === 0 && groups[7] === 0) {
    return false;
  }
  // Loopback ::1
  if (allZeroPrefix && groups[5] === 0 && groups[6] === 0 && groups[7] === 1) {
    return false;
  }
  // IPv4-mapped IPv6 ::ffff:a.b.c.d -> 递归校验映射出的 IPv4
  if (allZeroPrefix && groups[5] === 0xffff) {
    const v4: [number, number, number, number] = [
      (groups[6]! >> 8) & 0xff,
      groups[6]! & 0xff,
      (groups[7]! >> 8) & 0xff,
      groups[7]! & 0xff,
    ];
    return isSafeIpv4Octets(v4);
  }
  // Link-Local fe80::/10 (0xfe80..0xfebf)
  if ((groups[0]! & 0xffc0) === 0xfe80) {
    return false;
  }
  // Multicast ff00::/8 (0xff00..0xffff)
  if ((groups[0]! & 0xff00) === 0xff00) {
    return false;
  }
  return true;
}

function isSafeCustomHostname(host: string): boolean {
  if (!host || host.length > 253) return false;
  // 拒绝纯数字/十六进制/IP 变体绕过（如 2130706433、0x7f000001）
  if (/^(?:\d+|0x[0-9a-f]+)$/i.test(host)) return false;
  const labels = host.split('.');
  if (labels.length < 2) return false;
  if (labels.every((l) => /^(?:\d+|0x[0-9a-f]+)$/i.test(l))) return false;
  return labels.every((l) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l));
}

function toBuffer(input: Uint8Array | Buffer | string): Buffer | null {
  if (Buffer.isBuffer(input)) {
    return input;
  }
  if (input instanceof Uint8Array) {
    return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  }
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) return null;
    try {
      return Buffer.from(trimmed, 'base64');
    } catch {
      return null;
    }
  }
  return null;
}

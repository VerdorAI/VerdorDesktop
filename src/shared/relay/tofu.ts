/**
 * 提供守护进程 32 字节 Curve25519 静态公钥的 8 位短指纹计算、Base64 编解码与 TOFU 校验状态机。
 *
 * @remarks
 * 本模块运行于 `[Shared]` 共享层，对应设计与规范见 `design/0004`、`design/0033` 与 `spec/0004`，
 * 与 `VerdorDaemon`（Go `FormatShortPubKeyFingerprint`）及 `VerdorCLI`
 * （Rust `format_pubkey_fingerprint` / `verify_or_pin_tofu`）保持 100% 字节级一致：
 * - 短指纹取 `SHA-256(pubkey32)` 摘要前 4 字节大写十六进制编码，格式 `XXXX-XXXX`；
 * - TOFU 比对不仅核验短指纹，更以恒定时间逐字节比对完整 32 字节公钥；
 * - 一旦发生公钥变更，绝不覆写本地可信记录，立即抛出 {@link PubKeyMismatchError} 阻断建连。
 */

import { sha256 } from '@noble/hashes/sha2.js';
import {
  RelayProtocolError,
  type KnownDaemonRecord,
  type TofuStore,
  type TofuVerificationResult,
} from './types';

// ==============================
// 导出常量、错误类与 TOFU 入口函数
// ==============================

/** Curve25519 静态公钥固定字节长度（32 字节）。 */
export const CURVE25519_PUBKEY_BYTES = 32;

/**
 * 构造 {@link PubKeyMismatchError} 所需的上下文字段。
 */
export interface PubKeyMismatchErrorParams {
  /** 发生公钥变更的目标守护进程节点 ID。 */
  daemonId: string;
  /** 本地信任库中已钉扎的 8 位短指纹（`XXXX-XXXX`）。 */
  expectedFingerprint: string;
  /** 本次远端返回的 8 位短指纹（`XXXX-XXXX`）。 */
  actualFingerprint: string;
  /** 本地信任库中已钉扎的 Base64 编码 32 字节公钥。 */
  expectedPubKeyB64: string;
  /** 本次远端返回的 Base64 编码 32 字节公钥。 */
  actualPubKeyB64: string;
}

/**
 * 当目标守护进程的静态公钥与本地 TOFU 已钉扎记录不一致时抛出的高危安全阻断错误。
 *
 * @remarks
 * 上层 UI（Electron 主进程或纯 Web SPA）捕获本错误后，必须中止 Noise 握手并向用户展示
 * `expectedFingerprint` 与 `actualFingerprint` 差异警示，仅在用户核对宿主机身份并显式确认后
 * 方可更新本地信任记录。
 */
export class PubKeyMismatchError extends RelayProtocolError {
  /** 目标守护进程节点 ID。 */
  readonly daemonId: string;
  /** 本地信任库记录的预期 8 位短指纹。 */
  readonly expectedFingerprint: string;
  /** 本次远端下发的实际 8 位短指纹。 */
  readonly actualFingerprint: string;
  /** 本地信任库记录的预期 Base64 公钥。 */
  readonly expectedPubKeyB64: string;
  /** 本次远端下发的实际 Base64 公钥。 */
  readonly actualPubKeyB64: string;

  constructor(params: PubKeyMismatchErrorParams) {
    super(
      'PUBKEY_MISMATCH',
      `节点 ${params.daemonId} 的公钥指纹与本地信任记录不一致（预期 ${params.expectedFingerprint}，实际 ${params.actualFingerprint}）`,
    );
    this.name = 'PubKeyMismatchError';
    this.daemonId = params.daemonId;
    this.expectedFingerprint = params.expectedFingerprint;
    this.actualFingerprint = params.actualFingerprint;
    this.expectedPubKeyB64 = params.expectedPubKeyB64;
    this.actualPubKeyB64 = params.actualPubKeyB64;
  }
}

/**
 * 计算 32 字节 Curve25519 公钥的 8 位人类可读短指纹（格式 `XXXX-XXXX`）。
 *
 * @remarks
 * 算法取 `SHA-256(pubkey)` 摘要前 4 字节的大写十六进制编码，并在第 4 与第 5 字符间以 `-` 分隔，
 * 与 `VerdorDaemon` 及 `VerdorCLI` 口径完全一致。
 *
 * @param pubkey - 严格为 32 字节的 Curve25519 公钥
 * @returns 形如 `6668-7AAD` 的 9 字符大写短指纹
 * @throws {@link RelayProtocolError} 当 `pubkey` 长度不等于 32 字节时抛出（`INVALID_PUBKEY_LENGTH`）
 */
export function formatPubKeyFingerprint(pubkey: Uint8Array): string {
  if (pubkey.length !== CURVE25519_PUBKEY_BYTES) {
    throw new RelayProtocolError(
      'INVALID_PUBKEY_LENGTH',
      `Curve25519 静态公钥长度非法：期望 ${CURVE25519_PUBKEY_BYTES} 字节，实际收到 ${pubkey.length} 字节`,
    );
  }
  const digest = sha256(pubkey);
  const hex = `${toHexByte(digest[0])}${toHexByte(digest[1])}-${toHexByte(digest[2])}${toHexByte(digest[3])}`;
  return hex;
}

/**
 * 规范化用户手工输入的 8 位公钥短指纹用于精确比对。
 *
 * @remarks
 * 自动剔除首尾空白、连字符 `-` 与冒号 `:` 并转为大写，校验剩余内容恰好为 8 位十六进制字符后，
 * 统一格式化为 `XXXX-XXXX`。
 *
 * @param raw - 原始用户输入或外部传入的短指纹字符串
 * @returns 归一化后的 `XXXX-XXXX` 大写短指纹
 * @throws {@link RelayProtocolError} 当输入不是有效的 8 位十六进制短指纹时抛出（`INVALID_FINGERPRINT`）
 */
export function normalizePubKeyFingerprint(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[-:\s]/g, '')
    .toUpperCase();
  if (cleaned.length !== 8 || !/^[0-9A-F]{8}$/.test(cleaned)) {
    throw new RelayProtocolError(
      'INVALID_FINGERPRINT',
      `公钥短指纹格式无效：需要 8 位十六进制字符（如 A1B2-C3D4），实际收到长度 ${cleaned.length}`,
    );
  }
  return `${cleaned.slice(0, 4)}-${cleaned.slice(4)}`;
}

/**
 * 规范化 VerdorHub 地址用作 TOFU 信任库的主键前缀。
 *
 * @remarks
 * 仅接受 `http:`、`https:`、`ws:`、`wss:` 协议，自动小写化协议与主机名，剥离查询串、片段与路径尾部斜杠，
 * 保证同一 Hub 不同大小写或尾部斜杠写法映射到同一条本地信任记录。
 *
 * @param rawHubUrl - 原始 VerdorHub 地址字符串
 * @returns 归一化后的无尾部斜杠基础 URL
 * @throws {@link RelayProtocolError} 当地址为空、格式非法或协议不受支持时抛出（`INVALID_ARGUMENT`）
 */
export function normalizeHubUrl(rawHubUrl: string): string {
  const trimmed = rawHubUrl.trim();
  if (!trimmed) {
    throw new RelayProtocolError('INVALID_ARGUMENT', 'VerdorHub 地址不能为空');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch (cause) {
    throw new RelayProtocolError('INVALID_ARGUMENT', `VerdorHub 地址格式非法：${trimmed}`, {
      cause,
    });
  }

  const scheme = parsed.protocol.toLowerCase();
  if (scheme !== 'http:' && scheme !== 'https:' && scheme !== 'ws:' && scheme !== 'wss:') {
    throw new RelayProtocolError(
      'INVALID_ARGUMENT',
      `不受支持的 VerdorHub 协议：${parsed.protocol}`,
    );
  }
  if (!parsed.host) {
    throw new RelayProtocolError('INVALID_ARGUMENT', 'VerdorHub 地址缺少有效主机名');
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, '');
  return `${scheme}//${parsed.host.toLowerCase()}${normalizedPath}`;
}

/**
 * 校验并规范化 VerdorHub 控制面基础地址，强制非回环主机使用 `https:`。
 *
 * @remarks
 * 为防止账号密码、JWT 与 Refresh Token 在公网或局域网中以明文传输：
 * - 允许任意合法主机的 `https:` 地址；
 * - 仅允许本机回环开发主机（`localhost`、`127.0.0.1`、`[::1]`）使用明文 `http:`；
 * - 拒绝所有非回环 `http://` 以及非 HTTP(S) 控制面协议，并抛出明确的中文安全阻断错误。
 *
 * @param rawUrl - 原始 VerdorHub 控制面地址
 * @returns 归一化且通过传输安全校验的基础 URL
 * @throws {@link RelayProtocolError} 当协议非 HTTP(S) 或非回环地址使用明文 `http://` 时抛出
 */
export function assertSafeHubControlUrl(rawUrl: string): string {
  const normalized = normalizeHubUrl(rawUrl);
  const parsed = new URL(normalized);
  const scheme = parsed.protocol.toLowerCase();

  if (scheme === 'https:') {
    return normalized;
  }

  if (scheme !== 'http:') {
    throw new RelayProtocolError(
      'INVALID_ARGUMENT',
      `VerdorHub 控制面地址必须使用 https:// 协议（当前为 ${parsed.protocol}）`,
    );
  }

  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  if (!isLoopback) {
    throw new RelayProtocolError(
      'INSECURE_HUB_URL',
      `为保护账号与令牌安全，非本机 VerdorHub 地址必须使用 HTTPS 协议（已拒绝明文地址 ${normalized}；仅 localhost、127.0.0.1 与 [::1] 允许使用 HTTP）`,
    );
  }

  return normalized;
}

/**
 * 对两个字节序列执行恒定时间逐字节相等比对（防止时间侧信道泄露）。
 *
 * @param a - 字节序列 A
 * @param b - 字节序列 B
 * @returns 长度与逐字节内容完全一致时返回 `true`
 */
export function constantTimeBytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return constantTimeEqual(a, b);
}

/**
 * 将字节数组编码为标准 RFC 4648 Base64 字符串（零 Node/DOM 依赖纯 JS 实现）。
 *
 * @param bytes - 待编码的原始字节序列
 * @returns 标准带 `=` 填充的 Base64 字符串
 */
export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < len;
    const has2 = i + 2 < len;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;

    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_ALPHABET[(triple >>> 18) & 0x3f];
    out += BASE64_ALPHABET[(triple >>> 12) & 0x3f];
    out += has1 ? BASE64_ALPHABET[(triple >>> 6) & 0x3f] : '=';
    out += has2 ? BASE64_ALPHABET[triple & 0x3f] : '=';
  }
  return out;
}

/**
 * 将标准 RFC 4648 Base64 字符串解码为字节数组（零 Node/DOM 依赖纯 JS 实现）。
 *
 * @param raw - 标准 Base64 字符串（自动忽略首尾空白）
 * @returns 解码后的字节序列
 * @throws {@link RelayProtocolError} 当输入包含非法字符或长度不合法时抛出（`INVALID_ARGUMENT`）
 */
export function base64ToBytes(raw: string): Uint8Array {
  const input = raw.trim();
  if (input.length === 0) {
    return new Uint8Array(0);
  }
  if (input.length % 4 !== 0) {
    throw new RelayProtocolError('INVALID_ARGUMENT', 'Base64 字符串长度必须为 4 的倍数');
  }

  let padding = 0;
  if (input.endsWith('==')) {
    padding = 2;
  } else if (input.endsWith('=')) {
    padding = 1;
  }

  const outLen = (input.length / 4) * 3 - padding;
  const out = new Uint8Array(outLen);
  let outPos = 0;

  for (let i = 0; i < input.length; i += 4) {
    const c0 = decodeBase64Char(input.charCodeAt(i));
    const c1 = decodeBase64Char(input.charCodeAt(i + 1));
    const isLast = i + 4 === input.length;
    const ch2 = input.charCodeAt(i + 2);
    const ch3 = input.charCodeAt(i + 3);
    const c2 = isLast && ch2 === 61 ? 0 : decodeBase64Char(ch2);
    const c3 = isLast && ch3 === 61 ? 0 : decodeBase64Char(ch3);

    if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) {
      throw new RelayProtocolError('INVALID_ARGUMENT', 'Base64 字符串包含非法字符');
    }

    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    if (outPos < outLen) out[outPos++] = (triple >>> 16) & 0xff;
    if (outPos < outLen) out[outPos++] = (triple >>> 8) & 0xff;
    if (outPos < outLen) out[outPos++] = triple & 0xff;
  }

  return out;
}

/**
 * 对目标守护进程的 32 字节静态公钥执行 TOFU（Trust On First Use）校验或首次静默钉扎。
 *
 * @remarks
 * 执行顺序：
 * 1. 严格校验 `remotePubKey.length === 32`、`daemonId` 非空并归一化 `hubUrl`；
 * 2. 查询 `store.get(normalizedHubUrl, daemonId)`；
 * 3. 若无既有记录，静默写入并返回 `{ status: "pinned", firstTimePinned: true, record }`；
 * 4. 若已有记录且完整 32 字节公钥恒定时间比对一致，刷新 `lastVerifiedMs` 并放行；
 * 5. 若已有记录但公钥发生任何变化，绝不覆写信任库，立即抛出 {@link PubKeyMismatchError}。
 *
 * @param store - 宿主实现的 TOFU 持久化存储
 * @param hubUrl - VerdorHub 服务地址
 * @param daemonId - 目标守护进程节点 ID
 * @param remotePubKey - 从 `OpenRelaySession` 取得的 32 字节 Curve25519 静态公钥
 * @param nowMs - 可选当前 Unix 毫秒时间戳（便于测试注入，默认 `Date.now()`）
 * @returns 首次钉扎或既有信任放行的校验结果
 * @throws {@link PubKeyMismatchError} 当远端公钥与本地已钉扎公钥不一致时抛出
 * @throws {@link RelayProtocolError} 当参数或公钥长度非法时抛出
 */
export async function verifyTofuPubKey(
  store: TofuStore,
  hubUrl: string,
  daemonId: string,
  remotePubKey: Uint8Array,
  nowMs: number = Date.now(),
): Promise<TofuVerificationResult> {
  const actualFingerprint = formatPubKeyFingerprint(remotePubKey);
  const normalizedHubUrl = normalizeHubUrl(hubUrl);
  const normalizedDaemonId = daemonId.trim();
  if (!normalizedDaemonId) {
    throw new RelayProtocolError('INVALID_ARGUMENT', '目标节点 ID（daemonId）不能为空');
  }

  const actualPubKeyB64 = bytesToBase64(remotePubKey);
  if (typeof store.verifyOrPin === 'function') {
    return await store.verifyOrPin(normalizedHubUrl, normalizedDaemonId, remotePubKey, nowMs);
  }
  const existing = await store.get(normalizedHubUrl, normalizedDaemonId);

  if (!existing) {
    const record: KnownDaemonRecord = {
      hubUrl: normalizedHubUrl,
      daemonId: normalizedDaemonId,
      pubKeyB64: actualPubKeyB64,
      fingerprint: actualFingerprint,
      firstSeenMs: nowMs,
      lastVerifiedMs: nowMs,
    };
    await store.set(record);
    return {
      status: 'pinned',
      firstTimePinned: true,
      record,
    };
  }

  let matched = false;
  try {
    const expectedBytes = base64ToBytes(existing.pubKeyB64);
    matched =
      expectedBytes.length === CURVE25519_PUBKEY_BYTES &&
      constantTimeEqual(expectedBytes, remotePubKey);
  } catch {
    matched = false;
  }

  if (!matched) {
    throw new PubKeyMismatchError({
      daemonId: normalizedDaemonId,
      expectedFingerprint: existing.fingerprint,
      actualFingerprint,
      expectedPubKeyB64: existing.pubKeyB64,
      actualPubKeyB64,
    });
  }

  const updated: KnownDaemonRecord = {
    ...existing,
    hubUrl: normalizedHubUrl,
    daemonId: normalizedDaemonId,
    fingerprint: actualFingerprint,
    lastVerifiedMs: nowMs,
  };
  await store.set(updated);
  return {
    status: 'verified',
    firstTimePinned: false,
    record: updated,
  };
}

// ==============================
// 私有编码与恒定时间比对辅助
// ==============================

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function toHexByte(byte: number): string {
  return byte.toString(16).toUpperCase().padStart(2, '0');
}

function decodeBase64Char(code: number): number {
  if (code >= 65 && code <= 90) return code - 65; // A-Z
  if (code >= 97 && code <= 122) return code - 71; // a-z
  if (code >= 48 && code <= 57) return code + 4; // 0-9
  if (code === 43) return 62; // +
  if (code === 47) return 63; // /
  return -1;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

/**
 * `[Main]` 首次按需下载、SHA-256 + Ed25519 双重验签并原子落盘 `~/.verdor/bin/verdor(.exe)` 模块。
 *
 * @remarks
 * 本模块对应设计与调研见 `design/0034`、`design/0036`、`research/0024` 与 `spec/0004`，同时服务两个场景：
 * 1. **首次启动缺失本机内核引导**：自动归一化宿主 `(os, arch)`，请求 `VerdorIndex`
 *    `/update/api/v1/check?app=daemon&current=0.0.0`，按优先级多源流式下载、严格验签后原子落盘；
 * 2. **本机 `ephemeral` 托管内核手动升级**：先下载验签至同目录临时文件，待 `EphemeralSidecar.stop()`
 *    优雅释放旧进程句柄后再原子替换 `~/.verdor/bin/verdor(.exe)` 并刷新 `daemon-manifest.json`。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { UpdateChannel } from '../../shared/contracts/apis/updater';
import { isPathInForbiddenRoots } from '../app/runtime-isolation';
import { ensurePrivateDir, writeJsonAtomically } from '../storage/store-sanitize';
import { resolveSafeUpdateOrigin } from '../updater/batch-check';
import { isRegularExecutableFile } from './locator';
import { resolveVerdorPaths, type ResolvedVerdorPaths } from './paths';

// ==============================
// 导出安全常量与引导类型定义
// ==============================

/**
 * 与 `VerdorDaemon/internal/updater/updater.go` 逐字节一致的幽篁 2026 发行离线验签公钥
 * （32 字节原始 Ed25519 公钥的 Standard Base64 编码）。
 */
export const DEFAULT_ED25519_PUBKEY_B64 = 'kgKB2NJ0Ue+V+4LeuSY1qygPvE0Us91iQGr3jLF8KUI=';

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const DEFAULT_MAX_BINARY_BYTES = 256 * 1024 * 1024;
const DEFAULT_CHECK_TIMEOUT_MS = 8_000;
const DEFAULT_SOURCE_HEADER_TIMEOUT_MS = 8_000;
const MAX_REDIRECT_HOPS = 5;

/** 归一化后的宿主操作系统标识。 */
export type NormalizedDaemonOs = 'darwin' | 'linux' | 'windows';

/** 归一化后的宿主 CPU 架构标识。 */
export type NormalizedDaemonArch = 'arm64' | 'amd64';

/** `/update/api/v1/check` 返回的单个候选下载源。 */
export interface DaemonDownloadSource {
  readonly kind?: string;
  readonly label?: string;
  readonly priority?: number;
  readonly url: string;
}

/** `/update/api/v1/check` 返回的二进制资产元信息。 */
export interface DaemonCheckAsset {
  readonly filename?: string;
  readonly os?: string;
  readonly arch?: string;
  readonly kind?: string;
  readonly url?: string;
  readonly sources?: readonly DaemonDownloadSource[];
  readonly size?: number;
  readonly sha256?: string;
  readonly signature_alg?: string;
  readonly signature?: string;
}

/** `/update/api/v1/check` 响应契约。 */
export interface DaemonCheckResponse {
  readonly app?: string;
  readonly channel?: string;
  readonly has_update?: boolean;
  readonly latest_version?: string;
  readonly release_notes?: string;
  readonly html_url?: string;
  readonly asset?: DaemonCheckAsset | null;
}

/** 下载与验签阶段进度回调载荷。 */
export interface DaemonDownloadProgress {
  readonly stage: 'checking' | 'downloading' | 'verifying' | 'staging';
  readonly progressPercent: number;
  readonly targetVersion: string;
  readonly sourceUrl?: string;
}

/** 托管内核落盘元数据（`~/.verdor/bin/daemon-manifest.json`，仅作辅助来源记录与冷启快路径缓存）。 */
export interface ManagedDaemonManifest {
  readonly version: string;
  readonly channel: UpdateChannel;
  readonly os: NormalizedDaemonOs;
  readonly arch: NormalizedDaemonArch;
  readonly sha256: string;
  readonly sourceUrl: string;
  readonly installedAt: string;
  readonly verifiedEd25519: true;
  /** 安装来源（在线拉取或桌面端随包基线离线提取）。 */
  readonly source?: 'online' | 'desktop_bundled';
  /** 落盘二进制字节长度（供冷启 `stat` 快路径比对）。 */
  readonly binarySize?: number;
  /** 落盘二进制修改时间戳（毫秒，供冷启 `stat` 快路径比对）。 */
  readonly binaryMtimeMs?: number;
}

/** 已下载并完成双重验签、等待原子替换落盘的暂存结果。 */
export interface StagedManagedDaemonBinary {
  readonly tmpFile: string;
  readonly paths: ResolvedVerdorPaths;
  readonly version: string;
  readonly channel: UpdateChannel;
  readonly os: NormalizedDaemonOs;
  readonly arch: NormalizedDaemonArch;
  readonly sha256: string;
  readonly sourceUrl: string;
  readonly size: number;
  readonly source?: 'online' | 'desktop_bundled';
}

/** 完成下载、验签并原子落盘至 `~/.verdor/bin/verdor(.exe)` 后的结果。 */
export interface InstalledManagedDaemonResult {
  readonly binaryPath: string;
  readonly manifestPath: string;
  readonly version: string;
  readonly channel: UpdateChannel;
  readonly os: NormalizedDaemonOs;
  readonly arch: NormalizedDaemonArch;
  readonly sha256: string;
  readonly sourceUrl: string;
  readonly size: number;
  readonly verifiedEd25519: true;
}

/** 下载并安装托管本地内核的配置项。 */
export interface BootstrapLocalDaemonOptions {
  /** 覆盖用户主目录（用于测试隔离 `~/.verdor/bin`）。 */
  readonly homeDir?: string;
  /** 可选直接注入已解析路径集合。 */
  readonly paths?: ResolvedVerdorPaths;
  /** 更新频道，默认 `'stable'`。 */
  readonly channel?: UpdateChannel;
  /** 传给 `/update/api/v1/check` 的当前版本号，首次安装默认 `'0.0.0'`。 */
  readonly currentVersion?: string;
  /** 核心协议版本，默认 `1`。 */
  readonly coreProtocol?: number;
  /** 覆盖更新服务基地址（默认读 `VERDOR_UPDATE_BASE_URL` 或 `https://verdor.dev`）。 */
  readonly updateOrigin?: string;
  /** 覆盖 Ed25519 公钥（默认读 `VERDOR_RELEASE_ED25519_PUBKEY_B64` 或官方内置公钥）。 */
  readonly publicKeyBase64?: string;
  /** 覆盖宿主平台（测试用）。 */
  readonly platform?: string;
  /** 覆盖宿主架构（测试用）。 */
  readonly arch?: string;
  /** 自定义 `fetch` 实现（测试用）。 */
  readonly fetcher?: typeof fetch;
  /** 检查接口超时毫秒数（默认 `8000`）。 */
  readonly checkTimeoutMs?: number;
  /** 单源首包超时毫秒数（默认 `8000`）。 */
  readonly sourceTimeoutMs?: number;
  /** 进度回调。 */
  readonly onProgress?: (progress: DaemonDownloadProgress) => void;
}

// ==============================
// 导出平台归一化、URL 校验与 Ed25519 验签原语
// ==============================

/** 将 Node `process.platform` 或 GOOS 归一化为 `darwin | linux | windows`。 */
export function normalizeHostOs(rawPlatform: string = process.platform): NormalizedDaemonOs {
  const normalized = rawPlatform.trim().toLowerCase();
  if (normalized === 'win32' || normalized === 'windows') return 'windows';
  if (normalized === 'darwin' || normalized === 'macos') return 'darwin';
  return 'linux';
}

/** 将 Node `process.arch` 或 GOARCH 归一化为 `arm64 | amd64`。 */
export function normalizeHostArch(rawArch: string = process.arch): NormalizedDaemonArch {
  const normalized = rawArch.trim().toLowerCase();
  if (normalized === 'arm64' || normalized === 'aarch64') return 'arm64';
  if (normalized === 'x64' || normalized === 'amd64' || normalized === 'x86_64') return 'amd64';
  throw new Error(`Unsupported host CPU architecture for VerdorDaemon: ${rawArch}`);
}

/**
 * 解析 Ed25519 公钥（支持 32 字节 raw Base64、44 字节 SPKI DER Base64 或 PEM 格式）。
 */
export function parseEd25519PublicKey(rawKey: string): crypto.KeyObject {
  const trimmed = (rawKey ?? '').trim();
  if (!trimmed) {
    throw new Error('Missing Ed25519 public key for VerdorDaemon verification.');
  }

  if (trimmed.startsWith('-----BEGIN ')) {
    const keyObj = crypto.createPublicKey(trimmed);
    if (keyObj.asymmetricKeyType !== 'ed25519') {
      throw new Error(
        `Expected Ed25519 PEM public key, got ${keyObj.asymmetricKeyType ?? 'unknown'}.`,
      );
    }
    return keyObj;
  }

  const normalized = trimmed.replace(/\s+/g, '');
  const rawBytes = Buffer.from(normalized, 'base64');
  if (rawBytes.length === 32) {
    return crypto.createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, rawBytes]),
      format: 'der',
      type: 'spki',
    });
  }
  if (rawBytes.length === 44) {
    const keyObj = crypto.createPublicKey({
      key: rawBytes,
      format: 'der',
      type: 'spki',
    });
    if (keyObj.asymmetricKeyType !== 'ed25519') {
      throw new Error(
        `Expected Ed25519 SPKI public key, got ${keyObj.asymmetricKeyType ?? 'unknown'}.`,
      );
    }
    return keyObj;
  }

  throw new Error(
    `Invalid Ed25519 public key length: expected 32 raw bytes or 44 SPKI bytes, got ${rawBytes.length}.`,
  );
}

/**
 * 对二进制载荷执行严格的本地 SHA-256 + Ed25519 离线公钥双重校验。
 */
export function verifyPayloadIntegrity(
  payloadBytes: Buffer,
  expectedSha256Hex: string,
  signatureBase64: string,
  publicKeyInput: string,
): void {
  const cleanHex = (expectedSha256Hex ?? '').trim().toLowerCase();
  if (!SHA256_HEX_RE.test(cleanHex)) {
    throw new Error(`Invalid expected SHA-256 hex digest: "${expectedSha256Hex ?? ''}".`);
  }

  const expectedDigest = Buffer.from(cleanHex, 'hex');
  const actualDigest = crypto.createHash('sha256').update(payloadBytes).digest();
  if (!crypto.timingSafeEqual(actualDigest, expectedDigest)) {
    throw new Error(
      `SHA-256 checksum mismatch for VerdorDaemon binary: expected ${cleanHex}, got ${actualDigest.toString('hex')}.`,
    );
  }

  const cleanSig = (signatureBase64 ?? '').trim().replace(/\s+/g, '');
  if (!cleanSig) {
    throw new Error('Missing required Ed25519 signature for VerdorDaemon binary.');
  }
  if (!/^[A-Za-z0-9+/]+=*$/.test(cleanSig)) {
    throw new Error('Malformed base64 encoding in Ed25519 signature.');
  }

  const sigBytes = Buffer.from(cleanSig, 'base64');
  if (sigBytes.length !== 64) {
    throw new Error(`Invalid Ed25519 signature length: expected 64 bytes, got ${sigBytes.length}.`);
  }

  const publicKey = parseEd25519PublicKey(publicKeyInput);
  const verified = crypto.verify(null, payloadBytes, publicKey, sigBytes);
  if (!verified) {
    throw new Error('Ed25519 signature verification failed for VerdorDaemon binary.');
  }
}

/** 允许的官方 GitHub 发行仓库白名单。 */
export type OfficialReleaseRepo = 'VerdorDaemon' | 'VerdorDesktop';

/**
 * 参数化官方双仓分发 URL 白名单校验器（支持 `VerdorAI/VerdorDaemon` 与 `VerdorAI/VerdorDesktop`）。
 *
 * @remarks
 * 默认严格拒绝 loopback 与非 HTTPS（与生产公网基址同口径）；仅当调用方显式传入
 * `options.allowLoopback === true`（即本次 `updateOrigin` 本身为本地测试/联调 loopback）时，
 * 才放行 loopback HTTP/HTTPS 下载源。
 *
 * @throws `Error` 当协议、端口、路径或主机名不在允许白名单内时抛出
 */
export function validateOfficialReleaseUrl(
  rawUrl: string,
  options?: {
    readonly allowLoopback?: boolean;
    readonly allowedRepos?: readonly OfficialReleaseRepo[];
    readonly disallowMetadataExtensions?: boolean;
    readonly label?: string;
  },
): URL {
  const label = options?.label ?? 'release';
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) {
    throw new Error(`Empty ${label} download URL.`);
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid ${label} download URL: ${trimmed}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`Disallowed userinfo in ${label} download URL.`);
  }
  const host = parsed.hostname.toLowerCase();
  if (!host) {
    throw new Error(`Missing host in ${label} download URL.`);
  }
  if (parsed.pathname.includes('..') || parsed.pathname.includes('\\')) {
    throw new Error(`Disallowed path traversal in ${label} download URL: ${parsed.pathname}`);
  }

  const allowLoopback = options?.allowLoopback === true;
  const loopback = isLoopbackHost(host);
  if (loopback) {
    if (!allowLoopback) {
      throw new Error(`Disallowed loopback ${label} download host: ${host}`);
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error(`Disallowed loopback URL scheme: ${parsed.protocol}`);
    }
    return parsed;
  }

  if (parsed.protocol !== 'https:') {
    throw new Error(`Disallowed non-HTTPS download scheme: ${parsed.protocol}`);
  }
  if (parsed.port && parsed.port !== '443') {
    throw new Error(`Disallowed non-standard HTTPS port: ${parsed.port}`);
  }

  const allowedRepos = options?.allowedRepos ?? ['VerdorDaemon', 'VerdorDesktop'];
  const disallowMetadata = options?.disallowMetadataExtensions !== false;

  if (host === 'github.com') {
    const segs = parsed.pathname.replace(/^\/+/, '').split('/');
    if (
      segs.length !== 6 ||
      segs[0] !== 'VerdorAI' ||
      !allowedRepos.includes(segs[1] as OfficialReleaseRepo) ||
      segs[2] !== 'releases' ||
      segs[3] !== 'download' ||
      segs.some((seg) => !seg || seg === '.' || seg === '..')
    ) {
      throw new Error(`Disallowed GitHub release download path: ${parsed.pathname}`);
    }
    if (disallowMetadata) {
      const lowerAsset = segs[5]!.toLowerCase();
      if (
        lowerAsset.endsWith('.sig') ||
        lowerAsset.endsWith('.sha256') ||
        lowerAsset.endsWith('.txt')
      ) {
        throw new Error(`Disallowed metadata asset in ${label} download URL: ${segs[5]}`);
      }
    }
    return parsed;
  }

  if (
    host === 'objects.githubusercontent.com' ||
    host === 'release-assets.githubusercontent.com' ||
    isAllowedVerdorHost(host)
  ) {
    return parsed;
  }

  throw new Error(`Disallowed ${label} download host: ${host}`);
}

/**
 * 校验外部浏览器打开的官方发版/下载页 URL（仅放行 HTTPS 的 `verdor.dev`、`*.verdor.dev` 与 `github.com/VerdorAI/*`）。
 */
export function validateSafeExternalReleaseUrl(
  rawUrl: string,
  options?: { readonly allowLoopback?: boolean },
): string {
  const fallback = 'https://verdor.dev/update';
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) {
    return fallback;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) {
      return fallback;
    }
    const host = parsed.hostname.toLowerCase();
    if (isLoopbackHost(host)) {
      if (options?.allowLoopback && (parsed.protocol === 'http:' || parsed.protocol === 'https:')) {
        return parsed.toString();
      }
      return fallback;
    }
    if (parsed.protocol !== 'https:' || (parsed.port && parsed.port !== '443')) {
      return fallback;
    }
    if (isAllowedVerdorHost(host)) {
      return parsed.toString();
    }
    if (host === 'github.com') {
      const segs = parsed.pathname.replace(/^\/+/, '').split('/');
      if (segs[0] === 'VerdorAI' && (segs[1] === 'VerdorDesktop' || segs[1] === 'VerdorDaemon')) {
        return parsed.toString();
      }
    }
  } catch {
    return fallback;
  }
  return fallback;
}

/**
 * 校验 Daemon 下载 URL 符合 HTTPS 与官方分发域白名单（限定 `VerdorAI/VerdorDaemon`）。
 */
export function validateDaemonDownloadUrl(
  rawUrl: string,
  options?: { readonly allowLoopback?: boolean },
): URL {
  return validateOfficialReleaseUrl(rawUrl, {
    allowLoopback: options?.allowLoopback,
    allowedRepos: ['VerdorDaemon'],
    disallowMetadataExtensions: true,
    label: 'daemon',
  });
}

/**
 * 校验用户手动选择的本地服务可执行文件是否安全可用（非符号链接、常规文件、具可执行权限且未命中隔离禁止根）。
 */
export function validateLocalDaemonBinaryCandidate(
  candidatePath: string,
  options?: {
    readonly forbiddenLiveVerdorRoots?: readonly string[];
    readonly allowLiveRuntime?: boolean;
  },
): {
  readonly ok: boolean;
  readonly resolvedPath?: string;
  readonly error?: string;
} {
  const trimmed = (candidatePath ?? '').trim();
  if (!trimmed) {
    return { ok: false, error: '未选择有效的文件路径。' };
  }
  const resolved = path.resolve(trimmed);
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(resolved);
  } catch {
    return { ok: false, error: '所选文件不存在或无法读取。' };
  }
  if (stat.isSymbolicLink()) {
    return { ok: false, error: '出于安全限制，不支持选择符号链接，请选择真实程序文件。' };
  }
  if (!stat.isFile()) {
    return { ok: false, error: '所选路径不是可执行文件。' };
  }
  if (!isRegularExecutableFile(resolved)) {
    return { ok: false, error: '所选文件缺少可执行权限，请检查文件权限后重试。' };
  }
  const forbidden = options?.forbiddenLiveVerdorRoots;
  if (
    forbidden &&
    forbidden.length > 0 &&
    !options?.allowLiveRuntime &&
    isPathInForbiddenRoots(resolved, forbidden)
  ) {
    return {
      ok: false,
      error: '当前处于开发/测试隔离模式，禁止选择宿主机线上 ~/.verdor/bin/ 内的服务程序。',
    };
  }
  return { ok: true, resolvedPath: resolved };
}

// ==============================
// 导出流式下载、双重验签与原子落盘主流程
// ==============================

/**
 * 第一阶段：查询 `VerdorIndex`、多源流式下载并执行 SHA-256 + Ed25519 双重验签，
 * 将通过校验的临时文件暂存至 `~/.verdor/bin/.verdor-bootstrap-*.tmp`。
 *
 * @remarks
 * 该两阶段拆解允许 `ephemeral` 升级在完全下载并验签通过后再优雅停止旧边车进程并执行
 * {@link commitStagedDaemonBinary}，避免网络或验签失败导致用户正在运行的本地服务中断。
 * 任一校验失败会在抛出错误前自动删除 `.tmp` 文件，绝不残留半残文件。
 */
export async function stageManagedDaemonBinary(
  options: BootstrapLocalDaemonOptions = {},
): Promise<StagedManagedDaemonBinary> {
  const fetcher = options.fetcher ?? globalThis.fetch;
  if (typeof fetcher !== 'function') {
    throw new Error('当前环境缺少 fetch 实现，无法下载本地服务程序。');
  }

  const paths = options.paths ?? resolveVerdorPaths({ homeDir: options.homeDir });
  const channel: UpdateChannel = options.channel ?? 'stable';
  const targetOs = normalizeHostOs(options.platform);
  const targetArch = normalizeHostArch(options.arch);
  const currentVersion = (options.currentVersion ?? '0.0.0').trim().replace(/^v/i, '') || '0.0.0';
  const coreProtocol = options.coreProtocol ?? 1;
  const updateOrigin = resolveSafeUpdateOrigin(
    options.updateOrigin || process.env.VERDOR_UPDATE_BASE_URL,
  );
  const allowLoopback = isLoopbackOrigin(updateOrigin);
  const publicKeyBase64 =
    (options.publicKeyBase64 ?? process.env.VERDOR_RELEASE_ED25519_PUBKEY_B64 ?? '').trim() ||
    DEFAULT_ED25519_PUBKEY_B64;

  options.onProgress?.({
    stage: 'checking',
    progressPercent: 0,
    targetVersion: '',
  });

  const checkUrl = new URL(`${updateOrigin}/update/api/v1/check`);
  checkUrl.searchParams.set('app', 'daemon');
  checkUrl.searchParams.set('channel', channel);
  checkUrl.searchParams.set('os', targetOs);
  checkUrl.searchParams.set('arch', targetArch);
  checkUrl.searchParams.set('current', currentVersion);
  checkUrl.searchParams.set('core_protocol', String(coreProtocol));

  const checkResp = await fetcher(checkUrl.toString(), {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(options.checkTimeoutMs ?? DEFAULT_CHECK_TIMEOUT_MS),
  });
  if (!checkResp.ok) {
    throw new Error(`查询本地服务版本信息失败（HTTP ${checkResp.status}）。`);
  }

  const checkPayload = (await checkResp.json()) as DaemonCheckResponse;
  const asset = checkPayload.asset;
  const targetVersion = (checkPayload.latest_version ?? '').trim().replace(/^v/i, '');
  if (!asset) {
    throw new Error(
      `暂未找到适配当前系统（${targetOs}/${targetArch}）的可用服务程序。`,
    );
  }

  const expectedSha256 = (asset.sha256 ?? '').trim().toLowerCase();
  const signatureB64 = (asset.signature ?? '').trim();
  if (!expectedSha256 || !signatureB64) {
    throw new Error('更新元数据缺少必要的校验摘要或数字签名，已拒绝下载安装。');
  }

  const orderedSources = collectOrderedSources(asset);
  if (orderedSources.length === 0) {
    throw new Error('更新元数据未提供可用的程序下载地址。');
  }

  ensureSafeBinDirectory(paths);

  const tmpFile = path.join(
    paths.binDir,
    `.verdor-bootstrap-${process.pid}-${crypto.randomBytes(6).toString('hex')}.tmp`,
  );

  let selectedSource = '';
  let downloadedBytes: Buffer | null = null;
  const sourceErrors: string[] = [];

  try {
    for (const src of orderedSources) {
      try {
        validateDaemonDownloadUrl(src.url, { allowLoopback });
      } catch (err) {
        sourceErrors.push(`${src.label || src.kind || src.url}: ${(err as Error).message}`);
        continue;
      }

      try {
        options.onProgress?.({
          stage: 'downloading',
          progressPercent: 0,
          targetVersion,
          sourceUrl: src.url,
        });
        downloadedBytes = await downloadSourceWithRedirects(
          src.url,
          tmpFile,
          fetcher,
          options.sourceTimeoutMs ?? DEFAULT_SOURCE_HEADER_TIMEOUT_MS,
          asset.size,
          allowLoopback,
          (pct) => {
            options.onProgress?.({
              stage: 'downloading',
              progressPercent: pct,
              targetVersion,
              sourceUrl: src.url,
            });
          },
        );
        selectedSource = src.url;
        break;
      } catch (err) {
        safeUnlink(tmpFile);
        sourceErrors.push(`${src.label || src.kind || src.url}: ${(err as Error).message}`);
      }
    }

    if (!downloadedBytes || !selectedSource) {
      throw new Error(
        `所有下载源均失败：${sourceErrors.join('；') || '网络不可达'}`,
      );
    }

    options.onProgress?.({
      stage: 'verifying',
      progressPercent: 100,
      targetVersion,
      sourceUrl: selectedSource,
    });

    verifyPayloadIntegrity(downloadedBytes, expectedSha256, signatureB64, publicKeyBase64);

    if (targetOs !== 'windows') {
      fs.chmodSync(tmpFile, 0o755);
    }

    return {
      tmpFile,
      paths,
      version: targetVersion || '0.0.0',
      channel,
      os: targetOs,
      arch: targetArch,
      sha256: expectedSha256,
      sourceUrl: selectedSource,
      size: downloadedBytes.length,
    };
  } catch (err) {
    safeUnlink(tmpFile);
    throw err;
  }
}

/**
 * 第二阶段：将已通过 SHA-256 + Ed25519 双重验签的临时文件原子替换到 `~/.verdor/bin/verdor(.exe)`，
 * 并写入 `0o600` 权限的 `daemon-manifest.json`。
 */
export function commitStagedDaemonBinary(
  staged: StagedManagedDaemonBinary,
  onProgress?: (progress: DaemonDownloadProgress) => void,
): InstalledManagedDaemonResult {
  const { paths, tmpFile } = staged;
  try {
    onProgress?.({
      stage: 'staging',
      progressPercent: 100,
      targetVersion: staged.version,
      sourceUrl: staged.sourceUrl,
    });

    ensureSafeBinDirectory(paths);

    const targetFile = paths.managedDaemonBinFile;
    assertTargetNotSymlink(targetFile);

    let backupFile: string | null = null;
    try {
      if (staged.os !== 'windows' && process.platform !== 'win32') {
        fs.chmodSync(tmpFile, 0o755);
        fs.renameSync(tmpFile, targetFile);
        fs.chmodSync(targetFile, 0o755);
      } else {
        // Windows 无法直接覆写正在运行或已存在的 .exe：先将旧文件移位为 .old 再原子 rename
        if (fs.existsSync(targetFile)) {
          backupFile = `${targetFile}.old-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
          fs.renameSync(targetFile, backupFile);
        }
        fs.renameSync(tmpFile, targetFile);
        if (backupFile) {
          safeUnlink(backupFile);
        }
      }
    } catch (err) {
      if (backupFile && fs.existsSync(backupFile) && !fs.existsSync(targetFile)) {
        try {
          fs.renameSync(backupFile, targetFile);
        } catch {
          // 忽略回滚失败，保持原始异常抛出
        }
      }
      throw err;
    }

    const stat = fs.lstatSync(targetFile);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error(`Managed VerdorDaemon binary is not a regular file: ${targetFile}`);
    }

    const manifest: ManagedDaemonManifest = {
      version: staged.version,
      channel: staged.channel,
      os: staged.os,
      arch: staged.arch,
      sha256: staged.sha256,
      sourceUrl: staged.sourceUrl,
      installedAt: new Date().toISOString(),
      verifiedEd25519: true,
      source: staged.source ?? 'online',
      binarySize: stat.size,
      binaryMtimeMs: Math.trunc(stat.mtimeMs),
    };
    writeJsonAtomically(paths.managedDaemonManifestFile, manifest);

    return {
      binaryPath: targetFile,
      manifestPath: paths.managedDaemonManifestFile,
      version: staged.version,
      channel: staged.channel,
      os: staged.os,
      arch: staged.arch,
      sha256: staged.sha256,
      sourceUrl: staged.sourceUrl,
      size: stat.size,
      verifiedEd25519: true,
    };
  } finally {
    safeUnlink(tmpFile);
  }
}

/**
 * 一站式下载、校验并原子落盘托管本地内核至 `~/.verdor/bin/verdor(.exe)`。
 */
export async function bootstrapLocalDaemon(
  options: BootstrapLocalDaemonOptions = {},
): Promise<InstalledManagedDaemonResult> {
  const staged = await stageManagedDaemonBinary(options);
  return commitStagedDaemonBinary(staged, options.onProgress);
}

/** 清理未提交的暂存临时文件（安全幂等）。 */
export function discardStagedDaemonBinary(staged: StagedManagedDaemonBinary | null | undefined): void {
  if (staged?.tmpFile) {
    safeUnlink(staged.tmpFile);
  }
}

// ==============================
// 私有安全下载、重定向跟踪与目录守卫辅助
// ==============================

function isLoopbackHost(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
}

function isLoopbackOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    return isLoopbackHost(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function isAllowedVerdorHost(host: string): boolean {
  if (host === 'verdor.dev') return true;
  if (!host.endsWith('.verdor.dev')) return false;
  const prefix = host.slice(0, -'.verdor.dev'.length);
  return (
    prefix.length > 0 &&
    !prefix.startsWith('.') &&
    !prefix.endsWith('.') &&
    !prefix.includes('..')
  );
}

function collectOrderedSources(asset: DaemonCheckAsset): DaemonDownloadSource[] {
  const list: DaemonDownloadSource[] = [];
  if (Array.isArray(asset.sources) && asset.sources.length > 0) {
    const sorted = [...asset.sources]
      .filter((s) => typeof s?.url === 'string' && s.url.trim().length > 0)
      .sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100));
    list.push(...sorted);
  }
  if (typeof asset.url === 'string' && asset.url.trim().length > 0) {
    const fallbackUrl = asset.url.trim();
    if (!list.some((s) => s.url === fallbackUrl)) {
      list.push({ kind: 'primary', label: 'primary', priority: 999, url: fallbackUrl });
    }
  }
  return list;
}

function ensureSafeBinDirectory(paths: ResolvedVerdorPaths): void {
  ensurePrivateDir(paths.verdorRootDir, paths.verdorRootDir);
  ensurePrivateDir(paths.binDir, paths.verdorRootDir);
}

function assertTargetNotSymlink(targetFile: string): void {
  try {
    const stat = fs.lstatSync(targetFile);
    if (stat.isSymbolicLink()) {
      throw new Error(`Refusing to overwrite symlink target: ${targetFile}`);
    }
    if (!stat.isFile()) {
      throw new Error(`Target path is not a regular file: ${targetFile}`);
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return;
    }
    throw err;
  }
}

async function downloadSourceWithRedirects(
  initialUrl: string,
  tmpFile: string,
  fetcher: typeof fetch,
  headerTimeoutMs: number,
  expectedSize: number | undefined,
  allowLoopback: boolean,
  onProgress: (percent: number) => void,
): Promise<Buffer> {
  const initialParsed = validateDaemonDownloadUrl(initialUrl, { allowLoopback });
  const initialLoopback = isLoopbackHost(initialParsed.hostname.toLowerCase());
  let currentUrl = initialParsed.toString();
  let response: Response | null = null;

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
    const controller = new AbortController();
    const headerTimer = setTimeout(() => controller.abort(new Error('Source header timeout')), headerTimeoutMs);
    let resp: Response;
    try {
      resp = await fetcher(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': 'VerdorDesktop-Bootstrap/1.0',
        },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(headerTimer);
    }

    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers.get('location');
      await resp.body?.cancel().catch(() => undefined);
      if (!location) {
        throw new Error(`Redirect response (${resp.status}) missing Location header.`);
      }
      if (hop === MAX_REDIRECT_HOPS) {
        throw new Error('Too many download redirects.');
      }
      const nextUrl = new URL(location, currentUrl).toString();
      const validatedNext = validateDaemonDownloadUrl(nextUrl, { allowLoopback });
      if (!initialLoopback && isLoopbackHost(validatedNext.hostname.toLowerCase())) {
        throw new Error('Disallowed redirect from remote host to loopback address.');
      }
      currentUrl = validatedNext.toString();
      continue;
    }

    response = resp;
    break;
  }

  if (!response || !response.ok) {
    throw new Error(`HTTP ${response?.status ?? 0}`);
  }

  const contentLengthHeader = Number(response.headers.get('content-length') ?? '0');
  const totalExpected =
    Number.isFinite(contentLengthHeader) && contentLengthHeader > 0
      ? contentLengthHeader
      : typeof expectedSize === 'number' && expectedSize > 0
        ? expectedSize
        : 0;

  if (totalExpected > DEFAULT_MAX_BINARY_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`Binary exceeds safety size budget (${totalExpected} bytes).`);
  }

  const fd = fs.openSync(tmpFile, 'w', 0o600);
  const chunks: Buffer[] = [];
  let received = 0;
  let lastPercent = -1;

  try {
    if (!response.body) {
      const arrBuf = await response.arrayBuffer();
      const buf = Buffer.from(arrBuf);
      if (buf.length === 0) {
        throw new Error('Downloaded daemon binary is empty.');
      }
      if (buf.length > DEFAULT_MAX_BINARY_BYTES) {
        throw new Error(`Binary exceeds safety size budget (${buf.length} bytes).`);
      }
      fs.writeSync(fd, buf);
      onProgress(100);
      return buf;
    }

    const reader = response.body.getReader();
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      const chunk = Buffer.from(next.value);
      received += chunk.length;
      if (received > DEFAULT_MAX_BINARY_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`Binary exceeds safety size budget (${received} bytes).`);
      }
      fs.writeSync(fd, chunk);
      chunks.push(chunk);

      if (totalExpected > 0) {
        const pct = Math.min(99, Math.round((received / totalExpected) * 100));
        if (pct !== lastPercent) {
          lastPercent = pct;
          onProgress(pct);
        }
      }
    }

    if (received === 0) {
      throw new Error('Downloaded daemon binary is empty.');
    }
    onProgress(100);
    return Buffer.concat(chunks, received);
  } finally {
    fs.closeSync(fd);
  }
}

function safeUnlink(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) {
      fs.rmSync(filePath, { force: true });
    }
  } catch {
    // 忽略清理异常
  }
}

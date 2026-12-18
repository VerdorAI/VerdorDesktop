/**
 * `[Main]` `VerdorDesktop` 随包内嵌基线 `VerdorDaemon`（`resources/bin/verdor.gz`）两阶段五态协同同步器。
 *
 * @remarks
 * 对应权威设计 [design/0060] §二.2 与实施计划 `plan/0062` Wave 3：
 * 1. **打包态专属门禁**：仅在 `isPackaged === true` 时启用，非打包开发/测试运行态直接跳过，零触碰宿主机 `~/.verdor/bin/`；
 * 2. **路径完全注入**：所有目录与文件路径均经 {@link ResolvedVerdorPaths} 注入，无缝衔接 `design/0058` 隔离根；
 * 3. **只读压缩种子**：随包携带 `resources/bin/verdor.gz` 与 `resources/bin/bundled-daemon.json`（免疫 macOS `codesign` 改写字节与 Apple 公证嵌套 Go 二进制问题）；
 * 4. **两阶段执行**：
 *    - **阶段 A（启动前 `syncBundledDaemonPreStart`）**：清扫陈旧更新暂存、`.verdor-bak-*` 与 Windows `.old-*` 残留；若托管二进制缺失或损坏（`S1`），立即流式解压 `verdor.gz`、校验 `sha256` 并原子落盘；
 *    - **阶段 B（握手后 `evaluateBundledDaemonPostHandshake`）**：优先走 `stat`（size + mtime）快路径比对 `daemon-manifest.json`，结合真实 `Handshake` 裁决 `S2–S5`（同版忽略、高版绝不降级、硬性更新仅限已自证托管本机覆盖、非硬性旧版交由用户自主选择）。
 */

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';
import {
  compareSemver,
  stripLeadingV,
  type BundledDaemonInfo,
  type BundledDaemonSyncStage,
  type BundledDaemonSyncStatus,
  type DaemonInstallKind,
  type UpdateChannel,
} from '../../shared/contracts/apis/updater';
import { ensurePrivateDir } from '../storage/store-sanitize';
import {
  commitStagedDaemonBinary,
  normalizeHostArch,
  normalizeHostOs,
  type InstalledManagedDaemonResult,
  type NormalizedDaemonArch,
  type NormalizedDaemonOs,
  type StagedManagedDaemonBinary,
} from './bootstrap';
import { isRegularExecutableFile, readManagedDaemonManifest } from './locator';
import type { ResolvedVerdorPaths } from './paths';

// ==============================
// 导出随包基线契约与两阶段同步接口
// ==============================

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const VERSION_CMD_SEMVER_RE = /verdor\s+v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)/i;
const DEFAULT_VERSION_CMD_TIMEOUT_MS = 1_500;
const MAX_UNCOMPRESSED_DAEMON_BYTES = 256 * 1024 * 1024;

/** `resources/bin/bundled-daemon.json` 随包基线元数据契约（不含不可靠的 `protocolVersion`）。 */
export interface BundledDaemonManifest {
  readonly version: string;
  readonly os: NormalizedDaemonOs;
  readonly arch: NormalizedDaemonArch;
  readonly sha256: string;
  readonly minRequiredDaemonVersion: string;
  readonly minCoreProtocol: number;
  readonly mandatorySync: boolean;
  readonly builtAt: string;
}

/** 阶段 A（启动前）随包基线同步配置。 */
export interface BundledSyncPreStartOptions {
  readonly isPackaged: boolean;
  readonly paths: ResolvedVerdorPaths;
  readonly resourcesPath?: string;
  readonly channel?: UpdateChannel;
  readonly platform?: string;
  readonly arch?: string;
  readonly appBundlePath?: string;
  readonly commitStagedDaemonFn?: typeof commitStagedDaemonBinary;
}

/** 阶段 A（启动前）同步结果。 */
export interface BundledSyncPreStartResult {
  readonly bundled: BundledDaemonInfo | null;
  readonly manifest: BundledDaemonManifest | null;
  readonly extracted: boolean;
  readonly installedResult?: InstalledManagedDaemonResult;
}

/** 阶段 B（握手后）随包基线裁决输入。 */
export interface BundledSyncPostHandshakeOptions {
  readonly isPackaged: boolean;
  readonly paths: ResolvedVerdorPaths;
  readonly resourcesPath?: string;
  readonly platform?: string;
  readonly arch?: string;
  /** 当前连接模式（未连接时为 `null`）。 */
  readonly connectionMode: 'ephemeral' | 'persistent' | 'remote' | null;
  /** 已连本机 Daemon 握手返回的真实版本号。 */
  readonly handshakeDaemonVersion?: string;
  /** 已连本机 Daemon 握手返回的真实核心协议版本。 */
  readonly handshakeProtocolVersion?: number;
  /** 已连本机 Daemon 握手返回的安装形态。 */
  readonly handshakeInstallKind?: DaemonInstallKind;
  /** 已连本机 Daemon 握手返回的可升级标记。 */
  readonly handshakeUpdatable?: boolean;
  /** 当 `connectionMode === 'ephemeral'` 时，实际边车进程是否来自统一托管路径。 */
  readonly isManagedLocalEphemeral?: boolean;
  /** 可选覆盖探测 `verdor version` 的函数（测试用）。 */
  readonly probeBinaryVersionFn?: (binaryPath: string) => string | null;
}

/** 阶段 B 裁决动作建议。 */
export type BundledSyncDecisionAction =
  | 'none'
  | 'force_sync_ephemeral'
  | 'force_sync_persistent'
  | 'force_sync_offline'
  | 'optional'
  | 'external_incompatible';

/** 阶段 B 裁决结果。 */
export interface BundledSyncDecision {
  readonly bundled: BundledDaemonInfo | null;
  readonly manifest: BundledDaemonManifest | null;
  readonly installedVersion: string;
  readonly action: BundledSyncDecisionAction;
  readonly isHardSyncRequired: boolean;
}

/** 拨号前预同步评估输入（在拉起本机托管进程前决定是否直接先离线更新）。 */
export interface BundledSyncPreDialOptions {
  readonly isPackaged: boolean;
  readonly paths: ResolvedVerdorPaths;
  readonly resourcesPath?: string;
  readonly platform?: string;
  readonly arch?: string;
  /** 本次即将拉起的本地二进制路径（缺失时为 `null`）；仅当缺失或指向统一托管路径时才允许预同步。 */
  readonly resolvedBinaryPath: string | null;
  /** 可选覆盖探测 `verdor version` 的函数（测试用）。 */
  readonly probeBinaryVersionFn?: (binaryPath: string) => string | null;
}

/** 拨号前预同步评估结果。 */
export interface BundledSyncPreDialDecision {
  readonly shouldSync: boolean;
  readonly reason: 'none' | 'initial' | 'hard_sync';
  readonly manifest: BundledDaemonManifest | null;
  readonly archivePath: string | null;
  readonly installedVersion: string;
}

/** 构造 {@link BundledDaemonInfo} 时的附加状态详情。 */
export interface BundledDaemonInfoExtra {
  readonly error?: string;
  readonly syncStage?: BundledDaemonSyncStage;
  readonly installedVersion?: string;
  readonly activeTurnCount?: number;
  readonly runningTaskCount?: number;
}

/**
 * `[Main]` 安全读取并校验 `<resourcesPath>/bin/bundled-daemon.json` 与同目录 `verdor.gz`。
 *
 * @remarks
 * 拒绝符号链接；若元数据损坏、`sha256` 非法或平台架构与当前宿主不匹配，返回 `null` 并留给上层安全回退。
 */
export function readBundledDaemonManifest(options: {
  readonly resourcesPath?: string;
  readonly platform?: string;
  readonly arch?: string;
}): { readonly manifest: BundledDaemonManifest; readonly archivePath: string } | null {
  const resourcesPath = (options.resourcesPath ?? process.resourcesPath ?? '').trim();
  if (!resourcesPath) {
    return null;
  }

  const binDir = path.join(resourcesPath, 'bin');
  const manifestPath = path.join(binDir, 'bundled-daemon.json');
  const archivePath = path.join(binDir, 'verdor.gz');

  try {
    const manifestStat = fs.lstatSync(manifestPath);
    if (manifestStat.isSymbolicLink() || !manifestStat.isFile()) {
      return null;
    }
    const archiveStat = fs.lstatSync(archivePath);
    if (archiveStat.isSymbolicLink() || !archiveStat.isFile() || archiveStat.size <= 0) {
      return null;
    }

    const raw = fs.readFileSync(manifestPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<BundledDaemonManifest>;
    if (!parsed || typeof parsed !== 'object') {
      return null;
    }

    const version = stripLeadingV(String(parsed.version ?? ''));
    const minRequired = stripLeadingV(String(parsed.minRequiredDaemonVersion ?? '0.0.0')) || '0.0.0';
    const sha256 = String(parsed.sha256 ?? '')
      .trim()
      .toLowerCase();
    const minCoreProtocol =
      typeof parsed.minCoreProtocol === 'number' && Number.isFinite(parsed.minCoreProtocol)
        ? Math.max(1, Math.trunc(parsed.minCoreProtocol))
        : 1;

    if (!version || !SHA256_HEX_RE.test(sha256)) {
      return null;
    }

    const hostOs = normalizeHostOs(options.platform);
    const hostArch = normalizeHostArch(options.arch);
    const manifestOs = normalizeHostOs(String(parsed.os ?? ''));
    const manifestArch = normalizeHostArch(String(parsed.arch ?? ''));

    if (manifestOs !== hostOs || manifestArch !== hostArch) {
      return null;
    }

    return {
      manifest: {
        version,
        os: manifestOs,
        arch: manifestArch,
        sha256,
        minRequiredDaemonVersion: minRequired,
        minCoreProtocol,
        mandatorySync: Boolean(parsed.mandatorySync),
        builtAt: typeof parsed.builtAt === 'string' ? parsed.builtAt : '',
      },
      archivePath,
    };
  } catch {
    return null;
  }
}

/**
 * `[Main]` 启动时清扫陈旧更新暂存目录、Windows `.old-*` 备份、临时解压文件与 macOS `.verdor-bak-*` 残留。
 */
export function cleanupStaleUpdateResidue(
  paths: ResolvedVerdorPaths,
  options?: { readonly appBundlePath?: string },
): void {
  // 1. 清扫 <desktopDir>/updates/stage-* 陈旧暂存
  const updatesDir = path.join(paths.desktopDir, 'updates');
  try {
    const stat = fs.lstatSync(updatesDir);
    if (!stat.isSymbolicLink() && stat.isDirectory()) {
      for (const entry of fs.readdirSync(updatesDir)) {
        if (entry.startsWith('stage-') || entry.startsWith('.stage-')) {
          safeRmRecursive(path.join(updatesDir, entry));
        }
      }
    }
  } catch {
    // 目录不存在或无权访问时静默跳过
  }

  // 2. 清扫 <binDir> 下的 .old-* / .verdor-bootstrap-*.tmp / .verdor-bundled-*.tmp
  try {
    const binStat = fs.lstatSync(paths.binDir);
    if (!binStat.isSymbolicLink() && binStat.isDirectory()) {
      for (const entry of fs.readdirSync(paths.binDir)) {
        if (
          entry.includes('.old-') ||
          entry.startsWith('.verdor-bootstrap-') ||
          entry.startsWith('.verdor-bundled-')
        ) {
          safeRmRecursive(path.join(paths.binDir, entry));
        }
      }
    }
  } catch {
    // 忽略目录尚未创建场景
  }

  // 3. 若传入 macOS .app 路径，尽力清扫同父目录遗留的 .verdor-bak-* / .Verdor.app.verdor-stage-*
  const appPath = options?.appBundlePath?.trim();
  if (appPath) {
    try {
      const parentDir = path.dirname(appPath);
      const baseName = path.basename(appPath);
      for (const entry of fs.readdirSync(parentDir)) {
        if (
          entry.startsWith(`${baseName}.verdor-bak-`) ||
          entry.startsWith(`.${baseName}.verdor-stage-`)
        ) {
          safeRmRecursive(path.join(parentDir, entry));
        }
      }
    } catch {
      // 父目录不可读/只读时静默忽略
    }
  }
}

/**
 * `[Main]` 离线流式解压 `resources/bin/verdor.gz`，校验解压后 `sha256` 并经 {@link commitStagedDaemonBinary}
 * 原子落盘至 `paths.managedDaemonBinFile`。
 */
export async function extractBundledDaemonToManagedPath(options: {
  readonly paths: ResolvedVerdorPaths;
  readonly archivePath: string;
  readonly manifest: BundledDaemonManifest;
  readonly channel?: UpdateChannel;
  readonly commitStagedDaemonFn?: typeof commitStagedDaemonBinary;
}): Promise<InstalledManagedDaemonResult> {
  const { paths, archivePath, manifest } = options;
  const commitFn = options.commitStagedDaemonFn ?? commitStagedDaemonBinary;

  ensurePrivateDir(paths.verdorRootDir, paths.verdorRootDir);
  ensurePrivateDir(paths.binDir, paths.verdorRootDir);

  const tmpFile = path.join(
    paths.binDir,
    `.verdor-bundled-${process.pid}-${crypto.randomBytes(6).toString('hex')}.tmp`,
  );

  try {
    const hash = crypto.createHash('sha256');
    let totalBytes = 0;

    const readStream = fs.createReadStream(archivePath);
    const gunzip = zlib.createGunzip();
    const writeStream = fs.createWriteStream(tmpFile, { mode: 0o700 });

    gunzip.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_UNCOMPRESSED_DAEMON_BYTES) {
        gunzip.destroy(new Error('Bundled daemon exceeds safety size limit.'));
        return;
      }
      hash.update(chunk);
    });

    await pipeline(readStream, gunzip, writeStream);

    if (totalBytes <= 0) {
      throw new Error('Bundled daemon archive decompressed to empty file.');
    }

    const actualDigest = hash.digest();
    const expectedDigest = Buffer.from(manifest.sha256, 'hex');
    if (!crypto.timingSafeEqual(actualDigest, expectedDigest)) {
      throw new Error(
        `Bundled daemon SHA-256 mismatch: expected ${manifest.sha256}, got ${actualDigest.toString('hex')}.`,
      );
    }

    if (manifest.os !== 'windows' && process.platform !== 'win32') {
      fs.chmodSync(tmpFile, 0o755);
    }

    const staged: StagedManagedDaemonBinary = {
      tmpFile,
      paths,
      version: manifest.version,
      channel: options.channel ?? 'stable',
      os: manifest.os,
      arch: manifest.arch,
      sha256: manifest.sha256,
      sourceUrl: 'bundled://resources/bin',
      size: totalBytes,
      source: 'desktop_bundled',
    };

    return commitFn(staged);
  } catch (err) {
    safeRmRecursive(tmpFile);
    throw err;
  }
}

/**
 * `[Main]` 阶段 A（启动前）：清扫残留并处理 `S1`（托管二进制缺失或损坏为空时离线零网解压落盘）。
 *
 * @remarks
 * 严格门禁：`isPackaged !== true` 时立即返回空结果，绝不触碰任何磁盘路径。
 */
export async function syncBundledDaemonPreStart(
  options: BundledSyncPreStartOptions,
): Promise<BundledSyncPreStartResult> {
  if (!options.isPackaged) {
    return { bundled: null, manifest: null, extracted: false };
  }

  cleanupStaleUpdateResidue(options.paths, { appBundlePath: options.appBundlePath });

  const bundledEntry = readBundledDaemonManifest({
    resourcesPath: options.resourcesPath,
    platform: options.platform,
    arch: options.arch,
  });
  if (!bundledEntry) {
    return {
      bundled: null,
      manifest: null,
      extracted: false,
    };
  }

  const { manifest, archivePath } = bundledEntry;
  const targetBin = options.paths.managedDaemonBinFile;
  const needsInitialExtract = isManagedBinaryMissingOrCorrupted(targetBin);

  if (!needsInitialExtract) {
    const installedVer = resolveInstalledManagedDaemonVersion(options.paths);
    const cmp = installedVer ? compareSemver(installedVer, manifest.version) : 0;
    const initialStatus: BundledDaemonSyncStatus =
      installedVer && cmp > 0
        ? 'kept_newer_installed'
        : installedVer && cmp < 0
          ? 'optional_available'
          : 'skipped_same_version';
    return {
      bundled: toBundledDaemonInfo(manifest, initialStatus, {
        installedVersion: installedVer || undefined,
      }),
      manifest,
      extracted: false,
    };
  }

  try {
    const installedResult = await extractBundledDaemonToManagedPath({
      paths: options.paths,
      archivePath,
      manifest,
      channel: options.channel,
      commitStagedDaemonFn: options.commitStagedDaemonFn,
    });
    return {
      bundled: toBundledDaemonInfo(manifest, 'installed_initial'),
      manifest,
      extracted: true,
      installedResult,
    };
  } catch (err) {
    return {
      bundled: toBundledDaemonInfo(
        manifest,
        'error',
        err instanceof Error ? err.message : String(err),
      ),
      manifest,
      extracted: false,
    };
  }
}

/**
 * `[Main]` 快路径获取本机托管 `~/.verdor/bin/verdor(.exe)` 当前版本：
 * 优先命中 `stat`（size + mtime）匹配的 `daemon-manifest.json`，否则短超时执行 `verdor version` 正则提取。
 */
export function resolveInstalledManagedDaemonVersion(
  paths: ResolvedVerdorPaths,
  options?: { readonly probeBinaryVersionFn?: (binaryPath: string) => string | null },
): string | null {
  const targetBin = paths.managedDaemonBinFile;
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(targetBin);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size <= 0) {
      return null;
    }
  } catch {
    return null;
  }

  const manifest = readManagedDaemonManifest(paths.managedDaemonManifestFile);
  if (
    manifest?.version &&
    typeof manifest.binarySize === 'number' &&
    typeof manifest.binaryMtimeMs === 'number' &&
    manifest.binarySize === stat.size &&
    manifest.binaryMtimeMs === Math.trunc(stat.mtimeMs)
  ) {
    return stripLeadingV(manifest.version);
  }

  const probeFn = options?.probeBinaryVersionFn ?? defaultProbeBinaryVersion;
  const probed = probeFn(targetBin);
  if (probed) {
    return stripLeadingV(probed);
  }

  return manifest?.version ? stripLeadingV(manifest.version) : null;
}

/**
 * `[Main]` 拨号前快速评估：在拉起未运行的本机托管服务（`ephemeral` 或需 `autoStart` 的 `persistent`）前，
 * 判断托管二进制是否缺失/损坏（`S1`）或低于随包硬性基线（`S4`），以便直接在启动加载屏内原地离线更新，
 * 避免先拉起旧版再杀掉重启的冗余开销与工作台短时断连。
 */
export function evaluateBundledDaemonPreDial(
  options: BundledSyncPreDialOptions,
): BundledSyncPreDialDecision {
  if (!options.isPackaged) {
    return {
      shouldSync: false,
      reason: 'none',
      manifest: null,
      archivePath: null,
      installedVersion: '',
    };
  }

  const bundledEntry = readBundledDaemonManifest({
    resourcesPath: options.resourcesPath,
    platform: options.platform,
    arch: options.arch,
  });
  if (!bundledEntry) {
    return {
      shouldSync: false,
      reason: 'none',
      manifest: null,
      archivePath: null,
      installedVersion: '',
    };
  }

  const { manifest, archivePath } = bundledEntry;
  const targetBin = options.paths.managedDaemonBinFile;
  if (
    options.resolvedBinaryPath &&
    canonicalizeLocalPath(options.resolvedBinaryPath) !== canonicalizeLocalPath(targetBin)
  ) {
    // 用户通过 VERDOR_DAEMON_BIN / 自定义路径 / 外部 PATH 指定了其他二进制，严禁越权覆写托管目录
    return {
      shouldSync: false,
      reason: 'none',
      manifest,
      archivePath,
      installedVersion: '',
    };
  }

  if (isManagedBinaryMissingOrCorrupted(targetBin)) {
    return {
      shouldSync: true,
      reason: 'initial',
      manifest,
      archivePath,
      installedVersion: '',
    };
  }

  const installedVersion =
    resolveInstalledManagedDaemonVersion(options.paths, {
      probeBinaryVersionFn: options.probeBinaryVersionFn,
    }) ?? '';
  if (!installedVersion) {
    return {
      shouldSync: false,
      reason: 'none',
      manifest,
      archivePath,
      installedVersion: '',
    };
  }

  const cmp = compareSemver(installedVersion, manifest.version);
  if (cmp >= 0) {
    return {
      shouldSync: false,
      reason: 'none',
      manifest,
      archivePath,
      installedVersion,
    };
  }

  const belowMinVersion = compareSemver(installedVersion, manifest.minRequiredDaemonVersion) < 0;
  const isHardSyncRequired = Boolean(manifest.mandatorySync || belowMinVersion);
  return {
    shouldSync: isHardSyncRequired,
    reason: isHardSyncRequired ? 'hard_sync' : 'none',
    manifest,
    archivePath,
    installedVersion,
  };
}

/**
 * `[Main]` 阶段 B（握手后）：结合本机托管二进制版本与真实 `Handshake` 裁决 `S2–S5` 同步策略。
 *
 * @remarks
 * - 非打包态直接跳过返回 `action: 'none'`；
 * - 同版本必忽略（`S2`）；
 * - 已装更高版本且协议满足时严格保留绝不降级（`S3`）；
 * - 硬性更新仅在确认托管归属（`ephemeral && isManagedLocalEphemeral` 或 `persistent && installKind === 'managed_local' && updatable`）时允许自动离线覆盖（`S4`），非托管外部路径绝不越权接管；
 * - 常规非硬性旧版（`S5`）返回 `optional_available`，由用户在设置页自主决定是否一键离线更新。
 */
export function evaluateBundledDaemonPostHandshake(
  options: BundledSyncPostHandshakeOptions,
): BundledSyncDecision {
  if (!options.isPackaged) {
    return {
      bundled: null,
      manifest: null,
      installedVersion: '',
      action: 'none',
      isHardSyncRequired: false,
    };
  }

  const bundledEntry = readBundledDaemonManifest({
    resourcesPath: options.resourcesPath,
    platform: options.platform,
    arch: options.arch,
  });
  if (!bundledEntry) {
    return {
      bundled: null,
      manifest: null,
      installedVersion: '',
      action: 'none',
      isHardSyncRequired: false,
    };
  }

  const { manifest } = bundledEntry;
  const managedLocalVer = resolveInstalledManagedDaemonVersion(options.paths, {
    probeBinaryVersionFn: options.probeBinaryVersionFn,
  });

  const isLocalConnected =
    options.connectionMode === 'ephemeral' || options.connectionMode === 'persistent';
  const isManagedLocalConnected =
    (options.connectionMode === 'ephemeral' && options.isManagedLocalEphemeral === true) ||
    (options.connectionMode === 'persistent' &&
      options.handshakeInstallKind === 'managed_local' &&
      options.handshakeUpdatable === true);

  const installedVersion = stripLeadingV(
    (isLocalConnected ? options.handshakeDaemonVersion : undefined) || managedLocalVer || '',
  );

  if (!installedVersion) {
    return {
      bundled: toBundledDaemonInfo(manifest, 'optional_available'),
      manifest,
      installedVersion: '',
      action: isLocalConnected && !isManagedLocalConnected ? 'none' : 'optional',
      isHardSyncRequired: false,
    };
  }

  const cmp = compareSemver(installedVersion, manifest.version);
  const protocolVersion = options.handshakeProtocolVersion;
  const protocolTooLow = Boolean(
    isLocalConnected &&
      typeof protocolVersion === 'number' &&
      protocolVersion > 0 &&
      protocolVersion < manifest.minCoreProtocol,
  );
  const belowMinVersion = compareSemver(installedVersion, manifest.minRequiredDaemonVersion) < 0;
  const isHardSyncRequired = Boolean(
    (manifest.mandatorySync && cmp < 0) || belowMinVersion || protocolTooLow,
  );

  // S2: 同版本且满足协议要求 -> 忽略跳过
  if (cmp === 0 && !protocolTooLow) {
    return {
      bundled: toBundledDaemonInfo(manifest, 'skipped_same_version', { installedVersion }),
      manifest,
      installedVersion,
      action: 'none',
      isHardSyncRequired: false,
    };
  }

  // S3: 已装更高版本 -> 严格保留用户迭代版本，绝不降级
  if (cmp > 0) {
    if (protocolTooLow) {
      return {
        bundled: toBundledDaemonInfo(manifest, 'error', {
          installedVersion,
          error: '当前本地服务版本高于随包版本但通信协议不兼容，请手动检查或更新服务。',
        }),
        manifest,
        installedVersion,
        action: 'external_incompatible',
        isHardSyncRequired: true,
      };
    }
    return {
      bundled: toBundledDaemonInfo(manifest, 'kept_newer_installed', { installedVersion }),
      manifest,
      installedVersion,
      action: 'none',
      isHardSyncRequired: false,
    };
  }

  // S4: 硬性更新且当前版本低于随包基线
  if (isHardSyncRequired) {
    if (isLocalConnected && !isManagedLocalConnected) {
      // 外部路径/系统服务/包管理器托管：严禁越权覆写或调用 ctl restart
      return {
        bundled: toBundledDaemonInfo(manifest, 'error', {
          installedVersion,
          error: '当前本机服务由外部环境托管且版本低于最低兼容要求，请在宿主机手动升级服务。',
        }),
        manifest,
        installedVersion,
        action: 'external_incompatible',
        isHardSyncRequired: true,
      };
    }
    const action: BundledSyncDecisionAction =
      options.connectionMode === 'ephemeral'
        ? 'force_sync_ephemeral'
        : options.connectionMode === 'persistent'
          ? 'force_sync_persistent'
          : 'force_sync_offline';
    return {
      bundled: toBundledDaemonInfo(manifest, 'forced_synced', { installedVersion }),
      manifest,
      installedVersion,
      action,
      isHardSyncRequired: true,
    };
  }

  // S5: 常规非硬性旧版 -> 默认不强制覆盖，交由用户在设置页一键离线更新
  // 当连接到远端节点或非托管本机节点时，仅在托管二进制本身旧于随包基线时展示可选入口
  if (options.connectionMode === 'remote' || (isLocalConnected && !isManagedLocalConnected)) {
    const localCmp = managedLocalVer ? compareSemver(managedLocalVer, manifest.version) : 0;
    if (managedLocalVer && localCmp < 0) {
      return {
        bundled: toBundledDaemonInfo(manifest, 'optional_available', {
          installedVersion: managedLocalVer,
        }),
        manifest,
        installedVersion: managedLocalVer,
        action: 'optional',
        isHardSyncRequired: false,
      };
    }
    return {
      bundled: toBundledDaemonInfo(
        manifest,
        localCmp > 0 ? 'kept_newer_installed' : 'skipped_same_version',
        { installedVersion: managedLocalVer || installedVersion },
      ),
      manifest,
      installedVersion: managedLocalVer || installedVersion,
      action: 'none',
      isHardSyncRequired: false,
    };
  }

  return {
    bundled: toBundledDaemonInfo(manifest, 'optional_available', { installedVersion }),
    manifest,
    installedVersion,
    action: 'optional',
    isHardSyncRequired: false,
  };
}

/**
 * `[Main]` 构造符合共享契约的 {@link BundledDaemonInfo} 摘要。
 */
export function toBundledDaemonInfo(
  manifest: BundledDaemonManifest,
  syncStatus: BundledDaemonSyncStatus,
  errorOrExtra?: string | BundledDaemonInfoExtra,
): BundledDaemonInfo {
  const extra: BundledDaemonInfoExtra =
    typeof errorOrExtra === 'string' ? { error: errorOrExtra } : (errorOrExtra ?? {});
  return {
    version: manifest.version,
    minRequiredDaemonVersion: manifest.minRequiredDaemonVersion,
    minCoreProtocol: manifest.minCoreProtocol,
    mandatorySync: manifest.mandatorySync,
    syncStatus,
    ...(extra.syncStage ? { syncStage: extra.syncStage } : {}),
    ...(extra.installedVersion ? { installedVersion: extra.installedVersion } : {}),
    ...(typeof extra.activeTurnCount === 'number' ? { activeTurnCount: extra.activeTurnCount } : {}),
    ...(typeof extra.runningTaskCount === 'number' ? { runningTaskCount: extra.runningTaskCount } : {}),
    ...(extra.error ? { error: extra.error } : {}),
  };
}

// ==============================
// 私有探测与清理辅助函数
// ==============================

function isManagedBinaryMissingOrCorrupted(targetBin: string): boolean {
  try {
    const stat = fs.lstatSync(targetBin);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size <= 0) {
      return true;
    }
    return !isRegularExecutableFile(targetBin);
  } catch {
    return true;
  }
}

function defaultProbeBinaryVersion(binaryPath: string): string | null {
  try {
    const stdout = execFileSync(binaryPath, ['version'], {
      timeout: DEFAULT_VERSION_CMD_TIMEOUT_MS,
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const match = VERSION_CMD_SEMVER_RE.exec(stdout);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

function safeRmRecursive(targetPath: string): void {
  try {
    fs.rmSync(targetPath, { recursive: true, force: true });
  } catch {
    // 忽略被占用或无权清理的残留项
  }
}

function canonicalizeLocalPath(rawPath: string): string {
  const resolved = path.resolve(rawPath);
  let canonical = resolved;
  try {
    canonical = fs.realpathSync(resolved);
  } catch {
    canonical = resolved;
  }
  return process.platform === 'win32' ? canonical.toLowerCase() : canonical;
}

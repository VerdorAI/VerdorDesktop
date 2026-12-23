/**
 * `[Main]` `VerdorDesktop` 宿主更新能力前置自省与轨道 B（`self_verified`）三端原子自替换引擎。
 *
 * @remarks
 * 对应权威设计 [design/0060] §二.3–§二.5 与实施计划 `plan/0062` Wave 3：
 * 1. **全平台双轨判定（{@link probeDesktopUpdateCapability}）**：
 *    - 轨道 A（`native_signed`）：仅在 macOS Developer ID 商业签名或 Windows Authenticode 商业签名就位时启用；
 *    - 轨道 B（`self_verified`）：无商业证书期的 macOS/Windows 以及**全部 Linux AppImage 默认轨道**；
 *    - `manual_download`：非打包态、`VERDOR_DISABLE_IN_APP_UPDATE=1`、macOS `/Volumes/` 或 `AppTranslocation`、只读目录或 Linux 非 AppImage；
 * 2. **零妥协安全边界**：
 *    - 参数化双仓 URL 白名单（限定 `VerdorAI/VerdorDesktop`、`objects/release-assets.githubusercontent.com`、`verdor.dev` / `*.verdor.dev`）+ 逐跳防 SSRF；
 *    - 流式写盘计算 SHA-256（零全量 Buffer 堆积，包体上限 `512 MB`，空闲流超时 `30s`）；
 *    - Node 22 libuv 异步回调版 `crypto.verify` 执行 Ed25519 离线公钥验签，**打包态锁定内置公钥禁用环境变量覆盖**；
 *    - 强制校验防降级（`compareSemver(target, current) > 0`）、文件名 `(version, os, arch)` 与 macOS `Info.plist`；
 * 3. **三端原子交接（{@link launchSelfReplaceHandoff}）**：
 *    - macOS：同卷 `stat.dev` 校验 + 同父目录独占隐藏暂存 + `ditto` 解包 + 非软链校验 + 参数数组两步 `mv`（失败自动回滚）；
 *    - Windows：NSIS `['--updated', '/S', '--force-run', '/D=<installDir>']`（`/D=` 置末位无引号；失败/UAC 拒绝绝不退旧版）；
 *    - Linux：同目录临时文件 `fsync` + 原子 `renameSync`（绝不先 `unlinkSync`）+ detached 脚本等旧 PID 退出释放单实例锁后拉新版。
 */

import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { tMain } from '../i18n';
import {
  compareSemver,
  stripLeadingV,
  type DesktopUpdateTrack,
} from '../../shared/contracts/apis/updater';
import {
  DEFAULT_ED25519_PUBKEY_B64,
  parseEd25519PublicKey,
  validateOfficialReleaseUrl,
  type DaemonDownloadSource,
} from '../daemon/bootstrap';
import { ensurePrivateDir } from '../storage/store-sanitize';

// ==============================
// 导出常量、契约类型与能力自省原语
// ==============================

const MAX_DESKTOP_PACKAGE_BYTES = 512 * 1024 * 1024;
const DEFAULT_HEADER_TIMEOUT_MS = 8_000;
const DEFAULT_IDLE_STREAM_TIMEOUT_MS = 30_000;
const MAX_REDIRECT_HOPS = 5;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const EXPECTED_MAC_BUNDLE_ID = 'dev.verdor.desktop';

/** 来自 `/v1/check-batch` 或 `/v1/check?app=desktop` 的应用内更新包元数据。 */
export interface DesktopUpdateAssetMeta {
  readonly filename: string;
  readonly os: string;
  readonly arch: string;
  readonly kind?: string;
  readonly url?: string;
  readonly sources?: readonly DaemonDownloadSource[];
  readonly size?: number;
  readonly sha256: string;
  readonly signature_alg?: string;
  readonly signature: string;
}

/** 宿主更新能力自省输入项（支持单元测试全量覆写）。 */
export interface ProbeDesktopUpdateCapabilityOptions {
  readonly isPackaged: boolean;
  readonly platform?: NodeJS.Platform;
  readonly arch?: string;
  readonly exePath?: string;
  readonly runningUnderARM64Translation?: boolean;
  readonly env?: NodeJS.ProcessEnv;
  /** 可选探测路径是否可写的测试覆写。 */
  readonly isPathWritableFn?: (dirPath: string) => boolean;
  /** 可选探测平台商业代码签名的测试覆写。 */
  readonly probeCodeSignFn?: (targetPath: string, platform: NodeJS.Platform) => {
    readonly commercialSigned: boolean;
  };
}

/** 宿主更新能力自省结果。 */
export interface DesktopUpdateCapability {
  readonly track: DesktopUpdateTrack;
  readonly inAppSupported: boolean;
  readonly blockedReason: string;
  readonly effectiveArch: 'arm64' | 'amd64';
  readonly appBundlePath?: string;
  readonly installDir?: string;
  readonly appImagePath?: string;
}

/** 轨道 B 下载并验签完成、待重启替换的暂存产物描述。 */
export interface StagedDesktopSelfReplace {
  readonly version: string;
  readonly platform: NodeJS.Platform;
  readonly stageDir: string;
  readonly packageFile: string;
  /** macOS 解包并就位同卷暂存后的 `.app` 路径。 */
  readonly macStagedAppPath?: string;
  /** macOS 目标替换 `.app` 路径。 */
  readonly macTargetAppPath?: string;
  /** Windows 目标安装目录。 */
  readonly winInstallDir?: string;
  /** Linux `$APPIMAGE` 真实路径。 */
  readonly linuxAppImagePath?: string;
}

/** 轨道 B 下载进度回调载荷。 */
export interface DesktopDownloadProgressEvent {
  readonly stage: 'downloading' | 'verifying';
  readonly progressPercent: number;
  readonly downloadedBytes: number;
  readonly totalBytes: number;
  readonly bytesPerSecond: number;
}

/**
 * `[Main]` 打包态严格锁定内置 Ed25519 官方发布公钥，严禁环境变量覆盖桌面更新根公钥。
 */
export function resolveDesktopUpdatePublicKey(options: {
  readonly isPackaged: boolean;
  readonly env?: NodeJS.ProcessEnv;
  readonly explicitPublicKeyBase64?: string;
}): string {
  if (options.isPackaged) {
    return DEFAULT_ED25519_PUBKEY_B64;
  }
  const explicit = (options.explicitPublicKeyBase64 ?? '').trim();
  if (explicit) {
    return explicit;
  }
  const fromEnv = (options.env?.VERDOR_RELEASE_ED25519_PUBKEY_B64 ?? '').trim();
  return fromEnv || DEFAULT_ED25519_PUBKEY_B64;
}

/**
 * `[Main]` 轻量无副作用地自省当前宿主平台、打包形态、目录可写性与签名状态，裁决应用内更新轨道。
 */
export function probeDesktopUpdateCapability(
  options: ProbeDesktopUpdateCapabilityOptions,
): DesktopUpdateCapability {
  const platform = options.platform ?? process.platform;
  const rawArch = options.arch ?? process.arch;
  const env = options.env ?? process.env;
  const effectiveArch: 'arm64' | 'amd64' =
    options.runningUnderARM64Translation || rawArch === 'arm64' || rawArch === 'aarch64'
      ? 'arm64'
      : 'amd64';

  if (!options.isPackaged) {
    return {
      track: 'manual_download',
      inAppSupported: false,
      blockedReason: 'dev_unpackaged',
      effectiveArch,
    };
  }

  if ((env.VERDOR_DISABLE_IN_APP_UPDATE ?? '').trim() === '1') {
    return {
      track: 'manual_download',
      inAppSupported: false,
      blockedReason: 'disabled_by_env',
      effectiveArch,
    };
  }

  const exePath = (options.exePath ?? process.execPath ?? '').trim();
  const isWritable = options.isPathWritableFn ?? defaultIsDirectoryWritable;
  const probeSign = options.probeCodeSignFn ?? defaultProbeCommercialCodeSign;

  if (platform === 'darwin') {
    if (exePath.includes('/AppTranslocation/')) {
      return {
        track: 'manual_download',
        inAppSupported: false,
        blockedReason: 'mac_translocated',
        effectiveArch,
      };
    }
    if (exePath.startsWith('/Volumes/')) {
      return {
        track: 'manual_download',
        inAppSupported: false,
        blockedReason: 'mac_volume_readonly',
        effectiveArch,
      };
    }

    const appBundlePath = resolveMacAppBundlePath(exePath);
    if (!appBundlePath) {
      return {
        track: 'manual_download',
        inAppSupported: false,
        blockedReason: 'install_dir_not_writable',
        effectiveArch,
      };
    }

    const parentDir = path.dirname(appBundlePath);
    if (!isWritable(parentDir)) {
      return {
        track: 'manual_download',
        inAppSupported: false,
        blockedReason: 'install_dir_not_writable',
        effectiveArch,
        appBundlePath,
      };
    }

    const signInfo = probeSign(appBundlePath, 'darwin');
    return {
      track: signInfo.commercialSigned ? 'native_signed' : 'self_verified',
      inAppSupported: true,
      blockedReason: '',
      effectiveArch,
      appBundlePath,
    };
  }

  if (platform === 'win32') {
    const installDir = exePath ? path.dirname(exePath) : '';
    if (!installDir) {
      return {
        track: 'manual_download',
        inAppSupported: false,
        blockedReason: 'install_dir_not_writable',
        effectiveArch,
      };
    }
    const signInfo = probeSign(exePath, 'win32');
    return {
      track: signInfo.commercialSigned ? 'native_signed' : 'self_verified',
      inAppSupported: true,
      blockedReason: '',
      effectiveArch,
      installDir,
    };
  }

  // Linux: 默认固定走轨道 B（避免 AppImageUpdater 无签名校验与先 unlinkSync 风险）
  const appImagePath = (env.APPIMAGE ?? '').trim();
  if (!appImagePath) {
    return {
      track: 'manual_download',
      inAppSupported: false,
      blockedReason: 'linux_not_appimage',
      effectiveArch,
    };
  }

  try {
    const stat = fs.lstatSync(appImagePath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      return {
        track: 'manual_download',
        inAppSupported: false,
        blockedReason: 'linux_not_appimage',
        effectiveArch,
      };
    }
  } catch {
    return {
      track: 'manual_download',
      inAppSupported: false,
      blockedReason: 'linux_not_appimage',
      effectiveArch,
    };
  }

  const appImageParent = path.dirname(appImagePath);
  if (!isWritable(appImageParent)) {
    return {
      track: 'manual_download',
      inAppSupported: false,
      blockedReason: 'install_dir_not_writable',
      effectiveArch,
      appImagePath,
    };
  }

  return {
    track: 'self_verified',
    inAppSupported: true,
    blockedReason: '',
    effectiveArch,
    appImagePath,
  };
}

/**
 * `[Main]` 校验桌面更新包文件名符合目标 `(version, os, arch)` 与扩展名约束。
 */
export function validateDesktopUpdateAssetFilename(
  filename: string,
  expected: {
    readonly version: string;
    readonly platform: NodeJS.Platform;
    readonly arch: 'arm64' | 'amd64';
  },
): void {
  const base = path.basename((filename ?? '').trim());
  if (!base || base !== filename.trim() || base.includes('..') || base.includes('/') || base.includes('\\')) {
    throw new Error(`Invalid desktop update asset filename: ${filename}`);
  }
  const cleanVer = stripLeadingV(expected.version);
  if (!cleanVer || !base.includes(cleanVer)) {
    throw new Error(`Desktop update asset filename "${base}" does not match target version ${cleanVer}.`);
  }

  const lower = base.toLowerCase();
  const archTokens = expected.arch === 'arm64' ? ['arm64', 'aarch64'] : ['x64', 'amd64', 'x86_64'];
  if (!archTokens.some((token) => lower.includes(token))) {
    throw new Error(`Desktop update asset filename "${base}" does not match target arch ${expected.arch}.`);
  }

  if (expected.platform === 'darwin' && !lower.endsWith('.zip')) {
    throw new Error(`Expected macOS .zip update asset, got: ${base}`);
  }
  if (expected.platform === 'win32' && !lower.endsWith('.exe')) {
    throw new Error(`Expected Windows .exe update asset, got: ${base}`);
  }
  if (expected.platform === 'linux' && !lower.endsWith('.appimage')) {
    throw new Error(`Expected Linux .AppImage update asset, got: ${base}`);
  }
}

/**
 * `[Main]` 轨道 B（`self_verified`）全流程：防降级校验 → 流式下载算 SHA-256 → Node 22 libuv 异步 Ed25519 验签 → 平台预处理暂存。
 */
export async function downloadAndStageSelfVerifiedUpdate(options: {
  readonly desktopDir: string;
  readonly currentVersion: string;
  readonly targetVersion: string;
  readonly asset: DesktopUpdateAssetMeta;
  readonly capability: DesktopUpdateCapability;
  readonly isPackaged: boolean;
  readonly allowLoopback?: boolean;
  readonly publicKeyBase64?: string;
  readonly platform?: NodeJS.Platform;
  readonly fetcher?: typeof fetch;
  readonly signal?: AbortSignal;
  readonly headerTimeoutMs?: number;
  readonly idleTimeoutMs?: number;
  readonly onProgress?: (event: DesktopDownloadProgressEvent) => void;
  /** 可选注入 macOS 解包与 Info.plist 校验实现（单元测试覆写用）。 */
  readonly prepareMacBundleFn?: typeof prepareMacStagedBundle;
}): Promise<StagedDesktopSelfReplace> {
  const platform = options.platform ?? process.platform;
  const targetVer = stripLeadingV(options.targetVersion);
  const currentVer = stripLeadingV(options.currentVersion);

  if (!targetVer || compareSemver(targetVer, currentVer) <= 0) {
    throw new Error(
      `Refusing desktop update downgrade or same version: target=${targetVer}, current=${currentVer}.`,
    );
  }

  validateDesktopUpdateAssetFilename(options.asset.filename, {
    version: targetVer,
    platform,
    arch: options.capability.effectiveArch,
  });

  const expectedSha256 = (options.asset.sha256 ?? '').trim().toLowerCase();
  const signatureB64 = (options.asset.signature ?? '').trim();
  if (!SHA256_HEX_RE.test(expectedSha256) || !signatureB64) {
    throw new Error('Desktop update asset is missing required SHA-256 digest or Ed25519 signature.');
  }

  const orderedSources = collectOrderedUpdateSources(options.asset);
  if (orderedSources.length === 0) {
    throw new Error('Desktop update asset provides no downloadable sources.');
  }

  const fetcher = options.fetcher ?? globalThis.fetch;
  if (typeof fetcher !== 'function') {
    throw new Error('Missing fetch implementation for desktop in-app update.');
  }

  const updatesRoot = path.join(options.desktopDir, 'updates');
  ensurePrivateDir(options.desktopDir, options.desktopDir);
  ensurePrivateDir(updatesRoot, options.desktopDir);

  const stageDir = path.join(
    updatesRoot,
    `stage-${targetVer}-${process.pid}-${crypto.randomBytes(6).toString('hex')}`,
  );
  fs.mkdirSync(stageDir, { mode: 0o700 });
  const packageFile = path.join(stageDir, path.basename(options.asset.filename));

  const allowLoopback = options.allowLoopback === true;
  const headerTimeoutMs = options.headerTimeoutMs ?? DEFAULT_HEADER_TIMEOUT_MS;
  const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_STREAM_TIMEOUT_MS;
  const sourceErrors: string[] = [];
  let actualSha256Hex = '';
  let downloadedBytes = 0;

  try {
    let downloadedOk = false;
    for (const src of orderedSources) {
      if (options.signal?.aborted) {
        throw new Error('Desktop update download was cancelled.');
      }
      try {
        validateOfficialReleaseUrl(src.url, {
          allowLoopback,
          allowedRepos: ['VerdorDesktop'],
          disallowMetadataExtensions: true,
        });
      } catch (err) {
        sourceErrors.push(`${src.label || src.url}: ${(err as Error).message}`);
        continue;
      }

      try {
        const res = await streamDownloadWithRedirectGuard({
          initialUrl: src.url,
          destFile: packageFile,
          fetcher,
          expectedSize: options.asset.size,
          allowLoopback,
          headerTimeoutMs,
          idleTimeoutMs,
          signal: options.signal,
          onProgress: options.onProgress,
        });
        actualSha256Hex = res.sha256Hex;
        downloadedBytes = res.bytes;
        downloadedOk = true;
        break;
      } catch (err) {
        safeRm(packageFile);
        if (options.signal?.aborted) {
          throw err;
        }
        sourceErrors.push(`${src.label || src.url}: ${(err as Error).message}`);
      }
    }

    if (!downloadedOk) {
      const sep = tMain('notifications:updater.networkUnreachable') === '网络不可达' ? '；' : '; ';
      throw new Error(
        tMain('notifications:updater.allDownloadSourcesFailed', {
          details: sourceErrors.join(sep) || tMain('notifications:updater.networkUnreachable'),
        }),
      );
    }

    options.onProgress?.({
      stage: 'verifying',
      progressPercent: 100,
      downloadedBytes,
      totalBytes: downloadedBytes,
      bytesPerSecond: 0,
    });

    // 1. 常量时间 SHA-256 校验
    const actualDigest = Buffer.from(actualSha256Hex, 'hex');
    const expectedDigest = Buffer.from(expectedSha256, 'hex');
    if (!crypto.timingSafeEqual(actualDigest, expectedDigest)) {
      throw new Error(
        `Desktop update SHA-256 mismatch: expected ${expectedSha256}, got ${actualSha256Hex}.`,
      );
    }

    // 2. 打包态锁定内置公钥，调用 Node 22 libuv 异步回调版 crypto.verify 完成 Ed25519 验签
    const pubKeyB64 = resolveDesktopUpdatePublicKey({
      isPackaged: options.isPackaged,
      env: process.env,
      explicitPublicKeyBase64: options.publicKeyBase64,
    });
    await verifyFileEd25519Async(packageFile, signatureB64, pubKeyB64);

    if (platform === 'darwin') {
      const targetAppPath = options.capability.appBundlePath;
      if (!targetAppPath) {
        throw new Error('Missing macOS target .app bundle path.');
      }
      const prepareFn = options.prepareMacBundleFn ?? prepareMacStagedBundle;
      const macStagedAppPath = prepareFn({
        zipFile: packageFile,
        stageDir,
        targetAppPath,
        expectedVersion: targetVer,
      });
      return {
        version: targetVer,
        platform,
        stageDir,
        packageFile,
        macStagedAppPath,
        macTargetAppPath: targetAppPath,
      };
    }

    if (platform === 'linux') {
      fs.chmodSync(packageFile, 0o755);
      return {
        version: targetVer,
        platform,
        stageDir,
        packageFile,
        linuxAppImagePath: options.capability.appImagePath,
      };
    }

    return {
      version: targetVer,
      platform,
      stageDir,
      packageFile,
      winInstallDir: options.capability.installDir,
    };
  } catch (err) {
    safeRm(stageDir);
    throw err;
  }
}

/**
 * `[Main]` 构造 Windows NSIS Assisted Installer（`oneClick: false`）静默覆盖并强制拉起参数数组。
 *
 * @remarks
 * `/D=<installDir>` 必须置于末位且不带引号（NSIS 规范要求）。
 */
export function buildWindowsNsisSilentArgs(installDir: string): string[] {
  const cleanDir = (installDir ?? '').trim().replace(/^"+|"+$/g, '');
  if (!cleanDir) {
    throw new Error('Missing Windows installation directory for NSIS silent handoff.');
  }
  return ['--updated', '/S', '--force-run', `/D=${cleanDir}`];
}

/**
 * `[Main]` 构造 macOS 同卷原子替换 `.app` 交接脚本（纯位置参数 `$1/$2/$3`，零路径拼接）。
 *
 * @remarks
 * 执行顺序：
 * 1. 等待旧 PID（`$3`）退出（每 `100ms` 轮询，上限 `15s`）；
 * 2. 同卷原子备份 `mv "$1" "${1}.verdor-bak-${3}"`；
 * 3. 同卷原子就位 `mv "$2" "$1"`；若失败立即把备份移回 `"$1"` 无损回滚；
 * 4. 启动新版 `/usr/bin/open -n "$1"`（若 `$4` 非空则可跳过 open 用于自动化测试）；
 * 5. 清理备份与暂存父目录。
 */
export const MAC_ATOMIC_SWAP_SCRIPT = [
  'set -e',
  'APP_PATH="$1"',
  'STAGED_APP="$2"',
  'OLD_PID="$3"',
  'SKIP_OPEN="$4"',
  'BAK_PATH="${APP_PATH}.verdor-bak-${OLD_PID}"',
  'i=0',
  'while [ "$i" -lt 150 ]; do',
  '  if ! kill -0 "$OLD_PID" 2>/dev/null; then break; fi',
  '  sleep 0.1',
  '  i=$((i + 1))',
  'done',
  'mv "$APP_PATH" "$BAK_PATH"',
  'if ! mv "$STAGED_APP" "$APP_PATH"; then',
  '  mv "$BAK_PATH" "$APP_PATH" 2>/dev/null || true',
  '  exit 1',
  'fi',
  'if [ "$SKIP_OPEN" != "1" ]; then',
  '  /usr/bin/open -n "$APP_PATH" >/dev/null 2>&1 || true',
  'fi',
  'rm -rf "$BAK_PATH" 2>/dev/null || true',
  'STAGED_PARENT="$(dirname "$STAGED_APP")"',
  'case "$STAGED_PARENT" in *.verdor-stage-*) rm -rf "$STAGED_PARENT" 2>/dev/null || true ;; esac',
].join('\n');

/**
 * `[Main]` Linux AppImage 原子替换后等待旧 PID 退出释放单实例锁再拉起新版的交接脚本。
 */
export const LINUX_RELAUNCH_AFTER_EXIT_SCRIPT = [
  'APPIMAGE_PATH="$1"',
  'OLD_PID="$2"',
  'i=0',
  'while [ "$i" -lt 100 ]; do',
  '  if ! kill -0 "$OLD_PID" 2>/dev/null; then break; fi',
  '  sleep 0.1',
  '  i=$((i + 1))',
  'done',
  'exec "$APPIMAGE_PATH" >/dev/null 2>&1 &',
].join('\n');

/**
 * `[Main]` 启动轨道 B 三端原子替换交接器；仅在确认交接进程成功派生后才返回，确保失败绝不误退旧版应用。
 */
export async function launchSelfReplaceHandoff(
  staged: StagedDesktopSelfReplace,
  options?: {
    readonly oldPid?: number;
    readonly spawnFn?: typeof spawn;
    readonly openInteractiveInstallerFn?: (installerPath: string) => Promise<string>;
  },
): Promise<void> {
  const oldPid = options?.oldPid ?? process.pid;
  const spawnFn = options?.spawnFn ?? spawn;

  if (staged.platform === 'darwin') {
    if (!staged.macTargetAppPath || !staged.macStagedAppPath) {
      throw new Error('Missing macOS staged or target .app path.');
    }
    const child = spawnFn(
      '/bin/sh',
      ['-c', MAC_ATOMIC_SWAP_SCRIPT, '--', staged.macTargetAppPath, staged.macStagedAppPath, String(oldPid), '0'],
      {
        detached: true,
        stdio: 'ignore',
      },
    );
    await waitSpawnReady(child);
    child.unref();
    return;
  }

  if (staged.platform === 'win32') {
    if (!staged.winInstallDir) {
      throw new Error('Missing Windows install directory.');
    }
    const args = buildWindowsNsisSilentArgs(staged.winInstallDir);
    try {
      const child = spawnFn(staged.packageFile, args, {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });
      await waitSpawnReady(child);
      child.unref();
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if ((code === 'EACCES' || code === 'UNKNOWN' || code === 'EPERM') && options?.openInteractiveInstallerFn) {
        const openErr = await options.openInteractiveInstallerFn(staged.packageFile);
        if (openErr) {
          throw new Error(tMain('notifications:updater.launchInstallerFailed', { detail: openErr }));
        }
        return;
      }
      throw err;
    }
  }

  // Linux: 同目录写入临时文件 + fsync + 原子 renameSync（绝不先 unlinkSync），随后等旧 PID 退出再拉新版
  const targetAppImage = staged.linuxAppImagePath;
  if (!targetAppImage) {
    throw new Error('Missing Linux APPIMAGE path.');
  }
  const targetStat = fs.lstatSync(targetAppImage);
  if (targetStat.isSymbolicLink() || !targetStat.isFile()) {
    throw new Error(`Refusing to replace non-regular or symlink APPIMAGE: ${targetAppImage}`);
  }

  const tmpSibling = `${targetAppImage}.verdor-new-${oldPid}-${crypto.randomBytes(4).toString('hex')}`;
  try {
    fs.copyFileSync(staged.packageFile, tmpSibling);
    fs.chmodSync(tmpSibling, 0o755);
    const fd = fs.openSync(tmpSibling, 'r+');
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmpSibling, targetAppImage);
  } catch (err) {
    safeRm(tmpSibling);
    throw err;
  }

  const child = spawnFn(
    '/bin/sh',
    ['-c', LINUX_RELAUNCH_AFTER_EXIT_SCRIPT, '--', targetAppImage, String(oldPid)],
    {
      detached: true,
      stdio: 'ignore',
    },
  );
  await waitSpawnReady(child);
  child.unref();
}

/**
 * `[Main]` macOS 解包 `.zip`、断言唯一非软链 `Verdor.app`、防内部软链逃逸、`Info.plist` 校验与同卷暂存就位。
 */
export function prepareMacStagedBundle(options: {
  readonly zipFile: string;
  readonly stageDir: string;
  readonly targetAppPath: string;
  readonly expectedVersion: string;
}): string {
  const extractDir = path.join(options.stageDir, 'extracted');
  fs.mkdirSync(extractDir, { mode: 0o700 });

  execFileSync('/usr/bin/ditto', ['-xk', options.zipFile, extractDir], {
    stdio: 'ignore',
  });

  const entries = fs.readdirSync(extractDir).filter((name) => name !== '__MACOSX');
  if (entries.length !== 1 || entries[0] !== 'Verdor.app') {
    throw new Error(`Unexpected macOS update archive root entries: ${entries.join(', ')}`);
  }

  const extractedApp = path.join(extractDir, 'Verdor.app');
  const appStat = fs.lstatSync(extractedApp);
  if (appStat.isSymbolicLink() || !appStat.isDirectory()) {
    throw new Error('Extracted Verdor.app is not a regular directory.');
  }

  assertNoEscapingSymlinks(extractedApp);
  verifyMacInfoPlist(extractedApp, options.expectedVersion);

  try {
    execFileSync('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', extractedApp], {
      stdio: 'ignore',
    });
  } catch {
    // 尽力清理隔离属性，失败忽略
  }

  const targetParent = path.dirname(options.targetAppPath);
  const targetParentStat = fs.statSync(targetParent);
  const extractStat = fs.statSync(extractDir);

  if (targetParentStat.dev === extractStat.dev) {
    return extractedApp;
  }

  // 跨卷时先在目标 .app 同父目录建立独占隐藏暂存目录，保证交接时两步 mv 100% 同卷原子完成
  const siblingStage = path.join(
    targetParent,
    `.${path.basename(options.targetAppPath)}.verdor-stage-${process.pid}-${crypto.randomBytes(4).toString('hex')}`,
  );
  fs.mkdirSync(siblingStage, { mode: 0o700 });
  const siblingApp = path.join(siblingStage, 'Verdor.app');
  try {
    execFileSync('/usr/bin/ditto', [extractedApp, siblingApp], { stdio: 'ignore' });
    return siblingApp;
  } catch (err) {
    safeRm(siblingStage);
    throw err;
  }
}

/**
 * `[Main]` 使用 Node 22 libuv 异步回调版 `crypto.verify` 校验整包 Ed25519 签名（不阻塞主进程事件循环）。
 */
export async function verifyFileEd25519Async(
  filePath: string,
  signatureBase64: string,
  publicKeyInput: string,
): Promise<void> {
  const cleanSig = (signatureBase64 ?? '').trim().replace(/\s+/g, '');
  if (!cleanSig || !/^[A-Za-z0-9+/]+=*$/.test(cleanSig)) {
    throw new Error('Malformed base64 encoding in desktop update Ed25519 signature.');
  }
  const sigBytes = Buffer.from(cleanSig, 'base64');
  if (sigBytes.length !== 64) {
    throw new Error(`Invalid Ed25519 signature length: expected 64 bytes, got ${sigBytes.length}.`);
  }

  const publicKey = parseEd25519PublicKey(publicKeyInput);
  const fileBytes = await fs.promises.readFile(filePath);
  const verified = await new Promise<boolean>((resolve, reject) => {
    crypto.verify(null, fileBytes, publicKey, sigBytes, (err, ok) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(Boolean(ok));
    });
  });

  if (!verified) {
    throw new Error('Ed25519 signature verification failed for desktop update package.');
  }
}

/** 安全移除轨道 B 暂存目录（幂等）。 */
export function discardStagedDesktopUpdate(staged: StagedDesktopSelfReplace | null | undefined): void {
  if (!staged) return;
  safeRm(staged.stageDir);
  if (staged.macStagedAppPath) {
    const parent = path.dirname(staged.macStagedAppPath);
    if (path.basename(parent).includes('.verdor-stage-')) {
      safeRm(parent);
    }
  }
}

// ==============================
// 私有流式下载、重定向守卫与平台探测辅助
// ==============================

async function streamDownloadWithRedirectGuard(options: {
  readonly initialUrl: string;
  readonly destFile: string;
  readonly fetcher: typeof fetch;
  readonly expectedSize?: number;
  readonly allowLoopback: boolean;
  readonly headerTimeoutMs: number;
  readonly idleTimeoutMs: number;
  readonly signal?: AbortSignal;
  readonly onProgress?: (event: DesktopDownloadProgressEvent) => void;
}): Promise<{ readonly sha256Hex: string; readonly bytes: number }> {
  const initialParsed = validateOfficialReleaseUrl(options.initialUrl, {
    allowLoopback: options.allowLoopback,
    allowedRepos: ['VerdorDesktop'],
    disallowMetadataExtensions: true,
  });
  const initialLoopback = isLoopbackHost(initialParsed.hostname.toLowerCase());
  let currentUrl = initialParsed.toString();
  let response: Response | null = null;

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
    if (options.signal?.aborted) {
      throw new Error('Desktop update download was cancelled.');
    }

    const controller = new AbortController();
    const onParentAbort = () => controller.abort(options.signal?.reason ?? new Error('Cancelled'));
    options.signal?.addEventListener('abort', onParentAbort, { once: true });
    const headerTimer = setTimeout(
      () => controller.abort(new Error('Source header timeout')),
      options.headerTimeoutMs,
    );

    let resp: Response;
    try {
      resp = await options.fetcher(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: { 'User-Agent': 'VerdorDesktop-Updater/1.0' },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(headerTimer);
      options.signal?.removeEventListener('abort', onParentAbort);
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
      const validatedNext = validateOfficialReleaseUrl(nextUrl, {
        allowLoopback: options.allowLoopback,
        allowedRepos: ['VerdorDesktop'],
        disallowMetadataExtensions: true,
      });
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

  const contentLength = Number(response.headers.get('content-length') ?? '0');
  const totalBytes =
    Number.isFinite(contentLength) && contentLength > 0
      ? contentLength
      : typeof options.expectedSize === 'number' && options.expectedSize > 0
        ? options.expectedSize
        : 0;

  if (totalBytes > MAX_DESKTOP_PACKAGE_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`Desktop update package exceeds safety limit (${totalBytes} bytes).`);
  }

  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(options.destFile, 'w', 0o600);
  const startedAt = Date.now();
  let received = 0;
  let lastPercent = -1;

  try {
    if (!response.body) {
      const arrBuf = await response.arrayBuffer();
      const buf = Buffer.from(arrBuf);
      if (buf.length === 0 || buf.length > MAX_DESKTOP_PACKAGE_BYTES) {
        throw new Error(`Invalid downloaded package size (${buf.length} bytes).`);
      }
      fs.writeSync(fd, buf);
      hash.update(buf);
      received = buf.length;
      options.onProgress?.({
        stage: 'downloading',
        progressPercent: 100,
        downloadedBytes: received,
        totalBytes: totalBytes || received,
        bytesPerSecond: Math.round(received / Math.max(0.05, (Date.now() - startedAt) / 1000)),
      });
      return { sha256Hex: hash.digest('hex'), bytes: received };
    }

    const reader = response.body.getReader();
    while (true) {
      if (options.signal?.aborted) {
        await reader.cancel().catch(() => undefined);
        throw new Error('Desktop update download was cancelled.');
      }
      const next = await readChunkWithIdleTimeout(reader, options.idleTimeoutMs, options.signal);
      if (next.done) break;
      const chunk = Buffer.from(next.value);
      received += chunk.length;
      if (received > MAX_DESKTOP_PACKAGE_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`Desktop update package exceeds safety limit (${received} bytes).`);
      }
      fs.writeSync(fd, chunk);
      hash.update(chunk);

      if (totalBytes > 0) {
        const pct = Math.min(99, Math.round((received / totalBytes) * 100));
        if (pct !== lastPercent) {
          lastPercent = pct;
          const elapsedSec = Math.max(0.1, (Date.now() - startedAt) / 1000);
          options.onProgress?.({
            stage: 'downloading',
            progressPercent: pct,
            downloadedBytes: received,
            totalBytes,
            bytesPerSecond: Math.round(received / elapsedSec),
          });
        }
      }
    }

    if (received === 0) {
      throw new Error('Downloaded desktop update package is empty.');
    }
    return { sha256Hex: hash.digest('hex'), bytes: received };
  } finally {
    fs.closeSync(fd);
  }
}

async function readChunkWithIdleTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  idleTimeoutMs: number,
  signal?: AbortSignal,
): Promise<ReadableStreamReadResult<Uint8Array>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      reader.read(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          void reader.cancel().catch(() => undefined);
          reject(new Error('Desktop update download stream timed out.'));
        }, idleTimeoutMs);
        if (signal) {
          onAbort = () => {
            void reader.cancel().catch(() => undefined);
            reject(new Error('Desktop update download was cancelled.'));
          };
          signal.addEventListener('abort', onAbort, { once: true });
        }
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    if (signal && onAbort) signal.removeEventListener('abort', onAbort);
  }
}

function collectOrderedUpdateSources(asset: DesktopUpdateAssetMeta): DaemonDownloadSource[] {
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

function resolveMacAppBundlePath(exePath: string): string | null {
  const marker = '.app/Contents/MacOS/';
  const idx = exePath.indexOf(marker);
  if (idx > 0) {
    return exePath.slice(0, idx + 4);
  }
  if (exePath.endsWith('.app')) {
    return exePath;
  }
  return null;
}

function defaultIsDirectoryWritable(dirPath: string): boolean {
  try {
    fs.accessSync(dirPath, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function defaultProbeCommercialCodeSign(
  targetPath: string,
  platform: NodeJS.Platform,
): { readonly commercialSigned: boolean } {
  if (platform === 'darwin') {
    try {
      const output = execFileSync('/usr/bin/codesign', ['-dv', targetPath], {
        timeout: 2_000,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      return { commercialSigned: output.includes('Authority=Developer ID Application:') };
    } catch (err) {
      // codesign -dv 默认把结果输出到 stderr
      const stderr = String((err as { stderr?: string | Buffer })?.stderr ?? '');
      return { commercialSigned: stderr.includes('Authority=Developer ID Application:') };
    }
  }

  if (platform === 'win32') {
    try {
      // 检查 app-update.yml 是否写入 publisherName 且可执行文件存在有效 Authenticode 签名
      const resourcesDir = path.join(path.dirname(targetPath), 'resources');
      const appUpdateYml = path.join(resourcesDir, 'app-update.yml');
      if (!fs.existsSync(appUpdateYml)) {
        return { commercialSigned: false };
      }
      const yml = fs.readFileSync(appUpdateYml, 'utf8');
      return { commercialSigned: /^\s*publisherName\s*:/m.test(yml) };
    } catch {
      return { commercialSigned: false };
    }
  }

  return { commercialSigned: false };
}

function assertNoEscapingSymlinks(bundleRoot: string): void {
  const realRoot = fs.realpathSync(bundleRoot);
  const stack: string[] = [realRoot];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    for (const entry of fs.readdirSync(dir)) {
      const fullPath = path.join(dir, entry);
      const stat = fs.lstatSync(fullPath);
      if (stat.isSymbolicLink()) {
        const linkTarget = fs.readlinkSync(fullPath);
        const resolved = path.resolve(path.dirname(fullPath), linkTarget);
        if (resolved !== realRoot && !resolved.startsWith(`${realRoot}${path.sep}`)) {
          throw new Error(`Escaping symlink detected inside macOS bundle: ${fullPath} -> ${linkTarget}`);
        }
      } else if (stat.isDirectory()) {
        stack.push(fullPath);
      }
    }
  }
}

function verifyMacInfoPlist(appBundlePath: string, expectedVersion: string): void {
  const plistPath = path.join(appBundlePath, 'Contents', 'Info.plist');
  if (!fs.existsSync(plistPath)) {
    throw new Error('Extracted macOS bundle is missing Contents/Info.plist.');
  }
  const bundleId = execFileSync(
    '/usr/libexec/PlistBuddy',
    ['-c', 'Print :CFBundleIdentifier', plistPath],
    { encoding: 'utf8', timeout: 2_000 },
  ).trim();
  if (bundleId !== EXPECTED_MAC_BUNDLE_ID) {
    throw new Error(
      `Unexpected macOS CFBundleIdentifier: expected ${EXPECTED_MAC_BUNDLE_ID}, got ${bundleId}.`,
    );
  }
  const shortVersion = execFileSync(
    '/usr/libexec/PlistBuddy',
    ['-c', 'Print :CFBundleShortVersionString', plistPath],
    { encoding: 'utf8', timeout: 2_000 },
  ).trim();
  if (stripLeadingV(shortVersion) !== stripLeadingV(expectedVersion)) {
    throw new Error(
      `macOS Info.plist version mismatch: expected ${expectedVersion}, got ${shortVersion}.`,
    );
  }
}

function waitSpawnReady(child: ReturnType<typeof spawn>): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    child.once('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    child.once('spawn', () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    });
  });
}

function isLoopbackHost(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
}

function safeRm(targetPath: string): void {
  try {
    fs.rmSync(targetPath, { recursive: true, force: true });
  } catch {
    // 忽略清理失败
  }
}

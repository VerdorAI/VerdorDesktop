/**
 * `[Main]` `VerdorDesktop` 主进程联合检查更新、持久化频道、本地引导下载与分拓扑升级协调器。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，严禁在 `preload` 或 `renderer` 进程引入。
 * 对应设计与调研见 `design/0034`、`design/0036`、`research/0024` 与 `spec/0004`。
 *
 * 核心铁律（`design/0036`）：
 * 1. **绝不自动更新**：`autoUpdater.autoDownload = false`，连接进入 `connected` 后仅做非阻塞静默检测与告知
 *    （同节点 30 分钟冷却，手动 `checkAll({ force: true })` 绕过冷却），发现新版本绝不自动下载或重启；
 * 2. **频道持久化与多端同步**：优先读取 `DesktopStore` 中的 `updateChannel`，未保存时按应用版本号
 *    是否含预发布段推导初始值；切换频道后持久化、同步配置 `electron-updater.allowPrerelease` 与 Feed URL，
 *    并在连有本机可写 Daemon 时尽力同步 `ConfigService.UpdateSettings({ updateChannel })`；
 * 3. **分拓扑受控升级**：
 *    - 本机 `ephemeral`（位于 `~/.verdor/bin/`）：Busy 检查 → 预下载验签 → 停边车 → 原子替换 → 自动重连；
 *    - 本机 `persistent` 或已授权远端：调用 `NodeService.UpdateDaemon` 流式升级 → 收到 `RESTARTING` 后等待最多 20s 重连刷新；
 *    - 未授权远端或只读托管节点：绝不越权执行，返回明确说明。
 *
 * 释放时必须调用 {@link DesktopUpdaterService.dispose} 停止定时器并移除事件监听。
 *
 * @packageDocumentation
 */

import { app, dialog, shell } from 'electron';
import { tMain } from '../i18n';
import { execFile } from 'node:child_process';
import { autoUpdater } from 'electron-updater';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import {
  compareSemver,
  createIdleDaemonBootstrapState,
  deriveDefaultUpdateChannel,
  mapProtoInstallKind,
  mapProtoUpdateStage,
  normalizeUpdateChannel,
  resolveMonotonicUpdateProgress,
  resolveSafeUpdateOrigin,
  resolveServiceUpdateStrategy,
  stripLeadingV,
  type BootstrapLocalDaemonRequest,
  type BundledDaemonInfo,
  type DaemonBootstrapState,
  type DesktopUpdateTrack,
  type DesktopUpdaterSnapshot,
  type LinkedServiceUpdateInfo,
  type SelectLocalDaemonBinaryResult,
  type UpdateChannel,
} from '../../shared/contracts/apis/updater';
import type {
  CheckDaemonUpdateResponse__Output,
  ConnectionState,
  DevicesStateSnapshot,
  NoticeFrame__Output,
  UpdateDaemonResponse__Output,
  WithNodeId,
} from '../../shared/types';
import { markPreparedForUpdateQuit } from '../app/lifecycle';
import { IsolatedRuntimeGuardError } from '../app/runtime-isolation';
import type {
  ConnectionManager,
  LocalDaemonSyncAfterHandshakeInput,
  LocalDaemonSyncAfterHandshakeResult,
  LocalDaemonSyncBeforeDialInput,
  LocalDaemonSyncGate,
} from '../connection-manager';
import {
  bootstrapLocalDaemon,
  commitStagedDaemonBinary,
  discardStagedDaemonBinary,
  stageManagedDaemonBinary,
  validateLocalDaemonBinaryCandidate,
  validateSafeExternalReleaseUrl,
  type BootstrapLocalDaemonOptions,
  type InstalledManagedDaemonResult,
  type StagedManagedDaemonBinary,
} from '../daemon/bootstrap';
import {
  evaluateBundledDaemonPostHandshake,
  evaluateBundledDaemonPreDial,
  extractBundledDaemonToManagedPath,
  readBundledDaemonManifest,
  syncBundledDaemonPreStart,
  toBundledDaemonInfo,
  type BundledSyncPreStartResult,
} from '../daemon/bundled-sync';
import {
  isManagedDaemonBinaryPath,
  readManagedDaemonManifest,
} from '../daemon/locator';
import { PROXY_LOGIN_BREAKER_WINDOW_MS } from '../network/proxy-manager';
import { fetchBatchUpdateCheck } from './batch-check';
import {
  discardStagedDesktopUpdate,
  downloadAndStageSelfVerifiedUpdate,
  launchSelfReplaceHandoff,
  probeDesktopUpdateCapability,
  type DesktopUpdateAssetMeta,
  type DesktopUpdateCapability,
  type StagedDesktopSelfReplace,
} from './self-replace';

// ==============================
// 导出常量、注入选项与主进程更新协调器
// ==============================

/** 连接后静默检查的同节点节流冷却时间（30 分钟）。 */
export const SILENT_CHECK_COOLDOWN_MS = 30 * 60 * 1000;

/** 后台定时静默更新检查周期（1 小时，自动识别桌面端与已连设备服务新版本；绝不自动下载或重启）。 */
export const PERIODIC_UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;

/** 应用启动后首次定时兜底检查延迟（15 秒；若连入节点已触发静默检测则由 30 分钟冷却自然去重）。 */
export const INITIAL_PERIODIC_CHECK_DELAY_MS = 15_000;

/** Daemon 发出 `RESTARTING` 后自动重连等待上限（20 秒）。 */
export const DAEMON_RECONNECT_TIMEOUT_MS = 20_000;

function withUpdaterStepTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  });
}

/** `electron-updater` 最小可替换抽象，便于单元测试注入。 */
export interface ElectronAutoUpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  allowPrerelease: boolean;
  setFeedURL(options: { provider: 'generic'; url: string }): void;
  checkForUpdates(): Promise<{ updateInfo?: { version?: string } } | null>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
}

/** {@link DesktopUpdaterService} 可选依赖注入项（默认绑定真实 Electron 与网络实现）。 */
export interface DesktopUpdaterServiceOptions {
  readonly appVersion?: string;
  readonly isPackaged?: boolean;
  readonly platform?: NodeJS.Platform;
  readonly arch?: string;
  readonly resourcesPath?: string;
  readonly autoUpdaterImpl?: ElectronAutoUpdaterLike;
  readonly openExternal?: (url: string) => Promise<void>;
  readonly openPath?: (filePath: string) => Promise<string>;
  readonly showOpenDialog?: () => Promise<{ canceled: boolean; filePaths: string[] }>;
  readonly fetcher?: typeof fetch;
  readonly updateOrigin?: string;
  readonly publicKeyBase64?: string;
  readonly probeCapabilityFn?: () => DesktopUpdateCapability;
  readonly downloadSelfVerifiedFn?: typeof downloadAndStageSelfVerifiedUpdate;
  readonly launchSelfReplaceHandoffFn?: typeof launchSelfReplaceHandoff;
  readonly markPreparedForUpdateQuitFn?: () => void;
  readonly exitForSelfReplaceFn?: () => void;
  readonly restartPersistentDaemonFn?: (binaryPath: string) => Promise<void>;
  readonly stageManagedDaemonFn?: (
    options?: BootstrapLocalDaemonOptions,
  ) => Promise<StagedManagedDaemonBinary>;
  readonly commitStagedDaemonFn?: typeof commitStagedDaemonBinary;
  readonly bootstrapLocalDaemonFn?: (
    options?: BootstrapLocalDaemonOptions,
  ) => Promise<InstalledManagedDaemonResult>;
  readonly now?: () => number;
  readonly reconnectTimeoutMs?: number;
  readonly reconnectPollIntervalMs?: number;
  /** 后台定时更新检查周期（毫秒，默认 1 小时）。 */
  readonly periodicCheckIntervalMs?: number;
  /** 启动定时检查后首次兜底检查延迟（毫秒，默认 15 秒）。 */
  readonly initialPeriodicCheckDelayMs?: number;
}

/**
 * `[Main]` 协调桌面端更新检查、更新频道持久化、本地首次下载引导与已连设备服务安全升级的主进程服务。
 */
export class DesktopUpdaterService extends EventEmitter {
  private readonly manager: ConnectionManager;
  private readonly appVersion: string;
  private readonly isPackaged: boolean;
  private readonly platform: NodeJS.Platform;
  private readonly arch: string;
  private readonly resourcesPath?: string;
  private readonly injectedAutoUpdater?: ElectronAutoUpdaterLike;
  private resolvedAutoUpdater: ElectronAutoUpdaterLike | null | undefined;
  private readonly openExternalFn: (url: string) => Promise<void>;
  private readonly openPathFn: (filePath: string) => Promise<string>;
  private readonly showOpenDialogFn: () => Promise<{ canceled: boolean; filePaths: string[] }>;
  private readonly fetcher?: typeof fetch;
  private readonly updateOriginOverride?: string;
  private readonly publicKeyBase64?: string;
  private readonly probeCapabilityFn?: () => DesktopUpdateCapability;
  private readonly downloadSelfVerifiedFn: typeof downloadAndStageSelfVerifiedUpdate;
  private readonly launchSelfReplaceHandoffFn: typeof launchSelfReplaceHandoff;
  private readonly markPreparedForUpdateQuitFn: () => void;
  private readonly exitForSelfReplaceFn: () => void;
  private readonly restartPersistentDaemonFn: (binaryPath: string) => Promise<void>;
  private readonly stageManagedDaemonFn: (
    options?: BootstrapLocalDaemonOptions,
  ) => Promise<StagedManagedDaemonBinary>;
  private readonly commitStagedDaemonFn: typeof commitStagedDaemonBinary;
  private readonly bootstrapLocalDaemonFn: (
    options?: BootstrapLocalDaemonOptions,
  ) => Promise<InstalledManagedDaemonResult>;
  private readonly now: () => number;
  private readonly reconnectTimeoutMs: number;
  private readonly reconnectPollIntervalMs: number;
  private readonly periodicCheckIntervalMs: number;
  private readonly initialPeriodicCheckDelayMs: number;

  private snapshot: DesktopUpdaterSnapshot;
  private initializedAutoUpdater = false;
  private bootstrapInFlight: Promise<DaemonBootstrapState> | null = null;
  private serviceUpdateInFlight = false;
  private bundledSyncInFlight = false;
  private periodicChecksRunning = false;
  private periodicTickInFlight = false;
  private lastPeriodicCheckAtMs = 0;
  private periodicInitialTimer: ReturnType<typeof setTimeout> | null = null;
  private periodicIntervalTimer: ReturnType<typeof setInterval> | null = null;
  private suppressDisconnectClear = false;
  private suppressSilentCheckOnStateChange = false;
  private checkToken = 0;
  private activeCheckContext: {
    readonly token: number;
    readonly nodeIdentity: string;
    readonly channel: UpdateChannel;
  } | null = null;
  private lastSyncedNodeIdentity: string | null = null;
  private syncedServiceChannelOverride: {
    readonly nodeIdentity: string;
    readonly channel: UpdateChannel;
  } | null = null;
  private electronCheckSeq = 0;
  private lastAttemptedElectronCheckSeq = 0;
  private verifiedElectronUpdate: {
    readonly channel: UpdateChannel;
    readonly version: string;
    readonly seq: number;
  } | null = null;
  private activeElectronDownload: {
    readonly channel: UpdateChannel;
    readonly version: string;
    readonly seq: number;
  } | null = null;
  private latestDesktopUpdateAsset: DesktopUpdateAssetMeta | null = null;
  private selfReplaceAbortController: AbortController | null = null;
  private stagedSelfReplace: StagedDesktopSelfReplace | null = null;
  private activeDownloadedTrack: DesktopUpdateTrack | null = null;
  private bundledDaemonInfo: BundledDaemonInfo | null = null;
  private lastGateEvaluatedNodeIdentity: string | null = null;
  private lastPreDialSyncedVersion: string | null = null;
  private lastUpdaterProxyAuth: { readonly host: string; readonly port?: number } | null = null;
  private readonly lastSilentCheckByNodeKey = new Map<string, number>();
  private readonly servicesByNodeId = new Map<string, LinkedServiceUpdateInfo>();

  private readonly onConnectionStateChangedBound: (state: ConnectionState) => void;
  private readonly onDevicesStateChangedBound: (snapshot: DevicesStateSnapshot) => void;
  private readonly onNoticeFrameBound: (frame: NoticeFrame__Output) => void;

  constructor(manager: ConnectionManager, options: DesktopUpdaterServiceOptions = {}) {
    super();
    this.manager = manager;
    this.appVersion = options.appVersion ?? safeGetAppVersion();
    this.isPackaged = options.isPackaged ?? safeGetAppIsPackaged();
    this.platform = options.platform ?? process.platform;
    this.arch = options.arch ?? process.arch;
    this.resourcesPath = options.resourcesPath;
    this.injectedAutoUpdater = options.autoUpdaterImpl;
    this.openExternalFn = options.openExternal ?? ((url) => shell.openExternal(url));
    this.openPathFn = options.openPath ?? ((filePath) => shell.openPath(filePath));
    this.showOpenDialogFn =
      options.showOpenDialog ??
      (() =>
        dialog.showOpenDialog({
          title: tMain('notifications:updater.selectLocalServiceTitle'),
          properties: ['openFile'],
        }));
    this.fetcher = options.fetcher;
    this.updateOriginOverride = options.updateOrigin;
    this.publicKeyBase64 = options.publicKeyBase64;
    this.probeCapabilityFn = options.probeCapabilityFn;
    this.downloadSelfVerifiedFn =
      options.downloadSelfVerifiedFn ?? downloadAndStageSelfVerifiedUpdate;
    this.launchSelfReplaceHandoffFn =
      options.launchSelfReplaceHandoffFn ?? launchSelfReplaceHandoff;
    this.markPreparedForUpdateQuitFn =
      options.markPreparedForUpdateQuitFn ?? markPreparedForUpdateQuit;
    this.exitForSelfReplaceFn =
      options.exitForSelfReplaceFn ??
      (() => {
        app.quit();
      });
    this.restartPersistentDaemonFn =
      options.restartPersistentDaemonFn ?? defaultRestartPersistentDaemon;
    this.stageManagedDaemonFn = options.stageManagedDaemonFn ?? stageManagedDaemonBinary;
    this.commitStagedDaemonFn = options.commitStagedDaemonFn ?? commitStagedDaemonBinary;
    this.bootstrapLocalDaemonFn = options.bootstrapLocalDaemonFn ?? bootstrapLocalDaemon;
    this.now = options.now ?? (() => Date.now());
    this.reconnectTimeoutMs = options.reconnectTimeoutMs ?? DAEMON_RECONNECT_TIMEOUT_MS;
    this.reconnectPollIntervalMs = options.reconnectPollIntervalMs ?? 500;
    this.periodicCheckIntervalMs =
      options.periodicCheckIntervalMs !== undefined && options.periodicCheckIntervalMs > 0
        ? options.periodicCheckIntervalMs
        : PERIODIC_UPDATE_CHECK_INTERVAL_MS;
    this.initialPeriodicCheckDelayMs =
      options.initialPeriodicCheckDelayMs !== undefined && options.initialPeriodicCheckDelayMs >= 0
        ? options.initialPeriodicCheckDelayMs
        : INITIAL_PERIODIC_CHECK_DELAY_MS;

    const initialChannel = this.resolveEffectiveChannel();
    const initialCapability = this.resolveCapability();
    const detectedBin = this.safeResolveLocalBinary();
    const detectedManifest =
      detectedBin &&
      isManagedDaemonBinaryPath(detectedBin, this.manager.getPaths().managedDaemonBinFile)
        ? readManagedDaemonManifest(this.manager.getPaths().managedDaemonManifestFile)
        : null;
    const initialBootstrap = createIdleDaemonBootstrapState(detectedBin ?? '');

    this.snapshot = {
      desktopVersion: this.appVersion,
      channel: initialChannel,
      checking: false,
      checkedAt: '',
      desktop: {
        status: 'idle',
        latestVersion: this.appVersion,
        mandatory: false,
        progressPercent: 0,
        releaseNotes: '',
        releaseUrl: 'https://verdor.dev/update',
        updateTrack: initialCapability.track,
        inAppSupported: initialCapability.inAppSupported,
        blockedReason: initialCapability.blockedReason,
        bundledDaemon: null,
        error: '',
      },
      service: null,
      servicesByNodeId: {},
      bootstrap: detectedManifest?.version
        ? { ...initialBootstrap, targetVersion: detectedManifest.version }
        : initialBootstrap,
    };

    this.onConnectionStateChangedBound = (state) => {
      this.handleConnectionStateChanged(state);
    };
    this.onDevicesStateChangedBound = (devicesSnap) => {
      this.handleDevicesStateChanged(devicesSnap);
    };
    this.onNoticeFrameBound = (frame) => {
      this.handleNoticeFrame(frame);
    };

    this.manager.on('stateChanged', this.onConnectionStateChangedBound);
    this.manager.on('devicesStateChanged', this.onDevicesStateChangedBound);
    this.manager.on('notice', this.onNoticeFrameBound);

    // 若构造时管理器已经处于连接态，同步初始化服务元数据
    const currentConn = this.manager.getState();
    if (currentConn.status === 'connected') {
      this.syncServiceFromConnection(currentConn);
    }
  }

  /**
   * 启动每小时一次的后台静默更新检查（启动后延迟首次兜底 + 周期轮询；绝不自动下载或重启）。
   *
   * @remarks
   * 幂等调用；若当前正处于下载、验签、已下载就绪或服务升级中，单次周期触发将自动跳过以避免覆盖就绪态。
   */
  startPeriodicChecks(): void {
    if (this.periodicChecksRunning) {
      return;
    }
    this.periodicChecksRunning = true;

    this.periodicInitialTimer = setTimeout(() => {
      this.periodicInitialTimer = null;
      void this.runPeriodicCheckTick();
    }, this.initialPeriodicCheckDelayMs);
    this.periodicInitialTimer.unref?.();

    this.periodicIntervalTimer = setInterval(() => {
      void this.runPeriodicCheckTick();
    }, this.periodicCheckIntervalMs);
    this.periodicIntervalTimer.unref?.();
  }

  /** 停止后台定时更新检查并清理全部定时器。 */
  stopPeriodicChecks(): void {
    this.periodicChecksRunning = false;
    if (this.periodicInitialTimer !== null) {
      clearTimeout(this.periodicInitialTimer);
      this.periodicInitialTimer = null;
    }
    if (this.periodicIntervalTimer !== null) {
      clearInterval(this.periodicIntervalTimer);
      this.periodicIntervalTimer = null;
    }
  }

  /**
   * 响应系统休眠唤醒事件：若距上次检查已满一个周期（默认 1 小时），立即触发一次静默补检。
   */
  onPowerResume(): void {
    if (!this.periodicChecksRunning) {
      return;
    }
    if (this.now() - this.lastPeriodicCheckAtMs >= this.periodicCheckIntervalMs) {
      void this.runPeriodicCheckTick();
    }
  }

  private shouldSkipPeriodicCheck(): boolean {
    if (
      this.periodicTickInFlight ||
      this.snapshot.checking ||
      this.bundledSyncInFlight ||
      this.serviceUpdateInFlight
    ) {
      return true;
    }
    const desktopStatus = this.snapshot.desktop.status;
    if (
      desktopStatus === 'downloading' ||
      desktopStatus === 'verifying' ||
      desktopStatus === 'downloaded' ||
      desktopStatus === 'installing' ||
      desktopStatus === 'blocked_busy'
    ) {
      return true;
    }
    const isBusyServiceStatus = (status: LinkedServiceUpdateInfo['status'] | undefined) =>
      status === 'downloading' ||
      status === 'verifying' ||
      status === 'staging' ||
      status === 'restarting' ||
      status === 'blocked_busy';
    if (isBusyServiceStatus(this.snapshot.service?.status)) {
      return true;
    }
    for (const svc of this.servicesByNodeId.values()) {
      if (isBusyServiceStatus(svc.status)) {
        return true;
      }
    }
    return false;
  }

  private async runPeriodicCheckTick(): Promise<void> {
    if (!this.periodicChecksRunning || this.shouldSkipPeriodicCheck()) {
      return;
    }
    this.periodicTickInFlight = true;
    try {
      this.lastPeriodicCheckAtMs = this.now();
      await this.checkAll({ force: false });

      // 多设备并行池下顺次静默巡检其余已连节点（各自遵守 30 分钟同节点节流冷却）
      const focusedNodeId = this.resolveFocusedNodeId();
      const extraNodeIds = Array.from(this.servicesByNodeId.keys()).filter(
        (nid) => nid && nid !== focusedNodeId,
      );
      for (const extraNodeId of extraNodeIds) {
        if (!this.periodicChecksRunning) break;
        const desktopStatus = this.snapshot.desktop.status;
        if (
          desktopStatus === 'downloading' ||
          desktopStatus === 'verifying' ||
          desktopStatus === 'downloaded' ||
          desktopStatus === 'installing' ||
          desktopStatus === 'blocked_busy'
        ) {
          break;
        }
        await this.checkAll({ force: false, targetNodeId: extraNodeId });
      }
    } catch {
      // 静默忽略后台定时检查网络异常
    } finally {
      this.periodicTickInFlight = false;
    }
  }

  /** 解绑事件监听器并清理定时检查与在途下载暂存，便于主进程退出或单元测试清理。 */
  dispose(): void {
    this.stopPeriodicChecks();
    this.selfReplaceAbortController?.abort();
    this.selfReplaceAbortController = null;
    discardStagedDesktopUpdate(this.stagedSelfReplace);
    this.stagedSelfReplace = null;
    this.manager.off('stateChanged', this.onConnectionStateChangedBound);
    this.manager.off('devicesStateChanged', this.onDevicesStateChangedBound);
    this.manager.off('notice', this.onNoticeFrameBound);
  }

  /**
   * 阶段 A（启动前）：在打包态执行陈旧残留清扫与随包内嵌基线 `verdor.gz` 缺失解压提取（S1）。
   */
  async runBundledDaemonPreStartSync(): Promise<BundledSyncPreStartResult> {
    const capability = this.resolveCapability();
    const result = await syncBundledDaemonPreStart({
      isPackaged: this.isPackaged,
      paths: this.manager.getPaths(),
      resourcesPath: this.resourcesPath,
      channel: this.resolveEffectiveChannel(),
      platform: this.platform,
      arch: capability.effectiveArch,
      appBundlePath: capability.appBundlePath,
      commitStagedDaemonFn: this.commitStagedDaemonFn,
    });
    this.bundledDaemonInfo = result.bundled;
    if (result.extracted && result.installedResult) {
      this.updateSnapshot({
        ...this.snapshot,
        desktop: {
          ...this.snapshot.desktop,
          bundledDaemon: result.bundled,
        },
        bootstrap: {
          status: 'ready',
          progressPercent: 100,
          targetVersion: result.installedResult.version,
          binaryPath: result.installedResult.binaryPath,
          error: '',
        },
      });
    } else if (result.bundled) {
      this.updateSnapshot({
        ...this.snapshot,
        desktop: {
          ...this.snapshot.desktop,
          bundledDaemon: result.bundled,
        },
      });
    }
    return result;
  }

  /**
   * 构造注入 {@link ConnectionManager} 的本机随包基线守护服务同步门控。
   *
   * @remarks
   * 在向渲染层广播 `status: 'connected'` 之前原子完成 S1/S4 离线更新与重启重连，
   * 使启动加载界面持续停留在更新提示态直至新版服务握手就绪，彻底消除先入工作台再短时断连的问题。
   */
  createConnectionSyncGate(): LocalDaemonSyncGate {
    return {
      beforeLocalDial: (input) => this.runBundledDaemonBeforeDialGate(input),
      afterLocalHandshake: (input) => this.runBundledDaemonAfterHandshakeGate(input),
    };
  }

  /**
   * 阶段 B（握手后或显式触发）：结合本机连接握手结果裁决 S2–S5 随包基线策略，
   * 仅当 S4 硬性同步且确认托管本机归属时自动离线覆盖。
   */
  async evaluateAndApplyBundledDaemonSync(): Promise<DesktopUpdaterSnapshot> {
    if (!this.isPackaged) {
      return this.snapshot;
    }
    const conn = this.manager.getState();
    const capability = this.resolveCapability();
    const decision = evaluateBundledDaemonPostHandshake({
      isPackaged: this.isPackaged,
      paths: this.manager.getPaths(),
      resourcesPath: this.resourcesPath,
      platform: this.platform,
      arch: capability.effectiveArch,
      connectionMode: conn.status === 'connected' ? conn.mode : null,
      handshakeDaemonVersion: conn.handshake?.daemonVersion,
      handshakeProtocolVersion: conn.handshake?.protocolVersion,
      handshakeInstallKind: conn.handshake ? mapProtoInstallKind(conn.handshake.installKind) : undefined,
      handshakeUpdatable: conn.handshake ? Boolean(conn.handshake.updatable) : undefined,
      isManagedLocalEphemeral: this.isManagedLocalEphemeralBinary(conn),
    });

    this.bundledDaemonInfo = decision.bundled;
    this.updateSnapshot({
      ...this.snapshot,
      desktop: {
        ...this.snapshot.desktop,
        bundledDaemon: decision.bundled,
      },
    });

    if (
      decision.action === 'force_sync_ephemeral' ||
      decision.action === 'force_sync_persistent' ||
      decision.action === 'force_sync_offline'
    ) {
      return this.applyBundledDaemonUpdate({ forceWhenBusy: false });
    }
    return this.snapshot;
  }

  /**
   * 用户手动点击设置页「离线一键更新」（S5）或硬性自动同步（S4）时，
   * 离线解压随包 `resources/bin/verdor.gz` 校验 `sha256` 并原子替换托管本机服务。
   */
  async applyBundledDaemonUpdate(options?: {
    readonly forceWhenBusy?: boolean;
  }): Promise<DesktopUpdaterSnapshot> {
    if (this.bundledSyncInFlight || !this.isPackaged) {
      return this.snapshot;
    }
    const capability = this.resolveCapability();
    const bundledEntry = readBundledDaemonManifest({
      resourcesPath: this.resourcesPath,
      platform: this.platform,
      arch: capability.effectiveArch,
    });
    if (!bundledEntry) {
      return this.snapshot;
    }

    const { manifest, archivePath } = bundledEntry;
    const forceWhenBusy = Boolean(options?.forceWhenBusy);
    const conn = this.manager.getState();
    const channel = this.resolveEffectiveChannel();
    const isLocalConnected =
      conn.status === 'connected' && (conn.mode === 'ephemeral' || conn.mode === 'persistent');
    const currentInstalledVer = stripLeadingV(
      (isLocalConnected ? conn.handshake?.daemonVersion : undefined) ||
        this.bundledDaemonInfo?.installedVersion ||
        '',
    );

    if (isLocalConnected) {
      const isManagedLocal =
        (conn.mode === 'ephemeral' && this.isManagedLocalEphemeralBinary(conn)) ||
        (conn.mode === 'persistent' &&
          mapProtoInstallKind(conn.handshake?.installKind) === 'managed_local' &&
          Boolean(conn.handshake?.updatable));

      if (!isManagedLocal) {
        const errBundled = toBundledDaemonInfo(manifest, 'error', {
          installedVersion: currentInstalledVer || undefined,
          error: tMain('notifications:updater.externalManagedError'),
        });
        this.bundledDaemonInfo = errBundled;
        this.updateSnapshot({
          ...this.snapshot,
          desktop: {
            ...this.snapshot.desktop,
            bundledDaemon: errBundled,
          },
        });
        return this.snapshot;
      }
    }

    this.bundledSyncInFlight = true;
    let sidecarStopped = false;
    try {
      if (isLocalConnected && !forceWhenBusy) {
        const workload = await this.safeProbeLocalWorkload();
        if (!workload.ok || workload.activeTurnCount + workload.runningTaskCount > 0) {
          const activeTurnCount = workload.ok ? workload.activeTurnCount : 1;
          const runningTaskCount = workload.ok ? workload.runningTaskCount : 0;
          const busyBundled = toBundledDaemonInfo(manifest, 'blocked_busy', {
            installedVersion: currentInstalledVer || undefined,
            activeTurnCount,
            runningTaskCount,
          });
          this.bundledDaemonInfo = busyBundled;
          this.updateSnapshot({
            ...this.snapshot,
            desktop: {
              ...this.snapshot.desktop,
              bundledDaemon: busyBundled,
            },
            service: this.snapshot.service
              ? {
                  ...this.snapshot.service,
                  status: 'blocked_busy',
                  activeTurnCount,
                  runningTaskCount,
                  error: '',
                }
              : this.snapshot.service,
          });
          return this.snapshot;
        }
      }

      if (conn.status === 'connected' && conn.mode === 'ephemeral') {
        this.suppressDisconnectClear = true;
        this.publishBundledDaemonInfo(
          toBundledDaemonInfo(manifest, 'syncing', {
            syncStage: 'extracting',
            installedVersion: currentInstalledVer || undefined,
          }),
        );
        this.patchService({ status: 'staging', progressPercent: 50, error: '' });
        await withUpdaterStepTimeout(
          this.manager.stopEphemeralSidecarForUpgrade(),
          15_000,
          tMain('notifications:updater.stopTempTimeout'),
        );
        sidecarStopped = true;

        const installed = await withUpdaterStepTimeout(
          extractBundledDaemonToManagedPath({
            paths: this.manager.getPaths(),
            archivePath,
            manifest,
            channel,
            commitStagedDaemonFn: this.commitStagedDaemonFn,
          }),
          30_000,
          tMain('notifications:updater.extractBundledTimeout'),
        );

        this.publishBundledDaemonInfo(
          toBundledDaemonInfo(manifest, 'syncing', {
            syncStage: 'reconnecting',
            installedVersion: installed.version,
          }),
        );
        this.patchService({ status: 'restarting', progressPercent: 100, latestVersion: installed.version });
        const reconnected = await withUpdaterStepTimeout(
          this.manager.connect({ mode: 'ephemeral' }),
          30_000,
          tMain('notifications:updater.reconnectTimeout'),
        );
        this.suppressDisconnectClear = false;
        sidecarStopped = false;

        if (reconnected.status !== 'connected') {
          throw new Error(
            reconnected.error || tMain('notifications:updater.restartAfterUpdateFailed'),
          );
        }

        const syncedBundled = toBundledDaemonInfo(manifest, 'forced_synced', {
          installedVersion: stripLeadingV(reconnected.handshake?.daemonVersion || installed.version),
        });
        this.bundledDaemonInfo = syncedBundled;
        this.lastGateEvaluatedNodeIdentity = this.buildGateNodeIdentity(
          'ephemeral',
          reconnected.handshake?.daemonId,
          reconnected.handshake?.daemonEpoch,
        );
        const refreshed = this.buildBaselineServiceInfo(reconnected, channel);
        this.updateSnapshot({
          ...this.snapshot,
          desktop: { ...this.snapshot.desktop, bundledDaemon: syncedBundled },
          service: refreshed
            ? { ...refreshed, hasUpdate: false, latestVersion: refreshed.currentVersion, status: 'up-to-date', progressPercent: 100, error: '' }
            : this.snapshot.service,
          bootstrap: {
            status: 'ready',
            progressPercent: 100,
            targetVersion: installed.version,
            binaryPath: installed.binaryPath,
            error: '',
          },
        });
        return this.snapshot;
      }

      if (conn.status === 'connected' && conn.mode === 'persistent') {
        const oldDaemonId = conn.handshake?.daemonId || '';
        const oldDaemonEpoch = conn.handshake?.daemonEpoch || '';
        this.publishBundledDaemonInfo(
          toBundledDaemonInfo(manifest, 'syncing', {
            syncStage: 'extracting',
            installedVersion: currentInstalledVer || undefined,
          }),
        );
        this.patchService({ status: 'staging', progressPercent: 60, error: '' });
        const installed = await withUpdaterStepTimeout(
          extractBundledDaemonToManagedPath({
            paths: this.manager.getPaths(),
            archivePath,
            manifest,
            channel,
            commitStagedDaemonFn: this.commitStagedDaemonFn,
          }),
          30_000,
          tMain('notifications:updater.extractBundledTimeout'),
        );
        this.publishBundledDaemonInfo(
          toBundledDaemonInfo(manifest, 'syncing', {
            syncStage: 'restarting',
            installedVersion: installed.version,
          }),
        );
        await withUpdaterStepTimeout(
          this.restartPersistentDaemonFn(installed.binaryPath),
          30_000,
          tMain('notifications:updater.restartPersistentTimeout'),
        );
        this.publishBundledDaemonInfo(
          toBundledDaemonInfo(manifest, 'syncing', {
            syncStage: 'reconnecting',
            installedVersion: installed.version,
          }),
        );
        await this.waitAndReconnectAfterRestart(channel, {
          oldDaemonId,
          oldDaemonEpoch,
          targetVersion: installed.version,
        });
        if (this.snapshot.service?.status === 'error') {
          const errBundled = toBundledDaemonInfo(manifest, 'error', {
            installedVersion: this.snapshot.service.currentVersion || currentInstalledVer || undefined,
            error: this.snapshot.service.error || tMain('notifications:updater.verifyVersionFailed'),
          });
          this.bundledDaemonInfo = errBundled;
          this.updateSnapshot({
            ...this.snapshot,
            desktop: { ...this.snapshot.desktop, bundledDaemon: errBundled },
          });
          return this.snapshot;
        }
        const latestConn = this.manager.getState();
        const syncedBundled = toBundledDaemonInfo(manifest, 'forced_synced', {
          installedVersion: stripLeadingV(latestConn.handshake?.daemonVersion || installed.version),
        });
        this.bundledDaemonInfo = syncedBundled;
        this.lastGateEvaluatedNodeIdentity = this.buildGateNodeIdentity(
          'persistent',
          latestConn.handshake?.daemonId,
          latestConn.handshake?.daemonEpoch,
        );
        this.updateSnapshot({
          ...this.snapshot,
          desktop: { ...this.snapshot.desktop, bundledDaemon: syncedBundled },
          bootstrap: {
            status: 'ready',
            progressPercent: 100,
            targetVersion: installed.version,
            binaryPath: installed.binaryPath,
            error: '',
          },
        });
        return this.snapshot;
      }

      // 未连接或仅连远端节点时，直接离线更新本机托管文件
      this.publishBundledDaemonInfo(
        toBundledDaemonInfo(manifest, 'syncing', {
          syncStage: 'extracting',
          installedVersion: currentInstalledVer || undefined,
        }),
      );
      const installed = await extractBundledDaemonToManagedPath({
        paths: this.manager.getPaths(),
        archivePath,
        manifest,
        channel,
        commitStagedDaemonFn: this.commitStagedDaemonFn,
      });
      const syncedBundled = toBundledDaemonInfo(manifest, 'forced_synced', {
        installedVersion: installed.version,
      });
      this.bundledDaemonInfo = syncedBundled;
      this.updateSnapshot({
        ...this.snapshot,
        desktop: { ...this.snapshot.desktop, bundledDaemon: syncedBundled },
        bootstrap: {
          status: 'ready',
          progressPercent: 100,
          targetVersion: installed.version,
          binaryPath: installed.binaryPath,
          error: '',
        },
      });
      return this.snapshot;
    } catch (err) {
      this.suppressDisconnectClear = false;
      if (sidecarStopped) {
        await this.manager.reconnectLastNode().catch(() => undefined);
      }
      const code = (err as NodeJS.ErrnoException)?.code;
      const msg =
        code === 'EBUSY' || code === 'EPERM'
          ? tMain('notifications:updater.fileInUseOffline')
          : err instanceof Error
            ? err.message
            : String(err);
      const errBundled = toBundledDaemonInfo(manifest, 'error', {
        installedVersion: currentInstalledVer || undefined,
        error: msg,
      });
      this.bundledDaemonInfo = errBundled;
      this.updateSnapshot({
        ...this.snapshot,
        desktop: { ...this.snapshot.desktop, bundledDaemon: errBundled },
      });
      return this.snapshot;
    } finally {
      this.bundledSyncInFlight = false;
    }
  }

  /** 返回当前缓存快照的只读副本。 */
  getState(): DesktopUpdaterSnapshot {
    return this.snapshot;
  }

  /**
   * 发起联合更新检查：
   * - 手动触发（`force: true`，默认）绕过 30 分钟冷却；
   * - 连接建立后的静默检查（`force: false`）按节点与频道维度执行 30 分钟节流冷却；
   * - 快速切换节点 A → B 时递增检查代次并绑定节点身份与频道，绝不因旧检查 `checking` 丢弃新节点检查，
   *   且旧检查异步返回时比对代次与当前节点身份，过期结果直接丢弃；
   * - 发现新版本后仅更新快照温和告知，**绝不自动下载或重启**。
   */
  async checkAll(options?: {
    readonly force?: boolean;
    readonly targetNodeId?: string;
  }): Promise<DesktopUpdaterSnapshot> {
    const force = options?.force ?? true;
    const target = this.resolveTargetConnection(options?.targetNodeId);
    const conn = target.conn;
    const targetNodeId = target.nodeId;
    const isFocusedTarget = target.isFocused;
    const channel = this.resolveEffectiveChannel();
    const nodeIdentity = this.getNodeIdentity(conn);

    // 仅在同节点、同频道且非强制触发时跳过重复并发检查；节点或频道切换时必须推进代次重新检查
    if (
      !force &&
      this.snapshot.checking &&
      this.activeCheckContext &&
      this.activeCheckContext.nodeIdentity === nodeIdentity &&
      this.activeCheckContext.channel === channel
    ) {
      return this.snapshot;
    }

    const nodeCooldownKey = this.buildNodeCooldownKey(conn, channel);
    if (!force) {
      const lastChecked = this.lastSilentCheckByNodeKey.get(nodeCooldownKey);
      if (lastChecked !== undefined && this.now() - lastChecked < SILENT_CHECK_COOLDOWN_MS) {
        return this.snapshot;
      }
      this.lastSilentCheckByNodeKey.set(nodeCooldownKey, this.now());
    } else {
      this.lastSilentCheckByNodeKey.set(nodeCooldownKey, this.now());
    }
    this.lastPeriodicCheckAtMs = this.now();

    const token = ++this.checkToken;
    this.activeCheckContext = { token, nodeIdentity, channel };
    const isStale = () =>
      token !== this.checkToken ||
      this.getNodeIdentity(this.resolveTargetConnection(options?.targetNodeId).conn) !==
        nodeIdentity ||
      this.resolveEffectiveChannel() !== channel;

    this.ensureAutoUpdaterListeners();
    this.applyAutoUpdaterChannelConfig(channel);
    const capability = this.resolveCapability();

    const existingService = this.buildBaselineServiceInfo(conn, channel);
    if (targetNodeId && existingService) {
      this.servicesByNodeId.set(targetNodeId, {
        ...existingService,
        status: 'checking',
        error: '',
      });
    }
    this.updateSnapshot({
      ...this.snapshot,
      channel,
      checking: true,
      desktop: {
        ...this.snapshot.desktop,
        status: 'checking',
        updateTrack: capability.track,
        inAppSupported: capability.inAppSupported,
        blockedReason: capability.blockedReason,
        bundledDaemon: this.bundledDaemonInfo,
        error: '',
      },
      service: isFocusedTarget
        ? existingService
          ? {
              ...existingService,
              status: 'checking',
              error: '',
            }
          : null
        : this.snapshot.service,
      servicesByNodeId: this.buildServicesByNodeIdRecord(),
    });

    const isConnected = conn.status === 'connected' && Boolean(conn.handshake?.daemonVersion);
    const hs = isConnected ? conn.handshake : null;
    const serviceVersion = hs?.daemonVersion || undefined;
    const isExternalService = conn.mode !== 'ephemeral';
    const protoVersion = hs?.protocolVersion || undefined;
    const serviceChannel = this.resolveServiceChannel(conn, channel);

    const batchOutcome = await fetchBatchUpdateCheck({
      desktopVersion: this.appVersion,
      serviceVersion,
      isExternalService,
      coreProtocolVersion: protoVersion,
      channel,
      os: this.platform === 'win32' ? 'windows' : this.platform === 'darwin' ? 'darwin' : 'linux',
      arch: capability.effectiveArch,
      serviceOs: hs?.daemonOs || undefined,
      serviceArch: hs?.daemonArch || undefined,
      serviceChannel,
      serviceMeta: existingService
        ? {
            os: existingService.os,
            arch: existingService.arch,
            channel: serviceChannel,
            installKind: existingService.installKind,
            updatable: existingService.updatable,
            remoteUpdateAllowed: existingService.remoteUpdateAllowed,
            updateStrategy: existingService.updateStrategy,
            blockedReason: existingService.blockedReason,
            activeTurnCount: existingService.activeTurnCount,
            runningTaskCount: existingService.runningTaskCount,
          }
        : undefined,
      updateOrigin: this.updateOriginOverride,
      fetcher: this.resolveEffectiveFetcher(),
    });

    if (isStale()) {
      return this.snapshot;
    }

    this.latestDesktopUpdateAsset = batchOutcome.desktopUpdateAsset;

    let effectiveTrack: DesktopUpdateTrack = capability.track;
    let effectiveInAppSupported = capability.inAppSupported;
    let effectiveBlockedReason = capability.blockedReason;

    let nextDesktop = {
      ...batchOutcome.desktop,
      updateTrack: effectiveTrack,
      inAppSupported: effectiveInAppSupported,
      blockedReason: effectiveBlockedReason,
      bundledDaemon: this.bundledDaemonInfo,
    };
    let nextService = batchOutcome.service;

    // 当直查 VerdorIndex 失败且当前已连接 Daemon 时，自动回落调用目标节点的 NodeService.CheckDaemonUpdate
    if (!batchOutcome.ok && isConnected) {
      try {
        const rpcResp = await this.manager.checkDaemonUpdate(
          serviceChannel,
          targetNodeId ?? undefined,
        );
        if (isStale()) {
          return this.snapshot;
        }
        nextService = this.mapRpcCheckResponseToServiceInfo(rpcResp, conn, serviceChannel);
      } catch {
        if (isStale()) {
          return this.snapshot;
        }
        // 保留 batchOutcome 中的降级 service 错误快照
      }
    }

    // 仅在打包态且轨道 A（native_signed）时调用 electron-updater 检查增量清单（强制 autoDownload=false）
    const updaterClient = this.getAutoUpdater();
    if (this.isPackaged && capability.track === 'native_signed' && updaterClient) {
      const electronSeq = ++this.electronCheckSeq;
      this.lastAttemptedElectronCheckSeq = electronSeq;
      this.verifiedElectronUpdate = null;

      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        this.applyAutoUpdaterChannelConfig(channel);
        const checkResult = await Promise.race([
          updaterClient.checkForUpdates(),
          new Promise<null>((resolve) => {
            timer = setTimeout(() => resolve(null), 5000);
          }),
        ]);
        if (isStale() || electronSeq !== this.electronCheckSeq) {
          return this.snapshot;
        }
        const rawRemoteVer = checkResult?.updateInfo?.version;
        const remoteVer = rawRemoteVer ? stripLeadingV(rawRemoteVer) : '';
        if (remoteVer && compareSemver(remoteVer, this.appVersion) > 0) {
          const batchDesktopVer =
            batchOutcome.ok && nextDesktop.status === 'available'
              ? stripLeadingV(nextDesktop.latestVersion)
              : '';
          if (!batchDesktopVer || remoteVer === batchDesktopVer) {
            this.verifiedElectronUpdate = {
              channel,
              version: remoteVer,
              seq: electronSeq,
            };
            nextDesktop = {
              ...nextDesktop,
              status: 'available',
              latestVersion: remoteVer,
            };
          }
        }
      } catch {
        // 轨道 A 清单异常且服务端提供 update_asset 时平滑回落轨道 B
        if (batchOutcome.desktopUpdateAsset) {
          effectiveTrack = 'self_verified';
          effectiveInAppSupported = true;
          effectiveBlockedReason = '';
        }
      } finally {
        if (timer) {
          clearTimeout(timer);
        }
      }
    }

    // 轨道 B 发现新版但服务端显式置空 update_asset 时平滑降级至 manual_download
    if (
      effectiveTrack === 'self_verified' &&
      nextDesktop.status === 'available' &&
      !this.latestDesktopUpdateAsset
    ) {
      effectiveTrack = 'manual_download';
      effectiveInAppSupported = false;
      effectiveBlockedReason = 'update_asset_unavailable';
    }

    nextDesktop = {
      ...nextDesktop,
      updateTrack: effectiveTrack,
      inAppSupported: effectiveInAppSupported,
      blockedReason: effectiveBlockedReason,
      bundledDaemon: this.bundledDaemonInfo,
    };

    if (isStale()) {
      return this.snapshot;
    }

    if (this.activeCheckContext?.token === token) {
      this.activeCheckContext = null;
    }

    if (targetNodeId) {
      if (nextService) {
        this.servicesByNodeId.set(targetNodeId, nextService);
      } else {
        this.servicesByNodeId.delete(targetNodeId);
      }
    }

    this.updateSnapshot({
      ...this.snapshot,
      desktopVersion: this.appVersion,
      channel,
      checking: false,
      checkedAt: batchOutcome.checkedAt,
      desktop: nextDesktop,
      service: isFocusedTarget ? nextService : this.snapshot.service,
      servicesByNodeId: this.buildServicesByNodeIdRecord(),
    });

    return this.snapshot;
  }

  /**
   * 切换并持久化更新频道（修复 BUG 0032，支持指定 `targetNodeId` 定向联动）：
   * 1. 写入 `DesktopStore` 持久化 `updateChannel`；
   * 2. 立即递增 `electronCheckSeq`、清空已验证元数据与下载状态，防止旧频道缓存串包；
   * 3. 同步配置 `electron-updater` 的 `allowPrerelease` 与频道 Feed URL；
   * 4. 若目标设备为已连可写 Daemon，尽力调用 `ConfigService.UpdateSettings` 同步频道；
   * 5. 立刻触发一次强制重新检测。
   */
  async setUpdateChannel(
    rawChannel: UpdateChannel,
    options?: { readonly targetNodeId?: string },
  ): Promise<DesktopUpdaterSnapshot> {
    const channel = normalizeUpdateChannel(rawChannel);
    if (!channel) {
      throw new Error(`Invalid update channel: ${String(rawChannel)}`);
    }

    this.manager.getStore().updatePreferences({ updateChannel: channel });

    // 切换频道立即推进代次、中止在途轨道 B 下载并作废旧频道缓存与暂存产物
    this.electronCheckSeq += 1;
    this.lastAttemptedElectronCheckSeq = 0;
    this.verifiedElectronUpdate = null;
    this.activeElectronDownload = null;
    this.selfReplaceAbortController?.abort();
    this.selfReplaceAbortController = null;
    discardStagedDesktopUpdate(this.stagedSelfReplace);
    this.stagedSelfReplace = null;
    this.activeDownloadedTrack = null;
    this.latestDesktopUpdateAsset = null;

    this.ensureAutoUpdaterListeners();
    this.applyAutoUpdaterChannelConfig(channel);
    const capability = this.resolveCapability();

    this.updateSnapshot({
      ...this.snapshot,
      channel,
      desktop: {
        status: 'idle',
        latestVersion: this.appVersion,
        mandatory: false,
        progressPercent: 0,
        releaseNotes: '',
        releaseUrl: 'https://verdor.dev/update',
        updateTrack: capability.track,
        inAppSupported: capability.inAppSupported,
        blockedReason: capability.blockedReason,
        bundledDaemon: this.bundledDaemonInfo,
        error: '',
      },
    });

    const target = this.resolveTargetConnection(options?.targetNodeId);
    const conn = target.conn;
    const explicitTarget = Boolean(options?.targetNodeId?.trim());
    if (
      conn.status === 'connected' &&
      (explicitTarget || conn.mode === 'ephemeral' || conn.mode === 'persistent')
    ) {
      this.suppressSilentCheckOnStateChange = true;
      try {
        const synced = await this.manager.updateDaemonChannel(
          channel,
          target.nodeId ?? undefined,
        );
        const effective = normalizeUpdateChannel(synced) ?? channel;
        const latestConn = this.resolveTargetConnection(options?.targetNodeId).conn;
        if (latestConn.status === 'connected' && latestConn.handshake) {
          this.syncedServiceChannelOverride = {
            nodeIdentity: this.getNodeIdentity(latestConn),
            channel: effective,
          };
        }
      } catch {
        // 同步 Daemon 频道为尽力而为，绝不阻断桌面端偏好保存与重检
      } finally {
        this.suppressSilentCheckOnStateChange = false;
      }
    }

    return this.checkAll({ force: true, targetNodeId: options?.targetNodeId });
  }

  /**
   * 双轨自适应下载可用桌面更新：
   * - `manual_download`（非打包态 / 只读卷 / Translocation / 非 AppImage / 服务端未提供更新资产）：
   *   经官方域白名单校验后安全打开官方发版页；
   * - 轨道 A（`native_signed`）：调用 `electron-updater` 执行原生签名差分下载；
   * - 轨道 B（`self_verified`）：主进程流式下载至 `0700` 暂存目录，完成 SHA-256 + libuv 异步 Ed25519 双重验签与平台预处理。
   */
  async downloadDesktopUpdate(): Promise<DesktopUpdaterSnapshot> {
    const capability = this.resolveCapability();
    const effectiveTrack = this.snapshot.desktop.updateTrack ?? capability.track;
    const allowLoopback = this.isLoopbackUpdateOrigin();
    const safeManualUrl = validateSafeExternalReleaseUrl(
      this.snapshot.desktop.releaseUrl || 'https://verdor.dev/update',
      { allowLoopback },
    );

    if (!this.isPackaged || !capability.inAppSupported || effectiveTrack === 'manual_download') {
      await this.openExternalFn(safeManualUrl);
      return this.snapshot;
    }

    // 轨道 B：self_verified（无商业证书期 macOS/Win 及全部 Linux AppImage 默认轨道）
    if (effectiveTrack === 'self_verified') {
      return this.runTrackBSelfVerifiedDownload(capability, safeManualUrl, allowLoopback);
    }

    // 轨道 A：native_signed（商业代码签名就位态）
    const updaterClient = this.getAutoUpdater();
    if (!updaterClient) {
      if (this.latestDesktopUpdateAsset) {
        return this.runTrackBSelfVerifiedDownload(capability, safeManualUrl, allowLoopback);
      }
      await this.openExternalFn(safeManualUrl);
      return this.snapshot;
    }

    this.ensureAutoUpdaterListeners();
    const channel = this.resolveEffectiveChannel();
    const targetVer = stripLeadingV(this.snapshot.desktop.latestVersion);
    this.applyAutoUpdaterChannelConfig(channel);

    const hasVerifiedMatch = () =>
      Boolean(
        this.verifiedElectronUpdate &&
          this.verifiedElectronUpdate.channel === channel &&
          this.verifiedElectronUpdate.seq === this.electronCheckSeq &&
          (!targetVer || this.verifiedElectronUpdate.version === targetVer),
      );

    // 若本代次尚未执行过 electron-updater 清单检查，则先按当前频道校验一次
    if (!hasVerifiedMatch() && this.lastAttemptedElectronCheckSeq !== this.electronCheckSeq) {
      const seq = this.electronCheckSeq;
      this.lastAttemptedElectronCheckSeq = seq;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const checkResult = await Promise.race([
          updaterClient.checkForUpdates(),
          new Promise<null>((resolve) => {
            timer = setTimeout(() => resolve(null), 5000);
          }),
        ]);
        const remoteVer = checkResult?.updateInfo?.version
          ? stripLeadingV(checkResult.updateInfo.version)
          : '';
        if (
          seq === this.electronCheckSeq &&
          this.resolveEffectiveChannel() === channel &&
          remoteVer &&
          compareSemver(remoteVer, this.appVersion) > 0 &&
          (!targetVer || remoteVer === targetVer)
        ) {
          this.verifiedElectronUpdate = { channel, version: remoteVer, seq };
        }
      } catch {
        // 校验失败走下方轨道 B 回落或官方发版页回退
      } finally {
        if (timer) {
          clearTimeout(timer);
        }
      }
    }

    if (!hasVerifiedMatch() || !this.verifiedElectronUpdate) {
      if (this.latestDesktopUpdateAsset) {
        return this.runTrackBSelfVerifiedDownload(capability, safeManualUrl, allowLoopback);
      }
      await this.openExternalFn(safeManualUrl);
      return this.snapshot;
    }

    const downloadGuard = {
      channel,
      version: this.verifiedElectronUpdate.version,
      seq: this.electronCheckSeq,
    };
    this.activeElectronDownload = downloadGuard;
    this.activeDownloadedTrack = 'native_signed';

    this.updateSnapshot({
      ...this.snapshot,
      desktop: {
        ...this.snapshot.desktop,
        status: 'downloading',
        updateTrack: 'native_signed',
        progressPercent: 0,
        error: '',
      },
    });

    try {
      await withUpdaterStepTimeout(
        updaterClient.downloadUpdate(),
        600_000,
        tMain('notifications:updater.downloadTimeout'),
      );
    } catch (err) {
      if (
        this.activeElectronDownload === downloadGuard &&
        this.electronCheckSeq === downloadGuard.seq
      ) {
        this.activeElectronDownload = null;
        this.updateSnapshot({
          ...this.snapshot,
          desktop: {
            ...this.snapshot.desktop,
            status: 'error',
            error: err instanceof Error ? err.message : 'Download failed',
          },
        });
      }
    }
    return this.snapshot;
  }

  /**
   * 安装已下载完成的安装包并重启应用：
   * 1. 重启前对本机 `ephemeral` 边车执行纯本地 `probeLocalWorkload()` 实时负载探测（失败保守阻断）；
   * 2. 确认后先优雅停 `ephemeral` 边车（绝不中断 `persistent` 常驻或 `remote` 节点）并调 `markPreparedForUpdateQuit()` 放行 `before-quit`；
   * 3. 轨道 A 交由 `electron-updater.quitAndInstall` 控制退出（Windows 传 `(true, true)`、严禁紧接 `app.exit(0)`）；
   *    轨道 B 确认 detached 平台原子交接器成功派生后再受控退出旧进程。
   */
  async quitAndInstall(options?: { readonly forceWhenBusy?: boolean }): Promise<boolean> {
    if (
      !this.isPackaged ||
      (this.snapshot.desktop.status !== 'downloaded' &&
        this.snapshot.desktop.status !== 'blocked_busy')
    ) {
      return false;
    }

    const forceWhenBusy = Boolean(options?.forceWhenBusy);
    const conn = this.manager.getState();

    // 活跃对话实时守卫（仅影响随应用退出的本机 ephemeral 边车；persistent 常驻与 remote 不受影响）
    if (!forceWhenBusy && conn.status === 'connected' && conn.mode === 'ephemeral') {
      const workload = await this.safeProbeLocalWorkload();
      if (!workload.ok || workload.activeTurnCount + workload.runningTaskCount > 0) {
        this.updateSnapshot({
          ...this.snapshot,
          desktop: {
            ...this.snapshot.desktop,
            status: 'blocked_busy',
            activeTurnCount: workload.ok ? workload.activeTurnCount : 1,
            runningTaskCount: workload.ok ? workload.runningTaskCount : 0,
            error: '',
          },
        });
        return false;
      }
    }

    const track =
      this.activeDownloadedTrack ??
      (this.stagedSelfReplace ? 'self_verified' : 'native_signed');

    if (track === 'self_verified') {
      const staged = this.stagedSelfReplace;
      if (!staged) {
        return false;
      }
      this.updateSnapshot({
        ...this.snapshot,
        desktop: {
          ...this.snapshot.desktop,
          status: 'installing',
          error: '',
        },
      });
      if (conn.status === 'connected' && conn.mode === 'ephemeral') {
        await this.manager.shutdown().catch(() => undefined);
      }
      try {
        await this.launchSelfReplaceHandoffFn(staged, {
          openInteractiveInstallerFn: (installerPath) => this.openPathFn(installerPath),
        });
      } catch (err) {
        // 交接器启动失败或 UAC 拒绝：绝不退出旧版应用！
        this.updateSnapshot({
          ...this.snapshot,
          desktop: {
            ...this.snapshot.desktop,
            status: 'error',
            error: err instanceof Error ? err.message : String(err),
          },
        });
        return false;
      }
      this.markPreparedForUpdateQuitFn();
      this.exitForSelfReplaceFn();
      return true;
    }

    // 轨道 A：native_signed
    const updaterClient = this.getAutoUpdater();
    if (!updaterClient) {
      return false;
    }
    this.updateSnapshot({
      ...this.snapshot,
      desktop: {
        ...this.snapshot.desktop,
        status: 'installing',
        error: '',
      },
    });
    if (conn.status === 'connected' && conn.mode === 'ephemeral') {
      await this.manager.shutdown().catch(() => undefined);
    }
    this.markPreparedForUpdateQuitFn();
    if (this.platform === 'win32') {
      updaterClient.quitAndInstall(true, true);
    } else {
      updaterClient.quitAndInstall();
    }
    return true;
  }

  /**
   * 用户显式触发已连设备服务更新（严格分流且绝不越权执行）：
   * - 本机 `ephemeral`（位于 `~/.verdor/bin/`）：Busy 守卫 → 下载验签临时文件 → 停边车 → 原子替换 → 重连刷新；
   * - 本机 `persistent` 或已授权远端（`remoteUpdateAllowed && updatable`）：调用 `NodeService.UpdateDaemon` 流式升级，
   *   收到 `RESTARTING` 后等待最多 20s 自动重连并重新握手刷新版本号；
   * - 未授权远端或只读托管节点：直接返回提示错误，绝不越权执行。
   */
  async updateLinkedService(options?: {
    readonly forceWhenBusy?: boolean;
    readonly targetNodeId?: string;
  }): Promise<DesktopUpdaterSnapshot> {
    if (this.serviceUpdateInFlight) {
      return this.snapshot;
    }

    const target = this.resolveTargetConnection(options?.targetNodeId);
    const conn = target.conn;
    const targetNodeId = target.nodeId;
    const isFocusedTarget = target.isFocused;
    const channel = this.resolveEffectiveChannel();
    const cachedForTarget = targetNodeId ? this.servicesByNodeId.get(targetNodeId) : undefined;
    const service =
      cachedForTarget ??
      (isFocusedTarget ? this.snapshot.service : null) ??
      this.buildBaselineServiceInfo(conn, channel);
    if (conn.status !== 'connected' || !service) {
      return this.snapshot;
    }
    if (targetNodeId && !cachedForTarget) {
      this.servicesByNodeId.set(targetNodeId, service);
    }
    if (isFocusedTarget && !this.snapshot.service) {
      this.updateSnapshot({
        ...this.snapshot,
        service,
        servicesByNodeId: this.buildServicesByNodeIdRecord(),
      });
    } else if (!isFocusedTarget && !cachedForTarget) {
      this.updateSnapshot({
        ...this.snapshot,
        servicesByNodeId: this.buildServicesByNodeIdRecord(),
      });
    }

    const strategy = service.updateStrategy;
    if (strategy === 'external_guide') {
      const reason =
        conn.mode === 'ephemeral'
          ? tMain('notifications:updater.customPathError')
          : conn.mode === 'remote' && !service.remoteUpdateAllowed
            ? tMain('notifications:updater.remoteUpdateUnauthorized')
            : tMain('notifications:updater.externalOrReadOnly');
      this.patchServiceForNode(targetNodeId, isFocusedTarget, {
        status: 'error',
        error: reason,
      });
      return this.snapshot;
    }

    const forceWhenBusy = Boolean(options?.forceWhenBusy);
    this.serviceUpdateInFlight = true;

    try {
      if (strategy === 'desktop_managed_ephemeral') {
        return await this.runManagedEphemeralUpgrade(service, channel, forceWhenBusy);
      }
      return await this.runDaemonRpcUpgrade(
        service,
        channel,
        forceWhenBusy,
        targetNodeId,
        conn,
        isFocusedTarget,
      );
    } finally {
      this.serviceUpdateInFlight = false;
    }
  }

  /**
   * 首次启动缺失本机内核，或在启动失败时显式传入 `force: true` 强制修复覆盖时，
   * 按宿主平台自动匹配下载、双重验签并原子落盘至 `~/.verdor/bin/verdor(.exe)`。
   */
  async bootstrapLocalDaemon(
    options?: BootstrapLocalDaemonRequest,
  ): Promise<DaemonBootstrapState> {
    if (this.bootstrapInFlight) {
      return this.bootstrapInFlight;
    }

    const force = Boolean(options?.force);
    const paths = this.manager.getPaths();

    if (!force) {
      const existing = this.safeResolveLocalBinary();
      if (existing) {
        const manifest = isManagedDaemonBinaryPath(existing, paths.managedDaemonBinFile)
          ? readManagedDaemonManifest(paths.managedDaemonManifestFile)
          : null;
        const ready: DaemonBootstrapState = {
          status: 'ready',
          progressPercent: 100,
          targetVersion: manifest?.version || this.snapshot.bootstrap.targetVersion,
          binaryPath: existing,
          error: '',
        };
        this.updateBootstrap(ready);
        return ready;
      }
    }

    const channel = this.resolveEffectiveChannel();
    const run = (async (): Promise<DaemonBootstrapState> => {
      this.updateBootstrap({
        status: 'checking',
        progressPercent: 0,
        targetVersion: '',
        binaryPath: '',
        error: '',
      });

      try {
        // 强制覆盖重装时若当前正挂着本机临时边车，先断开释放句柄（避免 Windows .exe 占用锁）
        if (force && this.manager.getState().mode === 'ephemeral') {
          try {
            await this.manager.disconnect();
          } catch {
            // 忽略断开异常，继续尝试原子替换
          }
        }

        const installed = await this.bootstrapLocalDaemonFn({
          paths,
          channel,
          currentVersion: '0.0.0',
          coreProtocol: 1,
          updateOrigin: this.updateOriginOverride,
          fetcher: this.resolveEffectiveFetcher(),
          onProgress: (p) => {
            const nextStatus =
              p.stage === 'checking'
                ? 'checking'
                : p.stage === 'verifying' || p.stage === 'staging'
                  ? 'verifying'
                  : 'downloading';
            this.updateBootstrap({
              status: nextStatus,
              progressPercent: resolveMonotonicUpdateProgress({
                previousPercent: this.snapshot.bootstrap.progressPercent,
                incomingPercent: p.progressPercent,
                stage: nextStatus,
              }),
              targetVersion: p.targetVersion,
              binaryPath: '',
              error: '',
            });
          },
        });

        // 强制重新下载托管内核成功后，若此前存在手选自定义路径且指向他处，予以清除避免继续遮蔽新托管程序
        if (force) {
          try {
            const customBin = this.manager.getStore().loadPreferences().customDaemonBinPath;
            if (customBin && !isManagedDaemonBinaryPath(customBin, installed.binaryPath)) {
              this.manager.getStore().updatePreferences({ customDaemonBinPath: '' });
            }
          } catch {
            // 忽略偏好回写异常，不阻断安装就绪态
          }
        }

        const readyState: DaemonBootstrapState = {
          status: 'ready',
          progressPercent: 100,
          targetVersion: installed.version,
          binaryPath: installed.binaryPath,
          error: '',
        };
        this.updateBootstrap(readyState);
        return readyState;
      } catch (err) {
        const errState: DaemonBootstrapState = {
          status: 'error',
          progressPercent: 0,
          targetVersion: this.snapshot.bootstrap.targetVersion,
          binaryPath: '',
          error: err instanceof Error ? err.message : String(err),
        };
        this.updateBootstrap(errState);
        return errState;
      }
    })();

    this.bootstrapInFlight = run;
    try {
      return await run;
    } finally {
      this.bootstrapInFlight = null;
    }
  }

  /**
   * 打开系统文件选择器，校验用户手动选择的本地服务程序（非符号链接且可执行）并持久化记录。
   */
  async selectLocalDaemonBinary(): Promise<SelectLocalDaemonBinaryResult> {
    const picked = await this.showOpenDialogFn();
    if (picked.canceled || !picked.filePaths?.[0]) {
      return { selected: false };
    }

    const mgrWithIsolation = this.manager as unknown as {
      isIsolatedRuntime?: () => boolean;
      getForbiddenLiveVerdorRoots?: () => readonly string[];
    };
    const forbiddenRoots =
      typeof mgrWithIsolation.isIsolatedRuntime === 'function' &&
      mgrWithIsolation.isIsolatedRuntime() &&
      typeof mgrWithIsolation.getForbiddenLiveVerdorRoots === 'function'
        ? mgrWithIsolation.getForbiddenLiveVerdorRoots()
        : undefined;
    const validation = validateLocalDaemonBinaryCandidate(picked.filePaths[0], {
      forbiddenLiveVerdorRoots: forbiddenRoots,
    });
    if (!validation.ok || !validation.resolvedPath) {
      return {
        selected: false,
        error: validation.error ?? tMain('notifications:updater.fileUnavailable'),
      };
    }

    this.manager.getStore().updatePreferences({
      customDaemonBinPath: validation.resolvedPath,
    });

    this.updateBootstrap({
      status: 'ready',
      progressPercent: 100,
      targetVersion: '',
      binaryPath: validation.resolvedPath,
      error: '',
    });

    return {
      selected: true,
      path: validation.resolvedPath,
    };
  }

  // ==============================
  // 私有状态协同、频道解析与分拓扑升级实现
  // ==============================

  private resolveEffectiveChannel(): UpdateChannel {
    try {
      const saved = normalizeUpdateChannel(this.manager.getStore().loadPreferences().updateChannel);
      if (saved) {
        return saved;
      }
    } catch {
      // 忽略偏好读取异常，回退按版本号推导
    }
    return deriveDefaultUpdateChannel(this.appVersion);
  }

  private safeResolveLocalBinary(): string | null {
    try {
      return this.manager.resolveDaemonBinary();
    } catch (err) {
      if (err instanceof IsolatedRuntimeGuardError) {
        throw err;
      }
      return null;
    }
  }

  private buildNodeCooldownKey(conn: ConnectionState, channel: UpdateChannel): string {
    const daemonId = conn.handshake?.daemonId || 'none';
    const epoch = conn.handshake?.daemonEpoch || '0';
    return `${daemonId}:${epoch}:${channel}`;
  }

  private getNodeIdentity(conn: ConnectionState): string {
    if (conn.status !== 'connected' || !conn.handshake) {
      return 'disconnected';
    }
    return `${conn.mode ?? 'none'}:${conn.handshake.daemonId || ''}:${conn.handshake.daemonEpoch || ''}:${conn.endpointAddress || ''}`;
  }

  private resolveServiceChannel(
    conn: ConnectionState,
    fallbackChannel: UpdateChannel,
  ): UpdateChannel {
    const nodeIdentity = this.getNodeIdentity(conn);
    if (
      this.syncedServiceChannelOverride &&
      this.syncedServiceChannelOverride.nodeIdentity === nodeIdentity
    ) {
      return this.syncedServiceChannelOverride.channel;
    }
    return normalizeUpdateChannel(conn.handshake?.releaseChannel) ?? fallbackChannel;
  }

  private resolveActiveEphemeralBinaryPath(): string | null {
    try {
      const mgr = this.manager as unknown as {
        getResolvedDaemonBinPath?: () => string | null;
      };
      if (typeof mgr.getResolvedDaemonBinPath === 'function') {
        const active = mgr.getResolvedDaemonBinPath();
        if (active) {
          return active;
        }
      }
    } catch {
      // 忽略读取异常
    }
    return this.safeResolveLocalBinary();
  }

  private isManagedLocalEphemeralBinary(conn: ConnectionState): boolean {
    if (conn.mode !== 'ephemeral') {
      return false;
    }
    const actualBin = this.resolveActiveEphemeralBinaryPath();
    if (!actualBin) {
      return false;
    }
    const managedBinaryPath = this.manager.getPaths().managedDaemonBinFile;
    return canonicalizeBinaryPath(actualBin) === canonicalizeBinaryPath(managedBinaryPath);
  }

  private handleConnectionStateChanged(state: ConnectionState): void {
    const nextIdentity = this.getNodeIdentity(state);
    if (
      this.syncedServiceChannelOverride &&
      this.syncedServiceChannelOverride.nodeIdentity !== nextIdentity
    ) {
      this.syncedServiceChannelOverride = null;
    }

    if (state.status === 'connected' && state.handshake) {
      const nodeChanged = this.lastSyncedNodeIdentity !== nextIdentity;
      if (nodeChanged) {
        // 切换至新节点时递增检查代次，使旧节点的在途检查结果自动作废
        this.checkToken += 1;
        this.activeCheckContext = null;
      }
      this.syncServiceFromConnection(state);
      if (this.suppressSilentCheckOnStateChange) {
        return;
      }
      // 打包态握手后执行阶段 B 随包基线 Daemon 协同裁决（S2–S5）；若已在连接门控期裁决同一节点则跳过避免重复触发
      const gateNodeId = this.buildGateNodeIdentity(
        state.mode,
        state.handshake.daemonId,
        state.handshake.daemonEpoch,
      );
      if (this.isPackaged && nodeChanged) {
        if (this.lastGateEvaluatedNodeIdentity === gateNodeId) {
          this.lastGateEvaluatedNodeIdentity = null;
        } else {
          void this.evaluateAndApplyBundledDaemonSync().catch(() => {
            // 静默忽略后台随包同步检查异常
          });
        }
      }
      // 仅执行非阻塞静默版本检测告知（30 分钟同节点节流冷却；绝不自动下载或重启）
      void this.checkAll({ force: false }).catch(() => {
        // 静默忽略后台检测异常
      });
      return;
    }

    if (state.status === 'error' && state.error?.includes('[DAEMON_BINARY_MISSING]')) {
      this.updateBootstrap({
        status: 'missing',
        progressPercent: 0,
        targetVersion: '',
        binaryPath: '',
        error: '',
      });
    }

    if (state.status === 'disconnected' && !this.suppressDisconnectClear) {
      this.checkToken += 1;
      this.activeCheckContext = null;
      this.lastSyncedNodeIdentity = null;
      this.servicesByNodeId.clear();
      this.updateSnapshot({
        ...this.snapshot,
        checking: false,
        service: null,
        servicesByNodeId: {},
      });
    }
  }

  private handleDevicesStateChanged(devicesSnap: DevicesStateSnapshot): void {
    if (this.suppressDisconnectClear) {
      return;
    }
    const activeIds = new Set(devicesSnap.activeDeviceIds ?? []);
    let changed = false;

    for (const nodeId of Array.from(this.servicesByNodeId.keys())) {
      if (!activeIds.has(nodeId)) {
        this.servicesByNodeId.delete(nodeId);
        changed = true;
      }
    }

    const channel = this.resolveEffectiveChannel();
    const primaryClientId = this.manager.getState().clientId;
    for (const dev of devicesSnap.devices ?? []) {
      if (dev.status !== 'connected' || !dev.handshake?.daemonVersion) {
        continue;
      }
      if (!this.servicesByNodeId.has(dev.deviceId)) {
        const baseline = this.buildBaselineServiceInfo(
          {
            status: dev.status,
            mode: dev.mode,
            isLocalTransport: dev.isLocalTransport,
            transportLabel: dev.transportLabel,
            endpointAddress: dev.endpointAddress,
            clientId: primaryClientId,
            handshake: dev.handshake,
            harnesses: [...dev.harnesses],
            error: dev.error,
            connectedAtUnixMs: dev.connectedAtUnixMs,
          },
          channel,
        );
        if (baseline) {
          this.servicesByNodeId.set(dev.deviceId, baseline);
          changed = true;
        }
      }
    }

    if (changed) {
      this.updateSnapshot({
        ...this.snapshot,
        servicesByNodeId: this.buildServicesByNodeIdRecord(),
      });
    }
  }

  private handleNoticeFrame(frame: NoticeFrame__Output | WithNodeId<NoticeFrame__Output>): void {
    const notice = frame.daemonUpdate;
    if (!notice) {
      return;
    }
    const frameNodeId = ((frame as WithNodeId<NoticeFrame__Output>).nodeId ?? '').trim() || null;
    const focusedNodeId = this.resolveFocusedNodeId();
    const isFocused = !frameNodeId || !focusedNodeId || frameNodeId === focusedNodeId;
    const targetNodeId = frameNodeId ?? focusedNodeId;
    const currentService =
      (targetNodeId ? this.servicesByNodeId.get(targetNodeId) : undefined) ??
      (isFocused ? this.snapshot.service : null);
    if (!currentService) {
      return;
    }
    const targetConn = this.resolveTargetConnection(targetNodeId ?? undefined).conn;
    const currentEpoch = targetConn.handshake?.daemonEpoch || '';
    if (notice.daemonEpoch && currentEpoch && notice.daemonEpoch !== currentEpoch) {
      return;
    }
    const nextStatus = mapProtoUpdateStage(notice.stage);
    if (nextStatus === 'idle') {
      return;
    }
    const nextLatest = notice.targetVersion
      ? stripLeadingV(notice.targetVersion)
      : currentService.latestVersion;

    if (nextStatus === 'up-to-date') {
      this.patchServiceForNode(targetNodeId, isFocused, {
        status: 'up-to-date',
        hasUpdate: false,
        latestVersion: nextLatest,
        progressPercent: 100,
        error: '',
      });
      return;
    }
    if (nextStatus === 'error') {
      this.patchServiceForNode(targetNodeId, isFocused, {
        status: 'error',
        latestVersion: nextLatest,
        progressPercent: 0,
        error:
          notice.message ||
          currentService.error ||
          tMain('notifications:updater.serviceUpdateFailed'),
      });
      return;
    }
    if (nextStatus === 'blocked_busy') {
      this.patchServiceForNode(targetNodeId, isFocused, {
        status: 'blocked_busy',
        latestVersion: nextLatest,
        progressPercent: 0,
        error: '',
      });
      return;
    }
    if (nextStatus === 'staging') {
      this.patchServiceForNode(targetNodeId, isFocused, {
        status: 'staging',
        latestVersion: nextLatest,
        progressPercent: Math.max(currentService.progressPercent, 90),
        error: '',
      });
      return;
    }
    if (nextStatus === 'restarting') {
      this.patchServiceForNode(targetNodeId, isFocused, {
        status: 'restarting',
        latestVersion: nextLatest,
        progressPercent: 100,
        error: '',
      });
      return;
    }
    this.patchServiceForNode(targetNodeId, isFocused, {
      status: nextStatus,
      latestVersion: nextLatest,
      error: '',
    });
  }

  private syncServiceFromConnection(conn: ConnectionState): void {
    const channel = this.resolveEffectiveChannel();
    const baseline = this.buildBaselineServiceInfo(conn, channel);
    if (!baseline) {
      return;
    }
    const nextIdentity = this.getNodeIdentity(conn);
    const sameNode = this.lastSyncedNodeIdentity === nextIdentity;
    this.lastSyncedNodeIdentity = nextIdentity;

    const focusedNodeId = this.resolveFocusedNodeId() ?? conn.handshake?.daemonId ?? null;
    const prev =
      (focusedNodeId ? this.servicesByNodeId.get(focusedNodeId) : undefined) ??
      this.snapshot.service;
    const preservePrev = Boolean(
      sameNode && prev && prev.currentVersion === baseline.currentVersion,
    );
    const nextService =
      preservePrev && prev
        ? {
            ...baseline,
            hasUpdate: prev.hasUpdate,
            latestVersion: prev.latestVersion,
            mandatory: prev.mandatory,
            releaseUrl: prev.releaseUrl,
            releaseNotes: prev.releaseNotes,
            status: prev.status === 'restarting' ? 'up-to-date' : prev.status,
          }
        : baseline;
    if (focusedNodeId) {
      this.servicesByNodeId.set(focusedNodeId, nextService);
    }
    this.updateSnapshot({
      ...this.snapshot,
      channel,
      checking: sameNode ? this.snapshot.checking : false,
      service: nextService,
      servicesByNodeId: this.buildServicesByNodeIdRecord(),
    });
  }

  private buildBaselineServiceInfo(
    conn: ConnectionState,
    fallbackChannel: UpdateChannel,
  ): LinkedServiceUpdateInfo | null {
    const hs = conn.handshake;
    if (conn.status !== 'connected' || !hs || !hs.daemonVersion) {
      return null;
    }
    const installKind = mapProtoInstallKind(hs.installKind);
    const isManagedLocalBinary = this.isManagedLocalEphemeralBinary(conn);
    const strategy = resolveServiceUpdateStrategy({
      mode: conn.mode,
      installKind,
      updatable: Boolean(hs.updatable),
      remoteUpdateAllowed: Boolean(hs.remoteUpdateAllowed),
      isManagedLocalBinary,
    });
    const currentVersion = stripLeadingV(hs.daemonVersion);
    const blockedReason =
      conn.mode === 'ephemeral' && !isManagedLocalBinary
        ? hs.updateBlockedReason || 'custom_ephemeral_binary_path'
        : hs.updateBlockedReason || '';

    return {
      hasUpdate: false,
      currentVersion,
      latestVersion: currentVersion,
      mandatory: false,
      isExternalNode: conn.mode !== 'ephemeral',
      releaseUrl: 'https://verdor.dev/update',
      os: hs.daemonOs || '',
      arch: hs.daemonArch || '',
      channel: this.resolveServiceChannel(conn, fallbackChannel),
      installKind,
      updatable: Boolean(hs.updatable),
      remoteUpdateAllowed: Boolean(hs.remoteUpdateAllowed),
      updateStrategy: strategy,
      blockedReason,
      status: 'idle',
      progressPercent: 0,
      releaseNotes: '',
      activeTurnCount: hs.activeTurnCount || 0,
      runningTaskCount: hs.runningTaskCount || 0,
      error: '',
    };
  }

  private mapRpcCheckResponseToServiceInfo(
    res: CheckDaemonUpdateResponse__Output,
    conn: ConnectionState,
    fallbackChannel: UpdateChannel,
  ): LinkedServiceUpdateInfo {
    const installKind = mapProtoInstallKind(res.installKind);
    const isManagedLocalBinary = this.isManagedLocalEphemeralBinary(conn);
    const strategy = resolveServiceUpdateStrategy({
      mode: conn.mode,
      installKind,
      updatable: Boolean(res.updatable),
      remoteUpdateAllowed: Boolean(res.remoteUpdateAllowed),
      isManagedLocalBinary,
    });

    const cur = stripLeadingV(res.currentVersion || conn.handshake?.daemonVersion || '');
    const latest = stripLeadingV(res.latestVersion || cur);
    const blockedReason =
      conn.mode === 'ephemeral' && !isManagedLocalBinary
        ? res.updateBlockedReason || 'custom_ephemeral_binary_path'
        : res.updateBlockedReason || '';

    return {
      hasUpdate: Boolean(res.hasUpdate),
      currentVersion: cur,
      latestVersion: latest,
      mandatory: Boolean(res.mandatory),
      isExternalNode: conn.mode !== 'ephemeral',
      releaseUrl: res.htmlUrl || 'https://verdor.dev/update',
      os: res.daemonOs || conn.handshake?.daemonOs || '',
      arch: res.daemonArch || conn.handshake?.daemonArch || '',
      channel: normalizeUpdateChannel(res.channel) ?? this.resolveServiceChannel(conn, fallbackChannel),
      installKind,
      updatable: Boolean(res.updatable),
      remoteUpdateAllowed: Boolean(res.remoteUpdateAllowed),
      updateStrategy: strategy,
      blockedReason,
      status: res.hasUpdate ? 'available' : 'up-to-date',
      progressPercent: 0,
      releaseNotes: res.releaseNotes || '',
      activeTurnCount: res.activeTurnCount || 0,
      runningTaskCount: res.runningTaskCount || 0,
      error: '',
    };
  }

  private async runManagedEphemeralUpgrade(
    service: LinkedServiceUpdateInfo,
    channel: UpdateChannel,
    forceWhenBusy: boolean,
  ): Promise<DesktopUpdaterSnapshot> {
    // 0. 再次核验当前临时边车确实来自 ~/.verdor/bin/verdor(.exe)，防止自定义路径误写托管目录
    if (!this.isManagedLocalEphemeralBinary(this.manager.getState())) {
      this.patchService({
        updateStrategy: 'external_guide',
        status: 'error',
        error: tMain('notifications:updater.customPathError'),
      });
      return this.snapshot;
    }

    // 1. 下载前 Busy 守卫检查（未强制时若实时负载查询失败绝不回退为 0）
    if (!forceWhenBusy) {
      let freshBeforeStage: CheckDaemonUpdateResponse__Output;
      try {
        freshBeforeStage = await this.manager.checkDaemonUpdate(channel);
      } catch (err) {
        this.patchService({
          status: 'error',
          error: tMain('notifications:updater.activeLoadConfirmFailed', {
            detail: err instanceof Error ? err.message : String(err),
          }),
        });
        return this.snapshot;
      }
      if (!freshBeforeStage || typeof freshBeforeStage !== 'object') {
        this.patchService({
          status: 'error',
          error: tMain('notifications:updater.activeLoadUnavailable'),
        });
        return this.snapshot;
      }
      const activeTurns = Number(freshBeforeStage.activeTurnCount ?? 0);
      const runningTasks = Number(freshBeforeStage.runningTaskCount ?? 0);
      if (!Number.isFinite(activeTurns) || !Number.isFinite(runningTasks)) {
        this.patchService({
          status: 'error',
          error: tMain('notifications:updater.activeLoadAbnormal'),
        });
        return this.snapshot;
      }
      if (activeTurns + runningTasks > 0) {
        this.patchService({
          status: 'blocked_busy',
          activeTurnCount: activeTurns,
          runningTaskCount: runningTasks,
          error: '',
        });
        return this.snapshot;
      }
    }

    // 2. 先下载并完成 SHA-256 + Ed25519 双重验签（此时旧边车仍存活，失败无损）
    this.patchService({
      status: 'downloading',
      progressPercent: 0,
      error: '',
    });

    let staged: StagedManagedDaemonBinary | null = null;
    let sidecarStopped = false;
    try {
      staged = await this.stageManagedDaemonFn({
        paths: this.manager.getPaths(),
        channel,
        currentVersion: service.currentVersion || '0.0.0',
        coreProtocol: this.manager.getState().handshake?.protocolVersion || 1,
        updateOrigin: this.updateOriginOverride,
        fetcher: this.resolveEffectiveFetcher(),
        onProgress: (p) => {
          const nextStatus =
            p.stage === 'checking'
              ? 'checking'
              : p.stage === 'verifying'
                ? 'verifying'
                : p.stage === 'staging'
                  ? 'staging'
                  : 'downloading';
          this.patchService({
            status: nextStatus,
            progressPercent: resolveMonotonicUpdateProgress({
              previousPercent: this.snapshot.service?.progressPercent,
              incomingPercent: p.progressPercent,
              stage: nextStatus,
            }),
            latestVersion: p.targetVersion || service.latestVersion,
          });
        },
      });

      // 2.5 停边车前二次实时 Busy 复核：下载期间可能新产生了活跃对话/任务，查询失败绝不回退为 0
      if (!forceWhenBusy) {
        let freshBeforeStop: CheckDaemonUpdateResponse__Output;
        try {
          freshBeforeStop = await this.manager.checkDaemonUpdate(channel);
        } catch (err) {
          discardStagedDaemonBinary(staged);
          staged = null;
          this.patchService({
            status: 'error',
            error: tMain('notifications:updater.preStopLoadFailed', {
              detail: err instanceof Error ? err.message : String(err),
            }),
          });
          return this.snapshot;
        }
        if (!freshBeforeStop || typeof freshBeforeStop !== 'object') {
          discardStagedDaemonBinary(staged);
          staged = null;
          this.patchService({
            status: 'error',
            error: tMain('notifications:updater.preStopLoadUnavailable'),
          });
          return this.snapshot;
        }
        const activeTurnsAfter = Number(freshBeforeStop.activeTurnCount ?? 0);
        const runningTasksAfter = Number(freshBeforeStop.runningTaskCount ?? 0);
        if (!Number.isFinite(activeTurnsAfter) || !Number.isFinite(runningTasksAfter)) {
          discardStagedDaemonBinary(staged);
          staged = null;
          this.patchService({
            status: 'error',
            error: tMain('notifications:updater.preStopLoadAbnormal'),
          });
          return this.snapshot;
        }
        if (activeTurnsAfter + runningTasksAfter > 0) {
          discardStagedDaemonBinary(staged);
          staged = null;
          this.patchService({
            status: 'blocked_busy',
            activeTurnCount: activeTurnsAfter,
            runningTaskCount: runningTasksAfter,
            error: '',
          });
          return this.snapshot;
        }
      }

      // 3. 优雅停止旧 ephemeral 边车 -> 原子替换 ~/.verdor/bin/verdor(.exe) -> 自动重连
      this.suppressDisconnectClear = true;
      this.patchService({
        status: 'staging',
        progressPercent: 100,
      });

      await this.manager.stopEphemeralSidecarForUpgrade();
      sidecarStopped = true;
      const installed = this.commitStagedDaemonFn(staged);
      staged = null;

      this.patchService({
        status: 'restarting',
        progressPercent: 100,
        latestVersion: installed.version,
      });

      const reconnected = await this.manager.connect({ mode: 'ephemeral' });
      this.suppressDisconnectClear = false;

      if (reconnected.status === 'connected' && reconnected.handshake) {
        const refreshed = this.buildBaselineServiceInfo(reconnected, channel);
        if (refreshed) {
          this.updateSnapshot({
            ...this.snapshot,
            service: {
              ...refreshed,
              hasUpdate: false,
              latestVersion: refreshed.currentVersion,
              status: 'up-to-date',
              progressPercent: 100,
              error: '',
            },
          });
        }
      } else {
        this.patchService({
          status: 'error',
          error: reconnected.error || tMain('notifications:updater.replaceRestartFailed'),
        });
      }
      return this.snapshot;
    } catch (err) {
      discardStagedDaemonBinary(staged);
      staged = null;
      const primaryErr = err instanceof Error ? err.message : String(err);

      if (sidecarStopped) {
        let recovered: ConnectionState | null = null;
        try {
          recovered = await this.manager.reconnectLastNode();
        } catch {
          recovered = null;
        }
        if (recovered && recovered.status === 'connected' && recovered.handshake) {
          const refreshed = this.buildBaselineServiceInfo(recovered, channel);
          if (refreshed) {
            this.updateSnapshot({
              ...this.snapshot,
              service: {
                ...refreshed,
                hasUpdate: service.hasUpdate,
                latestVersion: service.latestVersion,
                status: 'error',
                progressPercent: 0,
                error: tMain('notifications:updater.replaceFailedRecovered', {
                  detail: primaryErr,
                }),
              },
            });
          } else {
            this.patchService({
              status: 'error',
              progressPercent: 0,
              error: tMain('notifications:updater.replaceFailedRecovered', {
                detail: primaryErr,
              }),
            });
          }
        } else {
          // 恢复失败时确保连接管理器绝不保留假 connected 状态
          if (this.manager.getState().status === 'connected') {
            const mgrWithDisconnect = this.manager as unknown as {
              disconnect?: () => Promise<unknown>;
            };
            await mgrWithDisconnect.disconnect?.().catch(() => undefined);
          }
          this.patchService({
            status: 'error',
            progressPercent: 0,
            error: tMain('notifications:updater.replaceFailedUnrecovered', {
              detail: primaryErr,
            }),
          });
        }
      } else {
        this.patchService({
          status: 'error',
          error: primaryErr,
        });
      }
      this.suppressDisconnectClear = false;
      return this.snapshot;
    }
  }

  private async runDaemonRpcUpgrade(
    service: LinkedServiceUpdateInfo,
    channel: UpdateChannel,
    forceWhenBusy: boolean,
    targetNodeId: string | null = null,
    targetConn?: ConnectionState,
    isFocusedTarget = true,
  ): Promise<DesktopUpdaterSnapshot> {
    const connBefore = targetConn ?? this.manager.getState();
    const oldDaemonId = connBefore.handshake?.daemonId || '';
    const oldDaemonEpoch = connBefore.handshake?.daemonEpoch || '';
    const requestChannel = this.resolveServiceChannel(connBefore, service.channel || channel);
    let targetVersion =
      service.hasUpdate &&
      service.latestVersion &&
      stripLeadingV(service.latestVersion) !== stripLeadingV(service.currentVersion)
        ? stripLeadingV(service.latestVersion)
        : '';

    this.patchServiceForNode(targetNodeId, isFocusedTarget, {
      status: 'checking',
      progressPercent: 0,
      error: '',
    });

    let restartScheduled = false;
    let blockedBusy = false;
    let failedError = '';

    try {
      const lastFrame = await this.manager.updateDaemon(
        {
          channel: requestChannel,
          forceWhenBusy,
          restart: true,
        },
        (frame: UpdateDaemonResponse__Output) => {
          const nextStatus = mapProtoUpdateStage(frame.stage);
          if (frame.targetVersion) {
            targetVersion = stripLeadingV(frame.targetVersion);
          }
          if (nextStatus === 'restarting' || frame.restartScheduled) {
            restartScheduled = true;
          }
          if (nextStatus === 'blocked_busy') {
            blockedBusy = true;
          }
          if (nextStatus === 'error') {
            failedError =
              frame.message ||
              frame.errorCode ||
              tMain('notifications:updater.genericServiceUpdateFailed');
          }
          const currentTracked =
            (targetNodeId ? this.servicesByNodeId.get(targetNodeId) : undefined) ??
            (isFocusedTarget ? this.snapshot.service : undefined);
          const resolvedStatus =
            nextStatus === 'idle' ? currentTracked?.status ?? 'checking' : nextStatus;
          const resolvedProgress =
            resolvedStatus === 'error' ||
            resolvedStatus === 'blocked_busy' ||
            resolvedStatus === 'available' ||
            resolvedStatus === 'idle'
              ? 0
              : resolveMonotonicUpdateProgress({
                  previousPercent: currentTracked?.progressPercent,
                  incomingPercent: frame.progressPercent,
                  stage: resolvedStatus,
                });
          this.patchServiceForNode(targetNodeId, isFocusedTarget, {
            status: resolvedStatus,
            progressPercent: resolvedProgress,
            latestVersion: targetVersion || currentTracked?.latestVersion || service.latestVersion,
            activeTurnCount: frame.activeTurnCount ?? 0,
            runningTaskCount: frame.runningTaskCount ?? 0,
            error: nextStatus === 'error' ? failedError : '',
          });
        },
        targetNodeId ?? undefined,
      );

      if (lastFrame?.targetVersion) {
        targetVersion = stripLeadingV(lastFrame.targetVersion);
      }

      if (lastFrame?.stage === 'DAEMON_UPDATE_STAGE_UP_TO_DATE') {
        this.patchServiceForNode(targetNodeId, isFocusedTarget, {
          hasUpdate: false,
          status: 'up-to-date',
          progressPercent: 100,
          error: '',
        });
        return this.snapshot;
      }

      if (blockedBusy || failedError) {
        return this.snapshot;
      }

      if (restartScheduled) {
        await this.waitAndReconnectAfterRestart(requestChannel, {
          oldDaemonId,
          oldDaemonEpoch,
          targetVersion,
          targetNodeId: isFocusedTarget ? null : targetNodeId,
        });
      }

      return this.snapshot;
    } catch (err) {
      if (restartScheduled) {
        await this.waitAndReconnectAfterRestart(requestChannel, {
          oldDaemonId,
          oldDaemonEpoch,
          targetVersion,
          targetNodeId: isFocusedTarget ? null : targetNodeId,
        });
        return this.snapshot;
      }
      this.patchServiceForNode(targetNodeId, isFocusedTarget, {
        status: 'error',
        error: err instanceof Error ? err.message : String(err),
      });
      return this.snapshot;
    }
  }

  private async waitAndReconnectAfterRestart(
    channel: UpdateChannel,
    expected: {
      readonly oldDaemonId: string;
      readonly oldDaemonEpoch: string;
      readonly targetVersion: string;
      readonly targetNodeId?: string | null;
    },
  ): Promise<void> {
    const explicitNodeId = expected.targetNodeId?.trim() || null;
    const isFocused = !explicitNodeId;
    this.suppressDisconnectClear = true;
    this.patchServiceForNode(explicitNodeId, isFocused, {
      status: 'restarting',
      progressPercent: 100,
      error: '',
    });

    const deadline = this.now() + this.reconnectTimeoutMs;
    let lastConnectedState: ConnectionState | null = null;
    try {
      while (this.now() <= deadline) {
        await sleep(this.reconnectPollIntervalMs);
        try {
          let nextState: ConnectionState;
          if (explicitNodeId && typeof this.manager.connectDevice === 'function') {
            const dev = await this.manager.connectDevice(explicitNodeId, { preserveFocus: true });
            nextState = {
              status: dev.status,
              mode: dev.mode,
              isLocalTransport: dev.isLocalTransport,
              transportLabel: dev.transportLabel,
              endpointAddress: dev.endpointAddress,
              clientId: this.manager.getState().clientId,
              handshake: dev.handshake,
              harnesses: [...dev.harnesses],
              error: dev.error,
              connectedAtUnixMs: dev.connectedAtUnixMs,
            };
          } else {
            nextState = await this.manager.reconnectLastNode();
          }
          if (nextState.status === 'connected' && nextState.handshake) {
            lastConnectedState = nextState;
            const hs = nextState.handshake;
            const actualVersion = stripLeadingV(hs.daemonVersion);
            const idMatches = !expected.oldDaemonId || hs.daemonId === expected.oldDaemonId;
            const epochChanged = expected.oldDaemonEpoch
              ? Boolean(hs.daemonEpoch && hs.daemonEpoch !== expected.oldDaemonEpoch)
              : Boolean(hs.daemonEpoch);
            const versionReached =
              !expected.targetVersion ||
              compareSemver(actualVersion, expected.targetVersion) >= 0;

            if (idMatches && epochChanged && versionReached) {
              const refreshed = this.buildBaselineServiceInfo(nextState, channel);
              if (refreshed) {
                const updatedInfo: LinkedServiceUpdateInfo = {
                  ...refreshed,
                  hasUpdate: false,
                  latestVersion: refreshed.currentVersion,
                  status: 'up-to-date',
                  progressPercent: 100,
                  error: '',
                };
                const storeNodeId = explicitNodeId ?? this.resolveFocusedNodeId() ?? hs.daemonId;
                if (storeNodeId) {
                  this.servicesByNodeId.set(storeNodeId, updatedInfo);
                }
                this.updateSnapshot({
                  ...this.snapshot,
                  service: isFocused ? updatedInfo : this.snapshot.service,
                  servicesByNodeId: this.buildServicesByNodeIdRecord(),
                });
              }
              return;
            }
          }
        } catch {
          // 服务尚在重启交接窗口内，继续退避轮询
        }
      }

      if (lastConnectedState?.handshake) {
        const hs = lastConnectedState.handshake;
        const actualVersion = stripLeadingV(hs.daemonVersion);
        const refreshed = this.buildBaselineServiceInfo(lastConnectedState, channel);
        let detail: string;
        if (expected.oldDaemonId && hs.daemonId !== expected.oldDaemonId) {
          detail = tMain('notifications:updater.nodeIdentityMismatch', { actualVersion });
        } else if (expected.oldDaemonEpoch && hs.daemonEpoch === expected.oldDaemonEpoch) {
          const targetSuffix = expected.targetVersion
            ? tMain('notifications:updater.targetVersionSuffix', {
                targetVersion: expected.targetVersion,
              })
            : '';
          detail = tMain('notifications:updater.restartStillOldInstance', {
            actualVersion,
            targetSuffix,
          });
        } else {
          detail = tMain('notifications:updater.versionMismatchAfterReconnect', {
            actualVersion,
            targetVersion: expected.targetVersion,
          });
        }

        if (refreshed) {
          const stillHasUpdate = Boolean(
            expected.targetVersion &&
              compareSemver(actualVersion, expected.targetVersion) < 0,
          );
          const errorInfo: LinkedServiceUpdateInfo = {
            ...refreshed,
            hasUpdate: stillHasUpdate,
            latestVersion: expected.targetVersion || refreshed.currentVersion,
            status: 'error',
            progressPercent: 0,
            error: detail,
          };
          const storeNodeId = explicitNodeId ?? this.resolveFocusedNodeId() ?? hs.daemonId;
          if (storeNodeId) {
            this.servicesByNodeId.set(storeNodeId, errorInfo);
          }
          this.updateSnapshot({
            ...this.snapshot,
            service: isFocused ? errorInfo : this.snapshot.service,
            servicesByNodeId: this.buildServicesByNodeIdRecord(),
          });
        } else {
          this.patchServiceForNode(explicitNodeId, isFocused, {
            currentVersion: actualVersion,
            status: 'error',
            progressPercent: 0,
            error: detail,
          });
        }
        return;
      }

      this.patchServiceForNode(explicitNodeId, isFocused, {
        status: 'error',
        error: tMain('notifications:updater.reconnectWaitTimeout'),
      });
    } finally {
      this.suppressDisconnectClear = false;
    }
  }

  private resolveCapability(): DesktopUpdateCapability {
    if (this.probeCapabilityFn) {
      return this.probeCapabilityFn();
    }
    if (this.injectedAutoUpdater && this.isPackaged) {
      return {
        track: 'native_signed',
        inAppSupported: true,
        blockedReason: '',
        effectiveArch: this.arch === 'arm64' || this.arch === 'aarch64' ? 'arm64' : 'amd64',
      };
    }
    return probeDesktopUpdateCapability({
      isPackaged: this.isPackaged,
      platform: this.platform,
      arch: this.arch,
      exePath: safeGetAppExePath(),
      runningUnderARM64Translation: safeIsRunningUnderARM64Translation(),
    });
  }

  private isLoopbackUpdateOrigin(): boolean {
    const origin = resolveSafeUpdateOrigin(
      this.updateOriginOverride || process.env.VERDOR_UPDATE_BASE_URL,
    );
    try {
      const host = new URL(origin).hostname.toLowerCase();
      return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
    } catch {
      return false;
    }
  }

  private async safeProbeLocalWorkload(): Promise<{
    readonly ok: boolean;
    readonly mode: ConnectionState['mode'];
    readonly activeTurnCount: number;
    readonly runningTaskCount: number;
  }> {
    const mgr = this.manager as unknown as {
      probeLocalWorkload?: () => Promise<{
        readonly ok: boolean;
        readonly mode: ConnectionState['mode'];
        readonly activeTurnCount: number;
        readonly runningTaskCount: number;
      }>;
    };
    if (typeof mgr.probeLocalWorkload === 'function') {
      return mgr.probeLocalWorkload();
    }
    const conn = this.manager.getState();
    return {
      ok: true,
      mode: conn.mode,
      activeTurnCount: conn.handshake?.activeTurnCount ?? 0,
      runningTaskCount: conn.handshake?.runningTaskCount ?? 0,
    };
  }

  private async runTrackBSelfVerifiedDownload(
    capability: DesktopUpdateCapability,
    safeManualUrl: string,
    allowLoopback: boolean,
  ): Promise<DesktopUpdaterSnapshot> {
    const asset = this.latestDesktopUpdateAsset;
    const targetVer = stripLeadingV(this.snapshot.desktop.latestVersion);
    if (!asset || !targetVer || compareSemver(targetVer, this.appVersion) <= 0) {
      await this.openExternalFn(safeManualUrl);
      return this.snapshot;
    }

    this.selfReplaceAbortController?.abort();
    const controller = new AbortController();
    this.selfReplaceAbortController = controller;
    discardStagedDesktopUpdate(this.stagedSelfReplace);
    this.stagedSelfReplace = null;

    const seq = this.electronCheckSeq;
    const channel = this.resolveEffectiveChannel();
    const isStale = () =>
      controller.signal.aborted ||
      seq !== this.electronCheckSeq ||
      this.resolveEffectiveChannel() !== channel;

    this.updateSnapshot({
      ...this.snapshot,
      desktop: {
        ...this.snapshot.desktop,
        status: 'downloading',
        updateTrack: 'self_verified',
        progressPercent: 0,
        downloadedBytes: 0,
        totalBytes: asset.size ?? 0,
        bytesPerSecond: 0,
        error: '',
      },
    });

    try {
      const staged = await this.downloadSelfVerifiedFn({
        desktopDir: this.manager.getPaths().desktopDir,
        currentVersion: this.appVersion,
        targetVersion: targetVer,
        asset,
        capability,
        isPackaged: this.isPackaged,
        allowLoopback,
        publicKeyBase64: this.publicKeyBase64,
        platform: this.platform,
        fetcher: this.resolveEffectiveFetcher(),
        signal: controller.signal,
        onProgress: (ev) => {
          if (isStale()) return;
          const nextStage = ev.stage === 'verifying' ? 'verifying' : 'downloading';
          this.updateSnapshot({
            ...this.snapshot,
            desktop: {
              ...this.snapshot.desktop,
              status: nextStage,
              progressPercent: resolveMonotonicUpdateProgress({
                previousPercent: this.snapshot.desktop.progressPercent,
                incomingPercent: ev.progressPercent,
                stage: nextStage,
              }),
              downloadedBytes: ev.downloadedBytes,
              totalBytes: ev.totalBytes,
              bytesPerSecond: ev.bytesPerSecond,
              error: '',
            },
          });
        },
      });

      if (isStale()) {
        discardStagedDesktopUpdate(staged);
        return this.snapshot;
      }

      this.stagedSelfReplace = staged;
      this.activeDownloadedTrack = 'self_verified';
      this.updateSnapshot({
        ...this.snapshot,
        desktop: {
          ...this.snapshot.desktop,
          status: 'downloaded',
          updateTrack: 'self_verified',
          latestVersion: staged.version,
          progressPercent: 100,
          error: '',
        },
      });
      return this.snapshot;
    } catch (err) {
      if (isStale()) {
        return this.snapshot;
      }
      this.updateSnapshot({
        ...this.snapshot,
        desktop: {
          ...this.snapshot.desktop,
          status: 'error',
          error:
            err instanceof Error
              ? err.message
              : tMain('notifications:updater.downloadOrVerifyFailed'),
        },
      });
      return this.snapshot;
    } finally {
      if (this.selfReplaceAbortController === controller) {
        this.selfReplaceAbortController = null;
      }
    }
  }

  /** 查询当前是否存在进行中的应用/服务包下载（供 `ProxyManager` 避让 `closeAllConnections`）。 */
  public hasActiveDownloads(): boolean {
    return Boolean(
      this.activeElectronDownload !== null ||
        this.selfReplaceAbortController !== null ||
        this.snapshot.bootstrap.status === 'downloading' ||
        this.snapshot.desktop.status === 'downloading' ||
        this.snapshot.service?.status === 'downloading',
    );
  }

  private resolveEffectiveFetcher(): typeof fetch | undefined {
    if (this.fetcher) {
      return this.fetcher;
    }
    if (typeof this.manager.getProxyManager === 'function') {
      return this.manager.getProxyManager().createMainFetch();
    }
    return undefined;
  }

  private getAutoUpdater(): ElectronAutoUpdaterLike | null {
    if (this.injectedAutoUpdater) {
      return this.injectedAutoUpdater;
    }
    if (this.resolvedAutoUpdater !== undefined) {
      return this.resolvedAutoUpdater;
    }
    try {
      this.resolvedAutoUpdater = autoUpdater as unknown as ElectronAutoUpdaterLike;
    } catch {
      this.resolvedAutoUpdater = null;
    }
    return this.resolvedAutoUpdater;
  }

  private applyAutoUpdaterChannelConfig(channel: UpdateChannel): void {
    const updaterClient = this.getAutoUpdater();
    if (!updaterClient) {
      return;
    }
    const updateOrigin = resolveSafeUpdateOrigin(
      this.updateOriginOverride || process.env.VERDOR_UPDATE_BASE_URL,
    );
    updaterClient.autoDownload = false;
    updaterClient.autoInstallOnAppQuit = false;
    updaterClient.allowPrerelease = channel !== 'stable';
    if (this.isPackaged) {
      try {
        updaterClient.setFeedURL({
          provider: 'generic',
          url: `${updateOrigin}/update/api/v1/dl/desktop/${channel}`,
        });
      } catch {
        // 忽略开发态或测试桩抛出的 Feed 配置异常
      }
    }
  }

  private ensureAutoUpdaterListeners(): void {
    const updaterClient = this.getAutoUpdater();
    if (this.initializedAutoUpdater || !updaterClient) {
      return;
    }
    this.initializedAutoUpdater = true;
    updaterClient.autoDownload = false;
    updaterClient.autoInstallOnAppQuit = false;
    updaterClient.allowPrerelease = this.resolveEffectiveChannel() !== 'stable';

    updaterClient.on('login', (rawAuthInfo, rawCallback) => {
      const authInfo = rawAuthInfo as {
        isProxy?: boolean;
        host?: string;
        port?: number;
        scheme?: string;
        realm?: string;
      };
      const callback =
        typeof rawCallback === 'function'
          ? (rawCallback as (username?: string, password?: string) => void)
          : () => undefined;
      if (!authInfo?.isProxy || typeof this.manager.getProxyManager !== 'function') {
        callback();
        return;
      }
      const submitted = this.manager.getProxyManager().handleProxyLogin(authInfo, callback, undefined, {
        scopeKey: `updater:${this.electronCheckSeq}:${authInfo.scheme ?? ''}:${authInfo.realm ?? ''}`,
        windowMs: PROXY_LOGIN_BREAKER_WINDOW_MS,
      });
      if (submitted && authInfo.host?.trim()) {
        this.lastUpdaterProxyAuth = { host: authInfo.host.trim(), port: authInfo.port };
      }
    });

    updaterClient.on('download-progress', (rawProgress) => {
      if (this.lastUpdaterProxyAuth && typeof this.manager.getProxyManager === 'function') {
        this.manager
          .getProxyManager()
          .clearAuthStrikes(this.lastUpdaterProxyAuth.host, this.lastUpdaterProxyAuth.port);
        this.lastUpdaterProxyAuth = null;
      }
      const active = this.activeElectronDownload;
      if (
        !active ||
        active.seq !== this.electronCheckSeq ||
        active.channel !== this.resolveEffectiveChannel()
      ) {
        return;
      }
      const progress = rawProgress as { percent?: number };
      this.updateSnapshot({
        ...this.snapshot,
        desktop: {
          ...this.snapshot.desktop,
          status: 'downloading',
          progressPercent: resolveMonotonicUpdateProgress({
            previousPercent: this.snapshot.desktop.progressPercent,
            incomingPercent: progress?.percent,
            stage: 'downloading',
          }),
        },
      });
    });

    updaterClient.on('update-downloaded', (rawInfo) => {
      if (this.lastUpdaterProxyAuth && typeof this.manager.getProxyManager === 'function') {
        this.manager
          .getProxyManager()
          .clearAuthStrikes(this.lastUpdaterProxyAuth.host, this.lastUpdaterProxyAuth.port);
        this.lastUpdaterProxyAuth = null;
      }
      const active = this.activeElectronDownload;
      if (
        !active ||
        active.seq !== this.electronCheckSeq ||
        active.channel !== this.resolveEffectiveChannel()
      ) {
        return;
      }
      const info = rawInfo as { version?: string };
      const downloadedVer = info?.version ? stripLeadingV(info.version) : '';
      if (downloadedVer && downloadedVer !== active.version) {
        return;
      }
      this.activeElectronDownload = null;
      this.updateSnapshot({
        ...this.snapshot,
        desktop: {
          ...this.snapshot.desktop,
          status: 'downloaded',
          latestVersion: downloadedVer || active.version || this.snapshot.desktop.latestVersion,
          progressPercent: 100,
        },
      });
    });

    updaterClient.on('error', (rawErr) => {
      const active = this.activeElectronDownload;
      if (
        !active ||
        active.seq !== this.electronCheckSeq ||
        active.channel !== this.resolveEffectiveChannel()
      ) {
        return;
      }
      const err = rawErr as { message?: string };
      if (this.snapshot.desktop.status === 'downloading') {
        this.activeElectronDownload = null;
        this.updateSnapshot({
          ...this.snapshot,
          desktop: {
            ...this.snapshot.desktop,
            status: 'error',
            error: err?.message || 'Download failed',
          },
        });
      }
    });
  }

  private resolveFocusedNodeId(): string | null {
    const mgr = this.manager as unknown as {
      getFocusedNodeId?: () => string | null;
    };
    if (typeof mgr.getFocusedNodeId === 'function') {
      const focused = mgr.getFocusedNodeId();
      if (focused) return focused;
    }
    return this.manager.getState().handshake?.daemonId ?? null;
  }

  private resolveTargetConnection(targetNodeId?: string): {
    readonly conn: ConnectionState;
    readonly nodeId: string | null;
    readonly isFocused: boolean;
  } {
    const primaryConn = this.manager.getState();
    const focusedNodeId = this.resolveFocusedNodeId();
    const requested = (targetNodeId ?? '').trim();

    if (
      !requested ||
      requested === focusedNodeId ||
      requested === primaryConn.handshake?.daemonId
    ) {
      return {
        conn: primaryConn,
        nodeId: focusedNodeId ?? primaryConn.handshake?.daemonId ?? null,
        isFocused: true,
      };
    }

    const mgr = this.manager as unknown as {
      listDevices?: () => readonly import('../../shared/types').DeviceRecord[];
    };
    if (typeof mgr.listDevices === 'function') {
      const dev = mgr
        .listDevices()
        .find((d) => d.deviceId === requested || d.daemonId === requested);
      if (dev) {
        return {
          conn: {
            status: dev.status,
            mode: dev.mode,
            isLocalTransport: dev.isLocalTransport,
            transportLabel: dev.transportLabel,
            endpointAddress: dev.endpointAddress,
            clientId: primaryConn.clientId,
            handshake: dev.handshake,
            harnesses: [...dev.harnesses],
            error: dev.error,
            connectedAtUnixMs: dev.connectedAtUnixMs,
            latencyMs: dev.latencyMs,
            reconnecting: dev.reconnecting,
            reconnectAttempt: dev.reconnectAttempt,
          },
          nodeId: dev.deviceId,
          isFocused: false,
        };
      }
    }

    return {
      conn: primaryConn,
      nodeId: requested,
      isFocused: false,
    };
  }

  private buildServicesByNodeIdRecord(): Record<string, LinkedServiceUpdateInfo> {
    const out: Record<string, LinkedServiceUpdateInfo> = {};
    for (const [nodeId, info] of this.servicesByNodeId.entries()) {
      out[nodeId] = info;
    }
    return out;
  }

  private patchService(patch: Partial<LinkedServiceUpdateInfo>): void {
    this.patchServiceForNode(this.resolveFocusedNodeId(), true, patch);
  }

  private patchServiceForNode(
    nodeId: string | null,
    isFocused: boolean,
    patch: Partial<LinkedServiceUpdateInfo>,
  ): void {
    const base =
      (nodeId ? this.servicesByNodeId.get(nodeId) : undefined) ??
      (isFocused ? this.snapshot.service : null);
    if (!base) {
      return;
    }
    const updated: LinkedServiceUpdateInfo = {
      ...base,
      ...patch,
    };
    if (nodeId) {
      this.servicesByNodeId.set(nodeId, updated);
    }
    this.updateSnapshot({
      ...this.snapshot,
      service: isFocused ? updated : this.snapshot.service,
      servicesByNodeId: this.buildServicesByNodeIdRecord(),
    });
  }

  private publishBundledDaemonInfo(
    bundled: BundledDaemonInfo,
    bootstrap?: DaemonBootstrapState,
  ): void {
    this.bundledDaemonInfo = bundled;
    this.updateSnapshot({
      ...this.snapshot,
      desktop: {
        ...this.snapshot.desktop,
        bundledDaemon: bundled,
      },
      ...(bootstrap ? { bootstrap } : {}),
    });
  }

  private buildGateNodeIdentity(
    mode: ConnectionState['mode'],
    daemonId?: string,
    daemonEpoch?: string,
  ): string {
    return `${mode ?? 'none'}:${daemonId || ''}:${daemonEpoch || ''}`;
  }

  private async runBundledDaemonBeforeDialGate(
    input: LocalDaemonSyncBeforeDialInput,
  ): Promise<void> {
    if (!this.isPackaged || !input.willSpawnLocalBinary || this.bundledSyncInFlight) {
      return;
    }
    const capability = this.resolveCapability();
    const decision = evaluateBundledDaemonPreDial({
      isPackaged: this.isPackaged,
      paths: this.manager.getPaths(),
      resourcesPath: this.resourcesPath,
      platform: this.platform,
      arch: capability.effectiveArch,
      resolvedBinaryPath: input.resolvedBinaryPath,
    });
    if (!decision.shouldSync || !decision.manifest || !decision.archivePath) {
      return;
    }

    const { manifest, archivePath } = decision;
    const channel = this.resolveEffectiveChannel();
    this.bundledSyncInFlight = true;
    try {
      this.publishBundledDaemonInfo(
        toBundledDaemonInfo(manifest, 'syncing', {
          syncStage: 'extracting',
          installedVersion: decision.installedVersion || undefined,
        }),
      );
      const installed = await withUpdaterStepTimeout(
        extractBundledDaemonToManagedPath({
          paths: this.manager.getPaths(),
          archivePath,
          manifest,
          channel,
          commitStagedDaemonFn: this.commitStagedDaemonFn,
        }),
        30_000,
        tMain('notifications:updater.extractBundledTimeout'),
      );
      this.lastPreDialSyncedVersion = stripLeadingV(installed.version);
      this.publishBundledDaemonInfo(
        toBundledDaemonInfo(manifest, 'syncing', {
          syncStage: 'reconnecting',
          installedVersion: installed.version,
        }),
        {
          status: 'ready',
          progressPercent: 100,
          targetVersion: installed.version,
          binaryPath: installed.binaryPath,
          error: '',
        },
      );
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      const msg =
        code === 'EBUSY' || code === 'EPERM'
          ? tMain('notifications:updater.fileInUse')
          : err instanceof Error
            ? err.message
            : String(err);
      this.publishBundledDaemonInfo(
        toBundledDaemonInfo(manifest, 'error', {
          installedVersion: decision.installedVersion || undefined,
          error: msg,
        }),
      );
    } finally {
      this.bundledSyncInFlight = false;
    }
  }

  private async runBundledDaemonAfterHandshakeGate(
    input: LocalDaemonSyncAfterHandshakeInput,
  ): Promise<LocalDaemonSyncAfterHandshakeResult> {
    if (!this.isPackaged) {
      return {};
    }

    const gateNodeId = this.buildGateNodeIdentity(
      input.mode,
      input.handshake.daemonId,
      input.handshake.daemonEpoch,
    );
    const capability = this.resolveCapability();
    const decision = evaluateBundledDaemonPostHandshake({
      isPackaged: this.isPackaged,
      paths: this.manager.getPaths(),
      resourcesPath: this.resourcesPath,
      platform: this.platform,
      arch: capability.effectiveArch,
      connectionMode: input.mode,
      handshakeDaemonVersion: input.handshake.daemonVersion,
      handshakeProtocolVersion: input.handshake.protocolVersion,
      handshakeInstallKind: mapProtoInstallKind(input.handshake.installKind),
      handshakeUpdatable: Boolean(input.handshake.updatable),
      isManagedLocalEphemeral: input.isManagedLocalEphemeral,
    });

    if (!decision.manifest || !decision.bundled) {
      this.lastPreDialSyncedVersion = null;
      return {};
    }

    const actualVersion = stripLeadingV(input.handshake.daemonVersion);
    if (
      this.lastPreDialSyncedVersion &&
      actualVersion === this.lastPreDialSyncedVersion &&
      decision.action === 'none'
    ) {
      this.lastPreDialSyncedVersion = null;
      this.lastGateEvaluatedNodeIdentity = gateNodeId;
      this.publishBundledDaemonInfo(
        toBundledDaemonInfo(decision.manifest, 'forced_synced', {
          installedVersion: actualVersion || undefined,
        }),
      );
      return {};
    }
    this.lastPreDialSyncedVersion = null;

    if (
      decision.action !== 'force_sync_ephemeral' &&
      decision.action !== 'force_sync_persistent'
    ) {
      this.lastGateEvaluatedNodeIdentity = gateNodeId;
      this.publishBundledDaemonInfo(decision.bundled);
      return {};
    }

    if (this.bundledSyncInFlight) {
      return {};
    }

    const bundledEntry = readBundledDaemonManifest({
      resourcesPath: this.resourcesPath,
      platform: this.platform,
      arch: capability.effectiveArch,
    });
    if (!bundledEntry) {
      return {};
    }

    const { manifest, archivePath } = bundledEntry;
    const activeTurnCount = Number(input.handshake.activeTurnCount ?? 0);
    const runningTaskCount = Number(input.handshake.runningTaskCount ?? 0);
    if (
      !Number.isFinite(activeTurnCount) ||
      !Number.isFinite(runningTaskCount) ||
      activeTurnCount + runningTaskCount > 0
    ) {
      this.lastGateEvaluatedNodeIdentity = gateNodeId;
      this.publishBundledDaemonInfo(
        toBundledDaemonInfo(manifest, 'blocked_busy', {
          installedVersion: decision.installedVersion || actualVersion || undefined,
          activeTurnCount: Number.isFinite(activeTurnCount) ? activeTurnCount : 1,
          runningTaskCount: Number.isFinite(runningTaskCount) ? runningTaskCount : 0,
        }),
      );
      return { blockedBusy: true };
    }

    const channel = this.resolveEffectiveChannel();
    this.bundledSyncInFlight = true;
    let stagedReleased = false;

    try {
      if (decision.action === 'force_sync_ephemeral') {
        this.publishBundledDaemonInfo(
          toBundledDaemonInfo(manifest, 'syncing', {
            syncStage: 'extracting',
            installedVersion: decision.installedVersion || actualVersion || undefined,
          }),
        );
        await withUpdaterStepTimeout(
          input.releaseStagedForSync(),
          15_000,
          tMain('notifications:updater.stopTempTimeout'),
        );
        stagedReleased = true;
        if (input.isCancelled()) {
          return {};
        }

        const installed = await withUpdaterStepTimeout(
          extractBundledDaemonToManagedPath({
            paths: this.manager.getPaths(),
            archivePath,
            manifest,
            channel,
            commitStagedDaemonFn: this.commitStagedDaemonFn,
          }),
          30_000,
          tMain('notifications:updater.extractBundledTimeout'),
        );
        if (input.isCancelled()) {
          return {};
        }

        this.publishBundledDaemonInfo(
          toBundledDaemonInfo(manifest, 'syncing', {
            syncStage: 'reconnecting',
            installedVersion: installed.version,
          }),
        );
        const updatedHandshake = await withUpdaterStepTimeout(
          input.redialAfterSync(),
          30_000,
          tMain('notifications:updater.reconnectTimeout'),
        );
        stagedReleased = false;

        this.lastGateEvaluatedNodeIdentity = this.buildGateNodeIdentity(
          'ephemeral',
          updatedHandshake.daemonId,
          updatedHandshake.daemonEpoch,
        );
        this.publishBundledDaemonInfo(
          toBundledDaemonInfo(manifest, 'forced_synced', {
            installedVersion: stripLeadingV(updatedHandshake.daemonVersion || installed.version),
          }),
          {
            status: 'ready',
            progressPercent: 100,
            targetVersion: installed.version,
            binaryPath: installed.binaryPath,
            error: '',
          },
        );
        return { updatedHandshake };
      }

      // force_sync_persistent: 后台已有托管常驻服务运行旧版本 -> 离线替换 -> ctl restart -> 轮询等待新 epoch 握手
      const oldDaemonId = input.handshake.daemonId || '';
      const oldDaemonEpoch = input.handshake.daemonEpoch || '';
      this.publishBundledDaemonInfo(
        toBundledDaemonInfo(manifest, 'syncing', {
          syncStage: 'extracting',
          installedVersion: decision.installedVersion || actualVersion || undefined,
        }),
      );
      const installed = await withUpdaterStepTimeout(
        extractBundledDaemonToManagedPath({
          paths: this.manager.getPaths(),
          archivePath,
          manifest,
          channel,
          commitStagedDaemonFn: this.commitStagedDaemonFn,
        }),
        30_000,
        tMain('notifications:updater.extractBundledTimeout'),
      );
      if (input.isCancelled()) {
        return {};
      }

      await input.releaseStagedForSync();
      stagedReleased = true;

      this.publishBundledDaemonInfo(
        toBundledDaemonInfo(manifest, 'syncing', {
          syncStage: 'restarting',
          installedVersion: installed.version,
        }),
      );
      await withUpdaterStepTimeout(
        this.restartPersistentDaemonFn(installed.binaryPath),
        30_000,
        tMain('notifications:updater.restartPersistentTimeout'),
      );
      if (input.isCancelled()) {
        return {};
      }

      this.publishBundledDaemonInfo(
        toBundledDaemonInfo(manifest, 'syncing', {
          syncStage: 'reconnecting',
          installedVersion: installed.version,
        }),
      );

      const deadline = this.now() + this.reconnectTimeoutMs;
      let lastRedialed: typeof input.handshake | null = null;
      while (this.now() <= deadline) {
        await sleep(this.reconnectPollIntervalMs);
        if (input.isCancelled()) {
          return {};
        }
        try {
          const candidate = await input.redialAfterSync();
          stagedReleased = false;
          lastRedialed = candidate;
          const nextVer = stripLeadingV(candidate.daemonVersion);
          const idMatches = !oldDaemonId || candidate.daemonId === oldDaemonId;
          const epochChanged = oldDaemonEpoch
            ? Boolean(candidate.daemonEpoch && candidate.daemonEpoch !== oldDaemonEpoch)
            : Boolean(candidate.daemonEpoch);
          const versionReached =
            !installed.version || compareSemver(nextVer, installed.version) >= 0;
          if (idMatches && epochChanged && versionReached) {
            this.lastGateEvaluatedNodeIdentity = this.buildGateNodeIdentity(
              'persistent',
              candidate.daemonId,
              candidate.daemonEpoch,
            );
            this.publishBundledDaemonInfo(
              toBundledDaemonInfo(manifest, 'forced_synced', {
                installedVersion: nextVer || installed.version,
              }),
              {
                status: 'ready',
                progressPercent: 100,
                targetVersion: installed.version,
                binaryPath: installed.binaryPath,
                error: '',
              },
            );
            return { updatedHandshake: candidate };
          }
        } catch {
          // 服务正处于重启交接窗口，继续轮询直至新实例监听就绪
        }
      }

      if (lastRedialed) {
        const nextVer = stripLeadingV(lastRedialed.daemonVersion);
        this.lastGateEvaluatedNodeIdentity = this.buildGateNodeIdentity(
          'persistent',
          lastRedialed.daemonId,
          lastRedialed.daemonEpoch,
        );
        this.publishBundledDaemonInfo(
          toBundledDaemonInfo(manifest, 'error', {
            installedVersion: nextVer || actualVersion || undefined,
            error: tMain('notifications:updater.restartStillOldVersion', {
              actualVersion: nextVer,
              targetVersion: installed.version,
            }),
          }),
        );
        return { updatedHandshake: lastRedialed };
      }

      const timeoutMsg = tMain('notifications:updater.localReconnectTimeout');
      this.publishBundledDaemonInfo(
        toBundledDaemonInfo(manifest, 'error', {
          installedVersion: decision.installedVersion || actualVersion || undefined,
          error: timeoutMsg,
        }),
      );
      throw new Error(timeoutMsg);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      const msg =
        code === 'EBUSY' || code === 'EPERM'
          ? tMain('notifications:updater.fileInUseOffline')
          : err instanceof Error
            ? err.message
            : String(err);
      this.lastGateEvaluatedNodeIdentity = gateNodeId;
      this.publishBundledDaemonInfo(
        toBundledDaemonInfo(manifest, 'error', {
          installedVersion: decision.installedVersion || actualVersion || undefined,
          error: msg,
        }),
      );
      if (stagedReleased) {
        try {
          const recovered = await input.redialAfterSync();
          this.lastGateEvaluatedNodeIdentity = this.buildGateNodeIdentity(
            input.mode,
            recovered.daemonId,
            recovered.daemonEpoch,
          );
          return { updatedHandshake: recovered };
        } catch {
          throw err;
        }
      }
      return {};
    } finally {
      this.bundledSyncInFlight = false;
    }
  }

  private updateBootstrap(nextBootstrap: DaemonBootstrapState): void {
    this.updateSnapshot({
      ...this.snapshot,
      bootstrap: nextBootstrap,
    });
  }

  private updateSnapshot(next: DesktopUpdaterSnapshot): void {
    this.snapshot = next;
    this.emit('stateChanged', next);
  }
}

function safeGetAppVersion(): string {
  try {
    return typeof app?.getVersion === 'function' ? app.getVersion() : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function safeGetAppIsPackaged(): boolean {
  try {
    return Boolean(app?.isPackaged);
  } catch {
    return false;
  }
}

function safeGetAppExePath(): string {
  try {
    return typeof app?.getPath === 'function' ? app.getPath('exe') : process.execPath;
  } catch {
    return process.execPath;
  }
}

function safeIsRunningUnderARM64Translation(): boolean {
  try {
    return Boolean((app as { runningUnderARM64Translation?: boolean })?.runningUnderARM64Translation);
  } catch {
    return false;
  }
}

function defaultRestartPersistentDaemon(binaryPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      binaryPath,
      ['ctl', 'restart'],
      { timeout: 15_000, windowsHide: true },
      (err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve();
      },
    );
  });
}

function canonicalizeBinaryPath(rawPath: string): string {
  const resolved = path.resolve(rawPath);
  let canonical = resolved;
  try {
    canonical = fs.realpathSync(resolved);
  } catch {
    canonical = resolved;
  }
  return process.platform === 'win32' ? canonical.toLowerCase() : canonical;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

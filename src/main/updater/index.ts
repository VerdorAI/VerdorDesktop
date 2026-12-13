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
  resolveSafeUpdateOrigin,
  resolveServiceUpdateStrategy,
  stripLeadingV,
  type BootstrapLocalDaemonRequest,
  type DaemonBootstrapState,
  type DesktopUpdaterSnapshot,
  type LinkedServiceUpdateInfo,
  type SelectLocalDaemonBinaryResult,
  type UpdateChannel,
} from '../../shared/contracts/apis/updater';
import type {
  CheckDaemonUpdateResponse__Output,
  ConnectionState,
  NoticeFrame__Output,
  UpdateDaemonResponse__Output,
} from '../../shared/types';
import type { ConnectionManager } from '../connection-manager';
import {
  bootstrapLocalDaemon,
  commitStagedDaemonBinary,
  discardStagedDaemonBinary,
  stageManagedDaemonBinary,
  validateLocalDaemonBinaryCandidate,
  type BootstrapLocalDaemonOptions,
  type InstalledManagedDaemonResult,
  type StagedManagedDaemonBinary,
} from '../daemon/bootstrap';
import {
  isManagedDaemonBinaryPath,
  readManagedDaemonManifest,
} from '../daemon/locator';
import { fetchBatchUpdateCheck } from './batch-check';

// ==============================
// 导出常量、注入选项与主进程更新协调器
// ==============================

/** 连接后静默检查的同节点节流冷却时间（30 分钟）。 */
export const SILENT_CHECK_COOLDOWN_MS = 30 * 60 * 1000;

/** Daemon 发出 `RESTARTING` 后自动重连等待上限（20 秒）。 */
export const DAEMON_RECONNECT_TIMEOUT_MS = 20_000;

/** `electron-updater` 最小可替换抽象，便于单元测试注入。 */
export interface ElectronAutoUpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  allowPrerelease: boolean;
  setFeedURL(options: { provider: 'generic'; url: string }): void;
  checkForUpdates(): Promise<{ updateInfo?: { version?: string } } | null>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(): void;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
}

/** {@link DesktopUpdaterService} 可选依赖注入项（默认绑定真实 Electron 与网络实现）。 */
export interface DesktopUpdaterServiceOptions {
  readonly appVersion?: string;
  readonly isPackaged?: boolean;
  readonly autoUpdaterImpl?: ElectronAutoUpdaterLike;
  readonly openExternal?: (url: string) => Promise<void>;
  readonly showOpenDialog?: () => Promise<{ canceled: boolean; filePaths: string[] }>;
  readonly fetcher?: typeof fetch;
  readonly updateOrigin?: string;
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
}

/**
 * `[Main]` 协调桌面端更新检查、更新频道持久化、本地首次下载引导与已连设备服务安全升级的主进程服务。
 */
export class DesktopUpdaterService extends EventEmitter {
  private readonly manager: ConnectionManager;
  private readonly appVersion: string;
  private readonly isPackaged: boolean;
  private readonly injectedAutoUpdater?: ElectronAutoUpdaterLike;
  private resolvedAutoUpdater: ElectronAutoUpdaterLike | null | undefined;
  private readonly openExternalFn: (url: string) => Promise<void>;
  private readonly showOpenDialogFn: () => Promise<{ canceled: boolean; filePaths: string[] }>;
  private readonly fetcher?: typeof fetch;
  private readonly updateOriginOverride?: string;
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

  private snapshot: DesktopUpdaterSnapshot;
  private initializedAutoUpdater = false;
  private bootstrapInFlight: Promise<DaemonBootstrapState> | null = null;
  private serviceUpdateInFlight = false;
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
  private readonly lastSilentCheckByNodeKey = new Map<string, number>();

  private readonly onConnectionStateChangedBound: (state: ConnectionState) => void;
  private readonly onNoticeFrameBound: (frame: NoticeFrame__Output) => void;

  constructor(manager: ConnectionManager, options: DesktopUpdaterServiceOptions = {}) {
    super();
    this.manager = manager;
    this.appVersion = options.appVersion ?? safeGetAppVersion();
    this.isPackaged = options.isPackaged ?? safeGetAppIsPackaged();
    this.injectedAutoUpdater = options.autoUpdaterImpl;
    this.openExternalFn = options.openExternal ?? ((url) => shell.openExternal(url));
    this.showOpenDialogFn =
      options.showOpenDialog ??
      (() =>
        dialog.showOpenDialog({
          title: '选择本地 Verdor 服务程序',
          properties: ['openFile'],
        }));
    this.fetcher = options.fetcher;
    this.updateOriginOverride = options.updateOrigin;
    this.stageManagedDaemonFn = options.stageManagedDaemonFn ?? stageManagedDaemonBinary;
    this.commitStagedDaemonFn = options.commitStagedDaemonFn ?? commitStagedDaemonBinary;
    this.bootstrapLocalDaemonFn = options.bootstrapLocalDaemonFn ?? bootstrapLocalDaemon;
    this.now = options.now ?? (() => Date.now());
    this.reconnectTimeoutMs = options.reconnectTimeoutMs ?? DAEMON_RECONNECT_TIMEOUT_MS;
    this.reconnectPollIntervalMs = options.reconnectPollIntervalMs ?? 500;

    const initialChannel = this.resolveEffectiveChannel();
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
        error: '',
      },
      service: null,
      bootstrap: detectedManifest?.version
        ? { ...initialBootstrap, targetVersion: detectedManifest.version }
        : initialBootstrap,
    };

    this.onConnectionStateChangedBound = (state) => {
      this.handleConnectionStateChanged(state);
    };
    this.onNoticeFrameBound = (frame) => {
      this.handleNoticeFrame(frame);
    };

    this.manager.on('stateChanged', this.onConnectionStateChangedBound);
    this.manager.on('notice', this.onNoticeFrameBound);

    // 若构造时管理器已经处于连接态，同步初始化服务元数据
    const currentConn = this.manager.getState();
    if (currentConn.status === 'connected') {
      this.syncServiceFromConnection(currentConn);
    }
  }

  /** 解绑事件监听器，便于主进程退出或单元测试清理。 */
  dispose(): void {
    this.manager.off('stateChanged', this.onConnectionStateChangedBound);
    this.manager.off('notice', this.onNoticeFrameBound);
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
  async checkAll(options?: { readonly force?: boolean }): Promise<DesktopUpdaterSnapshot> {
    const force = options?.force ?? true;
    const conn = this.manager.getState();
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

    const token = ++this.checkToken;
    this.activeCheckContext = { token, nodeIdentity, channel };
    const isStale = () =>
      token !== this.checkToken ||
      this.getNodeIdentity(this.manager.getState()) !== nodeIdentity ||
      this.resolveEffectiveChannel() !== channel;

    this.ensureAutoUpdaterListeners();
    this.applyAutoUpdaterChannelConfig(channel);

    const existingService = this.buildBaselineServiceInfo(conn, channel);
    this.updateSnapshot({
      ...this.snapshot,
      channel,
      checking: true,
      desktop: {
        ...this.snapshot.desktop,
        status: 'checking',
        error: '',
      },
      service: existingService
        ? {
            ...existingService,
            status: 'checking',
            error: '',
          }
        : null,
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
      fetcher: this.fetcher,
    });

    if (isStale()) {
      return this.snapshot;
    }

    let nextDesktop = batchOutcome.desktop;
    let nextService = batchOutcome.service;

    // 当直查 VerdorIndex 失败且当前已连接 Daemon 时，自动回落调用 NodeService.CheckDaemonUpdate
    if (!batchOutcome.ok && isConnected) {
      try {
        const rpcResp = await this.manager.checkDaemonUpdate(serviceChannel);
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

    // 仅在打包态调用 electron-updater 检查增量清单（强制 autoDownload=false，绝不自动下载）
    const updaterClient = this.getAutoUpdater();
    if (this.isPackaged && updaterClient) {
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
          // 仅当 electron-updater 返回版本与当前频道目标版本匹配（或未从 VerdorIndex 获得冲突版本）时，
          // 才标记可安全走原生 downloadUpdate，防止旧频道缓存串包下载。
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
        // 已由 batchOutcome 提供明确状态，保持 verifiedElectronUpdate=null 防止误用陈旧缓存
      } finally {
        if (timer) {
          clearTimeout(timer);
        }
      }
    }

    if (isStale()) {
      return this.snapshot;
    }

    if (this.activeCheckContext?.token === token) {
      this.activeCheckContext = null;
    }

    this.updateSnapshot({
      ...this.snapshot,
      desktopVersion: this.appVersion,
      channel,
      checking: false,
      checkedAt: batchOutcome.checkedAt,
      desktop: nextDesktop,
      service: nextService,
    });

    return this.snapshot;
  }

  /**
   * 切换并持久化更新频道（修复 BUG 0032）：
   * 1. 写入 `DesktopStore` 持久化 `updateChannel`；
   * 2. 立即递增 `electronCheckSeq`、清空已验证元数据与下载状态，防止旧频道缓存串包；
   * 3. 同步配置 `electron-updater` 的 `allowPrerelease` 与频道 Feed URL；
   * 4. 若当前连接着本机可写 Daemon（`ephemeral` / `persistent`），尽力调用 `ConfigService.UpdateSettings`
   *    同步频道并用服务端返回的生效频道立即刷新内存握手态；
   * 5. 立刻触发一次强制重新检测。
   */
  async setUpdateChannel(rawChannel: UpdateChannel): Promise<DesktopUpdaterSnapshot> {
    const channel = normalizeUpdateChannel(rawChannel);
    if (!channel) {
      throw new Error(`Invalid update channel: ${String(rawChannel)}`);
    }

    this.manager.getStore().updatePreferences({ updateChannel: channel });

    // 切换频道立即推进代次并作废旧频道 electron-updater 缓存与下载态
    this.electronCheckSeq += 1;
    this.lastAttemptedElectronCheckSeq = 0;
    this.verifiedElectronUpdate = null;
    this.activeElectronDownload = null;

    this.ensureAutoUpdaterListeners();
    this.applyAutoUpdaterChannelConfig(channel);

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
        error: '',
      },
    });

    const conn = this.manager.getState();
    if (
      conn.status === 'connected' &&
      (conn.mode === 'ephemeral' || conn.mode === 'persistent')
    ) {
      this.suppressSilentCheckOnStateChange = true;
      try {
        const synced = await this.manager.updateDaemonChannel(channel);
        const effective = normalizeUpdateChannel(synced) ?? channel;
        const latestConn = this.manager.getState();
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

    return this.checkAll({ force: true });
  }

  /**
   * 下载可用桌面更新；若处于未打包开发态，或当前频道尚未通过 `electron-updater` 清单校验，
   * 则绝不调用可能持有旧频道缓存的 `autoUpdater.downloadUpdate()`，改为打开该版本的官方发版页。
   */
  async downloadDesktopUpdate(): Promise<DesktopUpdaterSnapshot> {
    const updaterClient = this.getAutoUpdater();
    if (!this.isPackaged || !updaterClient) {
      await this.openExternalFn(this.snapshot.desktop.releaseUrl || 'https://verdor.dev/update');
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
        // 校验失败走下方外部官方发版页回退
      } finally {
        if (timer) {
          clearTimeout(timer);
        }
      }
    }

    if (!hasVerifiedMatch() || !this.verifiedElectronUpdate) {
      await this.openExternalFn(this.snapshot.desktop.releaseUrl || 'https://verdor.dev/update');
      return this.snapshot;
    }

    const downloadGuard = {
      channel,
      version: this.verifiedElectronUpdate.version,
      seq: this.electronCheckSeq,
    };
    this.activeElectronDownload = downloadGuard;

    this.updateSnapshot({
      ...this.snapshot,
      desktop: {
        ...this.snapshot.desktop,
        status: 'downloading',
        progressPercent: 0,
        error: '',
      },
    });

    try {
      await updaterClient.downloadUpdate();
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

  /** 安装已下载完成的安装包并重启应用。 */
  quitAndInstall(): boolean {
    const updaterClient = this.getAutoUpdater();
    if (!this.isPackaged || !updaterClient || this.snapshot.desktop.status !== 'downloaded') {
      return false;
    }
    updaterClient.quitAndInstall();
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
  }): Promise<DesktopUpdaterSnapshot> {
    if (this.serviceUpdateInFlight) {
      return this.snapshot;
    }

    const conn = this.manager.getState();
    const channel = this.resolveEffectiveChannel();
    const service = this.snapshot.service ?? this.buildBaselineServiceInfo(conn, channel);
    if (conn.status !== 'connected' || !service) {
      return this.snapshot;
    }
    if (!this.snapshot.service) {
      this.updateSnapshot({
        ...this.snapshot,
        service,
      });
    }

    const strategy = service.updateStrategy;
    if (strategy === 'external_guide') {
      const reason =
        conn.mode === 'ephemeral'
          ? '当前本机服务从自定义路径启动，为避免误覆盖默认托管目录，请手动更新该自定义路径下的服务程序。'
          : conn.mode === 'remote' && !service.remoteUpdateAllowed
            ? '目标远端设备未开启远程更新授权，请在宿主机执行升级命令。'
            : '当前设备服务由外部环境托管或路径只读，请按对应方式在宿主机更新。';
      this.patchService({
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
      return await this.runDaemonRpcUpgrade(service, channel, forceWhenBusy);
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
          fetcher: this.fetcher,
          onProgress: (p) => {
            this.updateBootstrap({
              status:
                p.stage === 'checking'
                  ? 'checking'
                  : p.stage === 'verifying' || p.stage === 'staging'
                    ? 'verifying'
                    : 'downloading',
              progressPercent: p.progressPercent,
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

    const validation = validateLocalDaemonBinaryCandidate(picked.filePaths[0]);
    if (!validation.ok || !validation.resolvedPath) {
      return {
        selected: false,
        error: validation.error ?? '所选文件不可用。',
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
    } catch {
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
      this.updateSnapshot({
        ...this.snapshot,
        checking: false,
        service: null,
      });
    }
  }

  private handleNoticeFrame(frame: NoticeFrame__Output): void {
    const notice = frame.daemonUpdate;
    if (!notice || !this.snapshot.service) {
      return;
    }
    const currentEpoch = this.manager.getState().handshake?.daemonEpoch || '';
    if (notice.daemonEpoch && currentEpoch && notice.daemonEpoch !== currentEpoch) {
      return;
    }
    const nextStatus = mapProtoUpdateStage(notice.stage);
    if (nextStatus === 'idle') {
      return;
    }
    const nextLatest = notice.targetVersion
      ? stripLeadingV(notice.targetVersion)
      : this.snapshot.service.latestVersion;

    if (nextStatus === 'up-to-date') {
      this.patchService({
        status: 'up-to-date',
        hasUpdate: false,
        latestVersion: nextLatest,
        progressPercent: 100,
        error: '',
      });
      return;
    }
    if (nextStatus === 'error') {
      this.patchService({
        status: 'error',
        latestVersion: nextLatest,
        progressPercent: 0,
        error: notice.message || this.snapshot.service.error || '设备服务更新失败',
      });
      return;
    }
    if (nextStatus === 'blocked_busy') {
      this.patchService({
        status: 'blocked_busy',
        latestVersion: nextLatest,
        progressPercent: 0,
        error: '',
      });
      return;
    }
    if (nextStatus === 'staging') {
      this.patchService({
        status: 'staging',
        latestVersion: nextLatest,
        progressPercent: Math.max(this.snapshot.service.progressPercent, 90),
        error: '',
      });
      return;
    }
    if (nextStatus === 'restarting') {
      this.patchService({
        status: 'restarting',
        latestVersion: nextLatest,
        progressPercent: 100,
        error: '',
      });
      return;
    }
    this.patchService({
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

    const prev = this.snapshot.service;
    const preservePrev = Boolean(
      sameNode && prev && prev.currentVersion === baseline.currentVersion,
    );
    this.updateSnapshot({
      ...this.snapshot,
      channel,
      checking: sameNode ? this.snapshot.checking : false,
      service: preservePrev && prev
        ? {
            ...baseline,
            hasUpdate: prev.hasUpdate,
            latestVersion: prev.latestVersion,
            mandatory: prev.mandatory,
            releaseUrl: prev.releaseUrl,
            releaseNotes: prev.releaseNotes,
            status: prev.status === 'restarting' ? 'up-to-date' : prev.status,
          }
        : baseline,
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
        error:
          '当前本机服务从自定义路径启动，为避免误覆盖默认托管目录，请手动更新该自定义路径下的服务程序。',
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
          error: `无法确认当前本机服务活跃任务状态，已取消更新并保留当前服务运行：${err instanceof Error ? err.message : String(err)}`,
        });
        return this.snapshot;
      }
      if (!freshBeforeStage || typeof freshBeforeStage !== 'object') {
        this.patchService({
          status: 'error',
          error: '无法确认当前本机服务活跃任务状态，已取消更新并保留当前服务运行。',
        });
        return this.snapshot;
      }
      const activeTurns = Number(freshBeforeStage.activeTurnCount ?? 0);
      const runningTasks = Number(freshBeforeStage.runningTaskCount ?? 0);
      if (!Number.isFinite(activeTurns) || !Number.isFinite(runningTasks)) {
        this.patchService({
          status: 'error',
          error: '本机服务返回的活跃负载计数异常，已取消更新并保留当前服务运行。',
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
        fetcher: this.fetcher,
        onProgress: (p) => {
          this.patchService({
            status:
              p.stage === 'checking'
                ? 'checking'
                : p.stage === 'verifying'
                  ? 'verifying'
                  : p.stage === 'staging'
                    ? 'staging'
                    : 'downloading',
            progressPercent: p.progressPercent,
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
            error: `停止边车前复核实时活跃任务失败，已清理暂存包并保留当前服务运行：${err instanceof Error ? err.message : String(err)}`,
          });
          return this.snapshot;
        }
        if (!freshBeforeStop || typeof freshBeforeStop !== 'object') {
          discardStagedDaemonBinary(staged);
          staged = null;
          this.patchService({
            status: 'error',
            error: '停止边车前无法获取实时活跃任务状态，已清理暂存包并保留当前服务运行。',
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
            error: '停止边车前复核活跃负载计数异常，已清理暂存包并保留当前服务运行。',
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
          error: reconnected.error || '服务替换完成但重新启动失败，请重试连接。',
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
                error: `替换本地服务失败（${primaryErr}），已自动恢复原有本地服务运行。`,
              },
            });
          } else {
            this.patchService({
              status: 'error',
              progressPercent: 0,
              error: `替换本地服务失败（${primaryErr}），已自动恢复原有本地服务运行。`,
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
            error: `替换本地服务失败（${primaryErr}），且自动恢复本地服务失败，请手动重连。`,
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
  ): Promise<DesktopUpdaterSnapshot> {
    const connBefore = this.manager.getState();
    const oldDaemonId = connBefore.handshake?.daemonId || '';
    const oldDaemonEpoch = connBefore.handshake?.daemonEpoch || '';
    const requestChannel = this.resolveServiceChannel(connBefore, service.channel || channel);
    let targetVersion =
      service.hasUpdate &&
      service.latestVersion &&
      stripLeadingV(service.latestVersion) !== stripLeadingV(service.currentVersion)
        ? stripLeadingV(service.latestVersion)
        : '';

    this.patchService({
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
            failedError = frame.message || frame.errorCode || '服务更新失败';
          }
          this.patchService({
            status: nextStatus === 'idle' ? this.snapshot.service?.status ?? 'checking' : nextStatus,
            progressPercent: frame.progressPercent ?? this.snapshot.service?.progressPercent ?? 0,
            latestVersion: targetVersion || this.snapshot.service?.latestVersion || service.latestVersion,
            activeTurnCount: frame.activeTurnCount ?? 0,
            runningTaskCount: frame.runningTaskCount ?? 0,
            error: nextStatus === 'error' ? failedError : '',
          });
        },
      );

      if (lastFrame?.targetVersion) {
        targetVersion = stripLeadingV(lastFrame.targetVersion);
      }

      if (lastFrame?.stage === 'DAEMON_UPDATE_STAGE_UP_TO_DATE') {
        this.patchService({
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
        });
      }

      return this.snapshot;
    } catch (err) {
      if (restartScheduled) {
        await this.waitAndReconnectAfterRestart(requestChannel, {
          oldDaemonId,
          oldDaemonEpoch,
          targetVersion,
        });
        return this.snapshot;
      }
      this.patchService({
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
    },
  ): Promise<void> {
    this.suppressDisconnectClear = true;
    this.patchService({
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
          const nextState = await this.manager.reconnectLastNode();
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
          detail = `重连后的设备节点标识与升级前不一致（当前版本 v${actualVersion}），请核对连接的设备。`;
        } else if (expected.oldDaemonEpoch && hs.daemonEpoch === expected.oldDaemonEpoch) {
          detail = `服务重启未生效：当前仍运行在升级前的旧进程实例（实际版本 v${actualVersion}${expected.targetVersion ? `，目标版本 v${expected.targetVersion}` : ''}）。`;
        } else {
          detail = `服务已重连，但实际运行版本仍为 v${actualVersion}，未达到目标版本 v${expected.targetVersion}，请检查宿主机服务状态。`;
        }

        if (refreshed) {
          const stillHasUpdate = Boolean(
            expected.targetVersion &&
              compareSemver(actualVersion, expected.targetVersion) < 0,
          );
          this.updateSnapshot({
            ...this.snapshot,
            service: {
              ...refreshed,
              hasUpdate: stillHasUpdate,
              latestVersion: expected.targetVersion || refreshed.currentVersion,
              status: 'error',
              progressPercent: 0,
              error: detail,
            },
          });
        } else {
          this.patchService({
            currentVersion: actualVersion,
            status: 'error',
            progressPercent: 0,
            error: detail,
          });
        }
        return;
      }

      this.patchService({
        status: 'error',
        error: '服务已触发重启，但等待重新连接超时，请稍后手动重连确认版本。',
      });
    } finally {
      this.suppressDisconnectClear = false;
    }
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

    updaterClient.on('download-progress', (rawProgress) => {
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
          progressPercent: Math.round(progress?.percent ?? 0),
        },
      });
    });

    updaterClient.on('update-downloaded', (rawInfo) => {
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

  private patchService(patch: Partial<LinkedServiceUpdateInfo>): void {
    if (!this.snapshot.service) {
      return;
    }
    this.updateSnapshot({
      ...this.snapshot,
      service: {
        ...this.snapshot.service,
        ...patch,
      },
    });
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

/**
 * `[Main]` 协调桌面端连接生命周期、三模式拨号、本地节点探测与 RPC 流事件透传的核心门面。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，编排 `daemon/`、`storage/`、`transport/` 与 `rpc/`
 * 四层子系统，对应设计与规范见 `design/0001`、`design/0004`、`design/0033`、`design/0034` 与 `spec/0004`，
 * 支撑 VerdorDesktop 三种官方连接模式：
 * 1. **`persistent`**：发现并握手本地常驻 VerdorDaemon（支持可选 `detached` 自动拉起，桌面退出不连带终止）；
 * 2. **`ephemeral`**：启动隔离的 `verdor daemon --ephemeral --socket <tmp.sock>` 临时边车，
 *    不触碰 `daemon.lock` 与 `endpoint.json`，并在断开或退出时自动回收进程与临时目录；
 * 3. **`remote`**：支持 Direct TLS 1.3 + SHA-256 指纹钉扎 TCP、受管 SSH UDS 转发隧道，以及
 *    VerdorHub 零知识 E2EE 中继（`WSS → Noise NK → yamux → 本机 0600 UDS`）。
 *
 * ## 核心导出
 *
 * - {@link ConnectionManager}：主进程连接状态机与服务总线；
 * - {@link ConnectionManagerOptions}：路径覆写、二进制提示、Proto 路径与流合并参数配置。
 *
 * ## 错误恢复与资源释放契约
 *
 * {@link ConnectionManager.connect} 内部捕获一切拨号与握手异常，在回滚断开 RPC 与边车后
 * 返回 `status: 'error'` 的 {@link ConnectionState}（而非直接向外 reject）；应用退出前由
 * 生命周期钩子调用 {@link ConnectionManager.shutdown} 释放全部句柄。
 *
 * @packageDocumentation
 */

import { EventEmitter } from 'node:events';
import os from 'node:os';
import path from 'node:path';

import type { BrowserAutomationController } from './browser';
import type { ComputerController } from './computer';
import { tMain } from './i18n';
import type { BrowserControlStateEvent } from '../shared/types/browser';
import type { GetHubRelayStatusResponse__Output } from '../shared/gen/verdor/core/v1/GetHubRelayStatusResponse';
import type {
  HubConnectNodeOptions,
  HubConnectNodeResult,
  HubDaemonRelayEntry,
  HubDaemonRelayState,
} from '../shared/contracts/apis/hub';
import {
  base64ToBytes,
  bytesToBase64,
  CURVE25519_PUBKEY_BYTES,
  normalizeHubUrl,
  PubKeyMismatchError,
  verifyTofuPubKey,
} from '../shared/relay';
import type {
  CheckDaemonUpdateResponse__Output,
  ConnectionConfig,
  ConnectionMode,
  ConnectionState,
  HandshakeResponse__Output,
  HarnessInfo__Output,
  LocalDaemonProbeResult,
  UpdateDaemonResponse__Output,
} from '../shared/types';
import { normalizeUpdateChannel, type UpdateChannel } from '../shared/contracts/apis/updater';
import {
  dialEphemeralSidecar,
  dialPersistentDaemon,
  dialRemoteNode,
  getConnectionModeDisplayName,
  isPidAlive,
  type ConnectionDialContext,
} from './connection-dialers';
import { logMainError, logMainInfo, logMainWarn } from './app/logger';
import {
  IsolatedRuntimeGuardError,
  isPathInForbiddenRoots,
} from './app/runtime-isolation';
import {
  findVerdorDaemonBinary,
  isManagedDaemonBinaryPath,
  readEndpointRecord,
  readManagedDaemonManifest,
} from './daemon/locator';
import { resolveVerdorPaths, type ResolvedVerdorPaths } from './daemon/paths';
import { EphemeralSidecar } from './daemon/sidecar';
import { HubRpcService, VerdorRpcFacade } from './rpc';
import {
  DesktopStore,
  HubSessionStore,
  KnownDaemonsStore,
  type SafeStorageAdapter,
} from './storage';
import type { HubE2eeDialDeps } from './transport';

// ==============================
// 导出配置接口与主进程连接管理器
// ==============================

/**
 * `[Main]` {@link ConnectionManager} 初始化配置选项。
 */
export interface ConnectionManagerOptions {
  /**
   * 覆盖用户主目录（用于定位 `~/.verdor` 隔离目录，常用于集成测试）。
   *
   * @defaultValue `os.homedir()`
   */
  homeDir?: string;

  /**
   * 显式指定 Verdor 运行时根目录（替代 `<homeDir>/.verdor`，保留真实宿主 `HOME`）。
   */
  verdorRootDir?: string;

  /**
   * 是否启用非打包开发/测试硬隔离态（屏蔽真实 `~/.verdor/bin/`、系统 `PATH` 与线上端点）。
   */
  isolated?: boolean;

  /**
   * 宿主机真实线上 `~/.verdor` 规范路径黑名单（仅 `isolated === true` 时生效）。
   */
  forbiddenLiveVerdorRoots?: readonly string[];

  /**
   * 覆盖主机机器标识（用于计算确定性 16 位 `hostHash`）。
   *
   * @defaultValue 自动检测平台 machine-id 或回退 `hostname:goos:goarch`
   */
  machineId?: string;

  /**
   * 显式指定本地 `verdor` 可执行文件路径（将作为最高优先级候选插入自动发现流程）。
   */
  daemonBinaryPath?: string;

  /**
   * 显式指定包含 `verdor/core/v1/*.proto` 的 Proto 根目录。
   *
   * @defaultValue 由 `resolveProtoRootDir` 按内置相对路径与 `process.resourcesPath` 自动探测
   */
  protoRootDir?: string;

  /**
   * 覆盖桌面客户端唯一标识；未传或为空时从持久化 `preferences.json` 读取或自动生成。
   */
  clientId?: string;

  /**
   * RPC 流事件微批合并的时间窗口（毫秒）。
   *
   * @defaultValue 由底层 `RpcStreamHub` 默认配置决定
   */
  coalesceWindowMs?: number;

  /**
   * RPC 流事件微批合并的最大字节阈值。
   *
   * @defaultValue 由底层 `RpcStreamHub` 默认配置决定
   */
  coalesceMaxBytes?: number;

  /**
   * 可选注入的 Electron `safeStorage` 适配器，用于加密持久化 VerdorHub 刷新凭证。
   */
  hubSafeStorage?: SafeStorageAdapter;

  /**
   * 可选注入的 `fetch` 实现，供 VerdorHub 控制面单元测试使用。
   */
  hubFetchImpl?: typeof globalThis.fetch;

  /**
   * 可选注入的外部系统浏览器跳转回调，供 OAuth2 PKCE 授权（默认使用 `shell.openExternal`）。
   */
  hubOpenExternalUrl?: (url: string) => Promise<void> | void;

  /**
   * 可选注入的 VerdorHub E2EE 隧道拨号附加依赖（如测试用 WebSocket/BinaryTransport 工厂）。
   */
  hubDialDeps?: Omit<HubE2eeDialDeps, 'hubService' | 'tofuStore'>;
}

/** `[Main]` 本地连接拨号前的随包基线守护服务预同步门控输入。 */
export interface LocalDaemonSyncBeforeDialInput {
  readonly mode: 'ephemeral' | 'persistent';
  readonly willSpawnLocalBinary: boolean;
  readonly resolvedBinaryPath: string | null;
}

/** `[Main]` 本地连接握手后、对外广播 `connected` 前的随包基线守护服务同步门控输入。 */
export interface LocalDaemonSyncAfterHandshakeInput {
  readonly mode: 'ephemeral' | 'persistent';
  readonly handshake: HandshakeResponse__Output;
  readonly isManagedLocalEphemeral: boolean;
  /** 释放当前暂存连接（及本次新建的临时边车），以便原地替换或重启本机服务。 */
  readonly releaseStagedForSync: () => Promise<void>;
  /** 在原地替换或重启后重新拨号并握手，返回新版握手响应。 */
  readonly redialAfterSync: () => Promise<HandshakeResponse__Output>;
  /** 当前连接尝试是否已被更新的连接或断开操作取消。 */
  readonly isCancelled: () => boolean;
}

/** `[Main]` 本地连接握手后同步门控返回结果。 */
export interface LocalDaemonSyncAfterHandshakeResult {
  readonly updatedHandshake?: HandshakeResponse__Output;
  readonly blockedBusy?: boolean;
}

/**
 * `[Main]` 注入 {@link ConnectionManager} 的本机随包守护服务启动同步门控。
 *
 * @remarks
 * 在向渲染层广播 `status: 'connected'` 之前完成 S1/S4 离线解压覆盖与重连，
 * 让用户在启卷加载界面内等待更新就绪后再进入工作台，杜绝先入工作台再断连的问题。
 */
export interface LocalDaemonSyncGate {
  readonly beforeLocalDial?: (input: LocalDaemonSyncBeforeDialInput) => Promise<void>;
  readonly afterLocalHandshake?: (
    input: LocalDaemonSyncAfterHandshakeInput,
  ) => Promise<LocalDaemonSyncAfterHandshakeResult>;
}

/** `[Main]` 临时边车意外退出时留存的诊断尾部摘要（供诊断日志导出附带）。 */
export interface SidecarExitDiagnosticEntry {
  readonly timestampUnixMs: number;
  readonly pid: number | null;
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stderrTail: string;
}

const MAX_RECENT_SIDECAR_EXITS = 5;
const MAX_SIDECAR_EXIT_STDERR_CHARS = 8192;

/**
 * `[Main]` 统一管理 VerdorDesktop 主进程连接状态机、本地探测、三模式切换与流事件转发。
 *
 * @remarks
 * 继承自 Node `EventEmitter`，对外派发以下事件供 `ipc/` 与系统托盘订阅：
 * - `'stateChanged'`：每次连接状态变更时派发深拷贝后的 {@link ConnectionState}；
 * - `'notice'`、`'sessionFrame'`、`'sessionSnapshotRefresh'`、`'backgroundFrame'`、`'streamError'`：
 *   直接透传底层 {@link VerdorRpcFacade} 的流式帧与错误通知。
 */
export class ConnectionManager extends EventEmitter {
  private readonly paths: ResolvedVerdorPaths;
  private readonly store: DesktopStore;
  private readonly knownDaemons: KnownDaemonsStore;
  private readonly hubSessionStore: HubSessionStore;
  private readonly hubService: HubRpcService;
  private readonly rpc: VerdorRpcFacade;
  private sidecar: EphemeralSidecar;
  private readonly explicitDaemonBinary?: string;
  private readonly protoRootDir?: string;
  private readonly isolated: boolean;
  private readonly forbiddenLiveVerdorRoots: readonly string[];
  private readonly overrideHomeEnv: boolean;
  private readonly recentSidecarExits: SidecarExitDiagnosticEntry[] = [];

  private state: ConnectionState;
  private activeRemoteTransport: string | null = null;
  private activeHubRelayUrl: string | null = null;
  private pendingHubRelayUrl: string | null = null;
  private resolvedDaemonBinPath: string | null = null;
  private browserAutomation: BrowserAutomationController | null = null;
  private computerController: ComputerController | null = null;
  private localDaemonSyncGate: LocalDaemonSyncGate | null = null;
  private lastConnectConfig: ConnectionConfig | null = null;
  private lastHubNodeTarget: { readonly daemonId: string; readonly hubUrl?: string } | null = null;
  private sessionGeneration = 0;
  private activeTransportGen = 0;
  private pendingHubDial = false;
  private unbindTransportLifecycle: (() => void) | null = null;

  /**
   * 创建主进程连接管理器并绑定 RPC 流事件转发。
   *
   * @param options - 可选路径、二进制提示、Proto 目录与流聚合参数配置
   */
  constructor(options: ConnectionManagerOptions = {}) {
    super();
    this.paths = resolveVerdorPaths({
      homeDir: options.homeDir,
      verdorRootDir: options.verdorRootDir,
      isolated: options.isolated,
      machineId: options.machineId,
    });
    this.isolated = Boolean(options.isolated);
    this.forbiddenLiveVerdorRoots = options.forbiddenLiveVerdorRoots
      ? [...options.forbiddenLiveVerdorRoots]
      : [];
    this.overrideHomeEnv = Boolean(
      options.homeDir &&
        !options.verdorRootDir &&
        path.resolve(options.homeDir) !== path.resolve(os.homedir()),
    );
    this.store = new DesktopStore(this.paths);
    this.knownDaemons = new KnownDaemonsStore(
      path.join(this.paths.desktopDir, 'known_daemons.json'),
    );
    this.hubSessionStore = new HubSessionStore(
      path.join(this.paths.desktopDir, 'hub_session.enc.json'),
      options.hubSafeStorage,
    );
    this.hubService = new HubRpcService({
      sessionStore: this.hubSessionStore,
      knownDaemons: this.knownDaemons,
      fetchImpl: options.hubFetchImpl,
      openExternalUrl: options.hubOpenExternalUrl,
      localDaemon: {
        probePersistentIdentity: () => this.probePersistentLocalDaemonIdentity(),
        setHubRelayConfig: (cfg) => this.applyLocalDaemonHubRelayConfig(cfg),
        getHubRelayStatus: (opts) => this.fetchLocalDaemonHubRelayStatus(opts),
      },
    });
    this.sidecar = new EphemeralSidecar();
    this.explicitDaemonBinary = options.daemonBinaryPath;
    this.protoRootDir = options.protoRootDir;

    const clientId = options.clientId || this.store.loadPreferences().clientId;
    this.rpc = new VerdorRpcFacade({
      clientId,
      protoRootDir: options.protoRootDir,
      coalesceWindowMs: options.coalesceWindowMs,
      coalesceMaxBytes: options.coalesceMaxBytes,
      hubService: this.hubService,
      hubDialDeps: {
        hubService: this.hubService,
        tofuStore: this.knownDaemons,
        ...options.hubDialDeps,
      },
    });

    this.state = {
      status: 'disconnected',
      mode: null,
      isLocalTransport: false,
      transportLabel: '',
      endpointAddress: '',
      clientId,
      handshake: null,
      harnesses: [],
      error: null,
      connectedAtUnixMs: null,
    };

    // 将底层 RPC StreamHub 事件向上透传给 IPC 广播器与其他监听方
    this.rpc.on('notice', (frame) => {
      if (this.computerController) {
        if (frame.payload === 'computerControlState' && frame.computerControlState) {
          this.computerController.handleDaemonNotice(frame.computerControlState);
        } else if (frame.payload === 'configChanged') {
          void this.computerController.refreshStatus().catch(() => {});
        }
      }
      this.emit('notice', frame);
    });
    this.rpc.on('callbackFrame', (frame) => this.emit('callbackFrame', frame));
    this.rpc.on('sessionFrame', (frame) => {
      if (this.computerController && frame.event === 'turnSettled') {
        this.computerController.notifySessionTurnSettled(frame.sessionId, frame.turnId);
      }
      this.emit('sessionFrame', frame);
    });
    this.rpc.on('sessionSnapshotRefresh', (payload) =>
      this.emit('sessionSnapshotRefresh', payload),
    );
    this.rpc.on('backgroundFrame', (frame) => this.emit('backgroundFrame', frame));
    this.rpc.on('artifactEvent', (frame) => this.emit('artifactEvent', frame));
    this.rpc.on('streamError', (info) => this.emit('streamError', info));
  }

  /**
   * 获取底层 RPC 门面实例。
   *
   * @returns 当前管理周期内唯一复用的 {@link VerdorRpcFacade}
   */
  public getBridge(): VerdorRpcFacade {
    return this.rpc;
  }

  /**
   * 获取桌面端非密本地持久化存储实例。
   *
   * @returns 绑定到当前解析路径的 {@link DesktopStore}
   */
  public getStore(): DesktopStore {
    return this.store;
  }

  /**
   * 获取主进程 VerdorHub 控制面 RPC 与会话服务单例。
   */
  public getHubService(): HubRpcService {
    return this.hubService;
  }

  /**
   * 获取主进程本地 `0600` TOFU 公钥信任库存储实例。
   */
  public getKnownDaemonsStore(): KnownDaemonsStore {
    return this.knownDaemons;
  }

  /**
   * 获取当前实例解析后的 `~/.verdor` 目录及文件绝对路径集合。
   *
   * @returns 只读的 {@link ResolvedVerdorPaths}
   */
  public getPaths(): ResolvedVerdorPaths {
    return this.paths;
  }

  /** 动态更新底层 gRPC 连接池全部出站请求的 `x-verdor-locale` 语言头。 */
  public setClientLocale(rawLocale: string): string {
    return this.rpc.setClientLocale(rawLocale);
  }

  /**
   * 返回当前连接管理器是否运行在非打包开发/测试隔离态。
   */
  public isIsolatedRuntime(): boolean {
    return this.isolated;
  }

  /**
   * 返回当前隔离态屏蔽的宿主机真实线上 `~/.verdor` 路径黑名单。
   */
  public getForbiddenLiveVerdorRoots(): readonly string[] {
    return this.forbiddenLiveVerdorRoots;
  }

  /**
   * 返回主进程近期捕获的临时边车意外退出 stderr 尾部只读记录（最多保留 5 条，供诊断日志导出）。
   */
  public getRecentSidecarExits(): readonly SidecarExitDiagnosticEntry[] {
    return [...this.recentSidecarExits];
  }

  /**
   * 返回当前连接状态的防御性浅拷贝快照（同时克隆 `harnesses` 数组）。
   *
   * @returns 避免外部意外修改内部成员引用的 {@link ConnectionState} 快照
   */
  public getState(): ConnectionState {
    return {
      ...this.state,
      harnesses: [...this.state.harnesses],
    };
  }

  /**
   * 获取当前运行中的隔离临时边车子进程 PID。
   *
   * @returns 若处于已拉起的 `ephemeral` 边车会话返回数字 PID，否则返回 `null`
   */
  public getEphemeralSidecarPid(): number | null {
    return this.sidecar.getPid();
  }

  /**
   * 获取本次 `ephemeral` 临时边车实际启动所使用的可执行文件绝对路径。
   *
   * @returns 当前为 `ephemeral` 边车连接时返回实际启动路径，否则返回 `null`
   */
  public getResolvedDaemonBinPath(): string | null {
    return this.resolvedDaemonBinPath ?? this.sidecar.getBinaryPath();
  }

  private updateState(patch: Partial<ConnectionState>): ConnectionState {
    this.state = {
      ...this.state,
      ...patch,
    };
    const snapshot = this.getState();
    this.emit('stateChanged', snapshot);
    return snapshot;
  }

  private createDialContext(): ConnectionDialContext {
    return {
      rpc: this.rpc,
      paths: this.paths,
      sidecar: this.sidecar,
      resolveDaemonBinary: () => this.resolveDaemonBinary(),
      isolated: this.isolated,
      forbiddenLiveVerdorRoots: this.forbiddenLiveVerdorRoots,
      overrideHomeEnv: this.overrideHomeEnv,
    };
  }

  /**
   * 按构造选项、用户偏好手选路径、`<verdorRootDir>/bin/verdor(.exe)` 与运行态策略定位本地 `verdor` 可执行文件。
   *
   * @returns 找到时返回可执行文件绝对路径，未找到时返回 `null`
   */
  public resolveDaemonBinary(): string | null {
    const extras: string[] = [];
    if (this.explicitDaemonBinary) {
      extras.push(this.explicitDaemonBinary);
    }
    try {
      const customBin = this.store.loadPreferences().customDaemonBinPath;
      if (customBin) {
        extras.push(customBin);
      }
    } catch {
      // 忽略偏好读取异常，继续默认发现链
    }
    return findVerdorDaemonBinary(extras, {
      homeDir: this.paths.homeDir,
      verdorRootDir: this.paths.verdorRootDir,
      isolated: this.isolated,
      forbiddenLiveVerdorRoots: this.forbiddenLiveVerdorRoots,
    });
  }

  /**
   * 探测本地常驻 VerdorDaemon 是否已通过 `endpoint.json` 发布端点且能够完成 gRPC 握手。
   *
   * @remarks
   * 本方法绝不改变主连接的既有状态，也不会向外抛出异常：
   * - 若 `endpoint.json` 不存在，返回 `endpointFound: false`、`alive: false`、`error: null`；
   * - 若 `endpoint.json` 读取/校验失败（如符号链接劫持或格式损坏），将错误信息写入 `error`；
   * - 若端点存在，使用独立临时探测门面尝试 UDS 连接并握手，最后在 `finally` 中安全断开释放。
   *
   * @returns 包含主机哈希、端点记录、二进制路径与握手结果的 {@link LocalDaemonProbeResult}
   */
  public async probeLocalDaemon(): Promise<LocalDaemonProbeResult> {
    let daemonBinaryPath: string | null = null;
    let guardError: string | null = null;
    try {
      daemonBinaryPath = this.resolveDaemonBinary();
    } catch (err) {
      if (err instanceof IsolatedRuntimeGuardError) {
        guardError = err.message;
      } else {
        throw err;
      }
    }
    const daemonBinaryManaged = Boolean(
      daemonBinaryPath &&
        isManagedDaemonBinaryPath(daemonBinaryPath, this.paths.managedDaemonBinFile),
    );
    const managedManifest = daemonBinaryManaged
      ? readManagedDaemonManifest(this.paths.managedDaemonManifestFile)
      : null;
    const base: LocalDaemonProbeResult = {
      hostHash: this.paths.hostHash,
      endpointFile: this.paths.endpointFile,
      endpointFound: false,
      endpoint: null,
      daemonBinaryPath,
      daemonBinaryManaged,
      managedDaemonVersion: managedManifest?.version ?? null,
      managedDaemonChannel: managedManifest?.channel || null,
      alive: false,
      handshake: null,
      error: guardError,
    };

    let endpoint;
    try {
      endpoint = readEndpointRecord(this.paths.endpointFile);
    } catch (err) {
      return {
        ...base,
        error: (err as Error).message,
      };
    }

    if (!endpoint) {
      return base;
    }

    base.endpointFound = true;
    base.endpoint = endpoint;

    if (
      this.isolated &&
      this.forbiddenLiveVerdorRoots.length > 0 &&
      isPathInForbiddenRoots(endpoint.address, this.forbiddenLiveVerdorRoots)
    ) {
      return {
        ...base,
        alive: false,
        error: tMain('notifications:connection.errors.isolatedLiveProbeBlocked', {
          address: endpoint.address,
        }),
      };
    }

    const probeRpc = new VerdorRpcFacade({
      clientId: `${this.state.clientId}-probe`,
      protoRootDir: this.protoRootDir,
    });
    try {
      const hs = await probeRpc.connect({
        kind: 'uds',
        socketPath: endpoint.address,
      });
      return {
        ...base,
        alive: true,
        handshake: hs,
      };
    } catch (err) {
      return {
        ...base,
        alive: false,
        error: (err as Error).message,
      };
    } finally {
      await probeRpc.disconnect();
    }
  }

  /**
   * 按给定配置连接到常驻 Daemon、临时边车或远端节点。
   *
   * @remarks
   * 执行流程与异常降级保证：
   * 1. 首先调用 {@link ConnectionManager.disconnect} 彻底清理先前残留的连接、流订阅与临时边车；
   * 2. 将状态置为 `'connecting'` 并触发 `'stateChanged'`；
   * 3. 分发对应模式拨号并握手，成功后尝试拉取可用 Harness 列表（失败静默回退为空数组）、
   *    打开全局公告流（`startWatchNotices(0)`）并静默持久化非密 `lastMode` 偏好；
   * 4. 任何拨号或握手失败都会被捕获并回滚清理 RPC 与边车，最终返回 `status: 'error'` 且携带
   *    `error` 消息的状态快照，**不向调用方 reject**。
   *
   * @param config - 三模式之一的联合连接配置 {@link ConnectionConfig}
   * @returns 更新后的最新 {@link ConnectionState}（`status` 为 `'connected'` 或 `'error'`）
   */
  public async connect(config: ConnectionConfig): Promise<ConnectionState> {
    const dialGen = ++this.sessionGeneration;
    const isHubRelay = config.mode === 'remote' && config.remote.transport === 'hub_zk_relay';
    if (config.mode === 'remote' && config.remote.transport === 'hub_zk_relay') {
      this.pendingHubDial = true;
      this.pendingHubRelayUrl = safeNormalizeHubUrl(config.remote.hubUrl);
    }

    const hadHealthyConnection = this.state.status === 'connected' && this.rpc.isConnected;
    logMainInfo('connection', 'Starting connection attempt', {
      mode: config.mode,
      transport: config.mode === 'remote' ? config.remote.transport : 'uds',
      autoStart: config.mode === 'persistent' ? Boolean(config.autoStart) : undefined,
      hadHealthyConnection,
      currentMode: this.state.mode,
      currentDaemonId: this.state.handshake?.daemonId ?? null,
    });

    // 非已连接态（冷启动或从 error 恢复）先清理残留传输并广播 connecting；
    // 已连接态执行 Make-Before-Break：保留既有健康连接与活跃流直至新目标握手并拉取能力通过后再原子切换。
    if (!hadHealthyConnection) {
      await this.teardownActiveTransport();

      if (dialGen !== this.sessionGeneration) {
        return this.getState();
      }

      this.updateState({
        status: 'connecting',
        mode: config.mode,
        isLocalTransport: false,
        error: null,
        handshake: null,
        harnesses: [],
        latencyMs: null,
        reconnecting: false,
        reconnectAttempt: 0,
        lastPingUnixMs: null,
      });
    }

    type StagedHandle = Awaited<ReturnType<VerdorRpcFacade['stageConnect']>>;
    let staged: StagedHandle | null = null;
    let candidateSidecar: EphemeralSidecar | null =
      config.mode === 'ephemeral' ? new EphemeralSidecar() : null;

    const discardStagedResources = async (): Promise<void> => {
      if (staged) {
        const toDiscard = staged;
        staged = null;
        await toDiscard.discard().catch(() => {});
      }
      if (candidateSidecar) {
        const sidecarToStop = candidateSidecar;
        candidateSidecar = null;
        await sidecarToStop.stop().catch(() => {});
      }
    };

    try {
      // 拨号前随包基线门控：即将拉起本机托管二进制时先完成 S1/S4 离线更新，避免先拉旧版再重启
      if (
        this.localDaemonSyncGate?.beforeLocalDial &&
        (config.mode === 'ephemeral' || config.mode === 'persistent') &&
        !config.socketPathOverride?.trim()
      ) {
        let willSpawnLocalBinary = config.mode === 'ephemeral';
        if (config.mode === 'persistent' && config.autoStart) {
          let existingAlive = false;
          try {
            const ep = readEndpointRecord(this.paths.endpointFile);
            existingAlive = Boolean(ep && ep.address && ep.pid > 0 && isPidAlive(ep.pid));
          } catch {
            existingAlive = false;
          }
          willSpawnLocalBinary = !existingAlive;
        }
        if (willSpawnLocalBinary) {
          let preDialBin: string | null = null;
          try {
            preDialBin = this.resolveDaemonBinary();
          } catch {
            preDialBin = null;
          }
          await this.localDaemonSyncGate.beforeLocalDial({
            mode: config.mode,
            willSpawnLocalBinary: true,
            resolvedBinaryPath: preDialBin,
          });
          if (dialGen !== this.sessionGeneration) {
            await discardStagedResources();
            return this.getState();
          }
        }
      }

      const dialTarget = async (target: Parameters<VerdorRpcFacade['stageConnect']>[0]) => {
        if (staged) {
          const prevStaged = staged;
          staged = null;
          await prevStaged.discard().catch(() => {});
        }
        const nextStaged = await this.rpc.stageConnect(target);
        staged = nextStaged;
        return nextStaged.handshake;
      };

      const createCurrentDialContext = (): ConnectionDialContext => ({
        ...this.createDialContext(),
        sidecar: candidateSidecar ?? this.sidecar,
        dialTarget,
      });

      const ctx = createCurrentDialContext();

      let handshake: HandshakeResponse__Output;
      let transportLabel: string;
      let nextRemoteTransport: string | null = null;
      let nextHubRelayUrl: string | null = null;
      let nextResolvedDaemonBinPath: string | null = null;

      if (config.mode === 'persistent') {
        handshake = await dialPersistentDaemon(ctx, config);
        transportLabel = tMain('notifications:connection.transport.persistent');
      } else if (config.mode === 'ephemeral') {
        handshake = await dialEphemeralSidecar(ctx, config);
        transportLabel = tMain('notifications:connection.transport.ephemeral');
        nextResolvedDaemonBinPath = candidateSidecar?.getBinaryPath() ?? null;
      } else {
        handshake = await dialRemoteNode(ctx, config);
        nextRemoteTransport = config.remote.transport;
        nextHubRelayUrl =
          config.remote.transport === 'hub_zk_relay'
            ? safeNormalizeHubUrl(config.remote.hubUrl)
            : null;
        transportLabel =
          config.remote.transport === 'direct_tcp'
            ? tMain('notifications:connection.transport.directTls')
            : config.remote.transport === 'connect_https'
              ? tMain('notifications:connection.transport.directHttps')
              : config.remote.transport === 'ssh_tunnel'
                ? tMain('notifications:connection.transport.ssh')
                : tMain('notifications:connection.transport.relay');
      }

      if (dialGen !== this.sessionGeneration) {
        await discardStagedResources();
        return this.getState();
      }

      // 握手后、对外广播 connected 前执行随包基线门控（覆盖已在后台运行的旧版托管常驻服务或协议不兼容边车）
      if (
        this.localDaemonSyncGate?.afterLocalHandshake &&
        (config.mode === 'ephemeral' || config.mode === 'persistent') &&
        !config.socketPathOverride?.trim()
      ) {
        const isManagedLocalEphemeral = Boolean(
          config.mode === 'ephemeral' &&
            nextResolvedDaemonBinPath &&
            isManagedDaemonBinaryPath(nextResolvedDaemonBinPath, this.paths.managedDaemonBinFile),
        );
        const gateOutcome = await this.localDaemonSyncGate.afterLocalHandshake({
          mode: config.mode,
          handshake,
          isManagedLocalEphemeral,
          releaseStagedForSync: discardStagedResources,
          redialAfterSync: async () => {
            if (dialGen !== this.sessionGeneration) {
              throw new Error(tMain('notifications:connection.errors.cancelled'));
            }
            if (config.mode === 'ephemeral') {
              if (candidateSidecar) {
                await candidateSidecar.stop().catch(() => {});
              }
              candidateSidecar = new EphemeralSidecar();
              const nextHs = await dialEphemeralSidecar(createCurrentDialContext(), config);
              nextResolvedDaemonBinPath = candidateSidecar.getBinaryPath() ?? null;
              return nextHs;
            }
            // 常驻服务重启轮询严禁 autoStart，仅探测并拨号重启交接后的新 endpoint.json
            return dialPersistentDaemon(createCurrentDialContext(), {
              ...config,
              autoStart: false,
            });
          },
          isCancelled: () => dialGen !== this.sessionGeneration,
        });
        if (dialGen !== this.sessionGeneration) {
          await discardStagedResources();
          return this.getState();
        }
        if (gateOutcome?.updatedHandshake) {
          handshake = gateOutcome.updatedHandshake;
        }
      }

      const activeStaged = staged as StagedHandle | null;
      if (!activeStaged) {
        throw new Error('Staged RPC connection missing after handshake');
      }

      if (dialGen !== this.sessionGeneration) {
        await discardStagedResources();
        return this.getState();
      }

      let harnesses: HarnessInfo__Output[] = [];
      try {
        harnesses = await activeStaged.listHarnesses(false);
      } catch {
        harnesses = [];
      }

      if (dialGen !== this.sessionGeneration) {
        await discardStagedResources();
        return this.getState();
      }

      // 原子提交新连接：先停旧流并晋升暂存连接为默认活跃通道，再安全回收旧临时边车
      await activeStaged.commit();
      staged = null;

      // BUG 0113：commit() 让渡点后再次校验连接代次，防止期间断开或切节点被旧连接覆写。
      if (dialGen !== this.sessionGeneration) {
        if (candidateSidecar) {
          await candidateSidecar.stop().catch(() => {});
        }
        return this.getState();
      }

      if (candidateSidecar) {
        const committedSidecar = candidateSidecar;
        candidateSidecar = null;
        const previousSidecar = this.sidecar;
        this.sidecar = committedSidecar;
        // BUG 0099: 监听临时边车运行中意外退出，记录诊断日志并同步连接态，绝不静默失联。
        committedSidecar.setOnUnexpectedExit((info) => {
          if (this.sidecar !== committedSidecar || this.state.mode !== 'ephemeral') {
            return;
          }
          logMainError('sidecar', 'Ephemeral daemon sidecar exited unexpectedly', {
            pid: info.pid,
            code: info.code,
            signal: info.signal,
            stderrTail: info.stderrTail.slice(-512),
          });
          this.recentSidecarExits.push({
            timestampUnixMs: Date.now(),
            pid: info.pid,
            code: info.code,
            signal: info.signal,
            stderrTail: info.stderrTail.slice(-MAX_SIDECAR_EXIT_STDERR_CHARS),
          });
          if (this.recentSidecarExits.length > MAX_RECENT_SIDECAR_EXITS) {
            this.recentSidecarExits.splice(
              0,
              this.recentSidecarExits.length - MAX_RECENT_SIDECAR_EXITS,
            );
          }
          this.rpc.disconnect();
          this.updateState({
            status: 'error',
            error: tMain('notifications:connection.errors.sidecarExited', {
              code: String(info.code ?? 'null'),
              signal: String(info.signal ?? 'null'),
            }),
          });
        });
        await previousSidecar.stop().catch(() => {});
      } else {
        await this.sidecar.stop().catch(() => {});
      }

      // BUG 0113：边车停止让渡点后再次核验连接代次，避免过期连接写入 activeRemoteTransport/connected 态。
      if (dialGen !== this.sessionGeneration) {
        return this.getState();
      }

      this.activeRemoteTransport = nextRemoteTransport;
      this.activeHubRelayUrl = nextHubRelayUrl;
      this.resolvedDaemonBinPath = nextResolvedDaemonBinPath;

      // 打开守护进程级全局公告流、可选瞬时回调流与内置浏览器双向控制流（辅助通道异常绝不阻断主连接）
      this.rpc.startWatchNotices(0);
      try {
        this.rpc.startSubscribeCallbacks();
      } catch {
        // 可选瞬时回调通道启动异常时静默降级
      }
      try {
        this.rpc.startBrowserBridge();
      } catch {
        // 旧版守护进程或通道不可用时静默降级
      }
      const isLocalUds =
        (config.mode === 'persistent' || config.mode === 'ephemeral') &&
        this.rpc.isLocalUdsTransport();
      try {
        this.rpc.startComputerBridge(undefined, isLocalUds);
      } catch {
        // 旧版守护进程或非本机传输时保持禁用
      }
      this.computerController?.setConnectionContext({
        connected: true,
        isLocalTransport: isLocalUds,
      });

      const normalizedHandshake = normalizeMainHandshakeResponse(handshake);

      // 仅记录非密 UI 偏好 lastMode（失败不阻断正常连接流）
      try {
        this.store.updatePreferences({ lastMode: config.mode });
      } catch {
        // 忽略非致命的偏好写入错误
      }

      this.lastConnectConfig = config;
      if (config.mode !== 'remote' || config.remote.transport !== 'hub_zk_relay') {
        this.lastHubNodeTarget = null;
      }

      logMainInfo('connection', 'Connection established', {
        mode: config.mode,
        transportLabel,
        endpointAddress: this.rpc.currentEndpoint,
        daemonId: normalizedHandshake.daemonId,
        daemonVersion: normalizedHandshake.daemonVersion,
      });

      this.unbindTransportLifecycle?.();
      this.unbindTransportLifecycle = null;

      const connectedState = this.updateState({
        status: 'connected',
        mode: config.mode,
        isLocalTransport: isLocalUds,
        transportLabel,
        endpointAddress: this.rpc.currentEndpoint,
        handshake: normalizedHandshake,
        harnesses,
        error: null,
        connectedAtUnixMs: Date.now(),
        latencyMs: null,
        reconnecting: false,
        reconnectAttempt: 0,
        lastPingUnixMs: null,
      });

      // BUG 0184：绑定当前已晋升活跃传输通道的独立代次（activeTransportGen，绝不被后续未提交或失败的切换尝试误作废）。
      const boundTransportGen = ++this.activeTransportGen;
      this.unbindTransportLifecycle = this.rpc.bindActiveTransportLifecycle({
        onLatencySample: (sample) => {
          if (
            boundTransportGen !== this.activeTransportGen ||
            this.state.status !== 'connected'
          ) {
            return;
          }
          this.updateState({
            latencyMs: sample.latencyMs,
            lastPingUnixMs: sample.sampledAtUnixMs,
          });
        },
        onReconnectStateChange: (info) => {
          if (
            boundTransportGen !== this.activeTransportGen ||
            this.state.status !== 'connected'
          ) {
            return;
          }
          if (info.reconnecting) {
            logMainWarn('connection', 'Hub E2EE relay tunnel dropped; auto-reconnecting', {
              attempt: info.attempt,
              lastError: info.lastError ?? null,
            });
            this.updateState({
              reconnecting: true,
              reconnectAttempt: info.attempt,
            });
            return;
          }
          logMainInfo('connection', 'Hub E2EE relay tunnel seamlessly re-established');
          this.updateState({
            reconnecting: false,
            reconnectAttempt: 0,
            error: null,
          });
          // 热重连恢复后刷新一次远端节点 Handshake（捕获远端 Daemon 重启/升级后的最新 daemonEpoch 与版本）
          void this.rpc
            .handshake()
            .then((freshHs) => {
              if (
                boundTransportGen !== this.activeTransportGen ||
                this.state.status !== 'connected'
              ) {
                return;
              }
              this.updateState({
                handshake: normalizeMainHandshakeResponse(freshHs),
              });
            })
            .catch(() => {});
          this.rpc.startWatchNotices(0);
          try {
            this.rpc.startSubscribeCallbacks();
          } catch {
            // 可选回调通道启动失败时静默降级
          }
        },
        onTerminalDisconnect: (termErr) => {
          if (boundTransportGen !== this.activeTransportGen) {
            return;
          }
          const detail =
            termErr?.message || tMain('notifications:connection.errors.relayConnectFailed');
          logMainError('connection', 'Hub E2EE relay tunnel disconnected terminally', {
            error: detail,
          });
          void this.teardownActiveTransport().finally(() => {
            this.updateState({
              status: 'error',
              isLocalTransport: false,
              handshake: null,
              harnesses: [],
              error: detail,
              connectedAtUnixMs: null,
              latencyMs: null,
              reconnecting: false,
              reconnectAttempt: 0,
              lastPingUnixMs: null,
            });
          });
        },
      });

      return this.getState() ?? connectedState;
    } catch (err) {
      await discardStagedResources();
      if (dialGen !== this.sessionGeneration) {
        return this.getState();
      }
      const errMsg = err instanceof Error ? err.message : String(err);

      // 若切换前原本处于健康连接态且当前底层通道依然存活，完整保留原连接绝不拆毁，
      // 仅在返回快照上携带 error 通知调用方本次切换失败。
      if (hadHealthyConnection && this.state.status === 'connected' && this.rpc.isConnected) {
        logMainWarn('connection', 'Connection switch failed; preserved existing active connection', {
          targetMode: config.mode,
          preservedMode: this.state.mode,
          preservedDaemonId: this.state.handshake?.daemonId ?? null,
          error: errMsg,
        });
        return {
          ...this.getState(),
          error: errMsg,
        };
      }

      await this.teardownActiveTransport();
      logMainError('connection', 'Connection attempt failed', {
        mode: config.mode,
        error: errMsg,
      });
      return this.updateState({
        status: 'error',
        mode: config.mode,
        isLocalTransport: false,
        transportLabel: '',
        endpointAddress: '',
        handshake: null,
        harnesses: [],
        error: errMsg,
        connectedAtUnixMs: null,
        latencyMs: null,
        reconnecting: false,
        reconnectAttempt: 0,
        lastPingUnixMs: null,
      });
    } finally {
      if (isHubRelay && dialGen === this.sessionGeneration) {
        this.pendingHubDial = false;
        this.pendingHubRelayUrl = null;
      }
    }
  }

  /**
   * 通过 VerdorHub 零知识中继连接指定远端设备，并在 TOFU 校验通过后将工作台切换至该设备。
   *
   * @remarks
   * 安全编排流程：
   * 1. 调用 {@link HubRpcService.openRelaySession} 申请一次性 `client_ticket` 与目标 32 字节静态公钥；
   * 2. 若用户已二次确认更换信任（`options.trustNewPubKey === true`），必须同时核对
   *    `options.expectedPubKeyB64` 与本次实际下发公钥一致后才覆盖本地信任记录（防 TOCTOU）；
   * 3. 执行 {@link verifyTofuPubKey}：若遇 {@link PubKeyMismatchError} 绝不绕过，立即返回包含
   *    `mismatch` 详情的结构化阻断结果；
   * 4. TOFU 通过后经 {@link ConnectionManager.connect} 建立 `WSS → Noise NK → yamux → 0600 UDS` 隧道并握手。
   *
   * @param daemonId - 目标守护进程节点 ID
   * @param options - 可选的二次确认更新公钥参数
   * @returns 结构化的连接结果或 TOFU 公钥不匹配告警详情
   */
  public async connectHubNode(
    daemonId: string,
    options?: HubConnectNodeOptions,
  ): Promise<HubConnectNodeResult> {
    const trimmedDaemonId = daemonId.trim();
    if (!trimmedDaemonId) {
      return { ok: false, error: tMain('notifications:connection.errors.deviceIdEmpty') };
    }

    const hubGen = this.hubService.getSessionGeneration();
    const dialSeq = ++this.sessionGeneration;
    this.pendingHubDial = true;
    this.pendingHubRelayUrl = options?.hubUrl?.trim() ? safeNormalizeHubUrl(options.hubUrl) : null;

    try {
      let ticket;
      try {
        ticket = await this.hubService.openRelaySession(trimmedDaemonId, options?.hubUrl);
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
      this.pendingHubRelayUrl = safeNormalizeHubUrl(ticket.hubUrl);

      if (hubGen !== this.hubService.getSessionGeneration() || dialSeq !== this.sessionGeneration) {
        return {
          ok: false,
          error: tMain('notifications:connection.errors.cancelledAccountSwitched'),
        };
      }

      // 仅在用户二次确认且提供的期望公钥与本次远端实际公钥完全一致时才覆盖本地信任
      if (options?.trustNewPubKey) {
        const expectedRaw = options.expectedPubKeyB64?.trim() ?? '';
        let canonicalExpected = '';
        if (expectedRaw) {
          try {
            const bytes = base64ToBytes(expectedRaw);
            if (bytes.length === CURVE25519_PUBKEY_BYTES) {
              canonicalExpected = bytesToBase64(bytes);
            }
          } catch {
            canonicalExpected = '';
          }
        }
        if (!canonicalExpected || canonicalExpected !== ticket.daemonStaticPubKeyB64) {
          return {
            ok: false,
            error: tMain('notifications:connection.errors.pubkeyMismatch'),
          };
        }
        this.knownDaemons.trustPubKey(
          ticket.hubUrl,
          trimmedDaemonId,
          ticket.daemonStaticPubKeyB64,
        );
      }

      let tofuResult;
      try {
        tofuResult = await verifyTofuPubKey(
          this.knownDaemons,
          ticket.hubUrl,
          trimmedDaemonId,
          ticket.daemonStaticPubKeyBytes,
        );
      } catch (err) {
        if (err instanceof PubKeyMismatchError) {
          return {
            ok: false,
            mismatch: {
              code: 'PUBKEY_MISMATCH',
              daemonId: err.daemonId,
              hubUrl: ticket.hubUrl,
              expectedFingerprint: err.expectedFingerprint,
              actualFingerprint: err.actualFingerprint,
              expectedPubKeyB64: err.expectedPubKeyB64,
              actualPubKeyB64: err.actualPubKeyB64,
              message: err.message,
            },
            error: err.message,
          };
        }
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }

      if (hubGen !== this.hubService.getSessionGeneration() || dialSeq !== this.sessionGeneration) {
        return {
          ok: false,
          error: tMain('notifications:connection.errors.cancelledAccountSwitched'),
        };
      }

      const connectionState = await this.connect({
        mode: 'remote',
        profileName: trimmedDaemonId,
        remote: {
          transport: 'hub_zk_relay',
          hubUrl: ticket.hubUrl,
          nodeId: trimmedDaemonId,
          relayToken: ticket.clientTicket,
          daemonStaticPubKey: ticket.daemonStaticPubKeyB64,
          relayWsPath: ticket.relayWsPath,
        },
      });
      if (connectionState.status === 'connected' && !connectionState.error) {
        this.lastHubNodeTarget = { daemonId: trimmedDaemonId, hubUrl: ticket.hubUrl };
      }

      if (hubGen !== this.hubService.getSessionGeneration()) {
        await this.disconnect();
        return {
          ok: false,
          error: tMain('notifications:connection.errors.abortedAccountChanged'),
        };
      }

      if (connectionState.status !== 'connected' || connectionState.error) {
        return {
          ok: false,
          error:
            connectionState.error || tMain('notifications:connection.errors.relayConnectFailed'),
        };
      }

      return {
        ok: true,
        daemonId: trimmedDaemonId,
        hubUrl: ticket.hubUrl,
        pubKeyFingerprint: ticket.pubKeyFingerprint,
        firstTimePinned: tofuResult.firstTimePinned,
        connectionState,
      };
    } finally {
      if (dialSeq === this.sessionGeneration) {
        this.pendingHubDial = false;
        this.pendingHubRelayUrl = null;
      }
    }
  }

  /**
   * 解除指定或全部 VerdorHub 客户端配对：立即推进代际、清空本地凭证，仅在清空全部或
   * 当前活跃/建连中隧道归属该 Hub 时断开工作台隧道，随后以有界短超时尽力吊销或清理后台配置。
   */
  public async unpairHub(hubUrl?: string): Promise<void> {
    const normalizedTarget = hubUrl?.trim() ? safeNormalizeHubUrl(hubUrl) : '';
    const remoteRevokePromise = this.hubService.unpair(hubUrl);
    const activeMatches =
      !normalizedTarget ||
      this.activeHubRelayUrl === normalizedTarget ||
      this.pendingHubRelayUrl === normalizedTarget ||
      (!this.activeHubRelayUrl && !this.pendingHubRelayUrl);
    const shouldDisconnectTunnel =
      (this.activeRemoteTransport === 'hub_zk_relay' || this.pendingHubDial) && activeMatches;

    if (shouldDisconnectTunnel) {
      this.sessionGeneration += 1;
      this.pendingHubDial = false;
      this.pendingHubRelayUrl = null;
      await this.disconnect();
    }

    await remoteRevokePromise;
  }

  /**
   * 断开当前 gRPC 通道、停止全部流订阅与受管边车/SSH/Hub 中继隧道，并重置状态为 `'disconnected'`。
   *
   * @returns 重置为断开状态的最新 {@link ConnectionState} 快照
   */
  public async disconnect(): Promise<ConnectionState> {
    logMainInfo('connection', 'Disconnecting active transport', {
      previousMode: this.state.mode,
      previousDaemonId: this.state.handshake?.daemonId ?? null,
    });
    this.sessionGeneration += 1;
    this.pendingHubDial = false;
    this.pendingHubRelayUrl = null;
    await this.teardownActiveTransport();
    return this.updateState({
      status: 'disconnected',
      mode: null,
      isLocalTransport: false,
      transportLabel: '',
      endpointAddress: '',
      handshake: null,
      harnesses: [],
      error: null,
      connectedAtUnixMs: null,
      latencyMs: null,
      reconnecting: false,
      reconnectAttempt: 0,
      lastPingUnixMs: null,
    });
  }

  private async teardownActiveTransport(): Promise<void> {
    this.activeTransportGen += 1;
    this.unbindTransportLifecycle?.();
    this.unbindTransportLifecycle = null;
    this.activeRemoteTransport = null;
    this.activeHubRelayUrl = null;
    this.resolvedDaemonBinPath = null;
    this.rpc.stopBrowserBridge();
    this.browserAutomation?.revokeAll('node_disconnected');
    this.rpc.stopComputerBridge('node_disconnected');
    this.computerController?.setConnectionContext({
      connected: false,
      isLocalTransport: false,
    });
    await this.rpc.disconnect();
    await this.sidecar.stop();
  }

  /**
   * 探查本机持久化后台服务的节点身份信息（严格排除 `--ephemeral` 临时随用进程）。
   */
  private async probePersistentLocalDaemonIdentity(): Promise<{
    daemonId: string;
    hostname: string;
    osArch: string;
  } | null> {
    if (
      this.state.mode === 'persistent' &&
      this.state.status === 'connected' &&
      this.state.handshake &&
      !this.state.handshake.ephemeral
    ) {
      const identity = await this.rpc.configService.getIdentity().catch(() => null);
      return {
        daemonId: identity?.daemonId || this.state.handshake.daemonId,
        hostname: identity?.hostname || this.state.handshake.hostname,
        osArch: `${process.platform}/${process.arch}`,
      };
    }

    let endpoint;
    try {
      endpoint = readEndpointRecord(this.paths.endpointFile);
    } catch {
      return null;
    }
    if (!endpoint) {
      return null;
    }

    const probeRpc = new VerdorRpcFacade({
      clientId: `${this.state.clientId}-hub-pair-probe`,
      protoRootDir: this.protoRootDir,
    });
    try {
      const hs = await probeRpc.connect({
        kind: 'uds',
        socketPath: endpoint.address,
      });
      if (hs.ephemeral) {
        return null;
      }
      const identity = await probeRpc.configService.getIdentity().catch(() => null);
      return {
        daemonId: identity?.daemonId || hs.daemonId,
        hostname: identity?.hostname || hs.hostname,
        osArch: `${process.platform}/${process.arch}`,
      };
    } catch {
      return null;
    } finally {
      await probeRpc.disconnect();
    }
  }

  /**
   * 将长期 `vhub_` 节点令牌或清理指令通过受保护本机 UDS 写入持久化后台并热重载中继连接。
   */
  private async applyLocalDaemonHubRelayConfig(cfg: {
    hubEndpoint: string;
    relayToken: string;
    clear?: boolean;
    replaceHubEndpoint?: string;
  }): Promise<void> {
    if (
      this.state.mode === 'persistent' &&
      this.state.status === 'connected' &&
      this.state.handshake &&
      !this.state.handshake.ephemeral
    ) {
      await this.rpc.configService.setHubRelayConfig({
        hubEndpoint: cfg.hubEndpoint,
        relayToken: cfg.relayToken,
        clear: Boolean(cfg.clear),
        replaceHubEndpoint: cfg.replaceHubEndpoint ?? '',
      });
      return;
    }

    const endpoint = readEndpointRecord(this.paths.endpointFile);
    if (!endpoint) {
      throw new Error(tMain('notifications:connection.errors.endpointNotFound'));
    }

    const tmpRpc = new VerdorRpcFacade({
      clientId: `${this.state.clientId}-hub-pair-apply`,
      protoRootDir: this.protoRootDir,
    });
    try {
      const hs = await tmpRpc.connect({
        kind: 'uds',
        socketPath: endpoint.address,
      });
      if (hs.ephemeral) {
        throw new Error(tMain('notifications:connection.errors.ephemeralNoHubBind'));
      }
      await tmpRpc.configService.setHubRelayConfig({
        hubEndpoint: cfg.hubEndpoint,
        relayToken: cfg.relayToken,
        clear: Boolean(cfg.clear),
        replaceHubEndpoint: cfg.replaceHubEndpoint ?? '',
      });
    } finally {
      await tmpRpc.disconnect();
    }
  }

  /**
   * 查询本机持久化后台服务中全部已配置的 VerdorHub 中继实时状态；
   * `strict` 为 `true` 时不吞异常并直接向外抛出，默认容错返回空数组。
   */
  private async fetchLocalDaemonHubRelayStatus(
    options?: { strict?: boolean },
  ): Promise<HubDaemonRelayEntry[]> {
    const strict = options?.strict === true;

    if (
      this.state.mode === 'persistent' &&
      this.state.status === 'connected' &&
      this.state.handshake &&
      !this.state.handshake.ephemeral
    ) {
      try {
        const res = await this.rpc.configService.getHubRelayStatus();
        return mapHubRelayStatusResponse(res);
      } catch (err) {
        if (strict) {
          throw err;
        }
        return [];
      }
    }

    let endpoint;
    try {
      endpoint = readEndpointRecord(this.paths.endpointFile);
    } catch (err) {
      if (strict) {
        throw err;
      }
      return [];
    }
    if (!endpoint) {
      if (strict) {
        throw new Error(tMain('notifications:connection.errors.endpointNotFound'));
      }
      return [];
    }

    const tmpRpc = new VerdorRpcFacade({
      clientId: `${this.state.clientId}-hub-status-probe`,
      protoRootDir: this.protoRootDir,
    });
    try {
      const hs = await tmpRpc.connect({
        kind: 'uds',
        socketPath: endpoint.address,
      });
      if (hs.ephemeral) {
        if (strict) {
          throw new Error(tMain('notifications:connection.errors.ephemeralNoHubBind'));
        }
        return [];
      }
      const res = await tmpRpc.configService.getHubRelayStatus();
      return mapHubRelayStatusResponse(res);
    } catch (err) {
      if (strict) {
        throw err;
      }
      return [];
    } finally {
      await tmpRpc.disconnect();
    }
  }

  /**
   * 在应用退出阶段优雅关闭连接与后台边车资源（内部委托 {@link ConnectionManager.disconnect}）。
   */
  public async shutdown(): Promise<void> {
    this.hubService.cancelPendingOAuthFlow();
    await this.disconnect();
  }

  /**
   * 从当前已连接节点重新拉取 Harness 能力列表，并同步更新连接状态与 `'stateChanged'` 事件。
   *
   * @param forceProbe - 是否通知守护进程强制重新探测本地工具链环境，默认 `true`
   * @returns 最新的 {@link HarnessInfo__Output} 数组
   * @throws `Error` 当尚未建立有效连接时由底层 RPC 客户端池抛出
   */
  public async refreshHarnesses(forceProbe = true): Promise<HarnessInfo__Output[]> {
    const gen = this.sessionGeneration;
    const harnesses = await this.rpc.listHarnesses(forceProbe);
    // BUG 0113：切节点或断开后旧探测回包绝不污染当前连接态的 harnesses 能力矩阵。
    if (gen !== this.sessionGeneration) {
      return this.state.harnesses;
    }
    this.updateState({ harnesses });
    return harnesses;
  }

  /**
   * 建会前对指定 Harness 执行无副作用预热探测，获取实时可用模型列表与可选 Effort。
   */
  public warmupHarness(
    req: import('../shared/types').WarmupHarnessInput,
  ): Promise<import('../shared/types').WarmupHarnessResponse__Output> {
    return this.rpc.warmupHarness(req);
  }

  /** 发起外部编码助手托管安装/升级流。 */
  public installHarnessStream(
    req: import('../shared/types').InstallHarnessInput,
    onEnvelope: (
      envelope: Omit<import('../shared/types').InstallHarnessStreamEnvelope, 'requestId'>,
    ) => void,
  ): { cancel: () => void } {
    return this.rpc.installHarnessStream(req, onEnvelope);
  }

  /** 卸载指定外部编码助手托管版本。 */
  public uninstallHarness(
    req: import('../shared/types').UninstallHarnessInput,
  ): Promise<import('../shared/types').UninstallHarnessResponse__Output> {
    return this.rpc.uninstallHarness(req);
  }

  /** 检查精选目录最新版本及可升级状态。 */
  public checkHarnessCatalogUpdates(
    req?: import('../shared/types').CheckHarnessCatalogUpdatesInput,
  ): Promise<import('../shared/types').CheckHarnessCatalogUpdatesResponse__Output> {
    return this.rpc.checkHarnessCatalogUpdates(req);
  }

  /** 发起外部编码助手流式认证。 */
  public startHarnessAuthStream(
    req: import('../shared/types').StartHarnessAuthInput,
    onEnvelope: (
      envelope: Omit<import('../shared/types').StartHarnessAuthStreamEnvelope, 'requestId'>,
    ) => void,
  ): { cancel: () => void } {
    return this.rpc.startHarnessAuthStream(req, onEnvelope);
  }

  /** 退出指定外部编码助手登录态。 */
  public logoutHarness(
    req: import('../shared/types').LogoutHarnessInput,
  ): Promise<import('../shared/types').LogoutHarnessResponse__Output> {
    return this.rpc.logoutHarness(req);
  }

  /**
   * 经由已连本地节点调用纯本地 `NodeService.Handshake` 实时探测活跃对话与后台任务负载
   * （供应用内更新重启守卫与随包 Daemon 硬性同步守卫使用）。
   *
   * @remarks
   * - 仅对本机连接（`ephemeral` / `persistent`）执行纯本地实时探测；未连接或 `remote` 节点直接返回空闲；
   * - 探测失败时返回 `ok: false`，上层必须按保守原则阻断自动重启而非回退为 `0`。
   */
  public async probeLocalWorkload(): Promise<{
    readonly ok: boolean;
    readonly mode: ConnectionMode | null;
    readonly activeTurnCount: number;
    readonly runningTaskCount: number;
    readonly error?: string;
  }> {
    if (this.state.status !== 'connected' || !this.state.mode) {
      return {
        ok: true,
        mode: this.state.mode,
        activeTurnCount: 0,
        runningTaskCount: 0,
      };
    }
    if (this.state.mode === 'remote') {
      return {
        ok: true,
        mode: 'remote',
        activeTurnCount: 0,
        runningTaskCount: 0,
      };
    }
    try {
      const hs = await this.rpc.handshake();
      const activeTurnCount = Number(hs?.activeTurnCount ?? 0);
      const runningTaskCount = Number(hs?.runningTaskCount ?? 0);
      if (!Number.isFinite(activeTurnCount) || !Number.isFinite(runningTaskCount)) {
        return {
          ok: false,
          mode: this.state.mode,
          activeTurnCount: 0,
          runningTaskCount: 0,
          error: 'Invalid workload counters returned by local daemon handshake.',
        };
      }
      return {
        ok: true,
        mode: this.state.mode,
        activeTurnCount,
        runningTaskCount,
      };
    } catch (err) {
      return {
        ok: false,
        mode: this.state.mode,
        activeTurnCount: 0,
        runningTaskCount: 0,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * 经由已连节点调用 `NodeService.CheckDaemonUpdate` 查询服务自身更新状态。
   */
  public checkDaemonUpdate(channel?: string): Promise<CheckDaemonUpdateResponse__Output> {
    return this.rpc.checkDaemonUpdate(channel);
  }

  /**
   * 经由已连节点调用 `NodeService.UpdateDaemon` 流式升级并触发锁接力重启。
   */
  public updateDaemon(
    req: { readonly channel?: string; readonly forceWhenBusy?: boolean; readonly restart?: boolean },
    onProgress: (frame: UpdateDaemonResponse__Output) => void,
  ): Promise<UpdateDaemonResponse__Output | null> {
    return this.rpc.updateDaemon(req, onProgress);
  }

  /**
   * 通过 `ConfigService.UpdateSettings` 同步已连守护服务的持久化更新频道，
   * 并在成功后立即使用服务端返回的生效频道刷新内存连接快照中的 `handshake.releaseChannel`。
   */
  public async updateDaemonChannel(channel: UpdateChannel): Promise<UpdateChannel> {
    const summary = await this.rpc.updateSettings({ updateChannel: channel });
    const effective = normalizeUpdateChannel(summary?.updateChannel) ?? channel;
    if (this.state.status === 'connected' && this.state.handshake) {
      this.updateState({
        handshake: {
          ...this.state.handshake,
          releaseChannel: effective,
        },
      });
    }
    return effective;
  }

  /** 绑定主进程内置浏览器自动化控制器至底层 `BrowserBridgeService`。 */
  public attachBrowserAutomation(controller: BrowserAutomationController | null): void {
    this.browserAutomation = controller;
    this.rpc.setBrowserAutomationController(controller);
  }

  /** 上报当前渲染层激活会话 ID 给 Daemon Browser Use 路由仲裁器。 */
  public reportActiveBrowserSession(sessionId: string): void {
    this.rpc.reportActiveBrowserSession(sessionId);
  }

  /** 将内置浏览器控制态变更推送至 Daemon。 */
  public publishBrowserTabState(event: BrowserControlStateEvent): void {
    this.rpc.publishBrowserTabState(event);
  }

  /** 当会话已打开的内置浏览器标签页列表变化时触发防抖心跳同步至 Daemon。 */
  public notifyBrowserTabsChanged(): void {
    this.rpc.notifyBrowserTabsChanged();
  }

  /** 绑定主进程电脑控制协调器至 `ComputerBridgeService` 与通知分发链路。 */
  public attachComputerController(controller: ComputerController | null): void {
    this.computerController = controller;
    this.rpc.setComputerController(controller);
    if (controller) {
      controller.setConnectionContext({
        connected: this.state.status === 'connected',
        isLocalTransport: Boolean(
          this.state.status === 'connected' && this.state.isLocalTransport,
        ),
      });
    }
  }

  /** 绑定本机随包守护服务同步门控，使冷启动硬性更新在广播 `connected` 前原子完成。 */
  public attachLocalDaemonSyncGate(gate: LocalDaemonSyncGate | null): void {
    this.localDaemonSyncGate = gate;
  }

  /**
   * 仅停止当前活跃的临时边车与 RPC 通道（供主进程原子替换 `~/.verdor/bin/verdor(.exe)` 前释放句柄），
   * 并同步将连接状态置为 `disconnected`，绝不保留已停止边车的陈旧 `connected` 状态。
   */
  public async stopEphemeralSidecarForUpgrade(): Promise<void> {
    await this.teardownActiveTransport();
    this.updateState({
      status: 'disconnected',
      mode: null,
      isLocalTransport: false,
      transportLabel: '',
      endpointAddress: '',
      handshake: null,
      harnesses: [],
      error: null,
      connectedAtUnixMs: null,
    });
  }

  /**
   * 复用最近一次连接配置尝试重连当前节点（用于服务升级重启后自动重新握手刷新版本号）。
   */
  public async reconnectLastNode(): Promise<ConnectionState> {
    if (this.lastHubNodeTarget) {
      const target = this.lastHubNodeTarget;
      const res = await this.connectHubNode(target.daemonId, { hubUrl: target.hubUrl });
      if (res.ok && res.connectionState) {
        return res.connectionState;
      }
      return this.getState();
    }
    if (!this.lastConnectConfig) {
      return this.getState();
    }
    return this.connect(this.lastConnectConfig);
  }

  /**
   * 获取连接模式的中文可读名称。
   *
   * @param mode - 官方连接模式标识
   * @returns 对应的中文展示文本
   */
  public static getModeDisplayName(mode: ConnectionMode): string {
    return getConnectionModeDisplayName(mode);
  }
}

function normalizeMainHandshakeResponse(
  raw: HandshakeResponse__Output,
): HandshakeResponse__Output {
  return {
    protocolVersion: typeof raw.protocolVersion === 'number' ? raw.protocolVersion : 1,
    daemonId: raw.daemonId ?? '',
    daemonEpoch: raw.daemonEpoch ?? '',
    hostname: raw.hostname ?? '',
    capabilities: Array.isArray(raw.capabilities) ? raw.capabilities : [],
    ephemeral: Boolean(raw.ephemeral),
    daemonVersion: raw.daemonVersion ?? '',
    daemonOs: raw.daemonOs ?? '',
    daemonArch: raw.daemonArch ?? '',
    releaseChannel: raw.releaseChannel ?? '',
    installKind: raw.installKind ?? 'DAEMON_INSTALL_KIND_UNSPECIFIED',
    updatable: Boolean(raw.updatable),
    updateBlockedReason: raw.updateBlockedReason ?? '',
    remoteUpdateAllowed: Boolean(raw.remoteUpdateAllowed),
    activeTurnCount: typeof raw.activeTurnCount === 'number' ? raw.activeTurnCount : 0,
    runningTaskCount: typeof raw.runningTaskCount === 'number' ? raw.runningTaskCount : 0,
  };
}

function safeNormalizeHubUrl(raw: string): string {
  try {
    return normalizeHubUrl(raw);
  } catch {
    return raw.trim().replace(/\/+$/, '').toLowerCase();
  }
}

function normalizeDaemonRelayState(raw: string): HubDaemonRelayState {
  const lower = (raw ?? '').trim().toLowerCase();
  switch (lower) {
    case 'disconnected':
    case 'connecting':
    case 'connected':
    case 'revoked':
    case 'stopped':
      return lower;
    default:
      return 'unknown';
  }
}

function mapHubRelayStatusResponse(
  res: GetHubRelayStatusResponse__Output | null | undefined,
): HubDaemonRelayEntry[] {
  if (!res) {
    return [];
  }
  const items = Array.isArray(res.hubs) ? res.hubs : [];
  if (items.length > 0) {
    return items
      .filter((item) => Boolean(item?.hubEndpoint?.trim()))
      .map((item) => ({
        hubEndpoint: safeNormalizeHubUrl(item.hubEndpoint),
        configured: Boolean(item.configured),
        state: normalizeDaemonRelayState(item.state),
        lastReason: item.lastReason ?? '',
        tokenPrefix: item.tokenPrefix ?? '',
      }));
  }
  if (res.configured && res.hubEndpoint?.trim()) {
    return [
      {
        hubEndpoint: safeNormalizeHubUrl(res.hubEndpoint),
        configured: true,
        state: normalizeDaemonRelayState(res.state),
        lastReason: res.lastReason ?? '',
        tokenPrefix: res.tokenPrefix ?? '',
      },
    ];
  }
  return [];
}

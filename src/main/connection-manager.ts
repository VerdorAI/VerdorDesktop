/**
 * `[Main]` 协调桌面端多设备并行连接池、零配置智能选路、单路代次围栏切流、本地探测与
 * RPC 流事件透传的核心门面（`design/0001`、`design/0004`、`design/0033`、`design/0034`、`design/0085`、`design/0089`、`design/0094`）。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，编排 `daemon/`、`storage/`、`routing/`、`transport/` 与 `rpc/`
 * 五层子系统：
 * 1. **多槽位并行连接池**：维护 `Map<DeviceId, ManagedDeviceSlot>`（软并发上限 `6` / 硬上限 `12`），
 *    单台设备断连或切链绝不影响其余健康设备；
 * 2. **统一设备身份与两阶段晋升**：通过 {@link DeviceRegistry} 以 `daemon_id` 唯一归并本机、
 *    多 VerdorHub 与手动档案，自动将未握手 `profile:<id>` 晋升为真实 `daemon_id`，并将本机去重锁死 `local_uds`；
 * 3. **零配置直连授信与智能选路**：首次经 TOFU 校验的 Hub E2EE 建连后异步签发每端专属 `vdir_` 并落盘
 *    `safeStorage`；后续通过 {@link RouteOrchestrator} 执行延迟申请 Hub 票据的 Staggered Happy-Eyeballs
 *    与 {@link CutoverFenceController} 单路代次围栏无损升迁；
 * 4. **安全隔离硬锁**：
 *    - `ComputerController` 严格硬锁唯一本机 `local_uds` 槽位 `localNodeId`，丢弃一切非本机节点的
 *      `computerControlState` / `configChanged` 通知；
 *    - 随包基线门控 `localDaemonSyncGate` 仅作用于本机槽位，绝不触发于远端设备。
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
  HubNodeInfo,
} from '../shared/contracts/apis/hub';
import {
  base64ToBytes,
  bytesToBase64,
  CURVE25519_PUBKEY_BYTES,
  normalizeHubUrl,
  PubKeyMismatchError,
  verifyTofuPubKey,
} from '../shared/relay';
import {
  buildProxyEndpointKey,
  DEFAULT_ROUTING_POLICY,
  sanitizeRoutingPolicy,
  type CheckDaemonUpdateResponse__Output,
  type ConnectionConfig,
  type ConnectionMode,
  type ConnectionState,
  type CreateDirectPairLinkResultDto,
  type DeviceActiveLinkKind,
  type DeviceRecord,
  type DeviceRouteProbeResultDto,
  type DevicesStateSnapshot,
  type DeviceUserMetadata,
  type DirectCredentialSummaryDto,
  type DirectEndpointHintDto,
  type DirectEndpointsChangedNotice__Output,
  type DirectLinkKind,
  type HandshakeResponse__Output,
  type HarnessInfo__Output,
  type LocalDaemonProbeResult,
  type LocalNetworkProxyStateDto,
  type NoticeFrame__Output,
  type RoutingPolicy,
  type SessionServerFrame__Output,
  type SshTunnelRemoteConfig,
  type UpdateDaemonResponse__Output,
  type UpdateLocalNetworkProxyInput,
  type WithNodeId,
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
import {
  CutoverFenceController,
  DeviceRegistry,
  dialOfflineDirectPair,
  filterSafeDirectEndpoints,
  formatDeviceTransportLabel,
  PROFILE_TEMP_DEVICE_PREFIX,
  raceStaggeredRoutes,
  resolveRouteBucketOrder,
  RouteOrchestrator,
  type ManagedRouteContext,
} from './routing';
import {
  DEFAULT_NODE_ID,
  HubRpcService,
  VerdorRpcFacade,
  type NodeRpcConnection,
} from './rpc';
import {
  DesktopStore,
  DirectCredentialsStore,
  HubSessionStore,
  KnownDaemonsStore,
  ProxyCredentialsStore,
  type SafeStorageAdapter,
  type StoredDirectCredential,
} from './storage';
import {
  ProxyManager,
  readLocalDaemonProxyAuthSafely,
  type ElectronAppLike,
  type ElectronNetModuleLike,
  type ElectronSessionModuleLike,
} from './network/proxy-manager';
import {
  NODE_LIVENESS_PROBE_TIMEOUT_MS,
  NodeLivenessController,
} from './node-liveness-controller';
import type { HubE2eeDialDeps, TransportTarget } from './transport';

/** Electron `powerMonitor` 最小休眠唤醒监听子集（支持测试注入与无 Electron 环境安全判空）。 */
export interface ElectronPowerMonitorLike {
  on(event: 'resume', listener: () => void): unknown;
  off?(event: 'resume', listener: () => void): unknown;
  removeListener?(event: 'resume', listener: () => void): unknown;
}

// ==============================
// 导出常量、配置接口与主进程连接管理器
// ==============================

/** 多设备并行连接池软并发上限（界面温和提示阈值）。 */
export const MAX_SOFT_CONCURRENT_DEVICES = 6;

/** 多设备并行连接池硬并发上限（超过时拒绝继续新增并行连接）。 */
export const MAX_HARD_CONCURRENT_DEVICES = 12;

/** 自动续期直连 `vdir_` 凭据的提前阈值（距离过期不足 7 天时静默续签）。 */
const DIRECT_CREDENTIAL_RENEW_LEAD_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * `[Main]` {@link ConnectionManager} 初始化配置选项。
 */
export interface ConnectionManagerOptions {
  homeDir?: string;
  verdorRootDir?: string;
  isolated?: boolean;
  forbiddenLiveVerdorRoots?: readonly string[];
  machineId?: string;
  daemonBinaryPath?: string;
  protoRootDir?: string;
  clientId?: string;
  coalesceWindowMs?: number;
  coalesceMaxBytes?: number;
  hubSafeStorage?: SafeStorageAdapter;
  hubFetchImpl?: typeof globalThis.fetch;
  hubOpenExternalUrl?: (url: string) => Promise<void> | void;
  hubDialDeps?: Omit<HubE2eeDialDeps, 'hubService' | 'tofuStore'>;
  proxyManager?: ProxyManager;
  proxyElectronSession?: ElectronSessionModuleLike;
  proxyElectronApp?: ElectronAppLike;
  proxyElectronNet?: ElectronNetModuleLike;
  proxyWakeThrottleMs?: number;
  /** 可选注入 Electron `powerMonitor`（用于系统休眠唤醒主动探活及单元测试）。 */
  powerMonitor?: ElectronPowerMonitorLike | null;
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
  readonly releaseStagedForSync: () => Promise<void>;
  readonly redialAfterSync: () => Promise<HandshakeResponse__Output>;
  readonly isCancelled: () => boolean;
}

/** `[Main]` 本地连接握手后同步门控返回结果。 */
export interface LocalDaemonSyncAfterHandshakeResult {
  readonly updatedHandshake?: HandshakeResponse__Output;
  readonly blockedBusy?: boolean;
}

/**
 * `[Main]` 注入 {@link ConnectionManager} 的本机随包守护服务启动同步门控（仅锁定本机 `local_uds` 槽位）。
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

interface ManagedDeviceSlot {
  deviceId: string;
  daemonId: string | null;
  poolNodeId: string;
  isLocal: boolean;
  mode: ConnectionMode;
  isLocalTransport: boolean;
  activeLinkKind: DeviceActiveLinkKind;
  transportLabel: string;
  endpointAddress: string;
  handshake: HandshakeResponse__Output | null;
  harnesses: HarnessInfo__Output[];
  status: ConnectionState['status'];
  error: string | null;
  connectedAtUnixMs: number | null;
  latencyMs: number | null;
  reconnecting: boolean;
  reconnectAttempt: number;
  lastPingUnixMs: number | null;
  lastHeartbeatUnixMs: number | null;
  reconnectSinceUnixMs: number | null;
  passiveDisconnect: boolean;
  hubUrl: string | null;
  profileId?: string;
  sshConfig?: SshTunnelRemoteConfig;
  lastRouteSwitchAtUnixMs: number | null;
  lastRouteSwitchReason: string | null;
  directEndpointsOverride?: DirectEndpointHintDto[];
  directCertSha256Override?: string;
  transportGen: number;
  unbindTransportLifecycle: (() => void) | null;
}

const MAX_RECENT_SIDECAR_EXITS = 5;
const MAX_SIDECAR_EXIT_STDERR_CHARS = 8192;
const DEFAULT_PROXY_WAKE_THROTTLE_MS = 150;

/**
 * `[Main]` 统一管理多设备并行连接池、智能选路与切流、本机探测及 RPC 流事件转发的核心类。
 */
export class ConnectionManager extends EventEmitter {
  private readonly paths: ResolvedVerdorPaths;
  private readonly store: DesktopStore;
  private readonly knownDaemons: KnownDaemonsStore;
  private readonly hubSessionStore: HubSessionStore;
  private readonly directCredentialsStore: DirectCredentialsStore;
  private readonly proxyCredentialsStore: ProxyCredentialsStore;
  private readonly proxyManager: ProxyManager;
  private readonly hubService: HubRpcService;
  private readonly rpc: VerdorRpcFacade;
  private readonly deviceRegistry: DeviceRegistry;
  private readonly cutoverFence: CutoverFenceController;
  private readonly routeOrchestrator: RouteOrchestrator;
  private readonly livenessController: NodeLivenessController;
  private readonly powerMonitorRef: ElectronPowerMonitorLike | null;
  private readonly onPowerResumeBound: () => void;
  private localProxyConvergeChain: Promise<void> = Promise.resolve();
  private readonly proxyWakeThrottleMs: number;
  private readonly proxyWakeInFlight = new Set<string>();
  private proxyWakeTimer: ReturnType<typeof setTimeout> | null = null;
  private lastProxyCoreKey: string;
  private lastProxyCoreRevision: number;
  private readonly onProxyStateChangedBound: (next: LocalNetworkProxyStateDto) => void;

  private sidecar: EphemeralSidecar;
  private readonly explicitDaemonBinary?: string;
  private readonly protoRootDir?: string;
  private readonly isolated: boolean;
  private readonly forbiddenLiveVerdorRoots: readonly string[];
  private readonly overrideHomeEnv: boolean;
  private readonly recentSidecarExits: SidecarExitDiagnosticEntry[] = [];

  private readonly slots = new Map<string, ManagedDeviceSlot>();
  private readonly enrollingCredentials = new Set<string>();
  private localNodeId: string | null = null;
  private focusedNodeId: string | null = null;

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
  private pendingHubDial = false;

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
    this.directCredentialsStore = new DirectCredentialsStore(
      this.paths.desktopDirectCredentialsFile,
      options.hubSafeStorage,
    );
    this.proxyCredentialsStore = new ProxyCredentialsStore(
      this.paths.desktopProxyCredentialsFile,
      options.hubSafeStorage,
    );
    this.proxyManager =
      options.proxyManager ??
      new ProxyManager({
        store: this.store,
        credentials: this.proxyCredentialsStore,
        electronSession: options.proxyElectronSession,
        electronApp: options.proxyElectronApp,
        electronNet: options.proxyElectronNet,
      });
    this.hubService = new HubRpcService({
      sessionStore: this.hubSessionStore,
      knownDaemons: this.knownDaemons,
      fetchImpl: options.hubFetchImpl ?? this.proxyManager.createMainFetch(),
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
      directTlsProxyResolver: (host, port) => this.proxyManager.resolveDirectTlsProxy(host, port),
    });

    this.deviceRegistry = new DeviceRegistry({
      store: this.store,
      directCredentials: this.directCredentialsStore,
    });

    this.cutoverFence = new CutoverFenceController({
      pool: this.rpc.pool,
      streams: this.rpc.streams,
      hasInFlightBrowserCommand: (nodeId) => this.rpc.hasInFlightBrowserCommand(nodeId),
      waitForBrowserCommandIdle: (nodeId, timeoutMs) =>
        this.rpc.waitForBrowserBridgeIdle(nodeId, timeoutMs),
      detachBrowserBridge: (nodeId) => this.rpc.detachBrowserBridgeForCutover(nodeId),
      reattachBrowserBridge: (nodeId) => this.rpc.reattachBrowserBridgeAfterCutover(nodeId),
    });

    this.routeOrchestrator = new RouteOrchestrator({
      getGlobalRoutingPolicy: () => this.getRoutingPolicy(),
      directCredentials: this.directCredentialsStore,
      cutoverFence: this.cutoverFence,
      listActiveRouteContexts: () => this.listActiveRouteContexts(),
      getRouteContext: (deviceId) => this.buildRouteContext(deviceId),
      dialDirectConnection: ({ nodeId, addr, certSha256, bearerToken, timeoutMs }) =>
        this.rpc.pool.dialUnregistered(
          {
            kind: 'direct_tcp',
            config: {
              transport: 'direct_tcp',
              address: addr,
              certSha256,
              bearerToken,
            },
          },
          nodeId,
          { timeoutMs },
        ),
      onRoutePromoted: (info) => {
        this.handleRoutePromoted(info);
      },
      onDirectCredentialStale: (daemonId, reason) => {
        logMainWarn('routing', 'Direct credential marked stale; will refresh via Hub E2EE', {
          daemonId,
          reason,
        });
        this.directCredentialsStore.delete(daemonId);
        this.emitDevicesStateChanged();
      },
      onLocalNetworkPermissionDenied: () => {
        this.emitDevicesStateChanged();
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

    // 底层 RPC StreamHub 事件转发 + 严格安全隔离门控
    this.rpc.on('notice', (frame: WithNodeId<NoticeFrame__Output>) => {
      // 1. 实时感知远端直连网卡变化通知并转发至智能选路器
      if (frame.payload === 'directEndpointsChanged' && frame.directEndpointsChanged) {
        const targetNode = frame.nodeId || this.focusedNodeId || '';
        if (targetNode) {
          this.handleDirectEndpointsChangedNotice(targetNode, frame.directEndpointsChanged);
        }
      }

      // 2. CRITICAL SECURITY LOCK：ComputerController 与本机代理双向收敛严格锁定唯一本机 local_uds 槽位，
      //    坚决丢弃一切来自远端节点的 computerControlState / configChanged 帧！
      if (this.isLocalNoticeNode(frame.nodeId)) {
        if (this.computerController) {
          if (frame.payload === 'computerControlState' && frame.computerControlState) {
            this.computerController.handleDaemonNotice(frame.computerControlState);
          } else if (frame.payload === 'configChanged') {
            void this.computerController.refreshStatus().catch(() => {});
          }
        }
        if (
          frame.payload === 'configChanged' &&
          frame.configChanged?.scope === 'network_proxy'
        ) {
          const targetLocalId = this.localNodeId;
          if (targetLocalId) {
            void this.convergeLocalNetworkProxy(targetLocalId, 'notice').catch((err) => {
              logMainWarn('proxy', 'Failed to converge local network proxy from daemon notice', {
                error: err instanceof Error ? err.message : String(err),
              });
            });
          }
        }
      }

      this.emit('notice', frame);
    });

    this.rpc.on('callbackFrame', (frame) => this.emit('callbackFrame', frame));

    this.rpc.on('sessionFrame', (frame: WithNodeId<SessionServerFrame__Output>) => {
      if (
        this.computerController &&
        frame.event === 'turnSettled' &&
        this.isLocalNoticeNode(frame.nodeId)
      ) {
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

    this.livenessController = new NodeLivenessController({
      getSlotView: (deviceId) => {
        const slot = this.slots.get(deviceId);
        if (!slot) return null;
        return {
          transportGen: slot.transportGen,
          status: slot.status,
          mode: slot.mode,
          activeLinkKind: slot.activeLinkKind,
          daemonEpoch: slot.handshake?.daemonEpoch ?? '',
          isEphemeralSidecarExited:
            slot.mode === 'ephemeral' && this.sidecar.getPid() === null,
        };
      },
      probeHandshake: (deviceId, timeoutMs) => {
        const slot = this.slots.get(deviceId);
        return this.rpc.probeNodeHandshake(slot?.poolNodeId ?? deviceId, timeoutMs);
      },
      confirmLivenessProbe: (deviceId, noticeGen) => {
        const slot = this.slots.get(deviceId);
        return this.rpc.confirmNodeLivenessProbe(slot?.poolNodeId ?? deviceId, noticeGen);
      },
      stopWatchNotices: (deviceId) => {
        const slot = this.slots.get(deviceId);
        this.rpc.stopWatchNotices(slot?.poolNodeId ?? deviceId);
      },
      restartWatchNotices: (deviceId) => {
        const slot = this.slots.get(deviceId);
        if (!slot || slot.status !== 'connected') return;
        this.rpc.startWatchNotices(0, slot.poolNodeId);
      },
      redialSshTransport: (deviceId) => this.redialSshSlotTransport(deviceId),
      refreshAfterEpochChange: (deviceId, freshHs) =>
        this.refreshSlotAfterEpochChange(deviceId, freshHs),
      onHeartbeatConfirmed: (deviceId, receivedAtUnixMs) => {
        const slot = this.slots.get(deviceId);
        if (!slot || slot.status !== 'connected') return;
        slot.lastHeartbeatUnixMs = receivedAtUnixMs;
        this.syncRegistryRuntime(slot);
        if (this.focusedNodeId === slot.deviceId) {
          this.state = {
            ...this.state,
            lastHeartbeatUnixMs: receivedAtUnixMs,
          };
        }
      },
      onReconnectingChanged: (deviceId, update) => {
        const slot = this.slots.get(deviceId);
        if (!slot || slot.status !== 'connected') return;
        slot.reconnecting = update.reconnecting;
        slot.reconnectAttempt = update.attempt;
        slot.reconnectSinceUnixMs = update.reconnectSinceUnixMs;
        if (update.lastHeartbeatUnixMs !== undefined) {
          slot.lastHeartbeatUnixMs = update.lastHeartbeatUnixMs;
        }
        if (!update.reconnecting) {
          slot.error = null;
          slot.passiveDisconnect = false;
        }
        this.syncRegistryRuntime(slot);
        if (this.focusedNodeId === slot.deviceId) {
          this.updateState({
            reconnecting: slot.reconnecting,
            reconnectAttempt: slot.reconnectAttempt,
            reconnectSinceUnixMs: slot.reconnectSinceUnixMs,
            ...(update.lastHeartbeatUnixMs !== undefined
              ? { lastHeartbeatUnixMs: update.lastHeartbeatUnixMs }
              : {}),
            ...(!update.reconnecting ? { error: null, passiveDisconnect: false } : {}),
          });
        }
        this.emitDevicesStateChanged();
      },
      onTerminalFailure: (deviceId, errorMessage) =>
        this.handleSlotTerminalFailure(deviceId, errorMessage, {
          passiveLivenessFailure: true,
        }),
    });

    this.rpc.on('nodeLiveness', (event) => {
      this.livenessController.handleNoticeLivenessEvent(event);
    });

    this.onPowerResumeBound = () => {
      this.livenessController.handlePowerResume();
    };
    this.powerMonitorRef =
      options.powerMonitor !== undefined ? options.powerMonitor : resolveElectronPowerMonitorSafely();
    if (this.powerMonitorRef && typeof this.powerMonitorRef.on === 'function') {
      this.powerMonitorRef.on('resume', this.onPowerResumeBound);
    }

    this.proxyWakeThrottleMs = Math.max(
      0,
      options.proxyWakeThrottleMs ?? DEFAULT_PROXY_WAKE_THROTTLE_MS,
    );
    this.lastProxyCoreKey = buildProxyCoreSignature(this.proxyManager.getLocalState());
    this.lastProxyCoreRevision = this.proxyManager.getCoreRevision();
    this.onProxyStateChangedBound = (next) => {
      this.handleProxyStateChanged(next);
    };
    this.proxyManager.on('stateChanged', this.onProxyStateChangedBound);
  }

  // ==============================
  // 访问器与基础组件获取接口
  // ==============================

  /** 获取底层 RPC 门面实例。 */
  public getBridge(): VerdorRpcFacade {
    return this.rpc;
  }

  /** 获取底层 RPC 门面实例（{@link getBridge} 的语义别名）。 */
  public getRpc(): VerdorRpcFacade {
    return this.rpc;
  }

  /** 获取桌面端非密本地持久化存储实例。 */
  public getStore(): DesktopStore {
    return this.store;
  }

  /** 获取主进程 VerdorHub 控制面 RPC 与会话服务单例。 */
  public getHubService(): HubRpcService {
    return this.hubService;
  }

  /** 获取主进程本地 `0600` TOFU 公钥信任库存储实例。 */
  public getKnownDaemonsStore(): KnownDaemonsStore {
    return this.knownDaemons;
  }

  /** 获取主进程 `safeStorage` 直连凭据加密存储实例。 */
  public getDirectCredentialsStore(): DirectCredentialsStore {
    return this.directCredentialsStore;
  }

  /** 获取主进程 `safeStorage` 代理凭据加密存储实例（`design/0089`）。 */
  public getProxyCredentialsStore(): ProxyCredentialsStore {
    return this.proxyCredentialsStore;
  }

  /** 获取主进程网络代理统一管理器（`design/0089`）。 */
  public getProxyManager(): ProxyManager {
    return this.proxyManager;
  }

  /**
   * 更新本机桌面端网络代理配置；若本机 UDS Daemon 在线，则立即同步推送并消除待收敛标记，
   * 绝不串写任何远端设备。
   *
   * @remarks
   * - 与 {@link convergeLocalNetworkProxy} 串行排入同一 `localProxyConvergeChain`，杜绝通知回写竞态；
   * - 尊重调用方传入的 `req.markPendingSync === false`（如前端已先完成本机 Daemon RPC 写回后的本地同步）
   *   及仅修改桌面专属 `applyToBrowser` 的场景，严禁重复调用 `rpc.updateSettings`；
   * - 仅当 `req.clearAuth === true` 时才向 Daemon 下发 `clearAuth: true`，绝不因本地未存密误删 Daemon
   *   `auth.json` 中的 `${ENV_VAR}` 凭据。
   */
  public updateLocalNetworkProxy(
    req: UpdateLocalNetworkProxyInput,
  ): Promise<LocalNetworkProxyStateDto> {
    const task = this.localProxyConvergeChain.then(async () => {
      const hasDaemonFields = hasDaemonProxyFieldChanges(req);
      if (req.markPendingSync === false || !hasDaemonFields) {
        return this.proxyManager.updateLocalConfig({
          ...req,
          markPendingSync: false,
        });
      }

      const localState = await this.proxyManager.updateLocalConfig({
        ...req,
        markPendingSync: true,
      });
      const localId = this.localNodeId;
      const localSlot = localId ? this.slots.get(localId) : null;
      if (
        localId &&
        localSlot &&
        localSlot.isLocal &&
        localSlot.status === 'connected' &&
        this.rpc.isLocalUdsTransport(localId)
      ) {
        try {
          const patch = this.proxyManager.buildDaemonSyncPatch(req.clearAuth === true);
          const updatedSummary = await this.rpc.updateSettings({ networkProxy: patch }, localId);
          const daemonUpdatedAt = Number(updatedSummary.networkProxy?.updatedAtUnixMs || '0') || 0;
          return this.proxyManager.markSyncedToLocalDaemon(daemonUpdatedAt || undefined);
        } catch (err) {
          logMainWarn('proxy', 'Failed to push local network proxy update to local daemon', {
            localNodeId: localId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      return localState;
    });
    this.localProxyConvergeChain = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  /**
   * 仅针对本机 `local_uds` 节点执行 Desktop ↔ Local Daemon 网络代理双向收敛（`design/0089`）。
   *
   * @remarks
   * - 握手阶段：若桌面端在离线期间存在待推更新且 `localUpdatedAt >= daemonUpdatedAt`，推送至本机 Daemon 并清标；
   * - 通知阶段：若本地存在时间戳更新的未推变更（`pendingSyncToLocalDaemon && localUpdatedAt > daemonUpdatedAt`），
   *   跳过用旧 Daemon 快照覆写本地；
   * - 否则回写 `DesktopStore`（保留 `applyToBrowser`），且在 `authConfigured` 变更时仅由同机安全只读
   *   `~/.verdor/daemon/auth.json`（校验 `0600` + 禁软链）刷新 `ProxyCredentialsStore`，全程零 gRPC 传密。
   */
  public convergeLocalNetworkProxy(
    localNodeId: string,
    trigger: 'handshake' | 'notice' = 'handshake',
  ): Promise<void> {
    const task = this.localProxyConvergeChain.then(async () => {
      const resolvedLocalId = localNodeId.trim();
      if (!resolvedLocalId || this.localNodeId !== resolvedLocalId) {
        return;
      }
      const slot = this.slots.get(resolvedLocalId);
      if (
        !slot ||
        !slot.isLocal ||
        slot.status !== 'connected' ||
        !this.rpc.isLocalUdsTransport(resolvedLocalId)
      ) {
        return;
      }

      const summary = await this.rpc.getConfigSummary(resolvedLocalId);
      const daemonProxy = summary.networkProxy;
      if (!daemonProxy) {
        return;
      }

      const localPref = this.proxyManager.getConfig();
      const localUpdatedAt = localPref.updatedAtUnixMs || 0;
      const daemonUpdatedAt = Number(daemonProxy.updatedAtUnixMs || '0') || 0;

      if (
        trigger === 'handshake' &&
        localPref.pendingSyncToLocalDaemon &&
        localUpdatedAt >= daemonUpdatedAt
      ) {
        const patch = this.proxyManager.buildDaemonSyncPatch(daemonProxy.authConfigured);
        const updated = await this.rpc.updateSettings({ networkProxy: patch }, resolvedLocalId);
        const nextTs = Number(updated.networkProxy?.updatedAtUnixMs || '0') || undefined;
        this.proxyManager.markSyncedToLocalDaemon(nextTs);
        return;
      }

      if (
        trigger === 'notice' &&
        localPref.pendingSyncToLocalDaemon &&
        localUpdatedAt > daemonUpdatedAt
      ) {
        return;
      }

      const daemonEndpointKey = buildProxyEndpointKey(daemonProxy);
      const daemonCred =
        daemonProxy.authConfigured && daemonEndpointKey
          ? readLocalDaemonProxyAuthSafely(this.paths.daemonDir, daemonEndpointKey)
          : null;
      await this.proxyManager.applyConvergedFromLocalDaemon(daemonProxy, daemonCred);
    });
    this.localProxyConvergeChain = task.catch(() => undefined);
    return task;
  }

  /** 获取多设备权威身份注册表。 */
  public getDeviceRegistry(): DeviceRegistry {
    return this.deviceRegistry;
  }

  /** 获取多路径智能选路编排器。 */
  public getRouteOrchestrator(): RouteOrchestrator {
    return this.routeOrchestrator;
  }

  /** 获取节点级独立保活控制器（`design/0094`）。 */
  public getLivenessController(): NodeLivenessController {
    return this.livenessController;
  }

  /** 获取单路代次围栏切流控制器。 */
  public getCutoverFence(): CutoverFenceController {
    return this.cutoverFence;
  }

  /** 获取当前实例解析后的 `~/.verdor` 目录及文件绝对路径集合。 */
  public getPaths(): ResolvedVerdorPaths {
    return this.paths;
  }

  /** 获取当前聚焦的活跃设备 `nodeId`（缺省未连接时返回 `null`）。 */
  public getFocusedNodeId(): string | null {
    return this.focusedNodeId;
  }

  /** 切换当前聚焦设备 `nodeId`（更新默认 RPC 路由目标与向后兼容的 `stateChanged` 快照，不断开任何设备）。 */
  public setFocusedNodeId(nodeId: string | null): void {
    const trimmed = nodeId?.trim() || null;
    if (!trimmed) {
      this.focusedNodeId = null;
      this.rpc.pool.setActiveNodeId(DEFAULT_NODE_ID);
      return;
    }
    const resolved = this.deviceRegistry.resolveDeviceId(trimmed);
    const slot = this.slots.get(resolved);
    this.focusedNodeId = resolved;
    this.rpc.pool.setActiveNodeId(slot?.poolNodeId ?? resolved);
    if (slot) {
      this.syncPrimaryStateFromSlot(slot);
    }
  }

  /** 获取当前锁定的本机 `local_uds` 设备 `nodeId`（未连接本机时返回 `null`）。 */
  public getLocalNodeId(): string | null {
    return this.localNodeId;
  }

  /** 动态更新底层 gRPC 连接池全部出站请求的 `x-verdor-locale` 语言头。 */
  public setClientLocale(rawLocale: string): string {
    return this.rpc.setClientLocale(rawLocale);
  }

  /** 返回当前连接管理器是否运行在非打包开发/测试隔离态。 */
  public isIsolatedRuntime(): boolean {
    return this.isolated;
  }

  /** 返回当前隔离态屏蔽的宿主机真实线上 `~/.verdor` 路径黑名单。 */
  public getForbiddenLiveVerdorRoots(): readonly string[] {
    return this.forbiddenLiveVerdorRoots;
  }

  /** 返回主进程近期捕获的临时边车意外退出 stderr 尾部只读记录。 */
  public getRecentSidecarExits(): readonly SidecarExitDiagnosticEntry[] {
    return [...this.recentSidecarExits];
  }

  /** 返回当前聚焦设备连接状态的防御性浅拷贝快照。 */
  public getState(): ConnectionState {
    return {
      ...this.state,
      harnesses: [...this.state.harnesses],
    };
  }

  /** 获取当前运行中的隔离临时边车子进程 PID。 */
  public getEphemeralSidecarPid(): number | null {
    return this.sidecar.getPid();
  }

  /** 获取本次 `ephemeral` 临时边车实际启动所使用的可执行文件绝对路径。 */
  public getResolvedDaemonBinPath(): string | null {
    return this.resolvedDaemonBinPath ?? this.sidecar.getBinaryPath();
  }

  // ==============================
  // 多设备池、路由策略与直连凭据管理接口（Stage 2A / 2B）
  // ==============================

  /** 返回当前全局连接路由策略。 */
  public getRoutingPolicy(): RoutingPolicy {
    try {
      const prefs = this.store.loadPreferences();
      return sanitizeRoutingPolicy(prefs.routing, DEFAULT_ROUTING_POLICY);
    } catch {
      return DEFAULT_ROUTING_POLICY;
    }
  }

  /** 获取归并后的全部已知设备快照列表。 */
  public listDevices(): DeviceRecord[] {
    return this.deviceRegistry.listDevices();
  }

  /** 刷新来自已配对 VerdorHub 的节点目录并同步更新注册表，返回最新设备快照。 */
  public async refreshHubDevices(hubUrl?: string): Promise<DeviceRecord[]> {
    try {
      const nodes = await this.hubService.listMyNodes(hubUrl);
      this.deviceRegistry.setHubNodes(nodes);
      this.emitDevicesStateChanged();
    } catch {
      // Hub 未接入或离线时安全保留已有本地与缓存视图
    }
    return this.deviceRegistry.listDevices();
  }

  /** 构造当前多设备连接池与路由策略完整快照。 */
  public getDevicesState(): DevicesStateSnapshot {
    const devices = this.deviceRegistry.listDevices();
    const activeDeviceIds = devices
      .filter((d) => d.status === 'connected')
      .map((d) => d.deviceId);
    return {
      devices,
      routingPolicy: this.getRoutingPolicy(),
      localDeviceId: this.localNodeId ?? this.deviceRegistry.getLocalDaemonId(),
      activeDeviceIds,
      maxSoftConcurrent: MAX_SOFT_CONCURRENT_DEVICES,
      maxHardConcurrent: MAX_HARD_CONCURRENT_DEVICES,
    };
  }

  /** 更新并持久化全局连接路由策略，并刷新全部远端活跃设备的后台升迁调度。 */
  public setRoutingPolicy(policy: Partial<RoutingPolicy>): RoutingPolicy {
    const updatedPrefs = this.store.updatePreferences({
      routing: sanitizeRoutingPolicy(policy, this.getRoutingPolicy()),
    });
    const effective = sanitizeRoutingPolicy(updatedPrefs.routing, DEFAULT_ROUTING_POLICY);
    for (const slot of this.slots.values()) {
      if (slot.isLocal || slot.status !== 'connected') continue;
      if (effective.autoPromote) {
        this.routeOrchestrator.scheduleBackgroundPromotion(slot.deviceId, false);
      } else {
        this.routeOrchestrator.cancelBackgroundPromotion(slot.deviceId);
      }
    }
    this.emitDevicesStateChanged();
    return effective;
  }

  /** 增量更新指定设备的非密个性化元数据并广播最新设备状态。 */
  public updateDeviceMeta(
    deviceId: string,
    patch: Partial<DeviceUserMetadata>,
  ): DeviceRecord {
    const resolved = this.deviceRegistry.resolveDeviceId(deviceId);
    this.store.updateDeviceMeta(resolved, patch);
    if ('routePolicy' in patch && this.slots.has(resolved)) {
      this.routeOrchestrator.scheduleBackgroundPromotion(resolved, false);
    }
    this.emitDevicesStateChanged();
    const record = this.deviceRegistry.getDevice(resolved);
    if (!record) {
      throw new Error(`Device not found after updateDeviceMeta: ${resolved}`);
    }
    return record;
  }

  /** 手动触发单台设备多路径探活，存在更优链路时通过单路代次围栏无损切流。 */
  public probeDeviceRoutes(deviceId: string): Promise<DeviceRouteProbeResultDto> {
    const resolved = this.deviceRegistry.resolveDeviceId(deviceId);
    return this.routeOrchestrator.probeDeviceRoutes(resolved, {
      force: true,
      reason: 'manual_probe',
    });
  }

  /** 列出目标设备上已签发的脱敏客户端直连凭据摘要清单。 */
  public listDirectCredentials(deviceId: string): Promise<DirectCredentialSummaryDto[]> {
    const resolved = this.deviceRegistry.resolveDeviceId(deviceId);
    const poolNodeId = this.slots.get(resolved)?.poolNodeId ?? resolved;
    return this.rpc.listDirectCredentials(poolNodeId);
  }

  /** 吊销目标设备上的某条客户端直连凭据（若命中本端凭据同步清理本地加密缓存）。 */
  public async revokeDirectCredential(
    deviceId: string,
    credentialId: string,
  ): Promise<boolean> {
    const resolved = this.deviceRegistry.resolveDeviceId(deviceId);
    const poolNodeId = this.slots.get(resolved)?.poolNodeId ?? resolved;
    const revoked = await this.rpc.revokeDirectCredential(credentialId, poolNodeId);
    if (revoked) {
      const stored = this.directCredentialsStore.get(resolved);
      if (stored && stored.credentialId === credentialId.trim()) {
        this.directCredentialsStore.delete(resolved);
        this.emitDevicesStateChanged();
      }
    }
    return revoked;
  }

  /** 在目标设备上生成一条一次性高熵离线直连配对链接（`verdor://direct/pair?...#vpair_...`）。 */
  public generateDirectPairLink(
    deviceId: string,
    ttlSec?: number,
  ): Promise<CreateDirectPairLinkResultDto> {
    const resolved = this.deviceRegistry.resolveDeviceId(deviceId);
    const poolNodeId = this.slots.get(resolved)?.poolNodeId ?? resolved;
    return this.rpc.createDirectPairLink(ttlSec, poolNodeId);
  }

  /**
   * 消费离线 `verdor://direct/pair` 配对链接：SSRF 过滤 + Happy-Eyeballs 竞速 +
   * `Bearer vpair_` 换发长期 `vdir_` 并加密落盘，随后立即并行接入该设备。
   */
  public async consumeDirectPairLink(uri: string, alias?: string): Promise<DeviceRecord> {
    const paired = await dialOfflineDirectPair({
      rawUri: uri,
      clientId: this.state.clientId,
      deviceName: os.hostname() || 'VerdorDesktop',
      directCredentials: this.directCredentialsStore,
      exchangeOnEndpoint: async ({
        addr,
        certSha256,
        pairCode,
        clientId,
        deviceName,
        signal,
      }) => {
        if (signal.aborted) {
          throw new Error('Direct pair exchange aborted');
        }
        const conn = await this.rpc.pool.dialUnregistered(
          {
            kind: 'direct_tcp',
            config: {
              transport: 'direct_tcp',
              address: addr,
              certSha256,
              bearerToken: pairCode,
            },
          },
          `__pair_${Date.now()}`,
          { timeoutMs: 3_000 },
        );
        try {
          return await new Promise((resolve, reject) => {
            if (signal.aborted) {
              reject(new Error('Direct pair exchange aborted'));
              return;
            }
            conn.node.issueDirectCredential(
              {
                clientId,
                deviceName,
                clientKind: 'desktop',
                renewCredentialId: '',
              },
              conn.buildMetadata(),
              conn.buildCallOptions(8_000),
              (err, res) => {
                if (err) {
                  reject(err);
                  return;
                }
                if (!res) {
                  reject(new Error('Empty IssueDirectCredentialResponse during direct pair'));
                  return;
                }
                resolve(res);
              },
            );
          });
        } finally {
          await conn.close().catch(() => {});
        }
      },
    });

    const effectiveAlias = alias?.trim() || paired.label?.trim() || '';
    if (effectiveAlias) {
      this.store.updateDeviceMeta(paired.daemonId, { alias: effectiveAlias });
    }
    this.emitDevicesStateChanged();
    return this.connectDevice(paired.daemonId);
  }

  /**
   * 并行连接指定设备（绝不断开其余健康设备）：
   * - 本机设备锁定走 `local_uds`；
   * - 远端设备按全局与单机策略执行延迟票据 Staggered Happy-Eyeballs 选路，支持未握手档案原子晋升与 E2EE 自动授信。
   */
  public async connectDevice(
    deviceId: string,
    opts?: HubConnectNodeOptions & { readonly preserveFocus?: boolean },
  ): Promise<DeviceRecord> {
    const resolvedId = this.deviceRegistry.resolveDeviceId(deviceId);
    if (!resolvedId) {
      throw new Error(tMain('notifications:connection.errors.deviceIdEmpty'));
    }

    const existingConnected = this.slots.get(resolvedId);
    if (
      existingConnected &&
      existingConnected.status === 'connected' &&
      !existingConnected.reconnecting &&
      this.rpc.pool.has(existingConnected.poolNodeId)
    ) {
      if (!opts?.preserveFocus) {
        this.setFocusedNodeId(resolvedId);
      }
      return this.deviceRegistry.getDevice(resolvedId)!;
    }

    // 处于保活 reconnecting 期时禁止短路旧缓存：立即唤醒即时探活/重拨，成功则返回最新握手态，失败则继续全量重拨（design/0094）
    if (
      existingConnected &&
      existingConnected.status === 'connected' &&
      existingConnected.reconnecting
    ) {
      if (existingConnected.activeLinkKind === 'hub_zk_relay') {
        this.rpc.wakeTransportReconnect(existingConnected.poolNodeId);
      }
      const wokeHealthy = await this.livenessController.wakeProbeForNode(resolvedId);
      if (wokeHealthy) {
        if (!opts?.preserveFocus) {
          this.setFocusedNodeId(resolvedId);
        }
        return this.deviceRegistry.getDevice(resolvedId)!;
      }
      if (
        existingConnected.activeLinkKind === 'hub_zk_relay' &&
        this.livenessController.isTunnelReconnecting(resolvedId)
      ) {
        return this.deviceRegistry.getDevice(resolvedId)!;
      }
    }

    // 校验多设备硬并发上限（12 台）
    const activeCount = Array.from(this.slots.values()).filter(
      (s) => s.status === 'connected' && s.deviceId !== resolvedId,
    ).length;
    if (activeCount >= MAX_HARD_CONCURRENT_DEVICES) {
      throw new Error(
        `已达到多设备并行连接硬上限（${MAX_HARD_CONCURRENT_DEVICES} 台），请先断开一台闲置设备后再接入。`,
      );
    }

    const record = this.deviceRegistry.getDevice(resolvedId);
    const isLocalTarget =
      Boolean(record?.isLocal) ||
      Boolean(this.localNodeId && resolvedId === this.localNodeId) ||
      Boolean(this.deviceRegistry.getLocalDaemonId() && resolvedId === this.deviceRegistry.getLocalDaemonId());

    if (isLocalTarget) {
      const prevFocused = this.focusedNodeId;
      const prefs = this.store.loadPreferences();
      const localMode = prefs.localLaunchMode === 'persistent' ? 'persistent' : 'ephemeral';
      const st = await this.connect(
        localMode === 'persistent'
          ? { mode: 'persistent', autoStart: true }
          : { mode: 'ephemeral' },
      );
      if (st.status !== 'connected') {
        throw new Error(st.error || '本机连接失败');
      }
      const localId = this.localNodeId ?? st.handshake?.daemonId ?? resolvedId;
      if (opts?.preserveFocus && prevFocused && prevFocused !== localId && this.slots.has(prevFocused)) {
        this.setFocusedNodeId(prevFocused);
      }
      return this.deviceRegistry.getDevice(localId)!;
    }

    // 查找是否对应手动档案（支持未握手 profile:<id> 与已晋升档案）
    const profiles = this.store.listProfiles();
    const matchedProfile = resolvedId.startsWith(PROFILE_TEMP_DEVICE_PREFIX)
      ? profiles.find((p) => p.id === resolvedId.slice(PROFILE_TEMP_DEVICE_PREFIX.length))
      : profiles.find(
          (p) =>
            p.lastKnownDaemonId === resolvedId ||
            (record?.profileId ? p.id === record.profileId : false),
        );

    const hubNodes = this.deviceRegistry.getHubNodesForDaemon(resolvedId);
    const hasHubRelay = hubNodes.length > 0 || Boolean(opts?.hubUrl);
    const storedCred = this.directCredentialsStore.get(resolvedId);
    const directAuthReady = Boolean(
      storedCred &&
        storedCred.bearerToken &&
        (storedCred.expiresUnixMs === 0 || storedCred.expiresUnixMs > Date.now()),
    );

    const primaryHubNode =
      hubNodes.find((n) => n.online) ?? hubNodes[0] ?? null;
    const verifiedDirect = this.routeOrchestrator.resolveVerifiedDirectEndpoints({
      daemonId: resolvedId,
      hubEndpoints: primaryHubNode?.directEndpoints,
      hubCertSha256: primaryHubNode?.directCertSha256,
      hubMetaTsMs: primaryHubNode?.directMetaTsMs,
      hubMetaSigB64: primaryHubNode?.directMetaSigB64,
      extraEndpoints: record?.directEndpoints,
    });

    const buckets = resolveRouteBucketOrder(
      this.getRoutingPolicy(),
      record?.routePolicy ?? 'inherit',
      {
        isLocal: false,
        directAuthReady,
        hasManualDirectProfile: matchedProfile?.transport === 'direct_tcp',
        hasSshProfile: matchedProfile?.transport === 'ssh_tunnel',
        hasHubRelay,
        localNetworkPermissionDenied:
          this.routeOrchestrator.isLocalNetworkPermissionDenied(),
      },
    );

    let chosenHubUrl: string | null = opts?.hubUrl ? safeNormalizeHubUrl(opts.hubUrl) : null;

    const raceResult = await raceStaggeredRoutes<NodeRpcConnection>({
      daemonId: resolvedId,
      buckets,
      endpoints: verifiedDirect.endpoints,
      directCredential: storedCred,
      dialDirect: async ({ addr, kind, certSha256, bearerToken, serverName, timeoutMs, signal }) => {
        if (signal.aborted) {
          throw new Error('Direct dial aborted');
        }
        const startMs = Date.now();
        const conn = await this.rpc.pool.dialUnregistered(
          {
            kind: 'direct_tcp',
            config: {
              transport: 'direct_tcp',
              address: addr,
              certSha256,
              bearerToken,
              serverName,
            },
          },
          resolvedId,
          { timeoutMs },
        );
        try {
          if (signal.aborted) {
            await conn.close().catch(() => {});
            throw new Error('Direct dial aborted');
          }
          const handshake = await this.handshakeConnection(conn);
          if (
            !resolvedId.startsWith(PROFILE_TEMP_DEVICE_PREFIX) &&
            handshake.daemonId &&
            handshake.daemonId !== resolvedId
          ) {
            throw new Error(`Daemon ID mismatch: expected ${resolvedId}, got ${handshake.daemonId}`);
          }
          return {
            connection: conn,
            handshake,
            linkKind: kind === 'custom' ? 'custom_direct' : kind,
            endpointAddress: addr,
            latencyMs: Math.max(0, Date.now() - startMs),
          };
        } catch (err) {
          await conn.close().catch(() => {});
          throw err;
        }
      },
      dialSsh:
        matchedProfile?.transport === 'ssh_tunnel' &&
        matchedProfile.sshTarget &&
        matchedProfile.remoteSocketPath
          ? async (signal) => {
              if (signal.aborted) throw new Error('SSH dial aborted');
              const startMs = Date.now();
              const conn = await this.rpc.pool.dialUnregistered(
                {
                  kind: 'ssh_tunnel',
                  config: {
                    transport: 'ssh_tunnel',
                    sshTarget: matchedProfile.sshTarget!,
                    remoteSocketPath: matchedProfile.remoteSocketPath!,
                    sshPort: matchedProfile.sshPort,
                    identityFile: matchedProfile.identityFile,
                  },
                },
                resolvedId,
              );
              try {
                const handshake = await this.handshakeConnection(conn);
                return {
                  connection: conn,
                  handshake,
                  linkKind: 'ssh_tunnel',
                  endpointAddress: conn.dialed.endpointAddress,
                  latencyMs: Math.max(0, Date.now() - startMs),
                };
              } catch (err) {
                await conn.close().catch(() => {});
                throw err;
              }
            }
          : undefined,
      // 延迟申请 Hub 票据：仅当高优先直连桶超时/失败或策略指定先走中继时才会执行本回调！
      dialHubRelay: hasHubRelay
        ? async (signal) => {
            if (signal.aborted) throw new Error('Hub relay dial aborted');
            const startMs = Date.now();
            const targetHubUrl = opts?.hubUrl ?? primaryHubNode?.hubUrl;
            const ticket = await this.hubService.openRelaySession(resolvedId, targetHubUrl);
            if (signal.aborted) throw new Error('Hub relay dial aborted');

            if (opts?.trustNewPubKey) {
              const expectedRaw = opts.expectedPubKeyB64?.trim() ?? '';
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
                throw new Error(tMain('notifications:connection.errors.pubkeyMismatch'));
              }
              this.knownDaemons.trustPubKey(
                ticket.hubUrl,
                resolvedId,
                ticket.daemonStaticPubKeyB64,
              );
            }

            await verifyTofuPubKey(
              this.knownDaemons,
              ticket.hubUrl,
              resolvedId,
              ticket.daemonStaticPubKeyBytes,
            );

            chosenHubUrl = ticket.hubUrl;
            const conn = await this.rpc.pool.dialUnregistered(
              {
                kind: 'hub_zk_relay',
                config: {
                  transport: 'hub_zk_relay',
                  hubUrl: ticket.hubUrl,
                  nodeId: resolvedId,
                  relayToken: ticket.clientTicket,
                  daemonStaticPubKey: ticket.daemonStaticPubKeyB64,
                  relayWsPath: ticket.relayWsPath,
                },
              },
              resolvedId,
            );
            try {
              const handshake = await this.handshakeConnection(conn);
              return {
                connection: conn,
                handshake,
                linkKind: 'hub_zk_relay',
                endpointAddress: conn.dialed.endpointAddress,
                latencyMs: Math.max(0, Date.now() - startMs),
              };
            } catch (err) {
              await conn.close().catch(() => {});
              throw err;
            }
          }
        : undefined,
      onDirectCertMismatch: (daemonId) => {
        this.directCredentialsStore.delete(daemonId);
      },
      onLocalNetworkPermissionDenied: (daemonId) => {
        this.routeOrchestrator.markLocalNetworkPermissionDenied(daemonId);
      },
    });

    const winner = raceResult.winner;
    const normalizedHandshake = normalizeMainHandshakeResponse(winner.handshake);
    const finalDeviceId = normalizedHandshake.daemonId || resolvedId;

    // 若为未握手手动档案首次握手成功，执行原子两阶段身份晋升
    if (matchedProfile && resolvedId.startsWith(PROFILE_TEMP_DEVICE_PREFIX) && normalizedHandshake.daemonId) {
      this.deviceRegistry.promoteProfileToDaemonId(
        matchedProfile.id,
        normalizedHandshake.daemonId,
        { hostname: normalizedHandshake.hostname },
      );
    }

    // 原子安装连接句柄至 GrpcClientPool（不断开其他健康设备！）
    const prevConn = this.rpc.pool.swapConnection(finalDeviceId, winner.connection);
    if (prevConn) {
      await prevConn.close().catch(() => {});
    }

    let harnesses: HarnessInfo__Output[] = [];
    try {
      harnesses = await this.rpc.listHarnesses(false, finalDeviceId);
    } catch {
      harnesses = [];
    }

    const transportLabel = formatDeviceTransportLabel(winner.linkKind, 'remote');
    const sshConfigForSlot: SshTunnelRemoteConfig | undefined =
      winner.linkKind === 'ssh_tunnel' &&
      matchedProfile?.transport === 'ssh_tunnel' &&
      matchedProfile.sshTarget &&
      matchedProfile.remoteSocketPath
        ? {
            transport: 'ssh_tunnel',
            sshTarget: matchedProfile.sshTarget,
            remoteSocketPath: matchedProfile.remoteSocketPath,
            sshPort: matchedProfile.sshPort,
            identityFile: matchedProfile.identityFile,
          }
        : undefined;
    const slot = this.commitConnectedSlot({
      deviceId: finalDeviceId,
      daemonId: normalizedHandshake.daemonId || null,
      poolNodeId: finalDeviceId,
      isLocal: false,
      mode: 'remote',
      isLocalTransport: false,
      activeLinkKind: winner.linkKind,
      transportLabel,
      endpointAddress: winner.endpointAddress,
      handshake: normalizedHandshake,
      harnesses,
      latencyMs: winner.latencyMs,
      hubUrl: winner.linkKind === 'hub_zk_relay' ? chosenHubUrl : null,
      profileId: matchedProfile?.id,
      sshConfig: sshConfigForSlot,
      preserveFocus: opts?.preserveFocus,
    });

    // 若经已过 TOFU 核验的 Hub E2EE 接入，异步自动签发/续期直连 vdir_ 凭据
    if (winner.linkKind === 'hub_zk_relay' && normalizedHandshake.daemonId) {
      void this.maybeAutoEnrollDirectCredential(normalizedHandshake.daemonId);
    }

    // 若当前非最高优先链路，启动后台自动升迁探活
    this.routeOrchestrator.scheduleBackgroundPromotion(slot.deviceId, false);

    return this.deviceRegistry.getDevice(slot.deviceId)!;
  }

  /**
   * 单独断开指定设备槽位（绝不影响其余并行在线的设备）。
   */
  public async disconnectDevice(deviceId: string): Promise<void> {
    const resolvedId = this.deviceRegistry.resolveDeviceId(deviceId);
    const slot = this.slots.get(resolvedId);
    if (!slot) {
      return;
    }

    logMainInfo('connection', 'Disconnecting single device slot', {
      deviceId: resolvedId,
      isLocal: slot.isLocal,
      activeLinkKind: slot.activeLinkKind,
    });

    this.routeOrchestrator.cancelBackgroundPromotion(resolvedId);
    this.cutoverFence.clearNode(resolvedId);
    this.livenessController.detachNode(resolvedId);
    slot.transportGen += 1;
    slot.unbindTransportLifecycle?.();
    slot.unbindTransportLifecycle = null;

    this.slots.delete(resolvedId);
    this.deviceRegistry.setSlotRuntime(resolvedId, null);

    if (slot.isLocal) {
      this.localNodeId = null;
      this.resolvedDaemonBinPath = null;
      this.rpc.stopComputerBridge('node_disconnected');
      this.computerController?.setConnectionContext({
        connected: false,
        isLocalTransport: false,
      });
      await this.rpc.disconnectNode(slot.poolNodeId);
      await this.sidecar.stop().catch(() => {});
    } else {
      await this.rpc.disconnectNode(slot.poolNodeId);
    }

    // 若断开的是当前聚焦设备，平滑切往其余健康设备（本机优先）；无其余设备时归位 disconnected
    if (this.focusedNodeId === resolvedId) {
      const nextSlot = this.pickNextHealthySlot();
      if (nextSlot) {
        this.focusedNodeId = nextSlot.deviceId;
        this.rpc.pool.setActiveNodeId(nextSlot.poolNodeId);
        this.syncPrimaryStateFromSlot(nextSlot);
      } else {
        this.focusedNodeId = null;
        this.rpc.pool.setActiveNodeId(DEFAULT_NODE_ID);
        this.activeRemoteTransport = null;
        this.activeHubRelayUrl = null;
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
          latencyMs: null,
          reconnecting: false,
          reconnectAttempt: 0,
          lastPingUnixMs: null,
          lastHeartbeatUnixMs: null,
          reconnectSinceUnixMs: null,
          passiveDisconnect: false,
        });
      }
    }

    this.emitDevicesStateChanged();
  }

  // ==============================
  // 向后兼容的本机探测、三模式连接与 Hub 接入方法
  // ==============================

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
      if (hs.daemonId) {
        this.deviceRegistry.setLocalIdentity({
          daemonId: hs.daemonId,
          hostname: hs.hostname,
          osArch: hs.daemonOs && hs.daemonArch ? `${hs.daemonOs}/${hs.daemonArch}` : undefined,
        });
      }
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
   * 按给定配置连接到常驻 Daemon、临时边车或远端节点（多槽并行兼容：不断开其他无关健康设备）。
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
      // 随包基线门控：严格仅应用于本机 persistent / ephemeral 槽位，绝不触发于远端槽位！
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

      const dialTarget = async (target: TransportTarget) => {
        if (staged) {
          const prevStaged = staged;
          staged = null;
          await prevStaged.discard().catch(() => {});
        }
        const nextStaged = await this.rpc.stageConnect(target, DEFAULT_NODE_ID, {
          preserveOtherNodes: true,
        });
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
      let activeLinkKind: DeviceActiveLinkKind;
      let nextRemoteTransport: string | null = null;
      let nextHubRelayUrl: string | null = null;
      let nextResolvedDaemonBinPath: string | null = null;

      if (config.mode === 'persistent') {
        handshake = await dialPersistentDaemon(ctx, config);
        activeLinkKind = 'local_uds';
      } else if (config.mode === 'ephemeral') {
        handshake = await dialEphemeralSidecar(ctx, config);
        activeLinkKind = 'local_uds';
        nextResolvedDaemonBinPath = candidateSidecar?.getBinaryPath() ?? null;
      } else {
        handshake = await dialRemoteNode(ctx, config);
        nextRemoteTransport = config.remote.transport;
        nextHubRelayUrl =
          config.remote.transport === 'hub_zk_relay'
            ? safeNormalizeHubUrl(config.remote.hubUrl)
            : null;
        activeLinkKind =
          config.remote.transport === 'direct_tcp'
            ? 'custom_direct'
            : config.remote.transport === 'connect_https'
              ? 'connect_https'
              : config.remote.transport === 'ssh_tunnel'
                ? 'ssh_tunnel'
                : 'hub_zk_relay';
      }

      if (dialGen !== this.sessionGeneration) {
        await discardStagedResources();
        return this.getState();
      }

      // 握手后随包基线门控：严格仅限本机槽位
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

      const normalizedHandshake = normalizeMainHandshakeResponse(handshake);
      const isLocalMode = config.mode === 'persistent' || config.mode === 'ephemeral';
      const resolvedDeviceId =
        normalizedHandshake.daemonId ||
        (config.mode === 'remote' && config.remote.transport === 'hub_zk_relay'
          ? config.remote.nodeId
          : DEFAULT_NODE_ID);

      // 若是手动远端档案首次握手，自动执行两阶段身份晋升
      if (config.mode === 'remote' && config.profileId && normalizedHandshake.daemonId) {
        this.deviceRegistry.promoteProfileToDaemonId(
          config.profileId,
          normalizedHandshake.daemonId,
          { hostname: normalizedHandshake.hostname },
        );
      }

      // 若之前存在不同 daemonId 的旧本机槽位（例如 ephemeral 换 persistent），仅清理旧本机槽
      if (isLocalMode && this.localNodeId && this.localNodeId !== resolvedDeviceId) {
        await this.disconnectDevice(this.localNodeId).catch(() => {});
      }

      await activeStaged.commit(resolvedDeviceId, true);
      staged = null;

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
        committedSidecar.setOnUnexpectedExit((info) => {
          const localSlot = this.localNodeId ? this.slots.get(this.localNodeId) : undefined;
          if (this.sidecar !== committedSidecar || localSlot?.mode !== 'ephemeral') {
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
          const sidecarErr = tMain('notifications:connection.errors.sidecarExited', {
            code: String(info.code ?? 'null'),
            signal: String(info.signal ?? 'null'),
          });
          void this.handleSlotTerminalFailure(localSlot.deviceId, sidecarErr, {
            passiveLivenessFailure: true,
          });
        });
        await previousSidecar.stop().catch(() => {});
      } else if (isLocalMode) {
        await this.sidecar.stop().catch(() => {});
      }

      if (dialGen !== this.sessionGeneration) {
        return this.getState();
      }

      this.activeRemoteTransport = nextRemoteTransport;
      this.activeHubRelayUrl = nextHubRelayUrl;
      if (isLocalMode) {
        this.resolvedDaemonBinPath = nextResolvedDaemonBinPath;
      }

      const isLocalUds = isLocalMode && this.rpc.isLocalUdsTransport(resolvedDeviceId);
      const transportLabel = formatDeviceTransportLabel(activeLinkKind, config.mode);

      try {
        this.store.updatePreferences({ lastMode: config.mode });
      } catch {
        // 忽略非致命偏好写入异常
      }

      this.lastConnectConfig = config;
      if (!isHubRelay) {
        this.lastHubNodeTarget = null;
      }

      this.commitConnectedSlot({
        deviceId: resolvedDeviceId,
        daemonId: normalizedHandshake.daemonId || null,
        poolNodeId: resolvedDeviceId,
        isLocal: isLocalMode,
        mode: config.mode,
        isLocalTransport: isLocalUds,
        activeLinkKind,
        transportLabel,
        endpointAddress: activeStaged.endpointAddress || this.rpc.currentEndpoint,
        handshake: normalizedHandshake,
        harnesses,
        latencyMs: null,
        hubUrl: nextHubRelayUrl,
        profileId: config.mode === 'remote' ? config.profileId : undefined,
        sshConfig:
          config.mode === 'remote' && config.remote.transport === 'ssh_tunnel'
            ? config.remote
            : undefined,
      });

      // 若经已过 TOFU 核验的 Hub E2EE 建连，异步自动签发/续期直连 vdir_ 凭据
      if (isHubRelay && normalizedHandshake.daemonId) {
        void this.maybeAutoEnrollDirectCredential(normalizedHandshake.daemonId);
      }
      if (isLocalMode && isLocalUds) {
        void this.convergeLocalNetworkProxy(resolvedDeviceId, 'handshake').catch((err) => {
          logMainWarn('proxy', 'Failed to converge local network proxy after handshake', {
            error: err instanceof Error ? err.message : String(err),
          });
        });
      }
      if (!isLocalMode) {
        this.routeOrchestrator.scheduleBackgroundPromotion(resolvedDeviceId, false);
      }

      return this.getState();
    } catch (err) {
      await discardStagedResources();
      if (dialGen !== this.sessionGeneration) {
        return this.getState();
      }
      const errMsg = err instanceof Error ? err.message : String(err);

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
        await this.disconnectDevice(trimmedDaemonId);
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

  public async unpairHub(hubUrl?: string): Promise<void> {
    const normalizedTarget = hubUrl?.trim() ? safeNormalizeHubUrl(hubUrl) : '';
    const remoteRevokePromise = this.hubService.unpair(hubUrl);

    const relaySlotsToDisconnect: string[] = [];
    for (const slot of this.slots.values()) {
      if (slot.activeLinkKind !== 'hub_zk_relay') continue;
      if (!normalizedTarget || !slot.hubUrl || slot.hubUrl === normalizedTarget) {
        relaySlotsToDisconnect.push(slot.deviceId);
      }
    }

    if (relaySlotsToDisconnect.length > 0 || this.pendingHubDial) {
      this.sessionGeneration += 1;
      this.pendingHubDial = false;
      this.pendingHubRelayUrl = null;
      for (const deviceId of relaySlotsToDisconnect) {
        await this.disconnectDevice(deviceId);
      }
    }

    await remoteRevokePromise;
    this.emitDevicesStateChanged();
  }

  public async disconnect(): Promise<ConnectionState> {
    logMainInfo('connection', 'Disconnecting all active transports', {
      slotCount: this.slots.size,
      previousMode: this.state.mode,
      previousDaemonId: this.state.handshake?.daemonId ?? null,
    });
    this.sessionGeneration += 1;
    this.pendingHubDial = false;
    this.pendingHubRelayUrl = null;
    await this.teardownActiveTransport();
    this.emitDevicesStateChanged();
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

  public async shutdown(): Promise<void> {
    if (this.powerMonitorRef) {
      if (typeof this.powerMonitorRef.off === 'function') {
        this.powerMonitorRef.off('resume', this.onPowerResumeBound);
      } else if (typeof this.powerMonitorRef.removeListener === 'function') {
        this.powerMonitorRef.removeListener('resume', this.onPowerResumeBound);
      }
    }
    this.livenessController.dispose();
    this.proxyManager.off('stateChanged', this.onProxyStateChangedBound);
    if (this.proxyWakeTimer !== null) {
      clearTimeout(this.proxyWakeTimer);
      this.proxyWakeTimer = null;
    }
    this.proxyWakeInFlight.clear();
    this.proxyManager.dispose();
    this.routeOrchestrator.dispose();
    this.hubService.cancelPendingOAuthFlow();
    await this.disconnect();
    await this.cutoverFence.waitForAllDrains();
  }

  /** {@link shutdown} 的语义别名（清理 `powerMonitor`、保活定时器与全部连接资源）。 */
  public dispose(): Promise<void> {
    return this.shutdown();
  }

  public async refreshHarnesses(
    forceProbe = true,
    nodeId?: string,
  ): Promise<HarnessInfo__Output[]> {
    const targetId = nodeId?.trim() || this.focusedNodeId;
    const gen = this.sessionGeneration;
    const harnesses = await this.rpc.listHarnesses(forceProbe, targetId || undefined);
    if (gen !== this.sessionGeneration && !nodeId) {
      return this.state.harnesses;
    }
    if (targetId && this.slots.has(targetId)) {
      const slot = this.slots.get(targetId)!;
      slot.harnesses = [...harnesses];
      this.syncRegistryRuntime(slot);
      this.emitDevicesStateChanged();
    }
    if (!targetId || targetId === this.focusedNodeId) {
      this.updateState({ harnesses });
    }
    return harnesses;
  }

  public warmupHarness(
    req: import('../shared/types').WarmupHarnessInput,
    nodeId?: string,
  ): Promise<import('../shared/types').WarmupHarnessResponse__Output> {
    return this.rpc.warmupHarness(req, nodeId);
  }

  public installHarnessStream(
    req: import('../shared/types').InstallHarnessInput,
    onEnvelope: (
      envelope: Omit<import('../shared/types').InstallHarnessStreamEnvelope, 'requestId'>,
    ) => void,
    nodeId?: string,
  ): { cancel: () => void } {
    return this.rpc.installHarnessStream(req, onEnvelope, nodeId);
  }

  public uninstallHarness(
    req: import('../shared/types').UninstallHarnessInput,
    nodeId?: string,
  ): Promise<import('../shared/types').UninstallHarnessResponse__Output> {
    return this.rpc.uninstallHarness(req, nodeId);
  }

  public checkHarnessCatalogUpdates(
    req?: import('../shared/types').CheckHarnessCatalogUpdatesInput,
    nodeId?: string,
  ): Promise<import('../shared/types').CheckHarnessCatalogUpdatesResponse__Output> {
    return this.rpc.checkHarnessCatalogUpdates(req, nodeId);
  }

  public startHarnessAuthStream(
    req: import('../shared/types').StartHarnessAuthInput,
    onEnvelope: (
      envelope: Omit<import('../shared/types').StartHarnessAuthStreamEnvelope, 'requestId'>,
    ) => void,
    nodeId?: string,
  ): { cancel: () => void } {
    return this.rpc.startHarnessAuthStream(req, onEnvelope, nodeId);
  }

  public logoutHarness(
    req: import('../shared/types').LogoutHarnessInput,
    nodeId?: string,
  ): Promise<import('../shared/types').LogoutHarnessResponse__Output> {
    return this.rpc.logoutHarness(req, nodeId);
  }

  /** 拉取指定（或当前聚焦）设备的一次只读运行时观测快照（`design/0101`）。 */
  public getRuntimeMonitorSnapshot(
    opts?: { readonly includeChildProcesses?: boolean },
    nodeId?: string,
  ): Promise<import('../shared/types').RuntimeMonitorSnapshotDto> {
    const target = this.resolvePoolNodeIdForMonitor(nodeId);
    return target
      ? this.rpc.forNode(target).getRuntimeMonitorSnapshot(opts)
      : this.rpc.getRuntimeMonitorSnapshot(opts);
  }

  /** 订阅指定（或当前聚焦）设备的只读运行时观测实时流（`design/0101`）。 */
  public watchRuntimeMonitor(
    opts: { readonly intervalMs?: number; readonly includeChildProcesses?: boolean },
    onSnapshot: (snapshot: import('../shared/types').RuntimeMonitorSnapshotDto) => void,
    onError?: (err: Error) => void,
    nodeId?: string,
  ): () => void {
    const target = this.resolvePoolNodeIdForMonitor(nodeId);
    return target
      ? this.rpc.forNode(target).watchRuntimeMonitor(opts, onSnapshot, onError)
      : this.rpc.watchRuntimeMonitor(opts, onSnapshot, onError);
  }

  /**
   * 仅向本机 UDS / Named Pipe 节点请求原生 OS 精准口径的桌面端进程样本（`NodeService.SampleLocalClientProcesses`）。
   * 若本机节点未连接则直接返回 `null` 由调用方静默回退至 Electron 指标。
   */
  public async sampleLocalClientProcesses(
    pids: readonly number[],
  ): Promise<import('../shared/types').SampleLocalClientProcessesResultDto | null> {
    const localNodeId = this.getLocalNodeId();
    if (!localNodeId) return null;
    const target = this.resolvePoolNodeIdForMonitor(localNodeId);
    if (!target) return null;
    return this.rpc.forNode(target).sampleLocalClientProcesses(pids);
  }

  private resolvePoolNodeIdForMonitor(nodeId?: string): string | undefined {
    const trimmed = nodeId?.trim();
    if (!trimmed) return undefined;
    const resolved = this.deviceRegistry.resolveDeviceId(trimmed);
    return this.slots.get(resolved)?.poolNodeId ?? resolved;
  }

  public async probeLocalWorkload(): Promise<{
    readonly ok: boolean;
    readonly mode: ConnectionMode | null;
    readonly activeTurnCount: number;
    readonly runningTaskCount: number;
    readonly error?: string;
  }> {
    const localSlot = this.localNodeId ? this.slots.get(this.localNodeId) : null;
    if (!localSlot || localSlot.status !== 'connected') {
      return {
        ok: true,
        mode: this.state.mode,
        activeTurnCount: 0,
        runningTaskCount: 0,
      };
    }
    try {
      const hs = await this.rpc.handshake(localSlot.poolNodeId);
      const activeTurnCount = Number(hs?.activeTurnCount ?? 0);
      const runningTaskCount = Number(hs?.runningTaskCount ?? 0);
      if (!Number.isFinite(activeTurnCount) || !Number.isFinite(runningTaskCount)) {
        return {
          ok: false,
          mode: localSlot.mode,
          activeTurnCount: 0,
          runningTaskCount: 0,
          error: 'Invalid workload counters returned by local daemon handshake.',
        };
      }
      return {
        ok: true,
        mode: localSlot.mode,
        activeTurnCount,
        runningTaskCount,
      };
    } catch (err) {
      return {
        ok: false,
        mode: localSlot.mode,
        activeTurnCount: 0,
        runningTaskCount: 0,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  public checkDaemonUpdate(
    channel?: string,
    nodeId?: string,
  ): Promise<CheckDaemonUpdateResponse__Output> {
    return this.rpc.checkDaemonUpdate(channel, nodeId);
  }

  public updateDaemon(
    req: { readonly channel?: string; readonly forceWhenBusy?: boolean; readonly restart?: boolean },
    onProgress: (frame: UpdateDaemonResponse__Output) => void,
    nodeId?: string,
  ): Promise<UpdateDaemonResponse__Output | null> {
    return this.rpc.updateDaemon(req, onProgress, nodeId);
  }

  public async updateDaemonChannel(
    channel: UpdateChannel,
    nodeId?: string,
  ): Promise<UpdateChannel> {
    const targetId = nodeId?.trim() || this.focusedNodeId || undefined;
    const summary = await this.rpc.updateSettings({ updateChannel: channel }, targetId);
    const effective = normalizeUpdateChannel(summary?.updateChannel) ?? channel;
    const slot = targetId ? this.slots.get(targetId) : undefined;
    if (slot && slot.status === 'connected' && slot.handshake) {
      slot.handshake = { ...slot.handshake, releaseChannel: effective };
      this.syncRegistryRuntime(slot);
      this.emitDevicesStateChanged();
    }
    if ((!targetId || targetId === this.focusedNodeId) && this.state.status === 'connected' && this.state.handshake) {
      this.updateState({
        handshake: {
          ...this.state.handshake,
          releaseChannel: effective,
        },
      });
    }
    return effective;
  }

  public attachBrowserAutomation(controller: BrowserAutomationController | null): void {
    this.browserAutomation = controller;
    this.rpc.setBrowserAutomationController(controller);
  }

  public reportActiveBrowserSession(sessionId: string, nodeId?: string): void {
    this.rpc.reportActiveBrowserSession(sessionId, nodeId);
  }

  public publishBrowserTabState(event: BrowserControlStateEvent, nodeId?: string): void {
    this.rpc.publishBrowserTabState(event, nodeId);
  }

  public notifyBrowserTabsChanged(nodeId?: string): void {
    this.rpc.notifyBrowserTabsChanged(nodeId);
  }

  public attachComputerController(controller: ComputerController | null): void {
    this.computerController = controller;
    this.rpc.setComputerController(controller);
    if (controller) {
      const localSlot = this.localNodeId ? this.slots.get(this.localNodeId) : null;
      controller.setConnectionContext({
        connected: Boolean(localSlot && localSlot.status === 'connected'),
        isLocalTransport: Boolean(localSlot && localSlot.isLocalTransport),
      });
    }
  }

  public attachLocalDaemonSyncGate(gate: LocalDaemonSyncGate | null): void {
    this.localDaemonSyncGate = gate;
  }

  public async stopEphemeralSidecarForUpgrade(): Promise<void> {
    if (this.localNodeId) {
      await this.disconnectDevice(this.localNodeId);
    } else {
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
  }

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

  public static getModeDisplayName(mode: ConnectionMode): string {
    return getConnectionModeDisplayName(mode);
  }

  // ==============================
  // 私有代理变更唤醒、槽位提交、E2EE 自动授信、通知处理与清理逻辑
  // ==============================

  private handleProxyStateChanged(next: LocalNetworkProxyStateDto): void {
    const nextKey = buildProxyCoreSignature(next);
    const nextRev = this.proxyManager.getCoreRevision();
    const changed = nextKey !== this.lastProxyCoreKey || nextRev !== this.lastProxyCoreRevision;
    this.lastProxyCoreKey = nextKey;
    this.lastProxyCoreRevision = nextRev;
    if (!changed) {
      return;
    }
    this.scheduleRemoteRelayWakeOnProxyChange();
  }

  private scheduleRemoteRelayWakeOnProxyChange(): void {
    if (this.proxyWakeTimer !== null) {
      clearTimeout(this.proxyWakeTimer);
    }
    this.proxyWakeTimer = setTimeout(() => {
      this.proxyWakeTimer = null;
      this.wakeRemoteRelaysAfterProxyChange();
    }, this.proxyWakeThrottleMs);
    this.proxyWakeTimer.unref?.();
  }

  private wakeRemoteRelaysAfterProxyChange(): void {
    const devicesToReconnect = new Map<string, string | undefined>();
    let hasHealthyRemote = false;

    for (const slot of this.slots.values()) {
      if (slot.isLocal) {
        continue;
      }
      if (slot.reconnecting) {
        this.rpc.wakeTransportReconnect(slot.poolNodeId);
        continue;
      }
      if (slot.status === 'error' || slot.status === 'disconnected') {
        devicesToReconnect.set(slot.deviceId, slot.hubUrl ?? undefined);
      } else if (slot.status === 'connected') {
        hasHealthyRemote = true;
      }
    }

    for (const device of this.deviceRegistry.listDevices()) {
      if (device.isLocal || (this.localNodeId && device.deviceId === this.localNodeId)) {
        continue;
      }
      const activeSlot = this.slots.get(device.deviceId);
      if (activeSlot && activeSlot.status === 'connected') {
        continue;
      }
      if (
        device.status === 'error' ||
        (device.status === 'disconnected' && Boolean(device.error) && device.hubUrls.length > 0)
      ) {
        if (!devicesToReconnect.has(device.deviceId)) {
          devicesToReconnect.set(device.deviceId, device.hubUrls[0]);
        }
      }
    }

    for (const [deviceId, hubUrl] of devicesToReconnect.entries()) {
      if (this.proxyWakeInFlight.has(deviceId)) {
        continue;
      }
      this.proxyWakeInFlight.add(deviceId);
      void this.connectDevice(deviceId, hubUrl ? { hubUrl } : undefined)
        .catch((err) => {
          logMainWarn('proxy', 'Failed to wake remote device reconnect after proxy change', {
            deviceId,
            error: err instanceof Error ? err.message : String(err),
          });
        })
        .finally(() => {
          this.proxyWakeInFlight.delete(deviceId);
        });
    }

    const lastTarget = this.lastHubNodeTarget;
    if (
      lastTarget &&
      lastTarget.daemonId !== this.localNodeId &&
      !devicesToReconnect.has(lastTarget.daemonId) &&
      !this.slots.has(lastTarget.daemonId) &&
      this.state.status === 'error' &&
      !this.proxyWakeInFlight.has(lastTarget.daemonId)
    ) {
      this.proxyWakeInFlight.add(lastTarget.daemonId);
      void this.connectHubNode(lastTarget.daemonId, { hubUrl: lastTarget.hubUrl })
        .catch((err) => {
          logMainWarn('proxy', 'Failed to wake last Hub node reconnect after proxy change', {
            daemonId: lastTarget.daemonId,
            error: err instanceof Error ? err.message : String(err),
          });
        })
        .finally(() => {
          this.proxyWakeInFlight.delete(lastTarget.daemonId);
        });
    }

    if (hasHealthyRemote) {
      this.routeOrchestrator.onNetworkChanged();
    }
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

  private emitDevicesStateChanged(): void {
    this.emit('devicesStateChanged', this.getDevicesState());
  }

  private isLocalNoticeNode(frameNodeId?: string): boolean {
    if (!this.localNodeId) {
      return false;
    }
    const id = frameNodeId?.trim();
    if (!id) {
      return false;
    }
    return id === this.localNodeId;
  }

  private syncRegistryRuntime(slot: ManagedDeviceSlot): void {
    this.deviceRegistry.setSlotRuntime(slot.deviceId, {
      deviceId: slot.deviceId,
      daemonId: slot.daemonId,
      isLocal: slot.isLocal,
      status: slot.status,
      mode: slot.mode,
      isLocalTransport: slot.isLocalTransport,
      activeLinkKind: slot.activeLinkKind,
      endpointAddress: slot.endpointAddress,
      latencyMs: slot.latencyMs,
      reconnecting: slot.reconnecting,
      reconnectAttempt: slot.reconnectAttempt,
      lastHeartbeatUnixMs: slot.lastHeartbeatUnixMs,
      reconnectSinceUnixMs: slot.reconnectSinceUnixMs,
      passiveDisconnect: slot.passiveDisconnect,
      error: slot.error,
      connectedAtUnixMs: slot.connectedAtUnixMs,
      handshake: slot.handshake,
      harnesses: slot.harnesses,
      lastRouteSwitchAtUnixMs: slot.lastRouteSwitchAtUnixMs,
      lastRouteSwitchReason: slot.lastRouteSwitchReason,
      localNetworkPermissionDenied:
        this.routeOrchestrator.isLocalNetworkPermissionDenied() || undefined,
      directEndpointsOverride: slot.directEndpointsOverride,
      directCertSha256Override: slot.directCertSha256Override,
    });
  }

  private syncPrimaryStateFromSlot(slot: ManagedDeviceSlot): void {
    this.updateState({
      status: slot.status,
      mode: slot.mode,
      isLocalTransport: slot.isLocalTransport,
      transportLabel: slot.transportLabel,
      endpointAddress: slot.endpointAddress,
      handshake: slot.handshake,
      harnesses: [...slot.harnesses],
      error: slot.error,
      connectedAtUnixMs: slot.connectedAtUnixMs,
      latencyMs: slot.latencyMs,
      reconnecting: slot.reconnecting,
      reconnectAttempt: slot.reconnectAttempt,
      lastPingUnixMs: slot.lastPingUnixMs,
      lastHeartbeatUnixMs: slot.lastHeartbeatUnixMs,
      reconnectSinceUnixMs: slot.reconnectSinceUnixMs,
      passiveDisconnect: slot.passiveDisconnect,
    });
  }

  private pickNextHealthySlot(): ManagedDeviceSlot | null {
    if (this.localNodeId) {
      const localSlot = this.slots.get(this.localNodeId);
      if (localSlot && localSlot.status === 'connected') {
        return localSlot;
      }
    }
    for (const slot of this.slots.values()) {
      if (slot.status === 'connected') {
        return slot;
      }
    }
    return null;
  }

  private commitConnectedSlot(params: {
    readonly deviceId: string;
    readonly daemonId: string | null;
    readonly poolNodeId: string;
    readonly isLocal: boolean;
    readonly mode: ConnectionMode;
    readonly isLocalTransport: boolean;
    readonly activeLinkKind: DeviceActiveLinkKind;
    readonly transportLabel: string;
    readonly endpointAddress: string;
    readonly handshake: HandshakeResponse__Output;
    readonly harnesses: HarnessInfo__Output[];
    readonly latencyMs: number | null;
    readonly hubUrl: string | null;
    readonly profileId?: string;
    readonly sshConfig?: SshTunnelRemoteConfig;
    readonly preserveFocus?: boolean;
  }): ManagedDeviceSlot {
    const existing = this.slots.get(params.deviceId);
    if (existing) {
      this.livenessController.detachNode(params.deviceId);
      existing.transportGen += 1;
      existing.unbindTransportLifecycle?.();
      existing.unbindTransportLifecycle = null;
    }

    const connectedNow = Date.now();
    const slot: ManagedDeviceSlot = {
      deviceId: params.deviceId,
      daemonId: params.daemonId,
      poolNodeId: params.poolNodeId,
      isLocal: params.isLocal,
      mode: params.mode,
      isLocalTransport: params.isLocalTransport,
      activeLinkKind: params.activeLinkKind,
      transportLabel: params.transportLabel,
      endpointAddress: params.endpointAddress,
      handshake: params.handshake,
      harnesses: [...params.harnesses],
      status: 'connected',
      error: null,
      connectedAtUnixMs: connectedNow,
      latencyMs: params.latencyMs,
      reconnecting: false,
      reconnectAttempt: 0,
      lastPingUnixMs: null,
      lastHeartbeatUnixMs: connectedNow,
      reconnectSinceUnixMs: null,
      passiveDisconnect: false,
      hubUrl: params.hubUrl,
      profileId: params.profileId,
      sshConfig: params.sshConfig,
      lastRouteSwitchAtUnixMs: existing?.lastRouteSwitchAtUnixMs ?? null,
      lastRouteSwitchReason: existing?.lastRouteSwitchReason ?? null,
      transportGen: (existing?.transportGen ?? 0) + 1,
      unbindTransportLifecycle: null,
    };

    this.slots.set(slot.deviceId, slot);
    this.livenessController.attachNode(slot.deviceId, slot.transportGen);

    if (slot.isLocal) {
      this.localNodeId = slot.deviceId;
      if (slot.daemonId) {
        this.deviceRegistry.setLocalIdentity({
          daemonId: slot.daemonId,
          hostname: slot.handshake?.hostname,
          osArch:
            slot.handshake?.daemonOs && slot.handshake?.daemonArch
              ? `${slot.handshake.daemonOs}/${slot.handshake.daemonArch}`
              : undefined,
        });
      }
    }

    // 更新非密 devices.json 中的最后主机名与在线时间（静默忽略非致命落盘异常）
    try {
      this.store.updateDeviceMeta(slot.deviceId, {
        ...(slot.handshake?.hostname ? { lastKnownHostname: slot.handshake.hostname } : {}),
        lastSeenUnixMs: Date.now(),
      });
    } catch {
      // 忽略非致命落盘异常
    }

    // 启动该节点的观测流与内置浏览器桥接
    this.rpc.startWatchNotices(0, slot.poolNodeId);
    try {
      this.rpc.startSubscribeCallbacks(slot.poolNodeId);
    } catch {
      // 可选瞬时回调通道启动异常时静默降级
    }
    try {
      this.rpc.startBrowserBridge(slot.poolNodeId);
    } catch {
      // 旧版守护进程或通道不可用时静默降级
    }

    // ComputerController 严格仅锁定唯一本机 local_uds 槽位！
    if (slot.isLocal && slot.isLocalTransport) {
      try {
        this.rpc.startComputerBridge(slot.poolNodeId, true);
      } catch {
        // 旧版守护进程时保持禁用
      }
      this.computerController?.setConnectionContext({
        connected: true,
        isLocalTransport: true,
      });
    }

    // 绑定该槽位独立的传输遥测、热重连与终态断开回调（独立 transportGen，跨槽完全隔离）
    this.bindSlotTransportLifecycle(slot);

    const shouldFocus =
      !params.preserveFocus || !this.focusedNodeId || !this.slots.has(this.focusedNodeId);
    if (shouldFocus) {
      this.focusedNodeId = slot.deviceId;
      this.rpc.pool.setActiveNodeId(slot.poolNodeId);
    }
    this.syncRegistryRuntime(slot);
    if (this.focusedNodeId === slot.deviceId) {
      this.syncPrimaryStateFromSlot(slot);
    }
    this.emitDevicesStateChanged();

    logMainInfo('connection', 'Device slot connected', {
      deviceId: slot.deviceId,
      mode: slot.mode,
      activeLinkKind: slot.activeLinkKind,
      endpointAddress: slot.endpointAddress,
      daemonVersion: slot.handshake?.daemonVersion ?? '',
    });

    return slot;
  }

  private bindSlotTransportLifecycle(slot: ManagedDeviceSlot): void {
    slot.unbindTransportLifecycle?.();
    slot.unbindTransportLifecycle = null;
    const boundTransportGen = slot.transportGen;
    slot.unbindTransportLifecycle = this.rpc.bindActiveTransportLifecycle(
      {
        onLatencySample: (sample) => {
          if (slot.transportGen !== boundTransportGen || slot.status !== 'connected') {
            return;
          }
          slot.latencyMs = sample.latencyMs;
          slot.lastPingUnixMs = sample.sampledAtUnixMs;
          this.syncRegistryRuntime(slot);
          if (this.focusedNodeId === slot.deviceId) {
            this.updateState({
              latencyMs: sample.latencyMs,
              lastPingUnixMs: sample.sampledAtUnixMs,
            });
          }
          this.emitDevicesStateChanged();
        },
        onReconnectStateChange: (info) => {
          if (slot.transportGen !== boundTransportGen || slot.status !== 'connected') {
            return;
          }
          if (info.reconnecting) {
            logMainWarn('connection', 'Device relay tunnel dropped; auto-reconnecting', {
              deviceId: slot.deviceId,
              attempt: info.attempt,
              lastError: info.lastError ?? null,
            });
            this.livenessController.handleTunnelReconnectStateChange(slot.deviceId, info);
            return;
          }
          logMainInfo('connection', 'Device relay tunnel seamlessly re-established', {
            deviceId: slot.deviceId,
          });
          this.livenessController.handleTunnelReconnectStateChange(slot.deviceId, info);
          const prevEpoch = slot.handshake?.daemonEpoch ?? '';
          void this.rpc
            .probeNodeHandshake(slot.poolNodeId, NODE_LIVENESS_PROBE_TIMEOUT_MS)
            .then((freshHs) => {
              if (slot.transportGen !== boundTransportGen || slot.status !== 'connected') {
                return;
              }
              const normalized = normalizeMainHandshakeResponse(freshHs);
              slot.handshake = normalized;
              this.syncRegistryRuntime(slot);
              if (this.focusedNodeId === slot.deviceId) {
                this.updateState({ handshake: slot.handshake });
              }
              this.emitDevicesStateChanged();
              if (prevEpoch && normalized.daemonEpoch && normalized.daemonEpoch !== prevEpoch) {
                void this.refreshSlotAfterEpochChange(slot.deviceId, normalized);
              }
            })
            .catch(() => {});
          this.rpc.startWatchNotices(0, slot.poolNodeId);
          try {
            this.rpc.startSubscribeCallbacks(slot.poolNodeId);
          } catch {
            // 可选回调通道启动失败时静默降级
          }
        },
        onTerminalDisconnect: (termErr) => {
          if (slot.transportGen !== boundTransportGen) {
            return;
          }
          if (slot.activeLinkKind === 'ssh_tunnel') {
            logMainWarn('connection', 'SSH tunnel exited at runtime; scheduling transport redial', {
              deviceId: slot.deviceId,
              error: termErr?.message ?? 'SSH tunnel exited',
            });
            this.livenessController.handleSshTunnelExited(slot.deviceId, termErr);
            return;
          }
          const detail =
            termErr?.message || tMain('notifications:connection.errors.relayConnectFailed');
          logMainError('connection', 'Device transport disconnected terminally', {
            deviceId: slot.deviceId,
            error: detail,
          });
          void this.handleSlotTerminalFailure(slot.deviceId, detail, {
            passiveLivenessFailure: true,
          });
        },
      },
      slot.poolNodeId,
    );
  }

  private async redialSshSlotTransport(deviceId: string): Promise<HandshakeResponse__Output> {
    const slot = this.slots.get(deviceId);
    if (!slot || slot.status !== 'connected' || slot.activeLinkKind !== 'ssh_tunnel') {
      throw new Error(`SSH slot not available for redial: ${deviceId}`);
    }
    const sshConfig = this.resolveSlotSshConfig(slot);
    if (!sshConfig) {
      throw new Error(`Missing SSH tunnel configuration for device: ${deviceId}`);
    }
    const expectedGen = slot.transportGen;
    const freshConn = await this.rpc.pool.dialUnregistered(
      { kind: 'ssh_tunnel', config: sshConfig },
      slot.poolNodeId,
    );
    try {
      const handshake = await this.handshakeConnection(freshConn);
      if (slot.transportGen !== expectedGen || slot.status !== 'connected') {
        await freshConn.close().catch(() => {});
        throw new Error('SSH redial superseded by slot state change');
      }
      const streamSnapshot = this.rpc.streams.detachNodeStreamsForCutover(slot.poolNodeId);
      const oldConn = this.rpc.pool.swapConnection(slot.poolNodeId, freshConn);
      if (oldConn) {
        await oldConn.close().catch(() => {});
      }
      slot.transportGen += 1;
      this.livenessController.updateNodeTransportGen(slot.deviceId, slot.transportGen);
      slot.handshake = normalizeMainHandshakeResponse(handshake);
      slot.endpointAddress = freshConn.dialed.endpointAddress;
      this.bindSlotTransportLifecycle(slot);
      this.rpc.streams.reattachNodeStreams(slot.poolNodeId, {
        ...streamSnapshot,
        hadNotices: true,
      });
      this.syncRegistryRuntime(slot);
      if (this.focusedNodeId === slot.deviceId) {
        this.syncPrimaryStateFromSlot(slot);
      }
      this.emitDevicesStateChanged();
      return slot.handshake;
    } catch (err) {
      await freshConn.close().catch(() => {});
      throw err;
    }
  }

  private resolveSlotSshConfig(slot: ManagedDeviceSlot): SshTunnelRemoteConfig | null {
    if (slot.sshConfig) {
      return slot.sshConfig;
    }
    if (slot.profileId) {
      const profile = this.store.listProfiles().find((p) => p.id === slot.profileId);
      if (profile?.transport === 'ssh_tunnel' && profile.sshTarget && profile.remoteSocketPath) {
        return {
          transport: 'ssh_tunnel',
          sshTarget: profile.sshTarget,
          remoteSocketPath: profile.remoteSocketPath,
          sshPort: profile.sshPort,
          identityFile: profile.identityFile,
        };
      }
    }
    return null;
  }

  private async refreshSlotAfterEpochChange(
    deviceId: string,
    preFetchedHandshake?: HandshakeResponse__Output,
  ): Promise<void> {
    const slot = this.slots.get(deviceId);
    if (!slot || slot.status !== 'connected') return;
    const expectedGen = slot.transportGen;
    const [freshHandshake, freshHarnesses] = await Promise.all([
      preFetchedHandshake
        ? Promise.resolve(preFetchedHandshake)
        : this.rpc.probeNodeHandshake(slot.poolNodeId, NODE_LIVENESS_PROBE_TIMEOUT_MS),
      this.rpc.listHarnesses(false, slot.poolNodeId).catch(() => slot.harnesses),
    ]);
    if (slot.transportGen !== expectedGen || slot.status !== 'connected') {
      return;
    }
    slot.handshake = normalizeMainHandshakeResponse(freshHandshake);
    slot.harnesses = [...freshHarnesses];
    this.syncRegistryRuntime(slot);
    if (this.focusedNodeId === slot.deviceId) {
      this.updateState({
        handshake: slot.handshake,
        harnesses: [...slot.harnesses],
      });
    }
    this.emitDevicesStateChanged();
    this.rpc.refreshNodeSessionSnapshots(slot.poolNodeId);
  }

  private async handleSlotTerminalFailure(
    deviceId: string,
    errorMessage: string,
    opts?: { readonly passiveLivenessFailure?: boolean },
  ): Promise<void> {
    const slot = this.slots.get(deviceId);
    if (!slot) {
      return;
    }
    const isPassive = Boolean(opts?.passiveLivenessFailure);
    this.routeOrchestrator.cancelBackgroundPromotion(deviceId);
    this.cutoverFence.clearNode(deviceId);
    this.livenessController.detachNode(deviceId);
    slot.transportGen += 1;
    slot.unbindTransportLifecycle?.();
    slot.unbindTransportLifecycle = null;
    slot.status = 'error';
    slot.error = errorMessage;
    slot.reconnecting = false;
    slot.reconnectAttempt = 0;
    slot.reconnectSinceUnixMs = null;
    slot.passiveDisconnect = isPassive;
    slot.latencyMs = null;
    slot.lastPingUnixMs = null;
    slot.connectedAtUnixMs = null;

    if (slot.isLocal) {
      this.localNodeId = null;
      this.resolvedDaemonBinPath = null;
      this.rpc.stopComputerBridge('node_disconnected');
      this.computerController?.setConnectionContext({
        connected: false,
        isLocalTransport: false,
      });
      await this.rpc.disconnectNode(slot.poolNodeId).catch(() => {});
      await this.sidecar.stop().catch(() => {});
    } else {
      await this.rpc.disconnectNode(slot.poolNodeId).catch(() => {});
    }

    this.syncRegistryRuntime(slot);
    this.slots.delete(deviceId);

    if (isPassive) {
      // 被动保活终态：若当前聚焦在该节点，不强切 focusedNodeId 以允许对话页原地保留只读现场与一键重连（design/0094）
      if (this.focusedNodeId === deviceId) {
        this.updateState({
          status: 'error',
          isLocalTransport: false,
          handshake: slot.handshake,
          harnesses: [...slot.harnesses],
          error: errorMessage,
          connectedAtUnixMs: null,
          latencyMs: null,
          reconnecting: false,
          reconnectAttempt: 0,
          reconnectSinceUnixMs: null,
          passiveDisconnect: true,
          lastPingUnixMs: null,
        });
      }
      this.emitDevicesStateChanged();
      return;
    }

    const remaining = this.pickNextHealthySlot();
    if (remaining) {
      if (this.focusedNodeId === deviceId) {
        this.focusedNodeId = remaining.deviceId;
        this.rpc.pool.setActiveNodeId(remaining.poolNodeId);
        this.syncPrimaryStateFromSlot(remaining);
      }
    } else {
      this.focusedNodeId = null;
      this.rpc.pool.setActiveNodeId(DEFAULT_NODE_ID);
      this.updateState({
        status: 'error',
        isLocalTransport: false,
        handshake: null,
        harnesses: [],
        error: errorMessage,
        connectedAtUnixMs: null,
        latencyMs: null,
        reconnecting: false,
        reconnectAttempt: 0,
        reconnectSinceUnixMs: null,
        passiveDisconnect: false,
        lastPingUnixMs: null,
      });
    }
    this.emitDevicesStateChanged();
  }

  private handleDirectEndpointsChangedNotice(
    nodeId: string,
    notice: DirectEndpointsChangedNotice__Output,
  ): void {
    const slot = this.slots.get(nodeId);
    if (slot) {
      const safeEndpoints = filterSafeDirectEndpoints(
        (notice.directEndpoints ?? []).map((ep) => ({
          kind: (ep.kind === 'lan' || ep.kind === 'tailscale' || ep.kind === 'custom'
            ? ep.kind
            : 'custom') as DirectLinkKind,
          addr: ep.addr,
        })),
      );
      slot.directEndpointsOverride = safeEndpoints;
      if (notice.certSha256?.trim()) {
        slot.directCertSha256Override = notice.certSha256.trim().toLowerCase();
      }
      this.syncRegistryRuntime(slot);
      this.emitDevicesStateChanged();
    }
    this.routeOrchestrator.onDirectEndpointsChangedNotice(nodeId, notice);
  }

  private handleRoutePromoted(info: {
    readonly deviceId: string;
    readonly targetLinkKind: DeviceActiveLinkKind;
    readonly endpointAddress: string;
    readonly latencyMs: number;
    readonly reason: string;
    readonly handshake: HandshakeResponse__Output;
  }): void {
    const slot = this.slots.get(info.deviceId);
    if (!slot) return;
    slot.activeLinkKind = info.targetLinkKind;
    slot.transportLabel = formatDeviceTransportLabel(info.targetLinkKind, slot.mode);
    slot.endpointAddress = info.endpointAddress;
    slot.latencyMs = info.latencyMs;
    slot.handshake = normalizeMainHandshakeResponse(info.handshake);
    slot.lastRouteSwitchAtUnixMs = Date.now();
    slot.lastRouteSwitchReason = info.reason;
    slot.reconnecting = false;
    slot.reconnectAttempt = 0;
    slot.reconnectSinceUnixMs = null;
    slot.passiveDisconnect = false;
    slot.error = null;
    slot.hubUrl = info.targetLinkKind === 'hub_zk_relay' ? slot.hubUrl : null;
    this.syncRegistryRuntime(slot);
    if (this.focusedNodeId === slot.deviceId) {
      this.syncPrimaryStateFromSlot(slot);
    }
    this.emitDevicesStateChanged();
  }

  /**
   * 经已过 TOFU 核验的 Hub E2EE 建连后异步检查并在缺失或 7 天内过期时自动签发每端专属 `vdir_` 凭据。
   */
  private async maybeAutoEnrollDirectCredential(daemonId: string): Promise<void> {
    const key = daemonId.trim();
    if (!key || this.enrollingCredentials.has(key)) {
      return;
    }
    const slot = this.slots.get(key);
    if (!slot || slot.isLocal || slot.activeLinkKind !== 'hub_zk_relay') {
      return;
    }

    const existing = this.directCredentialsStore.get(key);
    const nowMs = Date.now();
    const needsEnroll =
      !existing ||
      !existing.bearerToken ||
      (existing.expiresUnixMs > 0 && existing.expiresUnixMs - nowMs < DIRECT_CREDENTIAL_RENEW_LEAD_MS);
    if (!needsEnroll) {
      return;
    }

    this.enrollingCredentials.add(key);
    try {
      const res = await this.rpc.issueDirectCredential(
        {
          clientId: this.state.clientId,
          deviceName: os.hostname() || 'VerdorDesktop',
          clientKind: 'desktop',
        },
        slot.poolNodeId,
      );
      if (!res.bearerToken || !res.certSha256) {
        return;
      }
      const spkiBuf = res.certSpkiDer
        ? Buffer.isBuffer(res.certSpkiDer)
          ? res.certSpkiDer
          : Buffer.from(res.certSpkiDer)
        : Buffer.alloc(0);
      const safeEndpoints = filterSafeDirectEndpoints(
        (res.directEndpoints ?? []).map((ep) => ({
          kind: (ep.kind === 'lan' || ep.kind === 'tailscale' || ep.kind === 'custom'
            ? ep.kind
            : 'custom') as DirectLinkKind,
          addr: ep.addr,
        })),
      );
      const cred: StoredDirectCredential = {
        daemonId: key,
        credentialId: res.credentialId,
        bearerToken: res.bearerToken,
        tokenPrefix: res.tokenPrefix || res.bearerToken.slice(0, 12),
        certSha256: res.certSha256.trim().toLowerCase(),
        certSpkiDerB64: spkiBuf.length > 0 ? spkiBuf.toString('base64') : '',
        cachedEndpoints: safeEndpoints,
        expiresUnixMs: Number(res.expiresUnixMs ?? 0) || 0,
        updatedUnixMs: Date.now(),
      };
      this.directCredentialsStore.set(key, cred);
      this.emitDevicesStateChanged();

      if (this.getRoutingPolicy().autoPromote) {
        this.routeOrchestrator.scheduleBackgroundPromotion(key, true);
      }
    } catch {
      // 旧版 Daemon 未实现 IssueDirectCredential 或瞬时错误时静默降级，不打断 Hub 通道
    } finally {
      this.enrollingCredentials.delete(key);
    }
  }

  private listActiveRouteContexts(): ManagedRouteContext[] {
    const out: ManagedRouteContext[] = [];
    for (const slot of this.slots.values()) {
      if (slot.status !== 'connected') continue;
      const ctx = this.buildRouteContext(slot.deviceId);
      if (ctx) out.push(ctx);
    }
    return out;
  }

  private buildRouteContext(deviceId: string): ManagedRouteContext | null {
    const slot = this.slots.get(deviceId);
    if (!slot || slot.status !== 'connected' || !slot.daemonId) {
      return null;
    }
    const record = this.deviceRegistry.getDevice(deviceId);
    const hubNodes = this.deviceRegistry.getHubNodesForDaemon(slot.daemonId);
    const primaryHub = hubNodes.find((n) => n.online) ?? hubNodes[0];
    return {
      deviceId: slot.deviceId,
      daemonId: slot.daemonId,
      isLocal: slot.isLocal,
      activeLinkKind: slot.activeLinkKind,
      endpointAddress: slot.endpointAddress,
      deviceRoutePolicy: record?.routePolicy ?? 'inherit',
      directEndpoints:
        slot.directEndpointsOverride && slot.directEndpointsOverride.length > 0
          ? slot.directEndpointsOverride
          : record?.directEndpoints ?? [],
      directCertSha256: slot.directCertSha256Override ?? primaryHub?.directCertSha256,
      directMetaTsMs: primaryHub?.directMetaTsMs,
      directMetaSigB64: primaryHub?.directMetaSigB64,
      hasHubRelay: (record?.hubUrls.length ?? 0) > 0,
      hasSshProfile: Boolean(slot.profileId),
    };
  }

  private handshakeConnection(conn: NodeRpcConnection): Promise<HandshakeResponse__Output> {
    return new Promise((resolve, reject) => {
      conn.node.handshake(
        {
          clientKind: 'desktop',
          clientId: this.rpc.pool.getClientId(),
          clientVersion: this.rpc.pool.getClientVersion(),
          protocolVersion: 1,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(5_000),
        (err, res) => {
          if (err) {
            reject(err);
            return;
          }
          if (!res) {
            reject(new Error('Empty HandshakeResponse from VerdorDaemon'));
            return;
          }
          resolve(res);
        },
      );
    });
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

  private async teardownActiveTransport(): Promise<void> {
    for (const slot of this.slots.values()) {
      this.routeOrchestrator.cancelBackgroundPromotion(slot.deviceId);
      this.cutoverFence.clearNode(slot.deviceId);
      this.livenessController.detachNode(slot.deviceId);
      slot.transportGen += 1;
      slot.unbindTransportLifecycle?.();
      slot.unbindTransportLifecycle = null;
      this.deviceRegistry.setSlotRuntime(slot.deviceId, null);
    }
    this.slots.clear();
    this.localNodeId = null;
    this.focusedNodeId = null;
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

  private async probePersistentLocalDaemonIdentity(): Promise<{
    daemonId: string;
    hostname: string;
    osArch: string;
  } | null> {
    const localSlot = this.localNodeId ? this.slots.get(this.localNodeId) : null;
    if (
      localSlot &&
      localSlot.mode === 'persistent' &&
      localSlot.status === 'connected' &&
      localSlot.handshake &&
      !localSlot.handshake.ephemeral
    ) {
      const identity = await this.rpc.configService
        .getIdentity(localSlot.poolNodeId)
        .catch(() => null);
      return {
        daemonId: identity?.daemonId || localSlot.handshake.daemonId,
        hostname: identity?.hostname || localSlot.handshake.hostname,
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

  private async applyLocalDaemonHubRelayConfig(cfg: {
    hubEndpoint: string;
    relayToken: string;
    clear?: boolean;
    replaceHubEndpoint?: string;
  }): Promise<void> {
    const localSlot = this.localNodeId ? this.slots.get(this.localNodeId) : null;
    if (
      localSlot &&
      localSlot.mode === 'persistent' &&
      localSlot.status === 'connected' &&
      localSlot.handshake &&
      !localSlot.handshake.ephemeral
    ) {
      await this.rpc.configService.setHubRelayConfig(
        {
          hubEndpoint: cfg.hubEndpoint,
          relayToken: cfg.relayToken,
          clear: Boolean(cfg.clear),
          replaceHubEndpoint: cfg.replaceHubEndpoint ?? '',
        },
        localSlot.poolNodeId,
      );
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

  private async fetchLocalDaemonHubRelayStatus(
    options?: { strict?: boolean },
  ): Promise<HubDaemonRelayEntry[]> {
    const strict = options?.strict === true;
    const localSlot = this.localNodeId ? this.slots.get(this.localNodeId) : null;

    if (
      localSlot &&
      localSlot.mode === 'persistent' &&
      localSlot.status === 'connected' &&
      localSlot.handshake &&
      !localSlot.handshake.ephemeral
    ) {
      try {
        const res = await this.rpc.configService.getHubRelayStatus(localSlot.poolNodeId);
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
}

// ==============================
// 私有响应归一化与辅助函数
// ==============================

function resolveElectronPowerMonitorSafely(): ElectronPowerMonitorLike | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electronMod = require('electron') as { powerMonitor?: ElectronPowerMonitorLike };
    if (electronMod?.powerMonitor && typeof electronMod.powerMonitor.on === 'function') {
      return electronMod.powerMonitor;
    }
  } catch {
    // 非 Electron 运行时（如 Vitest Node 单测）安全降级为 null
  }
  return null;
}

function hasDaemonProxyFieldChanges(req: UpdateLocalNetworkProxyInput): boolean {
  return (
    req.mode !== undefined ||
    req.usePerProtocol !== undefined ||
    req.unified !== undefined ||
    req.http !== undefined ||
    req.https !== undefined ||
    req.socks5 !== undefined ||
    req.username !== undefined ||
    req.password !== undefined ||
    req.clearAuth === true ||
    req.bypassPrivateRanges !== undefined ||
    req.bypassList !== undefined ||
    req.applyToHarnesses !== undefined ||
    req.applyToTerminal !== undefined
  );
}

function buildProxyCoreSignature(state: LocalNetworkProxyStateDto): string {
  const cfg = state.config;
  const fmtEp = (ep: { protocol: string; host: string; port: number } | null | undefined) =>
    ep ? `${ep.protocol}://${ep.host.trim().toLowerCase().replace(/^\[|\]$/g, '')}:${ep.port}` : '';
  const bypass = [...cfg.bypassList]
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .sort()
    .join(',');
  return [
    `mode=${cfg.mode}`,
    `per=${cfg.usePerProtocol ? '1' : '0'}`,
    `u=${fmtEp(cfg.unified)}`,
    `h=${fmtEp(cfg.http)}`,
    `hs=${fmtEp(cfg.https)}`,
    `s=${fmtEp(cfg.socks5)}`,
    `auth=${state.authConfigured ? '1' : '0'}:${cfg.username.trim()}:${state.credentialEndpointKey}`,
    `priv=${cfg.bypassPrivateRanges ? '1' : '0'}`,
    `bypass=${bypass}`,
  ].join('|');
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
    homeDir: typeof raw.homeDir === 'string' ? raw.homeDir : '',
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

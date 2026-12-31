/**
 * `[Renderer]` 守护进程多设备并行连接池、本机探活、智能选路策略、视角/焦点不变量与 Harness 能力矩阵状态库。
 *
 * @remarks
 * 本模块运行于浏览器/渲染进程，通过 {@link getVerdorClient} 统一适配器屏蔽 Electron IPC
 * 与纯 Web Connect-Web 之间的差异。支持多设备并行连接（`devices` / `devicesById`）与正交视角
 * `viewScope: 'all' | string`，并严格维护 `focusedNodeId` 同步不变量：
 * - 打开具体会话 `/nodes/$nodeId/sessions/$sessionId` 时，`focusedNodeId`（及兼容镜像 `activeNodeId`、
 *   `connection` 顶层投影）原子切向该会话归属节点，且绝不篡改 `viewScope`；
 * - 无活跃会话时，`focusedNodeId` 自动收敛为单机 `viewScope`（若在线）或首选已连设备（优先本机）。
 */

import { create } from 'zustand';
import type { BundledDaemonInfo } from '@shared/contracts/apis/updater';
import {
  DEFAULT_ROUTING_POLICY,
  sanitizeRoutingPolicy,
  type ConnectionConfig,
  type ConnectionMode,
  type ConnectionState,
  type DesktopPreferences,
  type DeviceRecord,
  type DeviceRouteProbeResultDto,
  type DeviceUserMetadata,
  type DevicesStateSnapshot,
  type GetConfigSummaryResponse__Output,
  type HarnessInfo__Output,
  type LocalDaemonProbeResult,
  type LocalRuntimeLaunchMode,
  type RemoteNodeProfile,
  type RoutingPolicy,
} from '@shared/types/index';
import { getVerdorClient } from '@/platform/runtime';
import {
  flushPendingDraftPersistence,
  setActiveDraftNodeKey,
} from '@/features/composer/composerDraft';
import { getActiveSessionKey } from './activeSessionBridge';

// ==============================
// 导出类型与初始常量
// ==============================

/**
 * 节点切换器与状态栏展示的单个守护进程连接条目快照。
 */
export interface NodeConnectionEntry {
  /** 由连接握手或配置推导出的节点唯一标识。 */
  readonly nodeId: string;
  /** 用于 UI 展示的节点可读名称（如配置档案名、主机名或传输标签）。 */
  readonly label: string;
  /** 连接运行模式；尚未建立配置时为 `null`。 */
  readonly mode: ConnectionMode | null;
  /** 当前传输通道标签（如本机直连、局域网直连或中继连接）。 */
  readonly transportLabel: string;
  /** 实际连接的终结点地址或 Socket 路径。 */
  readonly endpointAddress: string;
  /** 当前连接状态机阶段。 */
  readonly status: ConnectionState['status'];
  /** 握手返回的目标宿主主机名；未握手时为 `undefined`。 */
  readonly hostname?: string;
  /** 是否为随桌面进程启停的临时边车守护进程。 */
  readonly ephemeral?: boolean;
  /** 成功建立连接的 Unix 毫秒时间戳；未连接时为 `null`。 */
  readonly connectedAtUnixMs: number | null;
}

/**
 * 由操作系统 `verdor://` 魔术地址确认弹窗派发的瞬态连接页预填草稿（仅驻留内存，消费即清空，绝不写入 URL 历史）。
 */
export type DeepLinkConnectDraft =
  | {
      readonly kind: 'hub_login';
      readonly hubUrl: string;
      readonly createdAtMs: number;
    }
  | {
      readonly kind: 'connect';
      readonly mode: 'direct' | 'hub';
      readonly endpoint?: string;
      readonly fingerprint?: string;
      readonly label?: string;
      readonly createdAtMs: number;
    };

/**
 * 渲染层初始未连接状态快照，用于在启动或调用 {@link ConnectionStoreState.reset} 时重置连接态。
 */
export const INITIAL_CONNECTION_STATE: ConnectionState = {
  status: 'disconnected',
  mode: null,
  transportLabel: '',
  endpointAddress: '',
  clientId: '',
  handshake: null,
  harnesses: [],
  error: null,
  connectedAtUnixMs: null,
};

const DEFAULT_MAX_SOFT_CONCURRENT = 6;
const DEFAULT_MAX_HARD_CONCURRENT = 12;

// ==============================
// 导出纯辅助函数
// ==============================

/**
 * 从当前连接状态与可选连接配置中推导稳定的节点唯一标识。
 */
export function deriveNodeIdFromConnection(
  state: ConnectionState,
  config?: ConnectionConfig,
): string {
  if (state.handshake?.daemonId) {
    return state.handshake.daemonId;
  }
  if (config?.mode === 'remote' && config.profileId) {
    return config.profileId;
  }
  if (state.mode === 'ephemeral') return 'local-ephemeral';
  if (state.mode === 'persistent') return 'local-daemon';
  if (state.endpointAddress) return state.endpointAddress;
  return 'default-node';
}

/** 判断设备记录是否处于已连接或后台自动重连存活态。 */
export function isDeviceLive(device: Pick<DeviceRecord, 'status' | 'reconnecting'> | null | undefined): boolean {
  if (!device) return false;
  return device.status === 'connected' || Boolean(device.reconnecting);
}

/**
 * 判断设备是否处于被动保活终态且用户当前正停留在归属该设备的对话页（`design/0094`）。
 *
 * @remarks
 * 区分用户主动断开（清空离场）与被动保活 60s 终态（正阅读该节点对话时暂缓清空与踢离路由，
 * 保留只读现场与原地一键重连入口）。
 */
export function isDevicePassiveErrorRetained(
  device: Pick<DeviceRecord, 'deviceId' | 'status' | 'passiveDisconnect'> | null | undefined,
): boolean {
  if (!device || device.status !== 'error' || !device.passiveDisconnect) {
    return false;
  }
  const activeKey = getActiveSessionKey();
  return Boolean(activeKey.sessionId && activeKey.nodeId === device.deviceId);
}

/** 判断设备记录是否处于明确已连接态。 */
export function isDeviceConnected(device: Pick<DeviceRecord, 'status'> | null | undefined): boolean {
  return Boolean(device && device.status === 'connected');
}

/** 从设备池快照或兼容单一连接状态判断当前是否存在至少 1 台存活（已连接或重连中）的设备。 */
export function hasAnyLiveDeviceInStore(
  state: Pick<ConnectionStoreState, 'devices' | 'connection' | 'nodes'>,
): boolean {
  if (state.devices.length > 0 && state.devices.some((d) => isDeviceLive(d))) {
    return true;
  }
  if (state.connection.status === 'connected' || state.connection.reconnecting) {
    return true;
  }
  return state.nodes.some((n) => n.status === 'connected');
}

/** 判断指定 `nodeId` 在当前连接池中是否处于存活（已连接或重连中）态，或在当前对话页保留被动保活断连现场。 */
export function isNodeLiveInStore(
  state: Pick<ConnectionStoreState, 'devices' | 'devicesById' | 'connection' | 'activeNodeId' | 'focusedNodeId' | 'nodes'>,
  nodeId: string,
): boolean {
  const clean = nodeId.trim();
  if (!clean) return false;
  if (state.devices.length > 0) {
    const dev = state.devicesById[clean];
    if (isDeviceLive(dev) || isDevicePassiveErrorRetained(dev)) {
      return true;
    }
    if (
      (state.connection.status === 'connected' || Boolean(state.connection.reconnecting)) &&
      (state.activeNodeId === clean ||
        state.focusedNodeId === clean ||
        state.connection.handshake?.daemonId === clean)
    ) {
      return true;
    }
    return false;
  }
  const activeKey = getActiveSessionKey();
  const retainedSinglePassiveError =
    state.connection.status === 'error' &&
    Boolean(state.connection.passiveDisconnect) &&
    Boolean(activeKey.sessionId) &&
    (state.activeNodeId === clean ||
      state.focusedNodeId === clean ||
      state.connection.handshake?.daemonId === clean ||
      activeKey.nodeId === clean);
  if (retainedSinglePassiveError) {
    return true;
  }
  return (
    (state.connection.status === 'connected' || Boolean(state.connection.reconnecting)) &&
    (state.activeNodeId === clean ||
      state.focusedNodeId === clean ||
      state.nodes.some((n) => n.nodeId === clean && n.status === 'connected'))
  );
}

/**
 * 解析当前首选单机目标设备 ID（供 `/nodes/all/market`、`/nodes/all/settings` 重定向及无活跃会话焦点回落使用）。
 *
 * @remarks
 * 优先级：
 * 1. 若 `viewScope !== 'all'` 且该设备在线/重连中，返回 `viewScope`；
 * 2. 若本机设备 `localDeviceId` 在线/重连中，返回 `localDeviceId`；
 * 3. 第一个处于已连接或重连态的设备；
 * 4. 兼容单节点回落：`focusedNodeId` / `activeNodeId`（处于已连接或重连态时）或 `nodes` 中首台已连节点。
 */
export function resolvePreferredTargetNodeId(
  state: Pick<
    ConnectionStoreState,
    'devices' | 'devicesById' | 'localDeviceId' | 'viewScope' | 'focusedNodeId' | 'activeNodeId' | 'connection' | 'nodes'
  >,
): string | null {
  if (state.devices.length > 0) {
    if (state.viewScope && state.viewScope !== 'all') {
      const scoped = state.devicesById[state.viewScope];
      if (isDeviceLive(scoped)) {
        return scoped.deviceId;
      }
    }
    if (state.localDeviceId) {
      const local = state.devicesById[state.localDeviceId];
      if (isDeviceLive(local)) {
        return local.deviceId;
      }
    }
    const firstConnected = state.devices.find((d) => isDeviceConnected(d));
    if (firstConnected) return firstConnected.deviceId;
    const firstLive = state.devices.find((d) => isDeviceLive(d));
    if (firstLive) return firstLive.deviceId;
    return null;
  }

  if (state.connection.status === 'connected' || state.connection.reconnecting) {
    const current = state.focusedNodeId || state.activeNodeId;
    if (current) return current;
  }
  const connectedNode = state.nodes.find((n) => n.status === 'connected');
  return connectedNode?.nodeId ?? null;
}

/** 将 `DeviceRecord` 投影为兼容的顶层 `ConnectionState`。 */
/**
 * 解析指定（或当前聚焦）节点的宿主机规范化主目录（`design/0102`）。
 *
 * @remarks
 * 优先取对应设备握手响应 `handshake.homeDir`，次选 `homeDirByNode`（老版本服务首次 Home 终端回填）。
 */
export function resolveNodeHomeDir(
  state: Pick<
    ConnectionStoreState,
    'devicesById' | 'focusedNodeId' | 'activeNodeId' | 'connection' | 'homeDirByNode'
  >,
  nodeId?: string | null,
): string {
  const cleanNode = (nodeId ?? '').trim() || state.focusedNodeId || state.activeNodeId || '';
  if (cleanNode) {
    const devHome = state.devicesById[cleanNode]?.handshake?.homeDir?.trim();
    if (devHome) return devHome;
    const cachedHome = state.homeDirByNode[cleanNode]?.trim();
    if (cachedHome) return cachedHome;
  }
  const activeHandshakeHome = state.connection.handshake?.homeDir?.trim();
  if (
    activeHandshakeHome &&
    (!cleanNode ||
      cleanNode === state.focusedNodeId ||
      cleanNode === state.activeNodeId ||
      cleanNode === state.connection.handshake?.daemonId)
  ) {
    return activeHandshakeHome;
  }
  return '';
}

export function projectDeviceToConnectionState(
  device: DeviceRecord,
  fallbackClientId = '',
): ConnectionState {
  return {
    status: device.status,
    mode: device.mode,
    isLocalTransport: device.isLocalTransport,
    transportLabel: device.transportLabel,
    endpointAddress: device.endpointAddress,
    clientId: fallbackClientId,
    handshake: device.handshake,
    harnesses: [...device.harnesses],
    error: device.error,
    connectedAtUnixMs: device.connectedAtUnixMs,
    latencyMs: device.latencyMs,
    reconnecting: device.reconnecting,
    reconnectAttempt: device.reconnectAttempt,
    lastHeartbeatUnixMs: device.lastHeartbeatUnixMs ?? null,
    reconnectSinceUnixMs: device.reconnectSinceUnixMs ?? null,
    passiveDisconnect: device.passiveDisconnect,
  };
}

// ==============================
// 导出 Store 契约与实例
// ==============================

/**
 * 连接状态库（{@link useConnectionStore}）的状态字段与操作契约。
 */
export interface ConnectionStoreState {
  /** 统一多设备连接池清单（融合本机、多 Hub 节点与手动档案）。 */
  devices: DeviceRecord[];
  /** 按 `deviceId` 索引的多设备记录查找表。 */
  devicesById: Record<string, DeviceRecord>;
  /** 全局连接路由策略（内网优先、远程偏好顺序、自动升迁）。 */
  routingPolicy: RoutingPolicy;
  /** 本机设备唯一 ID（如已探测或已连本机）。 */
  localDeviceId: string | null;
  /** 当前活跃（已连接或重连中）的设备 ID 列表。 */
  activeDeviceIds: string[];
  /** 多活连接池软并发上限。 */
  maxSoftConcurrent: number;
  /** 多活连接池硬并发上限。 */
  maxHardConcurrent: number;
  /** 全局工作台视角：`'all'` 表示全部设备混排，其余值为单台 `deviceId`（持久化于偏好）。 */
  viewScope: 'all' | string;
  /** 当前聚焦操作的目标设备 ID（与 `activeNodeId` 保持严格同步，供默认定向 RPC 与本机文件门控使用）。 */
  focusedNodeId: string | null;
  /** 在「全部设备」视角下新建对话时默认预选的上次目标设备 ID。 */
  lastNewSessionDeviceId: string | null;
  /** 按 `nodeId` 分桶缓存的各设备脱敏配置摘要。 */
  configSummaryByNode: Record<string, GetConfigSummaryResponse__Output | null>;
  /** 按 `nodeId` 缓存的宿主机主目录兜底值（供老版服务首次 Home 终端回填，`design/0102`）。 */
  homeDirByNode: Record<string, string>;

  /** 已记录的历史与当前连接节点条目列表（由 `devices` 派生并向后兼容单节点模式）。 */
  nodes: NodeConnectionEntry[];
  /** 当前处于激活状态的节点标识（与 `focusedNodeId` 保持 100% 同步）；未连接时为 `null`。 */
  activeNodeId: string | null;
  /** 当前聚焦设备的底层状态快照与握手信息投影。 */
  connection: ConnectionState;
  /** 最近一次本机常驻守护进程探活结果；未探测过时为 `null`。 */
  probeResult: LocalDaemonProbeResult | null;
  /** 是否正在执行本机守护进程探活。 */
  probingLocal: boolean;
  /** 已保存的远程节点连接配置档案列表（不含明文密钥）。 */
  profiles: RemoteNodeProfile[];
  /** 是否正在执行连接握手过程。 */
  connecting: boolean;
  /** 是否正在执行启动阶段的自动连接本机运行时流程。 */
  startupAutoConnecting: boolean;
  /** 冷启动首帧是否正在等待偏好与初始连接状态水合。 */
  startupHydrating: boolean;
  /** 本地缓存的启卷冷启动预判标记。 */
  startupSplashHint: boolean;
  /** 主进程广播的最新随包内嵌本机服务同步状态。 */
  bundledDaemonSync: BundledDaemonInfo | null;
  /** 用户在启卷加载屏的本机服务忙碌提示中主动选择「暂不更新，先进入」后置位。 */
  bundledSyncDismissedBusy: boolean;
  /** 是否正在强制探测或刷新可用 Harness 列表。 */
  harnessesProbing: boolean;
  /** 当前聚焦节点的脱敏配置摘要投影（从 `configSummaryByNode[focusedNodeId]` 派生）。 */
  configSummary: GetConfigSummaryResponse__Output | null;
  /** `configSummary` 归属的节点标识，防跨节点切台串读旧配置。 */
  configSummaryNodeId: string | null;
  /** 是否正在拉取当前节点的脱敏配置摘要。 */
  configSummaryLoading: boolean;
  /** 最近一次连接或探活失败的错误消息；无错误时为 `null`。 */
  lastError: string | null;
  /** 由 `verdor://` 确认弹窗写入的瞬态连接表单预填草稿。 */
  pendingDeepLinkDraft: DeepLinkConnectDraft | null;
  /** VerdorHub 节点配对成功后递增的刷新信号。 */
  hubRefreshSignal: number;
  /** 当用户通过 `verdor://` 确认弹窗主动进入 `/connect` 时抑制启动首跳自动覆盖。 */
  suppressStartupRedirect: boolean;

  /** 从桌面非密偏好同步 `viewScope`、`lastNewSessionDeviceId` 与 `routingPolicy`。 */
  hydratePreferences: (
    prefs: Pick<DesktopPreferences, 'viewScope' | 'lastNewSessionDeviceId' | 'routing'> | null | undefined,
  ) => void;
  /** 主动从宿主拉取多设备连接池完整快照并应用。 */
  refreshDevices: () => Promise<DevicesStateSnapshot>;
  /** 应用主进程或纯 Web 适配器广播的多设备池快照，保持 `focusedNodeId` 不变量。 */
  applyDevicesSnapshot: (snap: DevicesStateSnapshot) => void;
  /** 并行连接指定设备（不断开其余健康设备）。 */
  connectDevice: (deviceId: string) => Promise<DeviceRecord>;
  /** 单独断开指定设备（不影响其余健康设备）。 */
  disconnectDevice: (deviceId: string) => Promise<void>;
  /** 增量更新指定设备的非密个性化元数据（别名、语义色、自动接入、单机策略、Cookie 授权）。 */
  updateDeviceMeta: (
    deviceId: string,
    patch: Partial<DeviceUserMetadata>,
  ) => Promise<DeviceRecord>;
  /** 更新并持久化全局连接路由策略。 */
  setRoutingPolicy: (policy: Partial<RoutingPolicy>) => Promise<RoutingPolicy>;
  /** 立即对指定设备执行多路径探活并尝试单路代次围栏升迁。 */
  probeDeviceRoutes: (deviceId: string) => Promise<DeviceRouteProbeResultDto>;
  /** 切换全局工作台视角（`'all'` 或单台设备 ID）并异步持久化，绝不破坏已打开活跃会话的 `focusedNodeId`。 */
  setViewScope: (scope: 'all' | string) => void;
  /** 原子设置聚焦设备 ID（同步更新 `activeNodeId` 与 `connection` / `configSummary` 投影，绝不修改 `viewScope`）。 */
  setFocusedNodeId: (nodeId: string | null) => void;
  /** 进入或离开具体会话时同步 `focusedNodeId`（打开会话锁定至其 `nodeId`，离开会话回落至 `viewScope` 或首选设备，永不修改 `viewScope`）。 */
  syncFocusedNodeForSession: (nodeId: string | null) => void;
  /** 记录并持久化「全部设备」视角下新建对话时的上次目标设备 ID。 */
  setLastNewSessionDeviceId: (deviceId: string | null) => void;
  /** 按 `nodeId` 查找设备记录；未找到返回 `null`。 */
  getDevice: (nodeId: string) => DeviceRecord | null;
  /** 返回当前所有处于 `'connected'` 状态的设备列表。 */
  getConnectedDevices: () => DeviceRecord[];
  /** 判断指定节点（缺省取当前 `focusedNodeId`）是否处于本机直接管道/套接字直连态。 */
  isNodeLocalTransport: (nodeId?: string | null) => boolean;
  /** 返回当前首选单机目标设备 ID（供市场/设置重定向与默认目标选择）。 */
  getPreferredTargetNodeId: () => string | null;

  hydrateConnectionState: () => Promise<ConnectionState>;
  applyConnectionState: (state: ConnectionState, config?: ConnectionConfig) => void;
  probeLocalDaemon: () => Promise<LocalDaemonProbeResult | null>;
  connect: (config: ConnectionConfig) => Promise<ConnectionState>;
  connectLocalByPreference: (launchMode: LocalRuntimeLaunchMode) => Promise<ConnectionState>;
  autoConnectLocalStartup: (launchMode: LocalRuntimeLaunchMode) => Promise<ConnectionState | null>;
  disconnect: () => Promise<ConnectionState>;
  setActiveNode: (nodeId: string | null) => void;
  loadProfiles: () => Promise<RemoteNodeProfile[]>;
  saveProfile: (profile: Omit<RemoteNodeProfile, 'updatedUnixMs'>) => Promise<RemoteNodeProfile[]>;
  deleteProfile: (id: string) => Promise<RemoteNodeProfile[]>;
  refreshHarnesses: (forceProbe?: boolean, targetNodeId?: string) => Promise<HarnessInfo__Output[]>;
  setPendingDeepLinkDraft: (draft: DeepLinkConnectDraft | null) => void;
  consumePendingDeepLinkDraft: <K extends DeepLinkConnectDraft['kind']>(
    kind: K,
  ) => Extract<DeepLinkConnectDraft, { readonly kind: K }> | null;
  bumpHubRefreshSignal: () => void;
  markSuppressStartupRedirect: () => void;
  setStartupHydrating: (hydrating: boolean, splashHint?: boolean) => void;
  setBundledDaemonSync: (info: BundledDaemonInfo | null) => void;
  dismissBundledSyncBusyGate: () => void;
  /** 记录指定节点的宿主机主目录兜底缓存（老版服务 Home 终端创建后回填，`design/0102`）。 */
  rememberNodeHomeDir: (nodeId: string | null | undefined, homeDir: string) => void;
  setConfigSummary: (
    summary: GetConfigSummaryResponse__Output | null,
    targetNodeId?: string,
  ) => void;
  refreshConfigSummary: (
    targetNodeId?: string,
  ) => Promise<GetConfigSummaryResponse__Output | null>;
  reset: () => void;
}

// 启动自动连接去重标记，避免 React StrictMode 双次挂载并发拉起多个本地运行时。
let startupAutoConnectAttempted = false;
let connectionOpGen = 0;
let configSummaryGen = 0;
let harnessProbeGen = 0;

function resolveConfigSummaryNodeKey(
  state: Pick<ConnectionStoreState, 'focusedNodeId' | 'activeNodeId' | 'connection'>,
): string | null {
  return (
    state.focusedNodeId ||
    state.activeNodeId ||
    state.connection.endpointAddress ||
    (state.connection.status === 'connected' ? 'default' : null)
  );
}

function getScopedClient(nodeId?: string | null) {
  const client = getVerdorClient();
  const clean = (nodeId ?? '').trim();
  if (clean && typeof client.forNode === 'function') {
    return client.forNode(clean);
  }
  return client;
}

function buildDevicesById(devices: readonly DeviceRecord[]): Record<string, DeviceRecord> {
  const map: Record<string, DeviceRecord> = {};
  for (const device of devices) {
    if (device.deviceId) {
      map[device.deviceId] = device;
    }
  }
  return map;
}

function deriveNodesFromDevices(devices: readonly DeviceRecord[]): NodeConnectionEntry[] {
  return devices.map((device) => ({
    nodeId: device.deviceId,
    label:
      device.alias.trim() ||
      device.hostname.trim() ||
      (device.isLocal ? '本机' : device.deviceId),
    mode: device.mode,
    transportLabel: device.transportLabel,
    endpointAddress: device.endpointAddress,
    status: device.status,
    hostname: device.hostname || undefined,
    ephemeral: device.handshake?.ephemeral ?? false,
    connectedAtUnixMs: device.connectedAtUnixMs,
  }));
}

function computeNextFocusedNodeForPool(params: {
  readonly devices: readonly DeviceRecord[];
  readonly devicesById: Readonly<Record<string, DeviceRecord>>;
  readonly localDeviceId: string | null;
  readonly viewScope: 'all' | string;
  readonly prevFocusedNodeId: string | null;
}): string | null {
  const { devices, devicesById, localDeviceId, viewScope, prevFocusedNodeId } = params;
  const activeKey = getActiveSessionKey();
  if (activeKey.sessionId && activeKey.nodeId) {
    const sessionDevice = devicesById[activeKey.nodeId];
    if (sessionDevice && (isDeviceLive(sessionDevice) || isDevicePassiveErrorRetained(sessionDevice))) {
      return sessionDevice.deviceId;
    }
  }
  if (!activeKey.sessionId && viewScope && viewScope !== 'all') {
    const scoped = devicesById[viewScope];
    if (scoped && isDeviceLive(scoped)) {
      return scoped.deviceId;
    }
  }
  if (prevFocusedNodeId) {
    const prevDev = devicesById[prevFocusedNodeId];
    if (prevDev && isDeviceLive(prevDev)) {
      return prevDev.deviceId;
    }
  }
  if (localDeviceId) {
    const local = devicesById[localDeviceId];
    if (local && isDeviceLive(local)) {
      return local.deviceId;
    }
  }
  const firstConnected = devices.find((d) => isDeviceConnected(d));
  if (firstConnected) return firstConnected.deviceId;
  const firstLive = devices.find((d) => isDeviceLive(d));
  if (firstLive) return firstLive.deviceId;
  return null;
}

/**
 * `[Renderer]` 管理多设备并行连接池、路由策略、节点保活态与全局视角的 Zustand Store（`design/0001`、`design/0085`、`design/0094`）。
 */
export const useConnectionStore = create<ConnectionStoreState>((set, get) => ({
  devices: [],
  devicesById: {},
  routingPolicy: DEFAULT_ROUTING_POLICY,
  localDeviceId: null,
  activeDeviceIds: [],
  maxSoftConcurrent: DEFAULT_MAX_SOFT_CONCURRENT,
  maxHardConcurrent: DEFAULT_MAX_HARD_CONCURRENT,
  viewScope: 'all',
  focusedNodeId: null,
  lastNewSessionDeviceId: null,
  configSummaryByNode: {},
  homeDirByNode: {},

  nodes: [],
  activeNodeId: null,
  connection: INITIAL_CONNECTION_STATE,
  probeResult: null,
  probingLocal: false,
  profiles: [],
  connecting: false,
  startupAutoConnecting: false,
  startupHydrating: false,
  startupSplashHint: false,
  bundledDaemonSync: null,
  bundledSyncDismissedBusy: false,
  harnessesProbing: false,
  configSummary: null,
  configSummaryNodeId: null,
  configSummaryLoading: false,
  lastError: null,
  pendingDeepLinkDraft: null,
  hubRefreshSignal: 0,
  suppressStartupRedirect: false,

  hydratePreferences: (prefs) => {
    if (!prefs) return;
    const nextViewScope =
      typeof prefs.viewScope === 'string' && prefs.viewScope.trim()
        ? prefs.viewScope.trim()
        : 'all';
    const nextLastNewSessionDeviceId =
      typeof prefs.lastNewSessionDeviceId === 'string' && prefs.lastNewSessionDeviceId.trim()
        ? prefs.lastNewSessionDeviceId.trim()
        : null;
    const nextRoutingPolicy = prefs.routing
      ? sanitizeRoutingPolicy(prefs.routing, get().routingPolicy)
      : get().routingPolicy;

    set((prev) => {
      const nextFocused =
        prev.devices.length > 0 && !getActiveSessionKey().sessionId
          ? computeNextFocusedNodeForPool({
              devices: prev.devices,
              devicesById: prev.devicesById,
              localDeviceId: prev.localDeviceId,
              viewScope: nextViewScope,
              prevFocusedNodeId: prev.focusedNodeId,
            })
          : prev.focusedNodeId;
      const focusedDevice = nextFocused ? prev.devicesById[nextFocused] : undefined;
      return {
        viewScope: nextViewScope,
        lastNewSessionDeviceId: nextLastNewSessionDeviceId,
        routingPolicy: nextRoutingPolicy,
        ...(nextFocused !== prev.focusedNodeId
          ? {
              focusedNodeId: nextFocused,
              activeNodeId: nextFocused,
              ...(focusedDevice
                ? {
                    connection: projectDeviceToConnectionState(
                      focusedDevice,
                      prev.connection.clientId,
                    ),
                  }
                : {}),
              configSummary: nextFocused ? (prev.configSummaryByNode[nextFocused] ?? null) : null,
              configSummaryNodeId:
                nextFocused && prev.configSummaryByNode[nextFocused] ? nextFocused : null,
            }
          : {}),
      };
    });
  },

  applyDevicesSnapshot: (snap) => {
    set((prev) => {
      const devices = [...(snap.devices ?? [])];
      const devicesById = buildDevicesById(devices);
      const routingPolicy = sanitizeRoutingPolicy(snap.routingPolicy, prev.routingPolicy);
      const localDeviceId = snap.localDeviceId ?? null;
      const activeDeviceIds = [...(snap.activeDeviceIds ?? [])];
      const maxSoftConcurrent =
        typeof snap.maxSoftConcurrent === 'number' && snap.maxSoftConcurrent > 0
          ? snap.maxSoftConcurrent
          : prev.maxSoftConcurrent;
      const maxHardConcurrent =
        typeof snap.maxHardConcurrent === 'number' && snap.maxHardConcurrent > 0
          ? snap.maxHardConcurrent
          : prev.maxHardConcurrent;

      const nextNodes = devices.length > 0 ? deriveNodesFromDevices(devices) : prev.nodes;
      const nextFocused =
        devices.length > 0
          ? computeNextFocusedNodeForPool({
              devices,
              devicesById,
              localDeviceId,
              viewScope: prev.viewScope,
              prevFocusedNodeId: prev.focusedNodeId ?? prev.activeNodeId,
            })
          : prev.focusedNodeId ?? prev.activeNodeId;

      const focusedDevice = nextFocused ? devicesById[nextFocused] : undefined;
      const nextConnection = focusedDevice
        ? projectDeviceToConnectionState(focusedDevice, prev.connection.clientId)
        : devices.length > 0
          ? {
              ...INITIAL_CONNECTION_STATE,
              clientId: prev.connection.clientId,
            }
          : prev.connection;

      // 清理已彻底断开且不在池中的节点配置缓存
      const nextConfigByNode: Record<string, GetConfigSummaryResponse__Output | null> = {};
      for (const [nid, summary] of Object.entries(prev.configSummaryByNode)) {
        const dev = devicesById[nid];
        if (!devices.length || (dev && isDeviceLive(dev))) {
          nextConfigByNode[nid] = summary;
        }
      }

      const projectedSummary = nextFocused ? (nextConfigByNode[nextFocused] ?? null) : null;
      const nodeSwitched = nextFocused !== prev.focusedNodeId;
      if (nodeSwitched) {
        configSummaryGen += 1;
      }

      return {
        devices,
        devicesById,
        routingPolicy,
        localDeviceId,
        activeDeviceIds,
        maxSoftConcurrent,
        maxHardConcurrent,
        nodes: nextNodes,
        focusedNodeId: nextFocused,
        activeNodeId: nextFocused,
        connection: nextConnection,
        connecting: devices.some((d) => d.status === 'connecting') || nextConnection.status === 'connecting',
        configSummaryByNode: nextConfigByNode,
        configSummary: projectedSummary,
        configSummaryNodeId: projectedSummary && nextFocused ? nextFocused : null,
        ...(nodeSwitched ? { configSummaryLoading: false } : {}),
        lastError: nextConnection.error,
      };
    });
  },

  refreshDevices: async () => {
    const client = getVerdorClient();
    if (!client.devices || typeof client.devices.getDevicesState !== 'function') {
      const s = get();
      return {
        devices: s.devices,
        routingPolicy: s.routingPolicy,
        localDeviceId: s.localDeviceId,
        activeDeviceIds: s.activeDeviceIds,
        maxSoftConcurrent: s.maxSoftConcurrent,
        maxHardConcurrent: s.maxHardConcurrent,
      };
    }
    const snap = await client.devices.getDevicesState();
    get().applyDevicesSnapshot(snap);
    return snap;
  },

  connectDevice: async (deviceId) => {
    const client = getVerdorClient();
    const record = await client.devices.connectDevice(deviceId);
    set((prev) => {
      const idx = prev.devices.findIndex((d) => d.deviceId === record.deviceId);
      const nextDevices =
        idx >= 0
          ? prev.devices.map((d, i) => (i === idx ? record : d))
          : [...prev.devices, record];
      const nextById = buildDevicesById(nextDevices);
      const nextActiveIds = nextDevices
        .filter((d) => isDeviceLive(d))
        .map((d) => d.deviceId);
      const nextFocused = prev.focusedNodeId ?? (isDeviceLive(record) ? record.deviceId : null);
      const focusedDevice = nextFocused ? nextById[nextFocused] : undefined;
      return {
        devices: nextDevices,
        devicesById: nextById,
        activeDeviceIds: nextActiveIds,
        nodes: deriveNodesFromDevices(nextDevices),
        focusedNodeId: nextFocused,
        activeNodeId: nextFocused,
        ...(focusedDevice
          ? {
              connection: projectDeviceToConnectionState(focusedDevice, prev.connection.clientId),
            }
          : {}),
      };
    });
    if (typeof client.devices.getDevicesState === 'function') {
      void client.devices
        .getDevicesState()
        .then((snap) => get().applyDevicesSnapshot(snap))
        .catch(() => {});
    }
    return record;
  },

  disconnectDevice: async (deviceId) => {
    await flushPendingDraftPersistence().catch(() => {});
    const client = getVerdorClient();
    await client.devices.disconnectDevice(deviceId);
    if (typeof client.devices.getDevicesState === 'function') {
      const snap = await client.devices.getDevicesState();
      get().applyDevicesSnapshot(snap);
    }
  },

  updateDeviceMeta: async (deviceId, patch) => {
    const client = getVerdorClient();
    const updated = await client.devices.updateDeviceMeta(deviceId, patch);
    set((prev) => {
      const idx = prev.devices.findIndex((d) => d.deviceId === updated.deviceId);
      const nextDevices =
        idx >= 0
          ? prev.devices.map((d, i) => (i === idx ? updated : d))
          : [...prev.devices, updated];
      return {
        devices: nextDevices,
        devicesById: buildDevicesById(nextDevices),
        nodes: deriveNodesFromDevices(nextDevices),
      };
    });
    return updated;
  },

  setRoutingPolicy: async (policy) => {
    const client = getVerdorClient();
    const next = await client.devices.setRoutingPolicy(policy);
    set({ routingPolicy: sanitizeRoutingPolicy(next, get().routingPolicy) });
    return next;
  },

  probeDeviceRoutes: async (deviceId) => {
    const client = getVerdorClient();
    return client.devices.probeDeviceRoutes(deviceId);
  },

  setViewScope: (scope) => {
    const normalized = scope.trim() || 'all';
    set((prev) => {
      const activeKey = getActiveSessionKey();
      const hasActiveSession = Boolean(activeKey.sessionId);
      let nextFocused = prev.focusedNodeId ?? prev.activeNodeId;
      // 严守 focusedNodeId 同步不变量：有活跃会话时绝不篡改 focusedNodeId；无活跃会话时收敛至单机视角或首选设备。
      if (!hasActiveSession && prev.devices.length > 0) {
        if (normalized !== 'all') {
          const scopedDev = prev.devicesById[normalized];
          if (isDeviceLive(scopedDev)) {
            nextFocused = scopedDev.deviceId;
          }
        } else if (!nextFocused || !isDeviceLive(prev.devicesById[nextFocused])) {
          nextFocused = resolvePreferredTargetNodeId({
            ...prev,
            viewScope: normalized,
          });
        }
      }
      const focusedDevice = nextFocused ? prev.devicesById[nextFocused] : undefined;
      const focusedChanged = nextFocused !== prev.focusedNodeId;
      if (focusedChanged) {
        configSummaryGen += 1;
      }
      return {
        viewScope: normalized,
        ...(focusedChanged
          ? {
              focusedNodeId: nextFocused,
              activeNodeId: nextFocused,
              ...(focusedDevice
                ? {
                    connection: projectDeviceToConnectionState(
                      focusedDevice,
                      prev.connection.clientId,
                    ),
                  }
                : {}),
              configSummary: nextFocused ? (prev.configSummaryByNode[nextFocused] ?? null) : null,
              configSummaryNodeId:
                nextFocused && prev.configSummaryByNode[nextFocused] ? nextFocused : null,
              configSummaryLoading: false,
            }
          : {}),
      };
    });
    const client = getVerdorClient();
    if (typeof client.updatePreferences === 'function') {
      void client.updatePreferences({ viewScope: normalized }).catch(() => {});
    }
  },

  setFocusedNodeId: (nodeId) => {
    const normalized = nodeId?.trim() || null;
    set((prev) => {
      const sameFocus = prev.focusedNodeId === normalized && prev.activeNodeId === normalized;
      const targetDevice = normalized ? prev.devicesById[normalized] : undefined;
      if (sameFocus && (!targetDevice || prev.connection.status === targetDevice.status)) {
        return prev;
      }
      if (prev.focusedNodeId !== normalized) {
        configSummaryGen += 1;
      }
      const nextConnection = targetDevice
        ? projectDeviceToConnectionState(targetDevice, prev.connection.clientId)
        : prev.connection;
      const projectedSummary = normalized
        ? (prev.configSummaryByNode[normalized] ?? (prev.configSummaryNodeId === normalized ? prev.configSummary : null))
        : null;
      return {
        focusedNodeId: normalized,
        activeNodeId: normalized,
        ...(targetDevice ? { connection: nextConnection } : {}),
        configSummary: projectedSummary,
        configSummaryNodeId: projectedSummary && normalized ? normalized : null,
        ...(prev.focusedNodeId !== normalized ? { configSummaryLoading: false } : {}),
      };
    });
  },

  syncFocusedNodeForSession: (nodeId) => {
    const clean = nodeId?.trim() || null;
    if (clean) {
      // 打开具体会话时原子同步 focusedNodeId（与 activeNodeId、connection 投影），绝不修改 viewScope
      get().setFocusedNodeId(clean);
      return;
    }
    // 离开具体会话时回落至单机 viewScope（若在线）或首选已连设备，同样绝不修改 viewScope
    const state = get();
    if (state.devices.length === 0) {
      return;
    }
    const fallback = resolvePreferredTargetNodeId(state);
    get().setFocusedNodeId(fallback);
  },

  setLastNewSessionDeviceId: (deviceId) => {
    const normalized = deviceId?.trim() || null;
    set({ lastNewSessionDeviceId: normalized });
    const client = getVerdorClient();
    if (typeof client.updatePreferences === 'function') {
      void client
        .updatePreferences({ lastNewSessionDeviceId: normalized ?? '' })
        .catch(() => {});
    }
  },

  getDevice: (nodeId) => {
    const clean = nodeId.trim();
    if (!clean) return null;
    return get().devicesById[clean] ?? null;
  },

  getConnectedDevices: () => get().devices.filter((d) => d.status === 'connected'),

  isNodeLocalTransport: (nodeId) => {
    const state = get();
    const explicit = (nodeId ?? '').trim();
    const targetId = explicit || (state.focusedNodeId ?? state.activeNodeId ?? '').trim();
    if (state.devices.length > 0) {
      if (!targetId) return false;
      const dev = state.devicesById[targetId];
      return Boolean(dev && dev.status === 'connected' && dev.isLocalTransport === true);
    }
    if (explicit && state.activeNodeId && explicit !== state.activeNodeId) {
      return false;
    }
    return state.connection.status === 'connected' && state.connection.isLocalTransport === true;
  },

  getPreferredTargetNodeId: () => resolvePreferredTargetNodeId(get()),

  hydrateConnectionState: async () => {
    const gen = ++connectionOpGen;
    try {
      const state = await getVerdorClient().getConnectionState();
      if (gen !== connectionOpGen) {
        return get().connection;
      }
      get().applyConnectionState(state);
      return state;
    } catch (err) {
      if (gen !== connectionOpGen) {
        return get().connection;
      }
      const message = err instanceof Error ? err.message : String(err);
      set({ lastError: message });
      return get().connection;
    }
  },

  applyConnectionState: (state, config) => {
    set((prev) => {
      if (state.status === 'disconnected') {
        // 多活池尚有其他在线或重连设备时，绝不因单一事件清空多活焦点与健康设备
        if (prev.devices.length > 0 && prev.devices.some((d) => isDeviceLive(d))) {
          const nextFocused = computeNextFocusedNodeForPool({
            devices: prev.devices,
            devicesById: prev.devicesById,
            localDeviceId: prev.localDeviceId,
            viewScope: prev.viewScope,
            prevFocusedNodeId: prev.focusedNodeId,
          });
          const focusedDevice = nextFocused ? prev.devicesById[nextFocused] : undefined;
          return {
            focusedNodeId: nextFocused,
            activeNodeId: nextFocused,
            connection: focusedDevice
              ? projectDeviceToConnectionState(focusedDevice, prev.connection.clientId)
              : state,
            connecting: false,
            lastError: state.error,
          };
        }

        configSummaryGen += 1;
        const updatedNodes = prev.nodes.map((node) =>
          node.nodeId === prev.activeNodeId
            ? { ...node, status: 'disconnected' as const, connectedAtUnixMs: null }
            : node,
        );
        return {
          connection: state,
          nodes: updatedNodes,
          activeNodeId: null,
          focusedNodeId: null,
          connecting: false,
          configSummary: null,
          configSummaryNodeId: null,
          configSummaryLoading: false,
          lastError: state.error,
        };
      }

      const { nodes, nodeId } = upsertNodeEntry(prev.nodes, state, config);
      const nextActiveNodeId =
        state.status === 'connected' ? nodeId : (prev.focusedNodeId ?? prev.activeNodeId);
      const nodeSwitched =
        state.status === 'connected' &&
        Boolean(prev.configSummaryNodeId) &&
        nextActiveNodeId !== prev.configSummaryNodeId;
      if (nodeSwitched) {
        configSummaryGen += 1;
      }
      const projectedSummary =
        nextActiveNodeId && prev.configSummaryByNode[nextActiveNodeId]
          ? prev.configSummaryByNode[nextActiveNodeId]
          : nodeSwitched
            ? null
            : prev.configSummary;

      return {
        connection: state,
        nodes,
        activeNodeId: nextActiveNodeId,
        focusedNodeId: nextActiveNodeId,
        connecting: state.status === 'connecting',
        ...(nodeSwitched
          ? {
              configSummary: projectedSummary,
              configSummaryNodeId: projectedSummary ? nextActiveNodeId : null,
              configSummaryLoading: false,
            }
          : {}),
        lastError: state.error,
      };
    });
  },

  probeLocalDaemon: async () => {
    set({ probingLocal: true, lastError: null });
    try {
      const result = await getVerdorClient().probeLocalDaemon();
      set({ probeResult: result, probingLocal: false });
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      set({ probingLocal: false, lastError: message });
      throw err;
    }
  },

  connect: async (config) => {
    const gen = ++connectionOpGen;
    if (get().connection.status === 'connected') {
      await flushPendingDraftPersistence().catch(() => {});
    }
    set({ connecting: true, lastError: null });
    try {
      const next = await getVerdorClient().connect(config);
      if (gen !== connectionOpGen) {
        return get().connection;
      }
      if (next.status === 'connected' && next.error) {
        set({
          connecting: false,
          lastError: next.error,
        });
        return next;
      }
      get().applyConnectionState(next, config);
      if (next.status === 'connected' && typeof getVerdorClient().devices?.getDevicesState === 'function') {
        await get().refreshDevices().catch(() => {});
      }
      return next;
    } catch (err) {
      if (gen !== connectionOpGen) {
        return get().connection;
      }
      const message = err instanceof Error ? err.message : String(err);
      set((prev) => ({
        connecting: false,
        lastError: message,
        connection: {
          ...prev.connection,
          status: 'error',
          error: message,
        },
      }));
      throw err;
    }
  },

  connectLocalByPreference: async (launchMode) => {
    const probe = await get()
      .probeLocalDaemon()
      .catch(() => null);
    if (probe?.alive) {
      return get().connect({ mode: 'persistent', autoStart: false });
    }
    if (launchMode === 'persistent') {
      return get().connect({ mode: 'persistent', autoStart: true });
    }
    return get().connect({ mode: 'ephemeral' });
  },

  autoConnectLocalStartup: async (launchMode) => {
    const currentStatus = get().connection.status;
    if (
      startupAutoConnectAttempted ||
      currentStatus === 'connected' ||
      currentStatus === 'connecting'
    ) {
      return null;
    }
    startupAutoConnectAttempted = true;
    set({ startupAutoConnecting: true, lastError: null });
    try {
      return await get().connectLocalByPreference(launchMode);
    } catch {
      return get().connection;
    } finally {
      set({ startupAutoConnecting: false });
    }
  },

  disconnect: async () => {
    if (get().connection.status === 'connected') {
      await flushPendingDraftPersistence().catch(() => {});
    }
    const next = await getVerdorClient().disconnect();
    get().applyConnectionState(next);
    return next;
  },

  setActiveNode: (nodeId) => {
    get().setFocusedNodeId(nodeId);
  },

  loadProfiles: async () => {
    const profiles = await getVerdorClient().listProfiles();
    set({ profiles });
    return profiles;
  },

  saveProfile: async (profile) => {
    const profiles = await getVerdorClient().saveProfile(profile);
    set({ profiles });
    return profiles;
  },

  deleteProfile: async (id) => {
    const profiles = await getVerdorClient().deleteProfile(id);
    set({ profiles });
    return profiles;
  },

  refreshHarnesses: async (forceProbe = true, targetNodeId?: string) => {
    const gen = ++harnessProbeGen;
    const expectedNodeKey = targetNodeId?.trim() || resolveConfigSummaryNodeKey(get());
    const client = getScopedClient(expectedNodeKey);
    const isFocused = expectedNodeKey === resolveConfigSummaryNodeKey(get());
    if (isFocused) {
      set({ harnessesProbing: true });
    }
    try {
      const harnesses = await client.listHarnesses(forceProbe);
      set((prev) => {
        const nextDevices =
          expectedNodeKey && prev.devicesById[expectedNodeKey]
            ? prev.devices.map((d) =>
                d.deviceId === expectedNodeKey ? { ...d, harnesses } : d,
              )
            : prev.devices;
        const nextById =
          nextDevices === prev.devices ? prev.devicesById : buildDevicesById(nextDevices);
        const stillFocused = resolveConfigSummaryNodeKey(prev) === expectedNodeKey;
        return {
          ...(nextDevices !== prev.devices ? { devices: nextDevices, devicesById: nextById } : {}),
          ...(stillFocused && gen === harnessProbeGen
            ? {
                harnessesProbing: false,
                connection: {
                  ...prev.connection,
                  harnesses,
                },
              }
            : {}),
        };
      });
      return harnesses;
    } catch (err) {
      if (gen === harnessProbeGen && resolveConfigSummaryNodeKey(get()) === expectedNodeKey) {
        const message = err instanceof Error ? err.message : String(err);
        set({ harnessesProbing: false, lastError: message });
      }
      throw err;
    }
  },

  setPendingDeepLinkDraft: (draft) => {
    set({
      pendingDeepLinkDraft: draft,
      ...(draft ? { suppressStartupRedirect: true } : {}),
    });
  },

  consumePendingDeepLinkDraft: (kind) => {
    const current = get().pendingDeepLinkDraft;
    if (!current || current.kind !== kind) {
      return null;
    }
    set({ pendingDeepLinkDraft: null });
    return current as Extract<DeepLinkConnectDraft, { readonly kind: typeof kind }>;
  },

  bumpHubRefreshSignal: () => {
    set((prev) => ({ hubRefreshSignal: prev.hubRefreshSignal + 1 }));
  },

  markSuppressStartupRedirect: () => {
    set({ suppressStartupRedirect: true });
  },

  setStartupHydrating: (hydrating, splashHint) => {
    set((prev) => ({
      startupHydrating: hydrating,
      startupSplashHint: splashHint !== undefined ? splashHint : prev.startupSplashHint,
    }));
  },

  setBundledDaemonSync: (info) => {
    set((prev) => ({
      bundledDaemonSync: info,
      bundledSyncDismissedBusy:
        info?.syncStatus === 'syncing' ||
        info?.syncStatus === 'forced_synced' ||
        info?.syncStatus === 'skipped_same_version' ||
        info?.syncStatus === 'kept_newer_installed'
          ? false
          : prev.bundledSyncDismissedBusy,
    }));
  },

  dismissBundledSyncBusyGate: () => {
    set({ bundledSyncDismissedBusy: true });
  },

  rememberNodeHomeDir: (nodeId, homeDir) => {
    const cleanDir = homeDir.trim();
    if (!cleanDir) return;
    const key = (nodeId ?? '').trim() || resolveConfigSummaryNodeKey(get()) || 'default-node';
    if (get().homeDirByNode[key] === cleanDir) return;
    set((prev) => ({
      homeDirByNode: { ...prev.homeDirByNode, [key]: cleanDir },
    }));
  },

  setConfigSummary: (summary, targetNodeId) => {
    configSummaryGen += 1;
    const nodeKey = targetNodeId?.trim() || resolveConfigSummaryNodeKey(get());
    set((prev) => {
      const nextByNode = nodeKey
        ? { ...prev.configSummaryByNode, [nodeKey]: summary }
        : prev.configSummaryByNode;
      const isFocused = !targetNodeId || nodeKey === resolveConfigSummaryNodeKey(prev);
      return {
        configSummaryByNode: nextByNode,
        ...(isFocused
          ? {
              configSummary: summary,
              configSummaryNodeId: summary ? nodeKey : null,
              configSummaryLoading: false,
            }
          : {}),
      };
    });
  },

  refreshConfigSummary: async (targetNodeId) => {
    const gen = ++configSummaryGen;
    const expectedNodeKey = targetNodeId?.trim() || resolveConfigSummaryNodeKey(get());
    const isFocusedAtStart = expectedNodeKey === resolveConfigSummaryNodeKey(get());
    if (isFocusedAtStart) {
      set({ configSummaryLoading: true });
    }
    try {
      const summary = await getScopedClient(expectedNodeKey).getConfigSummary();
      set((prev) => {
        const nextByNode = expectedNodeKey
          ? { ...prev.configSummaryByNode, [expectedNodeKey]: summary }
          : prev.configSummaryByNode;
        const stillFocused = resolveConfigSummaryNodeKey(prev) === expectedNodeKey;
        return {
          configSummaryByNode: nextByNode,
          ...(stillFocused && gen === configSummaryGen
            ? {
                configSummary: summary,
                configSummaryNodeId: expectedNodeKey,
                configSummaryLoading: false,
              }
            : {}),
        };
      });
      return summary;
    } catch (err) {
      if (gen === configSummaryGen && resolveConfigSummaryNodeKey(get()) === expectedNodeKey) {
        set({ configSummaryLoading: false });
      }
      throw err;
    }
  },

  reset: () => {
    startupAutoConnectAttempted = false;
    configSummaryGen += 1;
    harnessProbeGen += 1;
    set({
      devices: [],
      devicesById: {},
      routingPolicy: DEFAULT_ROUTING_POLICY,
      localDeviceId: null,
      activeDeviceIds: [],
      maxSoftConcurrent: DEFAULT_MAX_SOFT_CONCURRENT,
      maxHardConcurrent: DEFAULT_MAX_HARD_CONCURRENT,
      viewScope: 'all',
      focusedNodeId: null,
      lastNewSessionDeviceId: null,
      configSummaryByNode: {},
      homeDirByNode: {},
      nodes: [],
      activeNodeId: null,
      connection: INITIAL_CONNECTION_STATE,
      probeResult: null,
      probingLocal: false,
      connecting: false,
      startupAutoConnecting: false,
      startupHydrating: false,
      startupSplashHint: false,
      bundledDaemonSync: null,
      bundledSyncDismissedBusy: false,
      harnessesProbing: false,
      configSummary: null,
      configSummaryNodeId: null,
      configSummaryLoading: false,
      lastError: null,
      pendingDeepLinkDraft: null,
      suppressStartupRedirect: false,
    });
  },
}));

// 同步当前聚焦节点标识到输入舱草稿持久化守卫，杜绝多节点切换窗口期草稿跨节点串写（BUG 0133）。
useConnectionStore.subscribe((state) => {
  setActiveDraftNodeKey(resolveConfigSummaryNodeKey(state));
});

// ==============================
// 私有节点列表推导辅助
// ==============================

function deriveNodeLabel(state: ConnectionState, config?: ConnectionConfig): string {
  if (config?.mode === 'remote' && config.profileName) {
    return config.profileName;
  }
  if (state.handshake?.hostname) {
    return state.handshake.hostname;
  }
  return '本机';
}

function upsertNodeEntry(
  nodes: readonly NodeConnectionEntry[],
  state: ConnectionState,
  config?: ConnectionConfig,
): { nodes: NodeConnectionEntry[]; nodeId: string | null } {
  if (state.status === 'disconnected' && !state.handshake && !state.endpointAddress) {
    return { nodes: [...nodes], nodeId: null };
  }

  const nodeId = deriveNodeIdFromConnection(state, config);
  const entry: NodeConnectionEntry = {
    nodeId,
    label: deriveNodeLabel(state, config),
    mode: state.mode,
    transportLabel: state.transportLabel,
    endpointAddress: state.endpointAddress,
    status: state.status,
    hostname: state.handshake?.hostname || undefined,
    ephemeral: state.handshake?.ephemeral ?? false,
    connectedAtUnixMs: state.connectedAtUnixMs,
  };

  const idx = nodes.findIndex((item) => item.nodeId === nodeId);
  const nextNodes =
    idx >= 0 ? nodes.map((item, i) => (i === idx ? entry : item)) : [...nodes, entry];
  return { nodes: nextNodes, nodeId };
}

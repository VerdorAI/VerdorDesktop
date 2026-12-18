/**
 * `[Renderer]` 守护进程节点连接、本机探活、远程节点配置档案与 Harness 能力矩阵状态库。
 *
 * @remarks
 * 本模块运行于浏览器/渲染进程，通过 {@link getVerdorClient} 统一适配器屏蔽 Electron IPC
 * 与纯 Web Connect-Web 之间的差异。所有操作均维护多节点列表 `nodes` 与当前活跃节点
 * `activeNodeId`，可供 React 组件通过选择器订阅，或在事件回调、路由守卫中通过
 * `useConnectionStore.getState()` 读取与更新。
 */

import { create } from 'zustand';
import type { BundledDaemonInfo } from '@shared/contracts/apis/updater';
import type {
  ConnectionConfig,
  ConnectionMode,
  ConnectionState,
  GetConfigSummaryResponse__Output,
  HarnessInfo__Output,
  LocalDaemonProbeResult,
  LocalRuntimeLaunchMode,
  RemoteNodeProfile,
} from '@shared/types/index';
import { getVerdorClient } from '@/platform/runtime';
import {
  flushPendingDraftPersistence,
  setActiveDraftNodeKey,
} from '@/features/composer/composerDraft';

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
  /** 当前传输通道标签（如 UDS、SSH 隧道或 Connect HTTPS）。 */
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

// ==============================
// 导出纯辅助函数
// ==============================

/**
 * 从当前连接状态与可选连接配置中推导稳定的节点唯一标识。
 *
 * @remarks
 * 推导优先级依次为：握手返回的 `daemonId`、远程配置 `profileId`、
 * 本机模式固定键（`'local-ephemeral'` / `'local-daemon'`）、终结点地址，最后回退为 `'default-node'`。
 *
 * @param state - 当前守护进程连接状态快照
 * @param config - 发起连接时使用的可选连接配置
 * @returns 用于路由参数与节点索引的稳定节点标识字符串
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

// ==============================
// 导出 Store 契约与实例
// ==============================

/**
 * 连接状态库（{@link useConnectionStore}）的状态字段与操作契约。
 */
export interface ConnectionStoreState {
  /** 已记录的历史与当前连接节点条目列表。 */
  nodes: NodeConnectionEntry[];
  /** 当前处于激活状态的节点标识；未连接时为 `null`。 */
  activeNodeId: string | null;
  /** 当前主连接的底层状态快照与握手信息。 */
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
  /** 冷启动首帧是否正在等待偏好与初始连接状态水合（避免先闪现首次引导页再切入启卷加载屏）。 */
  startupHydrating: boolean;
  /** 本地缓存的启卷冷启动预判标记（已完成首次引导且偏好本机模式时，首帧直接挂载启卷加载屏）。 */
  startupSplashHint: boolean;
  /** 主进程广播的最新随包内嵌本机服务同步状态（供启卷加载屏阻塞等待更新与展示进度）。 */
  bundledDaemonSync: BundledDaemonInfo | null;
  /** 用户在启卷加载屏的本机服务忙碌提示中主动选择「暂不更新，先进入」后置位。 */
  bundledSyncDismissedBusy: boolean;
  /** 是否正在强制探测或刷新可用 Harness 列表。 */
  harnessesProbing: boolean;
  /** 当前活跃节点的脱敏配置摘要（含模型服务商、默认模型与思考深度，随设置修改即时同步）。 */
  configSummary: GetConfigSummaryResponse__Output | null;
  /** `configSummary` 归属的节点标识，防跨节点切台串读旧配置。 */
  configSummaryNodeId: string | null;
  /** 是否正在拉取当前节点的脱敏配置摘要。 */
  configSummaryLoading: boolean;
  /** 最近一次连接或探活失败的错误消息；无错误时为 `null`。 */
  lastError: string | null;
  /** 由 `verdor://` 确认弹窗写入的瞬态连接表单预填草稿（消费即销毁，绝不持久化）。 */
  pendingDeepLinkDraft: DeepLinkConnectDraft | null;
  /** VerdorHub 节点配对成功后递增的刷新信号，用于通知设备页卡片同步刷新列表。 */
  hubRefreshSignal: number;
  /** 当用户通过 `verdor://` 确认弹窗主动进入 `/connect` 时抑制启动首跳自动覆盖。 */
  suppressStartupRedirect: boolean;

  /**
   * 从宿主客户端拉取当前连接状态并同步至 Store。
   *
   * @remarks
   * 若拉取失败会记录 `lastError` 而不抛出异常，并回退返回当前缓存的 `connection`。
   */
  hydrateConnectionState: () => Promise<ConnectionState>;
  /** 将来自主机推送或请求返回的连接状态应用到 `connection` 与 `nodes` 列表。 */
  applyConnectionState: (state: ConnectionState, config?: ConnectionConfig) => void;
  /**
   * 探测本机是否存在可复用的常驻守护进程。
   *
   * @throws 当运行时不支持本机探活（如纯 Web 环境）或底层探测异常时向上抛出
   */
  probeLocalDaemon: () => Promise<LocalDaemonProbeResult | null>;
  /**
   * 按指定配置连接目标守护进程节点并更新状态机。
   *
   * @throws 连接失败时将状态标记为 `'error'`、记录 `lastError` 后重新抛出原异常
   */
  connect: (config: ConnectionConfig) => Promise<ConnectionState>;
  /**
   * 按本地运行时启动偏好连接本机节点：
   * 若探测到已有常驻 Daemon 运行则优先直连复用；否则按 `launchMode` 启动临时运行时（`'ephemeral'`）或后台常驻 Daemon（`'persistent'`）。
   */
  connectLocalByPreference: (launchMode: LocalRuntimeLaunchMode) => Promise<ConnectionState>;
  /**
   * 在应用启动后执行至多一次的自动连接流程（兼容 React StrictMode 双重挂载，失败时静默停留在引导页）。
   */
  autoConnectLocalStartup: (launchMode: LocalRuntimeLaunchMode) => Promise<ConnectionState | null>;
  /** 主动断开当前守护进程连接并同步更新断开状态。 */
  disconnect: () => Promise<ConnectionState>;
  /** 手动切换当前激活节点标识（传 `null` 表示清空激活焦点）。 */
  setActiveNode: (nodeId: string | null) => void;
  /** 从宿主存储加载远程节点配置档案列表。 */
  loadProfiles: () => Promise<RemoteNodeProfile[]>;
  /** 保存或更新远程节点配置档案并刷新内存列表。 */
  saveProfile: (profile: Omit<RemoteNodeProfile, 'updatedUnixMs'>) => Promise<RemoteNodeProfile[]>;
  /** 按 ID 删除已保存的远程节点配置档案并刷新内存列表。 */
  deleteProfile: (id: string) => Promise<RemoteNodeProfile[]>;
  /** 刷新当前已连接节点的执行引擎（Harness）可用性列表。
   *
   * @throws 当探活失败时清除 `harnessesProbing` 状态、写入 `lastError` 后重新抛出
   */
  refreshHarnesses: (forceProbe?: boolean) => Promise<HarnessInfo__Output[]>;
  /** 写入来自 `verdor://` 确认弹窗的瞬态连接表单预填草稿。 */
  setPendingDeepLinkDraft: (draft: DeepLinkConnectDraft | null) => void;
  /** 按类型原子读取并清空瞬态预填草稿（类型不匹配时返回 `null`）。 */
  consumePendingDeepLinkDraft: <K extends DeepLinkConnectDraft['kind']>(
    kind: K,
  ) => Extract<DeepLinkConnectDraft, { readonly kind: K }> | null;
  /** 递增 Hub 会话列表刷新信号（在深链配对完成后触发）。 */
  bumpHubRefreshSignal: () => void;
  /** 标记抑制启动首跳自动重定向（由深链主动导航至 `/connect` 时调用）。 */
  markSuppressStartupRedirect: () => void;
  /** 更新冷启动首帧水合状态与启卷屏预判标记。 */
  setStartupHydrating: (hydrating: boolean, splashHint?: boolean) => void;
  /** 同步主进程推送的随包内嵌本机服务同步状态快照。 */
  setBundledDaemonSync: (info: BundledDaemonInfo | null) => void;
  /** 解除启动加载屏中因其他任务占用的随包更新阻塞，放行进入工作台。 */
  dismissBundledSyncBusyGate: () => void;
  /**
   * 同步覆盖当前节点的脱敏配置摘要（供设置页保存后即时推送给输入栏与模型目录，并作废旧在途拉取）。
   */
  setConfigSummary: (summary: GetConfigSummaryResponse__Output | null) => void;
  /**
   * 向当前已连接守护进程拉取最新脱敏配置摘要并写入 Store（带代次与节点守卫，防止跨节点脏回包）。
   */
  refreshConfigSummary: () => Promise<GetConfigSummaryResponse__Output | null>;
  /** 重置连接状态、节点缓存与探测结果至初始未连接状态（保留已加载的 `profiles`）。 */
  reset: () => void;
}

// 启动自动连接去重标记，避免 React StrictMode 双次挂载并发拉起多个本地运行时。
let startupAutoConnectAttempted = false;

/**
 * 管理守护进程节点连接、远程节点档案与 Harness 探测的 Zustand Store。
 *
 * @remarks
 * 在 React 组件中建议按需订阅细粒度字段（例如 `useConnectionStore((s) => s.connection.status)`），
 * 避免订阅整个 Store 引发多余重渲染。在路由守卫与非组件回调中应通过
 * `useConnectionStore.getState()` 直接读取快照或触发动作。
 */
let connectionOpGen = 0;
let configSummaryGen = 0;
let harnessProbeGen = 0;

function resolveConfigSummaryNodeKey(
  state: Pick<ConnectionStoreState, 'activeNodeId' | 'connection'>,
): string | null {
  return state.activeNodeId || state.connection.endpointAddress || (state.connection.status === 'connected' ? 'default' : null);
}

export const useConnectionStore = create<ConnectionStoreState>((set, get) => ({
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
          connecting: false,
          configSummary: null,
          configSummaryNodeId: null,
          configSummaryLoading: false,
          lastError: state.error,
        };
      }

      const { nodes, nodeId } = upsertNodeEntry(prev.nodes, state, config);
      const nextActiveNodeId = state.status === 'connected' ? nodeId : prev.activeNodeId;
      const nodeSwitched =
        state.status === 'connected' &&
        Boolean(prev.configSummaryNodeId) &&
        nextActiveNodeId !== prev.configSummaryNodeId;
      if (nodeSwitched) {
        configSummaryGen += 1;
      }
      return {
        connection: state,
        nodes,
        activeNodeId: nextActiveNodeId,
        connecting: state.status === 'connecting',
        ...(nodeSwitched
          ? {
              configSummary: null,
              configSummaryNodeId: null,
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
      // 已连接态切换目标节点失败时，主进程保留原健康连接并返回 status === 'connected' 且 error 非空：
      // 绝不以失败目标 config 覆写既有节点条目或打断工作台，仅记录 lastError 并结束 connecting 状态。
      if (next.status === 'connected' && next.error) {
        set({
          connecting: false,
          lastError: next.error,
        });
        return next;
      }
      get().applyConnectionState(next, config);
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
    set({ activeNodeId: nodeId });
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

  refreshHarnesses: async (forceProbe = true) => {
    const gen = ++harnessProbeGen;
    const expectedNodeKey = resolveConfigSummaryNodeKey(get());
    set({ harnessesProbing: true });
    try {
      const harnesses = await getVerdorClient().listHarnesses(forceProbe);
      // BUG 0113：与 refreshConfigSummary 对齐，切节点后旧探测回包绝不覆写新节点能力矩阵。
      if (gen !== harnessProbeGen || resolveConfigSummaryNodeKey(get()) !== expectedNodeKey) {
        return get().connection.harnesses;
      }
      set((prev) => ({
        harnessesProbing: false,
        connection: {
          ...prev.connection,
          harnesses,
        },
      }));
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

  setConfigSummary: (summary) => {
    configSummaryGen += 1;
    const nodeKey = resolveConfigSummaryNodeKey(get());
    set({
      configSummary: summary,
      configSummaryNodeId: summary ? nodeKey : null,
      configSummaryLoading: false,
    });
  },

  refreshConfigSummary: async () => {
    const gen = ++configSummaryGen;
    const expectedNodeKey = resolveConfigSummaryNodeKey(get());
    set({ configSummaryLoading: true });
    try {
      const summary = await getVerdorClient().getConfigSummary();
      if (gen !== configSummaryGen || resolveConfigSummaryNodeKey(get()) !== expectedNodeKey) {
        return get().configSummary;
      }
      set({
        configSummary: summary,
        configSummaryNodeId: expectedNodeKey,
        configSummaryLoading: false,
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

// 同步当前活跃节点标识到输入舱草稿持久化守卫，杜绝多节点切换窗口期草稿跨节点串写（BUG 0133）。
useConnectionStore.subscribe((state) => {
  setActiveDraftNodeKey(resolveConfigSummaryNodeKey(state));
});

// ==============================
// 私有节点列表推导辅助
// ==============================

// 按连接配置档案名与握手主机名生成用于展示的节点名称。
function deriveNodeLabel(state: ConnectionState, config?: ConnectionConfig): string {
  if (config?.mode === 'remote' && config.profileName) {
    return config.profileName;
  }
  if (state.handshake?.hostname) {
    return state.handshake.hostname;
  }
  return '本机';
}

// 将最新连接快照合并进节点历史列表，若已存在相同 nodeId 则原地替换。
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

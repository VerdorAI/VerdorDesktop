/**
 * `[Renderer]` SDUI 宿主上下文与切片数据（`QueryPluginData`）响应式水合 Hook。
 *
 * @remarks
 * 承接 `design/0078` 与 `spec/0005`：
 * - 为所有开放 SDUI 原语（`file_tree`、`diff_viewer`、`git_graph`、`file_preview` 等）提供当前挂载的
 *   `pluginId`、`workspaceRoot`、`sessionId`、`viewId`、`slot` 与 `paneIdx` 宿主作用域；
 * - {@link useSduiDataSlice} 优先同步读取 {@link sharedPluginDataSliceCache} 内存快照实现 0ms 首帧直出，
 *   并在挂载或依赖变更时经 {@link usePluginStore} 的 `queryPluginData` 执行 ETag `304` 协商续期与并发去重。
 */

import * as React from 'react';
import { buildPluginWorkspaceScope } from '../dataSliceCache';
import {
  buildPluginDataSliceCacheKey,
  canonicalizeSliceParamsJson,
  sharedPluginDataSliceCache,
} from '../viewCache';
import type { SduiActionContext } from '../sduiStyles';
import { useConnectionStore } from '@/stores/connection.store';
import { getPluginScopeDirtyAt, usePluginStore } from '@/stores/plugin.store';
import {
  registerSlicePollingConsumer,
  type SduiPollingConfig,
} from './pollingScheduler';

// ==============================
// 导出宿主上下文契约与 Hook
// ==============================

/**
 * SDUI 交互节点动作派发回调契约：
 * 宿主执行后端动作时返回 `Promise<boolean>`（确认 `res?.ok === true` 返回 `true`，失败/抛错返回 `false`），
 * 同时向后兼容非异步/只读预览场景返回 `boolean | void`。
 */
export type SduiActionHandler = (
  action: SduiActionContext,
) => Promise<boolean> | boolean | void;

/**
 * 注入至 SDUI 原语子树的宿主面板运行上下文。
 */
export interface SduiHostContextValue {
  /** 当前渲染所属插件唯一标识。 */
  readonly pluginId: string;
  /** 当前关联工作区根路径（无工作区时为空串）。 */
  readonly workspaceRoot: string;
  /** 当前激活对话会话 ID（无活跃会话时为空串）。 */
  readonly sessionId: string;
  /** Welcome 态草稿选中仓库 ID 列表（仅无会话时传递，用于多仓作用域隔离与远端查询）。 */
  readonly repoIds?: readonly string[];
  /** 当前声明式视图 ID。 */
  readonly viewId: string;
  /** 可选共享状态与草稿的主 Sheet 视图 ID（如 `:rail` 绑定左侧主详情 `viewId`）。 */
  readonly sharedStateViewId?: string;
  /** 当前挂载槽位（紧凑栏或展开详情 Sheet）。 */
  readonly slot: 'compact' | 'sheet';
  /** 所属右侧悬浮卡分栏索引（`0` 为主卡，`1` 为副卡）。 */
  readonly paneIdx: 0 | 1;
  /** 是否处于全出血无框 `edge` 模式。 */
  readonly edgeChrome: boolean;
  /** 当前插件槽位是否处于真实可见态（综合右侧栏展开、保活可见与布局状态，缺省 `true`）。 */
  readonly isSlotVisible?: boolean;
  /** 当前面板是否正处于手动刷新或后台重验忙碌态。 */
  readonly isRefreshing?: boolean;
  /** 当前视图是否存在未提交的行内局部编辑文本（保护编辑区不被后台轮询覆写）。 */
  readonly isInlineEditing?: boolean;
  /** 向宿主上下文上报局部行内编辑占用态（开始/结束未提交输入）。 */
  readonly reportInlineEditing?: (editing: boolean) => void;
  /** 是否处于时间线折叠区专用的只读紧凑模式（禁搜索输入、禁排序与交互按钮、纯静态展示，`design/0097`）。 */
  readonly readonlyCompact?: boolean;
  /** 可选由宿主注入至紧凑视图首行 `toolbar` 右侧的尾部控件（如收起态「主视图 / 标签页」非自适应按钮组）。 */
  readonly toolbarTrailing?: React.ReactNode;
  /** 可选由宿主注入替代紧凑视图首行 `toolbar` 下方主体的覆盖内容（保持顶栏原地不动）。 */
  readonly compactBodyOverlay?: React.ReactNode;
  /** 与 `compactBodyOverlay` 搭配的切态键值，用于驱动顶栏下方区域的局部高斯模糊过渡。 */
  readonly compactBodyModeKey?: string;
  /** 仅渲染 `:rail` 顶部持久导航头（首行 `toolbar` 与分段切换条），供镜像双栏 `git_graph` 复用右栏顶栏。 */
  readonly railHeaderOnly?: boolean;
  /** 镜像双栏 `git_graph` 统一接管整卡时的右栏宽度（px，与右侧 `:rail` 宽度实时同步）。 */
  readonly mirroredSplitRightWidthPx?: number;
  /** 镜像双栏 `git_graph` 统一接管整卡时，注入右栏顶部的 `:rail` 导航头元素。 */
  readonly mirroredSplitRightHeader?: React.ReactNode;
}

const DEFAULT_HOST_CONTEXT: SduiHostContextValue = {
  pluginId: '',
  workspaceRoot: '',
  sessionId: '',
  viewId: 'main',
  slot: 'compact',
  paneIdx: 0,
  edgeChrome: false,
  isSlotVisible: true,
  isRefreshing: false,
  isInlineEditing: false,
  readonlyCompact: false,
};

/**
 * SDUI 宿主上下文 React Context。
 */
export const SduiHostContext = React.createContext<SduiHostContextValue>(DEFAULT_HOST_CONTEXT);

/**
 * 读取当前 SDUI 原语所在的宿主面板上下文。
 *
 * @returns 宿主面板上下文快照 {@link SduiHostContextValue}
 */
export function useSduiHostContext(): SduiHostContextValue {
  return React.useContext(SduiHostContext);
}

/**
 * 解析当前活跃连接节点对应的守护进程隔离标识（与 `plugin.store` 缓存键口径严格对齐）。
 *
 * @returns 守护进程隔离键（默认 `'local'`）
 */
export function useActivePluginDaemonKey(): string {
  return useConnectionStore((conn) => {
    const key =
      conn.focusedNodeId || conn.activeNodeId || conn.connection.endpointAddress || 'default';
    const dev = conn.devicesById[key];
    if (dev?.daemonId?.trim()) return dev.daemonId.trim();
    if (conn.connection.handshake?.daemonId?.trim()) {
      return conn.connection.handshake.daemonId.trim();
    }
    return key && key !== 'default' ? key : 'local';
  });
}

/**
 * {@link useSduiDataSlice} 返回的响应式切片数据状态。
 */
export interface SduiDataSliceState<T> {
  /** 反序列化后的切片业务数据；尚未命中或无 `dataKey` 时为 `null`。 */
  readonly data: T | null;
  /** 是否正在首次拉取或后台刷新中。 */
  readonly loading: boolean;
  /** 结构化错误原因码（失败时返回）。 */
  readonly errorReason?: string;
  /** 可选脱敏后的 L3 技术诊断详情（来自服务端 `errorMetadata.detail`）。 */
  readonly errorDetail?: string;
  /** 主动强制刷新当前数据切片。 */
  readonly reload: () => void;
}

// ==============================
// 私有 JSON 解析辅助
// ==============================

function parseSliceJsonSafe<T>(payloadJson: string | undefined): T | null {
  if (!payloadJson || !payloadJson.trim()) return null;
  try {
    return JSON.parse(payloadJson) as T;
  } catch {
    return null;
  }
}

// ==============================
// 导出切片数据水合 Hook
// ==============================

/** {@link useSduiDataSlice} 可选行为配置（显式 Opt-in 前台条件轮询）。 */
export interface UseSduiDataSliceOptions {
  /** 仅当节点显式声明 `polling.enabled === true` 时开启单作用域条件轮询。 */
  readonly polling?: SduiPollingConfig;
}

/**
 * 按节点与工作区隔离拉取并订阅 `QueryPluginData` 切片载荷。
 *
 * @param dataKey - 节点绑定的切片数据键（为空或未定义时不发起请求）
 * @param rawParams - 可选查询参数对象或 JSON 字符串
 * @param options - 可选显式 Opt-in 前台条件轮询配置
 * @returns 切片数据快照、加载态与强制重拉函数
 */
export function useSduiDataSlice<T = unknown>(
  dataKey: string | undefined,
  rawParams?: Record<string, unknown> | string,
  options?: UseSduiDataSliceOptions,
): SduiDataSliceState<T> {
  const {
    pluginId,
    workspaceRoot,
    sessionId,
    repoIds,
    isSlotVisible = true,
    isInlineEditing = false,
  } = useSduiHostContext();
  const daemonKey = useActivePluginDaemonKey();
  const cleanDataKey = (dataKey ?? '').trim();
  const wsScope = React.useMemo(
    () => buildPluginWorkspaceScope(workspaceRoot, sessionId, repoIds),
    [repoIds, sessionId, workspaceRoot],
  );
  const paramsJson = React.useMemo(() => {
    if (!rawParams) return '{}';
    if (typeof rawParams === 'string') return canonicalizeSliceParamsJson(rawParams);
    try {
      return canonicalizeSliceParamsJson(JSON.stringify(rawParams));
    } catch {
      return '{}';
    }
  }, [rawParams]);

  const sliceCacheKey = React.useMemo(() => {
    if (!pluginId || !cleanDataKey) return '';
    return buildPluginDataSliceCacheKey({
      nodeKey: daemonKey,
      workspaceScope: wsScope,
      pluginId,
      dataKey: cleanDataKey,
      paramsJson,
    });
  }, [cleanDataKey, daemonKey, paramsJson, pluginId, wsScope]);

  const refreshNonce = usePluginStore((s) =>
    pluginId ? (s.refreshNonceByPlugin[pluginId] ?? 0) : 0,
  );
  const prevRefreshNonceRef = React.useRef(refreshNonce);
  const pendingHiddenRefreshRef = React.useRef(false);
  const prevSlotVisibleRef = React.useRef(isSlotVisible);
  const isSlotVisibleRef = React.useRef(isSlotVisible);
  isSlotVisibleRef.current = isSlotVisible;
  const isInlineEditingRef = React.useRef(isInlineEditing);
  isInlineEditingRef.current = isInlineEditing;
  const deferredPayloadRef = React.useRef<string | null>(null);

  const [payloadJson, setPayloadJson] = React.useState<string>(() =>
    sliceCacheKey ? (sharedPluginDataSliceCache.get(sliceCacheKey)?.payloadJson ?? '') : '',
  );
  const [loading, setLoading] = React.useState<boolean>(false);
  const [errorReason, setErrorReason] = React.useState<string | undefined>(undefined);
  const [errorDetail, setErrorDetail] = React.useState<string | undefined>(undefined);
  const [reloadTick, setReloadTick] = React.useState(0);

  // 编辑态结束后立即追平期间暂缓的后台新载荷，既不丢失未提交输入也不丢弃远端更新。
  React.useEffect(() => {
    if (!isInlineEditing && deferredPayloadRef.current !== null) {
      const pending = deferredPayloadRef.current;
      deferredPayloadRef.current = null;
      setPayloadJson((prev) => (prev === pending ? prev : pending));
    }
  }, [isInlineEditing]);

  // 订阅共享切片缓存更新：同作用域双栏消费或后台条件轮询命中新正文时零冗余 RPC 同步更新，字节未变跳过 setState 保滚动。
  React.useEffect(() => {
    if (!sliceCacheKey) return;
    return sharedPluginDataSliceCache.subscribe(sliceCacheKey, (entry) => {
      if (!entry.payloadJson) return;
      if (isInlineEditingRef.current) {
        deferredPayloadRef.current = entry.payloadJson;
        return;
      }
      setPayloadJson((prev) => (prev === entry.payloadJson ? prev : entry.payloadJson));
    });
  }, [sliceCacheKey]);

  React.useEffect(() => {
    const refreshBumped = prevRefreshNonceRef.current !== refreshNonce;
    prevRefreshNonceRef.current = refreshNonce;

    if (!sliceCacheKey || !pluginId || !cleanDataKey) {
      setPayloadJson('');
      setLoading(false);
      setErrorReason(undefined);
      setErrorDetail(undefined);
      return;
    }

    const syncEntry = sharedPluginDataSliceCache.get(sliceCacheKey);
    if (syncEntry?.payloadJson) {
      setPayloadJson((prev) => (prev === syncEntry.payloadJson ? prev : syncEntry.payloadJson));
    } else if (!refreshBumped) {
      // 切换到未命中的新切片键时立即清空旧载荷，避免加载期间将上一实体的数据误回写到新视图/新 Tab。
      setPayloadJson('');
    }

    // 不可见槽位收到 refreshNonce 递增时仅记录待刷标志，切回可见再拉取，杜绝后台隐身流量。
    if (!isSlotVisibleRef.current && refreshBumped && reloadTick === 0) {
      pendingHiddenRefreshRef.current = true;
      return;
    }

    let cancelled = false;
    setLoading(!syncEntry?.payloadJson && !refreshBumped);
    setErrorReason(undefined);
    setErrorDetail(undefined);

    void usePluginStore
      .getState()
      .queryPluginData({
        pluginId,
        workspaceRoot,
        sessionId,
        dataKey: cleanDataKey,
        paramsJson,
        revalidateMode: reloadTick > 0 || refreshBumped ? 'force' : 'default',
        ...(repoIds && repoIds.length > 0 ? { repoIds } : {}),
      })
      .then((res) => {
        if (cancelled) return;
        if (res.errorReason) {
          setErrorReason(res.errorReason);
          const detail = res.errorMetadata?.detail?.trim();
          setErrorDetail(detail || undefined);
        }
        const latestPayload =
          res.payloadJson || sharedPluginDataSliceCache.get(sliceCacheKey)?.payloadJson || '';
        if (latestPayload) {
          if (isInlineEditingRef.current && !refreshBumped && reloadTick === 0) {
            deferredPayloadRef.current = latestPayload;
          } else {
            setPayloadJson((prev) => (prev === latestPayload ? prev : latestPayload));
          }
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorReason('INTERNAL_ERROR');
          const msg = err instanceof Error ? err.message.trim() : '';
          setErrorDetail(msg || undefined);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    cleanDataKey,
    paramsJson,
    pluginId,
    refreshNonce,
    reloadTick,
    repoIds,
    sessionId,
    sliceCacheKey,
    workspaceRoot,
  ]);

  // Keep-Alive 槽位从隐藏切回可见（false -> true）：若期间脏态/待刷则即时条件重验，否则仅超期才静默重验（新鲜窗口内零请求）。
  React.useEffect(() => {
    const wasVisible = prevSlotVisibleRef.current;
    prevSlotVisibleRef.current = isSlotVisible;
    if (wasVisible || !isSlotVisible || !sliceCacheKey || !pluginId || !cleanDataKey) return;
    const hadPendingRefresh = pendingHiddenRefreshRef.current;
    pendingHiddenRefreshRef.current = false;
    const entry = sharedPluginDataSliceCache.get(sliceCacheKey);
    const dirtyAt = getPluginScopeDirtyAt(daemonKey, wsScope, pluginId);
    const isDirtyForSlice = dirtyAt > 0 && dirtyAt > (entry?.fetchedAtMs ?? 0);
    if (!hadPendingRefresh && !isDirtyForSlice && entry && sharedPluginDataSliceCache.isFresh(entry)) {
      return;
    }
    void usePluginStore
      .getState()
      .queryPluginData({
        pluginId,
        workspaceRoot,
        sessionId,
        dataKey: cleanDataKey,
        paramsJson,
        revalidateMode: hadPendingRefresh ? 'force' : 'conditional',
        conditionalHintKey: '__verdor_revalidate',
        ...(repoIds && repoIds.length > 0 ? { repoIds } : {}),
      })
      .catch(() => {});
  }, [
    cleanDataKey,
    daemonKey,
    isSlotVisible,
    paramsJson,
    pluginId,
    repoIds,
    sessionId,
    sliceCacheKey,
    workspaceRoot,
    wsScope,
  ]);

  // 显式 Opt-in 前台自适应条件轮询（单作用域聚合 + 独立焦点六重门控）。
  const pollingEnabled = options?.polling?.enabled === true;
  const pollingIntervalMs = options?.polling?.intervalMs ?? 30_000;
  const pollingMinIntervalMs = options?.polling?.minIntervalMs ?? 15_000;
  const pollingHandleRef = React.useRef<ReturnType<typeof registerSlicePollingConsumer> | null>(
    null,
  );

  React.useEffect(() => {
    if (!pollingEnabled || !sliceCacheKey || !pluginId || !cleanDataKey) {
      pollingHandleRef.current?.unregister();
      pollingHandleRef.current = null;
      return;
    }
    const handle = registerSlicePollingConsumer({
      sliceCacheKey,
      pluginId,
      workspaceRoot,
      sessionId,
      ...(repoIds && repoIds.length > 0 ? { repoIds } : {}),
      dataKey: cleanDataKey,
      paramsJson,
      polling: {
        enabled: true,
        intervalMs: pollingIntervalMs,
        minIntervalMs: pollingMinIntervalMs,
      },
      isSlotVisible,
      refreshNonce,
    });
    pollingHandleRef.current = handle;
    return () => {
      handle.unregister();
      if (pollingHandleRef.current === handle) {
        pollingHandleRef.current = null;
      }
    };
  }, [
    cleanDataKey,
    paramsJson,
    pluginId,
    pollingEnabled,
    pollingIntervalMs,
    pollingMinIntervalMs,
    repoIds,
    sessionId,
    sliceCacheKey,
    workspaceRoot,
  ]); // eslint-disable-line react-hooks/exhaustive-deps

  React.useEffect(() => {
    if (!pollingHandleRef.current || !pollingEnabled || !sliceCacheKey) return;
    pollingHandleRef.current.update({
      sliceCacheKey,
      pluginId,
      workspaceRoot,
      sessionId,
      ...(repoIds && repoIds.length > 0 ? { repoIds } : {}),
      dataKey: cleanDataKey,
      paramsJson,
      polling: {
        enabled: true,
        intervalMs: pollingIntervalMs,
        minIntervalMs: pollingMinIntervalMs,
      },
      isSlotVisible,
      refreshNonce,
    });
  }, [
    cleanDataKey,
    isSlotVisible,
    paramsJson,
    pluginId,
    pollingEnabled,
    pollingIntervalMs,
    pollingMinIntervalMs,
    refreshNonce,
    repoIds,
    sessionId,
    sliceCacheKey,
    workspaceRoot,
  ]);

  const data = React.useMemo(() => parseSliceJsonSafe<T>(payloadJson), [payloadJson]);
  const reload = React.useCallback(() => {
    setReloadTick((n) => n + 1);
  }, []);

  return { data, loading, errorReason, errorDetail, reload };
}

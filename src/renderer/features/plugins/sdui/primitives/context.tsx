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
import {
  buildPluginDataSliceCacheKey,
  canonicalizeSliceParamsJson,
  sharedPluginDataSliceCache,
} from '../viewCache';
import type { SduiActionContext } from '../sduiStyles';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';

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
}

const DEFAULT_HOST_CONTEXT: SduiHostContextValue = {
  pluginId: '',
  workspaceRoot: '',
  sessionId: '',
  viewId: 'main',
  slot: 'compact',
  paneIdx: 0,
  edgeChrome: false,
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

/**
 * 按节点与工作区隔离拉取并订阅 `QueryPluginData` 切片载荷。
 *
 * @param dataKey - 节点绑定的切片数据键（为空或未定义时不发起请求）
 * @param rawParams - 可选查询参数对象或 JSON 字符串
 * @returns 切片数据快照、加载态与强制重拉函数
 */
export function useSduiDataSlice<T = unknown>(
  dataKey: string | undefined,
  rawParams?: Record<string, unknown> | string,
): SduiDataSliceState<T> {
  const { pluginId, workspaceRoot, sessionId } = useSduiHostContext();
  const daemonKey = useActivePluginDaemonKey();
  const cleanDataKey = (dataKey ?? '').trim();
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
      workspaceScope: workspaceRoot,
      pluginId,
      dataKey: cleanDataKey,
      paramsJson,
    });
  }, [cleanDataKey, daemonKey, paramsJson, pluginId, workspaceRoot]);

  const refreshNonce = usePluginStore((s) =>
    pluginId ? (s.refreshNonceByPlugin[pluginId] ?? 0) : 0,
  );
  const prevRefreshNonceRef = React.useRef(refreshNonce);

  const [payloadJson, setPayloadJson] = React.useState<string>(() =>
    sliceCacheKey ? (sharedPluginDataSliceCache.get(sliceCacheKey)?.payloadJson ?? '') : '',
  );
  const [loading, setLoading] = React.useState<boolean>(false);
  const [errorReason, setErrorReason] = React.useState<string | undefined>(undefined);
  const [errorDetail, setErrorDetail] = React.useState<string | undefined>(undefined);
  const [reloadTick, setReloadTick] = React.useState(0);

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
      setPayloadJson(syncEntry.payloadJson);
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
        force: reloadTick > 0 || refreshBumped,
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
          setPayloadJson(latestPayload);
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

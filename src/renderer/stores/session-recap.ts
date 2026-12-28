/**
 * `[Renderer]` 会话回顾状态资源管理器（独立于消息历史；仅打开的对话顶栏与悬浮详情订阅更新）。
 *
 * @remarks
 * 对应设计与规范见 `design/0053`、`design/0067`（全主会话回顾、实时状态追踪与按需手动刷新）
 * 与 `incidents/0008`（切节点与并发竞态守卫）。
 */

import type {
  GetSessionSnapshotResponse__Output,
  SessionRecapStatus__Output,
} from '@shared/types/index';
import { presentError } from '@/lib/presentError';
import { getVerdorClient } from '@/platform/runtime';
import { type ConnectionStoreState, useConnectionStore } from './connection.store';

// ==============================
// 导出类型与节点键辅助
// ==============================

/** 返回用于隔离会话回顾缓存的当前节点稳定键。 */
export function recapNodeKey(state: ConnectionStoreState) {
  return state.activeNodeId || state.connection.endpointAddress;
}

/** 单条会话回顾正文数据结构。 */
export type SessionRecap = NonNullable<GetSessionSnapshotResponse__Output['recap']>;

/** 服务端维护的会话回顾调度与生成状态快照。 */
export type SessionRecapStatus = SessionRecapStatus__Output;

/** 单个会话回顾资源的响应式状态切片。 */
export interface RecapState {
  /** 最新有效回顾正文；尚无或已清除时为 `null`。 */
  recap: SessionRecap | null;
  /** 服务端回顾生成状态（`IDLE` / `SCHEDULED` / `GENERATING` / `READY` / `FAILED`）。 */
  status: SessionRecapStatus | null;
  /** 是否正在执行清除回顾操作。 */
  clearing: boolean;
  /** 是否正在执行手动立即生成/刷新操作。 */
  refreshing: boolean;
  /** 上一次清除操作是否失败。 */
  failed: boolean;
  /** 手动刷新或服务端生成失败时的面向用户脱敏中文说明。 */
  refreshError: string | null;
}

// ==============================
// 私有状态默认值与兼容判定辅助
// ==============================

const empty: RecapState = {
  recap: null,
  status: null,
  clearing: false,
  refreshing: false,
  failed: false,
  refreshError: null,
};

const LEGACY_REFRESH_UNSUPPORTED_MESSAGE = '当前设备服务版本暂不支持手动生成回顾，请升级后重试';

function isRecapRpcUnimplemented(error: unknown): boolean {
  if (error && typeof error === 'object') {
    const errObj = error as { grpcCode?: unknown; code?: unknown; rawCode?: unknown };
    if (errObj.grpcCode === 12 || errObj.code === 12) return true;
    for (const candidate of [errObj.code, errObj.rawCode]) {
      if (typeof candidate === 'string' && candidate.trim().toLowerCase() === 'unimplemented') {
        return true;
      }
    }
  }
  const message = error instanceof Error ? error.message : String(error ?? '');
  return (
    /\bUNIMPLEMENTED\b/i.test(message) ||
    /\bHTTP\s+501\b/i.test(message) ||
    /\bunknown\s+(?:service|method)\b/i.test(message)
  );
}

// ==============================
// 导出回顾资源工厂与可见订阅编排
// ==============================

/**
 * 为指定会话创建独立的回顾状态资源。
 *
 * @remarks
 * 同一节点内同一对话的顶栏回顾条与侧栏悬浮详情共用单一资源与请求；
 * 最后一个订阅离开后自动释放内存正文。
 */
export function createRecapResource(
  sessionId: string,
  initial: SessionRecap | null = null,
  initialStatus: SessionRecapStatus | null = null,
) {
  let state: RecapState = {
    ...empty,
    recap: initial,
    status: initialStatus,
    refreshError:
      initialStatus?.state === 'SESSION_RECAP_STATE_FAILED'
        ? initialStatus.errorMessage || null
        : null,
  };
  let snapshotRev = 0;
  let clearRev = 0;
  let refreshNowRev = 0;
  let refreshAfterClear = false;
  const listeners = new Set<() => void>();
  const publish = (next: RecapState) => {
    state = next;
    listeners.forEach((listener) => listener());
  };

  function logRecapFailure(reason: string, errorCode?: string) {
    console.warn('[session-recap] 对话回顾生成失败', {
      sessionId,
      errorCode: errorCode || 'failed',
      reason,
    });
  }

  function applySnapshot(recap: SessionRecap | null, status: SessionRecapStatus | null) {
    if (state.clearing) return;
    snapshotRev += 1;
    if (status?.state === 'SESSION_RECAP_STATE_FAILED') {
      logRecapFailure(status.errorMessage || 'unknown', status.errorCode);
    }
    publish({
      ...state,
      recap,
      status,
      failed: false,
      refreshError:
        status?.state === 'SESSION_RECAP_STATE_FAILED'
          ? status.errorMessage || state.refreshError
          : null,
    });
  }

  async function refresh() {
    if (state.clearing) {
      refreshAfterClear = true;
      return;
    }
    const request = ++snapshotRev;
    const epoch = clearRev;
    try {
      // 仅取回顾与回顾状态，不把轻量快照交给时间线水合。
      const snapshot = await getVerdorClient().getSessionSnapshot(sessionId, 1, 1);
      if (snapshotRev === request && clearRev === epoch) {
        const nextStatus = snapshot.recapStatus ?? null;
        if (nextStatus?.state === 'SESSION_RECAP_STATE_FAILED') {
          logRecapFailure(nextStatus.errorMessage || 'unknown', nextStatus.errorCode);
        }
        publish({
          ...empty,
          recap: snapshot.recap ?? null,
          status: nextStatus,
          refreshing: state.refreshing,
          refreshError:
            nextStatus?.state === 'SESSION_RECAP_STATE_FAILED'
              ? nextStatus.errorMessage || state.refreshError
              : null,
        });
      }
    } catch {
      // 旧节点或短暂断线时保留仍有效的上一版。
    }
  }

  async function refreshNow() {
    if (state.clearing || state.refreshing) return;
    if (selection?.sessionId === sessionId) selection = undefined;
    const epoch = clearRev;
    const request = ++refreshNowRev;
    publish({ ...state, refreshing: true, failed: false, refreshError: null });

    const client = getVerdorClient();
    if (typeof client.refreshSessionRecap !== 'function') {
      if (clearRev === epoch && refreshNowRev === request) {
        logRecapFailure(LEGACY_REFRESH_UNSUPPORTED_MESSAGE, 'unimplemented');
        publish({
          ...state,
          refreshing: false,
          refreshError: LEGACY_REFRESH_UNSUPPORTED_MESSAGE,
          status: {
            state: 'SESSION_RECAP_STATE_FAILED',
            updatedUnixMs: String(Date.now()),
            errorCode: 'unimplemented',
            errorMessage: LEGACY_REFRESH_UNSUPPORTED_MESSAGE,
          },
        });
      }
      return;
    }

    try {
      const resp = await client.refreshSessionRecap(sessionId);
      if (clearRev !== epoch || refreshNowRev !== request) return;
      snapshotRev += 1;
      const nextStatus = resp?.status ?? null;
      const isFailed = nextStatus?.state === 'SESSION_RECAP_STATE_FAILED';
      const failMessage = isFailed ? nextStatus?.errorMessage || '未能生成对话回顾，请稍后重试' : null;
      if (isFailed) {
        logRecapFailure(failMessage!, nextStatus?.errorCode);
      }
      const nextRecap = resp?.recap ?? state.recap;
      publish({
        ...state,
        recap: nextRecap,
        status: nextStatus,
        refreshing: false,
        failed: false,
        refreshError: failMessage,
      });
    } catch (err) {
      if (clearRev !== epoch || refreshNowRev !== request) return;
      const unimplemented = isRecapRpcUnimplemented(err);
      const message = unimplemented
        ? LEGACY_REFRESH_UNSUPPORTED_MESSAGE
        : presentError(err).message || '未能生成对话回顾，请稍后重试';
      logRecapFailure(message, unimplemented ? 'unimplemented' : 'failed');
      publish({
        ...state,
        refreshing: false,
        refreshError: message,
        status: {
          state: 'SESSION_RECAP_STATE_FAILED',
          updatedUnixMs: String(Date.now()),
          errorCode: unimplemented ? 'unimplemented' : 'failed',
          errorMessage: message,
        },
      });
    }
  }

  async function clear() {
    if (state.clearing || !state.recap) return;
    if (selection?.sessionId === sessionId) selection = undefined;
    const request = ++snapshotRev;
    const epoch = ++clearRev;
    refreshNowRev += 1;
    publish({ ...state, clearing: true, refreshing: false, failed: false, refreshError: null });
    try {
      await getVerdorClient().clearSessionRecap(sessionId);
      if (snapshotRev === request && clearRev === epoch) publish(empty);
    } catch {
      if (snapshotRev === request && clearRev === epoch) {
        publish({ ...state, clearing: false, failed: true });
      }
    } finally {
      if (snapshotRev === request && clearRev === epoch && refreshAfterClear) {
        refreshAfterClear = false;
        void refresh();
      }
    }
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    applySnapshot,
    refresh,
    refreshNow,
    clear,
    reset() {
      snapshotRev += 1;
      clearRev += 1;
      refreshNowRev += 1;
      refreshAfterClear = false;
      publish(empty);
    },
  };
}

/** 单会话自动回顾（Recap）外部可订阅资源实例类型（`design/0053`、`design/0067`）。 */
export type Resource = ReturnType<typeof createRecapResource>;

// ==============================
// 私有可见订阅注册表与跨节点重置
// ==============================

const visible = new Map<string, { resource: Resource; count: number }>();

// 复用切换对话时已请求的快照。只保留一个一次性结果，不缓存整段消息。
let selection:
  | {
      sessionId: string;
      recap?: SessionRecap | null;
      status?: SessionRecapStatus | null;
      hydrated?: boolean;
    }
  | undefined;

/** 在请求前登记；其间发生通知、清除或切换节点，旧快照不得覆盖新结果。 */
export function beginRecapSelection(sessionId: string) {
  const ticket = { sessionId };
  selection = ticket;
  return (recap: SessionRecap | null, recapStatus: SessionRecapStatus | null = null) => {
    if (selection !== ticket) return;
    const entry = visible.get(sessionId);
    if (entry) {
      selection = undefined;
      entry.resource.applySnapshot(recap ?? null, recapStatus ?? null);
    } else {
      selection = {
        sessionId,
        recap: recap ?? null,
        status: recapStatus ?? null,
        hydrated: true,
      };
    }
  };
}

/** 取消尚未水合完成的会话选择票据（如 `selectSession` 失败时清理在途态）。 */
export function cancelRecapSelection(sessionId: string) {
  if (selection?.sessionId === sessionId && !selection.hydrated) {
    selection = undefined;
  }
}

/**
 * 纯只读无副作用地预读指定会话已水合的回顾初始快照（用于 `SessionRecapBar` 首帧同步渲染，
 * 避免等到 `useEffect` 才显形而错失时间线统一有序滑入编排与首帧置底测量）。
 */
export function peekInitialRecapState(sessionId: string): RecapState | null {
  const existing = visible.get(sessionId);
  if (existing) {
    return existing.resource.getState();
  }
  if (selection?.sessionId === sessionId && selection.hydrated) {
    return {
      recap: selection.recap ?? null,
      status: selection.status ?? null,
      failed: false,
      refreshing: false,
      refreshError: null,
      clearing: false,
    };
  }
  return null;
}

/** 同一节点上的回顾只在可见期间缓存；重新打开时以服务端为准。 */
export function observeRecap(sessionId: string, onChange: (resource: Resource) => void) {
  let entry = visible.get(sessionId);
  if (!entry) {
    const isSameSelection = selection?.sessionId === sessionId;
    const matchedSelection = isSameSelection && selection?.hydrated ? selection : undefined;
    const selectionInFlight = isSameSelection && !selection?.hydrated;
    if (matchedSelection) selection = undefined;
    entry = {
      resource: createRecapResource(
        sessionId,
        matchedSelection?.recap ?? null,
        matchedSelection?.status ?? null,
      ),
      count: 0,
    };
    visible.set(sessionId, entry);
    if (!matchedSelection && !selectionInFlight) void entry.resource.refresh();
  }
  entry.count++;
  const { resource } = entry;
  const notify = () => onChange(resource);
  const unsubscribe = resource.subscribe(notify);
  notify();
  return () => {
    unsubscribe();
    if (--entry.count === 0 && visible.get(sessionId) === entry) visible.delete(sessionId);
  };
}

/** 主动触发指定会话的手动立即生成/刷新回顾（复用可见资源以同步加载态与失败反馈）。 */
export function triggerSessionRecapRefresh(sessionId: string): Promise<void> {
  const entry = visible.get(sessionId);
  if (entry) {
    return entry.resource.refreshNow();
  }
  const client = getVerdorClient();
  if (typeof client.refreshSessionRecap !== 'function') {
    return Promise.resolve();
  }
  return client.refreshSessionRecap(sessionId).then(() => undefined, () => undefined);
}

/** 回顾通知只刷新对应详情，绝不触发会话列表重排。 */
export function refreshVisibleRecap(
  sessionId: string,
  reason: 'update' | 'history' | 'deleted' = 'update',
) {
  if (selection?.sessionId === sessionId) selection = undefined;
  const resource = visible.get(sessionId)?.resource;
  if (reason !== 'update') resource?.reset();
  if (reason !== 'deleted') void resource?.refresh();
}

useConnectionStore.subscribe((state, prev) => {
  if (recapNodeKey(state) !== recapNodeKey(prev)) {
    selection = undefined;
    visible.forEach(({ resource }) => resource.reset());
    visible.clear();
  } else if (state.connection.status === 'connected' && prev.connection.status !== 'connected') {
    selection = undefined;
    visible.forEach(({ resource }) => void resource.refresh());
  }
});

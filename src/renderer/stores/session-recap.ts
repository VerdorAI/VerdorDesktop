/** `[Renderer]` 会话回顾独立于消息历史；只有打开的详情和当前对话订阅更新。 */
import type { GetSessionSnapshotResponse__Output } from '@shared/types/index';
import { getVerdorClient } from '@/platform/runtime';
import { type ConnectionStoreState, useConnectionStore } from './connection.store';

export function recapNodeKey(state: ConnectionStoreState) {
  return state.activeNodeId || state.connection.endpointAddress;
}

export type SessionRecap = NonNullable<GetSessionSnapshotResponse__Output['recap']>;

interface RecapState {
  recap: SessionRecap | null;
  clearing: boolean;
  failed: boolean;
}

const empty: RecapState = { recap: null, clearing: false, failed: false };

/** 一个节点内同一对话的侧栏和悬浮详情共用请求；最后一个订阅离开后释放正文。 */
export function createRecapResource(sessionId: string, initial: SessionRecap | null = null) {
  let state: RecapState = { ...empty, recap: initial };
  let revision = 0;
  let refreshAfterClear = false;
  const listeners = new Set<() => void>();
  const publish = (next: RecapState) => {
    state = next;
    listeners.forEach((listener) => listener());
  };

  async function refresh() {
    if (state.clearing) {
      refreshAfterClear = true;
      return;
    }
    const request = ++revision;
    try {
      // 仅取回顾，不把轻量快照交给时间线水合。
      const snapshot = await getVerdorClient().getSessionSnapshot(sessionId, 1, 1);
      if (revision === request) publish({ ...empty, recap: snapshot.recap ?? null });
    } catch {
      // 旧节点或短暂断线时保留仍有效的上一版。
    }
  }

  async function clear() {
    if (state.clearing || !state.recap) return;
    if (selection?.sessionId === sessionId) selection = undefined;
    const request = ++revision;
    publish({ ...state, clearing: true, failed: false });
    try {
      await getVerdorClient().clearSessionRecap(sessionId);
      if (revision === request) publish(empty);
    } catch {
      if (revision === request) publish({ ...state, clearing: false, failed: true });
    } finally {
      if (revision === request && refreshAfterClear) {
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
    refresh,
    clear,
    reset() {
      revision++;
      refreshAfterClear = false;
      publish(empty);
    },
  };
}

export type Resource = ReturnType<typeof createRecapResource>;
const visible = new Map<string, { resource: Resource; count: number }>();

// 复用切换对话时已请求的快照。只保留一个一次性结果，不缓存整段消息。
let selection: { sessionId: string; recap?: SessionRecap | null } | undefined;

/** 在请求前登记；其间发生通知、清除或切换节点，旧快照不得覆盖新结果。 */
export function beginRecapSelection(sessionId: string) {
  const ticket = { sessionId };
  selection = ticket;
  return (recap: SessionRecap | null) => {
    if (selection !== ticket) return;
    if (visible.has(sessionId)) refreshVisibleRecap(sessionId);
    else selection = { sessionId, recap: recap ?? null };
  };
}

/** 同一节点上的回顾只在可见期间缓存；重新打开时以服务端为准。 */
export function observeRecap(sessionId: string, onChange: (resource: Resource) => void) {
  let entry = visible.get(sessionId);
  if (!entry) {
    const initial = selection?.sessionId === sessionId ? selection.recap : undefined;
    if (selection?.sessionId === sessionId) selection = undefined;
    entry = { resource: createRecapResource(sessionId, initial), count: 0 };
    visible.set(sessionId, entry);
    if (initial === undefined) void entry.resource.refresh();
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

/** 回顾通知只刷新对应详情，绝不触发会话列表重排。 */
export function refreshVisibleRecap(sessionId: string, reason: 'update' | 'history' | 'deleted' = 'update') {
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

/** 当前设备的归档箱。能力与内容只采信 ListSessions，不持久化本地归档标记。 */
import { create } from 'zustand';
import {
  ArchiveRecoveryMode,
  isSubSessionSummary,
  type GetSessionArchiveSnapshotResponse__Output,
  type SessionSummary__Output,
} from '@shared/types/index';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from './connection.store';
import { useSessionStore } from './session.store';
import { useUiStore } from './ui.store';

interface ArchiveState {
  supported: boolean;
  viewing: boolean;
  items: SessionSummary__Output[];
  loading: boolean;
  /** 正在后台执行归档的会话 ID 集合（用于 Sidebar 条目 Loading 态与防重入）。 */
  archivingSessionIds: Record<string, true>;
  load(): Promise<void>;
  setViewing(value: boolean): void;
  archive(sessionId: string, force?: boolean): Promise<void>;
  unarchive(sessionId: string, recoveryMode?: string): Promise<void>;
  reclaim(sessionId: string): Promise<void>;
  getSnapshot(sessionId: string, includePatches?: boolean, mountKey?: string): Promise<GetSessionArchiveSnapshotResponse__Output>;
}

const empty = { supported: false, viewing: false, items: [], loading: false, archivingSessionIds: {} as Record<string, true> };
let nodeGeneration = 0;
let listGeneration = 0;

function checkDevice(generation: number) {
  if (generation !== nodeGeneration) throw new Error('设备已切换或断开连接');
  if (!useArchiveStore.getState().supported) throw new Error('当前设备暂不支持会话归档');
}

/** 写入成功后分别刷新两侧；刷新失败不应让用户重试已完成的破坏性操作。 */
async function mutate(action: () => Promise<void>) {
  const generation = nodeGeneration;
  checkDevice(generation);
  await action();
  checkDevice(generation);
  const results = await Promise.allSettled([
    useSessionStore.getState().refreshSessions(),
    useArchiveStore.getState().load(),
  ]);
  checkDevice(generation);
  if (results.some((result) => result.status === 'rejected')) {
    useUiStore.getState().pushToast('操作已完成，但对话列表刷新失败，请重新加载', 'warning');
  }
}

export const useArchiveStore = create<ArchiveState>((set, get) => ({
  ...empty,
  async load() {
    const generation = ++listGeneration;
    if (useConnectionStore.getState().connection.status !== 'connected') {
      set(empty);
      return;
    }
    set({ loading: true });
    try {
      const items: SessionSummary__Output[] = [];
      let offset = 0;
      const client = getVerdorClient();
      while (true) {
        const page = await client.listSessionsPage({
          archiveFilter: 'SESSION_ARCHIVE_FILTER_ONLY', includeSubsessions: false, limit: 200, offset,
        });
        if (generation !== listGeneration) return;
        // 旧服务可能忽略过滤条件，不能把返回的活跃会话当作归档。
        if (!page.archiveSupported) {
          set(empty);
          return;
        }
        items.push(...page.sessions.filter((item) => !isSubSessionSummary(item)));
        offset += page.sessions.length;
        if (!page.sessions.length || !(offset < page.total)) break;
      }
      set({ supported: true, items });
    } catch (error) {
      if (generation === listGeneration) throw error;
    } finally {
      if (generation === listGeneration) set({ loading: false });
    }
  },
  setViewing(value) {
    set({ viewing: value && get().supported });
  },
  async archive(sessionId, force = false) {
    const generation = nodeGeneration;
    checkDevice(generation);
    if (get().archivingSessionIds[sessionId]) return;

    // 1. 立即置入在途归档态，让 Sidebar 条目瞬间展示 Loading 并阻止重复触发（bugs/0090）
    set((prev) => ({
      archivingSessionIds: { ...prev.archivingSessionIds, [sessionId]: true },
    }));

    // 2. 若归档的是当前正在查看的对话，不等后端 RPC 返回即刻退回默认/新建对话草稿态
    const sessions = useSessionStore.getState();
    if (sessions.activeSessionId === sessionId) {
      sessions.openNewSessionDraft();
    }

    try {
      await getVerdorClient().archiveSession({ sessionId, force });
      checkDevice(generation);
      const results = await Promise.allSettled([
        useSessionStore.getState().refreshSessions(),
        useArchiveStore.getState().load(),
      ]);
      checkDevice(generation);
      if (results.some((result) => result.status === 'rejected')) {
        useUiStore.getState().pushToast('操作已完成，但对话列表刷新失败，请重新加载', 'warning');
      }
    } finally {
      if (generation === nodeGeneration) {
        set((prev) => {
          if (!prev.archivingSessionIds[sessionId]) return prev;
          const next = { ...prev.archivingSessionIds };
          delete next[sessionId];
          return { archivingSessionIds: next };
        });
      }
    }
  },
  unarchive: (sessionId, recoveryMode = 'ARCHIVE_RECOVERY_MODE_UNSPECIFIED') => mutate(async () => {
    const mode = Object.values(ArchiveRecoveryMode).find((value) => value === recoveryMode);
    if (!mode) throw new Error('无效的工作区恢复模式');
    const generation = nodeGeneration;
    const result = await getVerdorClient().unarchiveSession({ sessionId, recoveryMode: mode });
    checkDevice(generation);
    if (result.conflictFiles?.length) {
      useUiStore.getState().pushToast(`恢复后请处理文件冲突：${result.conflictFiles.join('、')}`, 'warning');
    }
  }),
  reclaim: (sessionId) => mutate(async () => {
    const result = await getVerdorClient().reclaimArchivedWorktree({ sessionId });
    if (!result.reclaimed) throw new Error('设备未释放工作树，请检查回收条件');
  }),
  async getSnapshot(sessionId, includePatches = false, mountKey = '') {
    const generation = nodeGeneration;
    checkDevice(generation);
    const response = await getVerdorClient().getSessionArchiveSnapshot({ sessionId, includePatches, mountKey });
    checkDevice(generation);
    return response;
  },
}));

// 同步失效，包括 A → B → A；不能只在组件 effect 中比较当前设备名。
useConnectionStore.subscribe((next, prev) => {
  const switched = next.activeNodeId !== prev.activeNodeId ||
    (!next.activeNodeId && next.connection.endpointAddress !== prev.connection.endpointAddress);
  if (!switched && next.connection.status === prev.connection.status) return;
  ++nodeGeneration;
  ++listGeneration;
  useArchiveStore.setState(empty);
  if (switched && prev.activeNodeId !== null) useSessionStore.getState().reset();
});

/** 当前设备的归档箱。能力与内容只采信服务端响应，不持久化本地归档标记。 */
import { create } from 'zustand';
import {
  ArchiveRecoveryMode,
  isSubSessionSummary,
  type ArchiveRequest,
  type ArchiveResponse,
  type GetConfigSummaryResponse__Output,
  type GetSessionArchiveSnapshotResponse__Output,
  type PreviewArchiveSessionResponse__Output,
  type SessionSummary__Output,
} from '@shared/types/index';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from './connection.store';
import { useSessionStore } from './session.store';
import { useUiStore } from './ui.store';

export interface ArchiveState {
  supported: boolean;
  /** 当前节点是否支持四阶段只读归档预检（`PreviewArchiveSession`）。 */
  previewSupported: boolean;
  /** 当前节点生效的已归档代码快照保留天数（默认 `30`，`0` 表示暂不自动释放）。 */
  snapshotRetentionDays: number;
  viewing: boolean;
  items: SessionSummary__Output[];
  loading: boolean;
  /** 正在后台执行归档的会话 ID 集合（用于 Sidebar 条目 Loading 态与防重入）。 */
  archivingSessionIds: Record<string, true>;
  load(): Promise<void>;
  setViewing(value: boolean): void;
  setPreviewSupported(supported: boolean): void;
  syncCapabilities(
    summary?: Pick<
      GetConfigSummaryResponse__Output,
      'archiveSupported' | 'archivePreviewSupported' | 'archiveSnapshotRetentionDays'
    > | null,
  ): void;
  preview(sessionIds: readonly string[]): Promise<PreviewArchiveSessionResponse__Output>;
  archive(
    sessionIdOrReq: string | ArchiveRequest['archive'],
    force?: boolean,
  ): Promise<ArchiveResponse['archive'] | void>;
  unarchive(sessionId: string, recoveryMode?: string): Promise<void>;
  reclaim(sessionId: string): Promise<void>;
  getSnapshot(sessionId: string, includePatches?: boolean, mountKey?: string): Promise<GetSessionArchiveSnapshotResponse__Output>;
}

const empty = {
  supported: false,
  previewSupported: false,
  snapshotRetentionDays: 30,
  viewing: false,
  items: [] as SessionSummary__Output[],
  loading: false,
  archivingSessionIds: {} as Record<string, true>,
};
let nodeGeneration = 0;
let listGeneration = 0;

function checkDevice(generation: number) {
  if (generation !== nodeGeneration) throw new Error('设备已切换或断开连接');
  if (!useArchiveStore.getState().supported) throw new Error('当前设备暂不支持会话归档');
}

function isUnimplementedArchivePreviewError(error: unknown): boolean {
  const fields = error as { grpcCode?: unknown; code?: unknown; message?: unknown } | null;
  if (fields?.grpcCode === 12 || fields?.code === 12 || fields?.code === 'UNIMPLEMENTED') {
    return true;
  }
  const msg = String(fields?.message ?? error ?? '');
  return /\bUNIMPLEMENTED\b|unknown (service|method)|\bHTTP (?:404|501)\b/i.test(msg);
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
      const summary = useConnectionStore.getState().configSummary;
      set((prev) => ({
        supported: true,
        items,
        ...(summary
          ? {
              previewSupported: summary.archivePreviewSupported === true,
              snapshotRetentionDays: summary.archiveSnapshotRetentionDays,
            }
          : { previewSupported: prev.previewSupported }),
      }));
    } catch (error) {
      if (generation === listGeneration) throw error;
    } finally {
      if (generation === listGeneration) set({ loading: false });
    }
  },
  setViewing(value) {
    set({ viewing: value && get().supported });
  },
  setPreviewSupported(supported) {
    set({ previewSupported: Boolean(supported) && get().supported });
  },
  syncCapabilities(summary) {
    if (!summary) {
      set({ previewSupported: false, snapshotRetentionDays: 30 });
      return;
    }
    set((prev) => ({
      previewSupported:
        summary.archivePreviewSupported === true &&
        (prev.supported || summary.archiveSupported === true),
      snapshotRetentionDays: summary.archiveSnapshotRetentionDays,
    }));
  },
  async preview(sessionIds) {
    const generation = nodeGeneration;
    checkDevice(generation);
    const client = getVerdorClient();
    if (typeof client.previewArchiveSession !== 'function') {
      if (generation === nodeGeneration) set({ previewSupported: false });
      throw new Error('UNIMPLEMENTED: SessionService.PreviewArchiveSession');
    }
    try {
      const response = await client.previewArchiveSession({ sessionIds: [...sessionIds] });
      checkDevice(generation);
      set({
        previewSupported: true,
        snapshotRetentionDays: response.snapshotRetentionDays,
      });
      return response;
    } catch (error) {
      if (generation === nodeGeneration && isUnimplementedArchivePreviewError(error)) {
        set({ previewSupported: false });
      }
      throw error;
    }
  },
  async archive(sessionIdOrReq: string | ArchiveRequest['archive'], force?: boolean) {
    const req: ArchiveRequest['archive'] =
      typeof sessionIdOrReq === 'string'
        ? { sessionId: sessionIdOrReq, force: Boolean(force) }
        : { ...sessionIdOrReq };
    const sessionId = req.sessionId;
    const generation = nodeGeneration;
    checkDevice(generation);
    if (get().archivingSessionIds[sessionId]) return undefined;

    // 1. 立即置入在途归档态，让 Sidebar 条目瞬间展示 Loading 并阻止重复触发（bugs/0090）。
    // BUG 0115 / BUG 0162：严禁在归档 RPC 确认成功前提前调用 openNewSessionDraft() 踢出当前活跃会话；
    // 统一由 ArchiveProvider 在 RPC 成功后执行 onExitActiveSession。
    set((prev) => ({
      archivingSessionIds: { ...prev.archivingSessionIds, [sessionId]: true },
    }));

    try {
      const response = await getVerdorClient().archiveSession(req);
      checkDevice(generation);
      const results = await Promise.allSettled([
        useSessionStore.getState().refreshSessions(),
        useArchiveStore.getState().load(),
      ]);
      checkDevice(generation);
      if (results.some((result) => result.status === 'rejected')) {
        useUiStore.getState().pushToast('操作已完成，但对话列表刷新失败，请重新加载', 'warning');
      }
      return response;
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
  if (switched || next.connection.status !== prev.connection.status) {
    ++nodeGeneration;
    ++listGeneration;
    useArchiveStore.setState(empty);
    if (switched && prev.activeNodeId !== null) useSessionStore.getState().reset();
    return;
  }
  if (next.configSummary !== prev.configSummary && next.connection.status === 'connected') {
    useArchiveStore.getState().syncCapabilities(next.configSummary);
  }
});

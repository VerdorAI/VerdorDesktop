/**
 * `[Renderer]` 当前设备及多设备分桶会话归档箱状态库（`design/0042`、`design/0085`）。
 *
 * @remarks
 * 能力与归档清单仅采信服务端响应，不持久化本地归档标记。
 */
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
import { evictCachedSessionView, useSessionStore } from './session.store';
import { useUiStore } from './ui.store';

/** `[Renderer]` 单台设备节点隔离的会话归档箱状态分桶（`design/0042`、`design/0085`）。 */
export interface ArchiveNodeBucket {
  readonly supported: boolean;
  readonly previewSupported: boolean;
  readonly snapshotRetentionDays: number;
  readonly viewing: boolean;
  readonly items: SessionSummary__Output[];
  readonly loading: boolean;
  readonly archivingSessionIds: Record<string, true>;
}

/** `[Renderer]` 从归档箱恢复会话的可选参数（支持指定分支与一键重克隆已清理的临时克隆，`design/0105`）。 */
export interface UnarchiveSessionOptions {
  readonly recoveryMode?: string;
  readonly targetBranch?: string;
  readonly recloneTempClones?: boolean;
  readonly targetNodeId?: string;
}

/** `[Renderer]` 会话归档箱 Zustand Store 完整状态与动作契约。 */
export interface ArchiveState {
  activeNodeId: string;
  byNode: Record<string, ArchiveNodeBucket>;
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
  projectNode(nodeId: string): void;
  resetNode(nodeId: string): void;
  reset(): void;
  getItemsForScope(
    scope?: 'all' | string,
  ): Array<{ readonly nodeId: string; readonly session: SessionSummary__Output }>;
  load(targetNodeId?: string): Promise<void>;
  setViewing(value: boolean): void;
  setPreviewSupported(supported: boolean): void;
  syncCapabilities(
    summary?: Pick<
      GetConfigSummaryResponse__Output,
      'archiveSupported' | 'archivePreviewSupported' | 'archiveSnapshotRetentionDays'
    > | null,
    targetNodeId?: string,
  ): void;
  preview(
    sessionIds: readonly string[],
    targetNodeId?: string,
  ): Promise<PreviewArchiveSessionResponse__Output>;
  archive(
    sessionIdOrReq: string | ArchiveRequest['archive'],
    force?: boolean,
    targetNodeId?: string,
  ): Promise<ArchiveResponse['archive'] | void>;
  unarchive(
    sessionId: string,
    recoveryModeOrOptions?: string | UnarchiveSessionOptions,
    targetNodeId?: string,
  ): Promise<void>;
  reclaim(sessionId: string, targetNodeId?: string): Promise<void>;
  getSnapshot(
    sessionId: string,
    includePatches?: boolean,
    mountKey?: string,
    targetNodeId?: string,
  ): Promise<GetSessionArchiveSnapshotResponse__Output>;
}

const empty: ArchiveNodeBucket = {
  supported: false,
  previewSupported: false,
  snapshotRetentionDays: 30,
  viewing: false,
  items: [] as SessionSummary__Output[],
  loading: false,
  archivingSessionIds: {} as Record<string, true>,
};
let nodeGeneration = 0;
const listGenerationByNode = new Map<string, number>();

function resolveArchiveNodeId(explicit?: string | null): string {
  const clean = (explicit ?? '').trim();
  if (clean) return clean;
  const conn = useConnectionStore.getState();
  return conn.focusedNodeId || conn.activeNodeId || 'default';
}

function getScopedArchiveClient(nodeId?: string | null) {
  const client = getVerdorClient();
  const clean = (nodeId ?? '').trim();
  if (clean && clean !== 'default' && typeof client.forNode === 'function') {
    return client.forNode(clean);
  }
  return client;
}

function snapshotArchiveBucket(state: ArchiveState): ArchiveNodeBucket {
  return {
    supported: state.supported,
    previewSupported: state.previewSupported,
    snapshotRetentionDays: state.snapshotRetentionDays,
    viewing: state.viewing,
    items: state.items,
    loading: state.loading,
    archivingSessionIds: state.archivingSessionIds,
  };
}

function isArchiveNodeConnected(nodeId: string): boolean {
  const conn = useConnectionStore.getState();
  if (conn.devices.length > 0 && nodeId && nodeId !== 'default') {
    const dev = conn.devicesById[nodeId];
    if (dev) return dev.status === 'connected';
  }
  return conn.connection.status === 'connected';
}

function isArchiveSupportedForNode(nodeId: string): boolean {
  const state = useArchiveStore.getState();
  if (
    nodeId === state.activeNodeId ||
    !nodeId ||
    nodeId === 'default' ||
    (state.activeNodeId === 'default' && !state.byNode[nodeId])
  ) {
    return state.supported;
  }
  return Boolean(state.byNode[nodeId]?.supported);
}

function checkDevice(generation: number, nodeId: string) {
  const conn = useConnectionStore.getState();
  if (conn.devices.length === 0 && generation !== nodeGeneration) {
    throw new Error('设备已切换或断开连接');
  }
  if (conn.devices.length > 0 && nodeId && nodeId !== 'default' && !isArchiveNodeConnected(nodeId)) {
    throw new Error('设备已切换或断开连接');
  }
  if (!isArchiveSupportedForNode(nodeId)) throw new Error('当前设备暂不支持会话归档');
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
async function mutate(nodeId: string, action: () => Promise<void>) {
  const generation = nodeGeneration;
  checkDevice(generation, nodeId);
  await action();
  checkDevice(generation, nodeId);
  const results = await Promise.allSettled([
    useSessionStore.getState().refreshSessions('', '', nodeId),
    useArchiveStore.getState().load(nodeId),
  ]);
  checkDevice(generation, nodeId);
  if (results.some((result) => result.status === 'rejected')) {
    useUiStore.getState().pushToast('操作已完成，但对话列表刷新失败，请重新加载', 'warning');
  }
}

/** `[Renderer]` 管理会话归档箱、四阶段预检、归档恢复与工作树回收的 Zustand Store（`design/0042`、`design/0085`）。 */
export const useArchiveStore = create<ArchiveState>((set, get) => {
  const commitNodePatch = (
    nodeId: string,
    updater: (bucket: ArchiveNodeBucket) => Partial<ArchiveNodeBucket>,
  ) => {
    set((prev) => {
      const conn = useConnectionStore.getState();
      const focusedId = conn.focusedNodeId ?? conn.activeNodeId;
      const shouldProject =
        prev.activeNodeId === nodeId ||
        (prev.activeNodeId === 'default' && (!focusedId || focusedId === nodeId));
      const baseBucket =
        prev.activeNodeId === nodeId || (prev.activeNodeId === 'default' && !prev.byNode[nodeId])
          ? snapshotArchiveBucket(prev)
          : (prev.byNode[nodeId] ?? empty);
      const nextBucket: ArchiveNodeBucket = {
        ...baseBucket,
        ...updater(baseBucket),
      };
      const nextByNode = {
        ...prev.byNode,
        [nodeId]: nextBucket,
      };
      if (shouldProject) {
        return {
          activeNodeId: nodeId,
          byNode: nextByNode,
          ...nextBucket,
        };
      }
      return { byNode: nextByNode };
    });
  };

  return {
    activeNodeId: 'default',
    byNode: {},
    ...empty,

    projectNode(nodeId) {
      const nextNode = nodeId.trim() || 'default';
      set((prev) => {
        if (prev.activeNodeId === nextNode) return prev;
        const savedPrev = snapshotArchiveBucket(prev);
        const nextByNode = {
          ...prev.byNode,
          [prev.activeNodeId]: savedPrev,
        };
        const target = nextByNode[nextNode] ?? empty;
        return {
          activeNodeId: nextNode,
          byNode: nextByNode,
          ...target,
        };
      });
    },

    resetNode(nodeId) {
      const clean = nodeId.trim();
      if (!clean) return;
      listGenerationByNode.delete(clean);
      set((prev) => {
        const nextByNode = { ...prev.byNode };
        delete nextByNode[clean];
        if (prev.activeNodeId === clean) {
          return {
            byNode: nextByNode,
            ...empty,
          };
        }
        return { byNode: nextByNode };
      });
    },

    reset() {
      ++nodeGeneration;
      listGenerationByNode.clear();
      set({
        activeNodeId: 'default',
        byNode: {},
        ...empty,
      });
    },

    getItemsForScope(scope = 'all') {
      const state = get();
      const map: Record<string, SessionSummary__Output[]> = {};
      for (const [nid, bucket] of Object.entries(state.byNode)) {
        map[nid] = bucket.items;
      }
      map[state.activeNodeId] = state.items;
      const out: Array<{ readonly nodeId: string; readonly session: SessionSummary__Output }> = [];
      if (scope && scope !== 'all') {
        for (const session of map[scope] ?? []) {
          out.push({ nodeId: scope, session });
        }
        return out;
      }
      for (const [nodeId, list] of Object.entries(map)) {
        for (const session of list) {
          out.push({ nodeId, session });
        }
      }
      return out;
    },

    async load(targetNodeId) {
      const nodeId = resolveArchiveNodeId(targetNodeId);
      const generation = (listGenerationByNode.get(nodeId) ?? 0) + 1;
      listGenerationByNode.set(nodeId, generation);
      if (!isArchiveNodeConnected(nodeId)) {
        commitNodePatch(nodeId, () => empty);
        return;
      }
      commitNodePatch(nodeId, () => ({ loading: true }));
      try {
        const items: SessionSummary__Output[] = [];
        let offset = 0;
        const client = getScopedArchiveClient(nodeId);
        while (true) {
          const page = await client.listSessionsPage({
            archiveFilter: 'SESSION_ARCHIVE_FILTER_ONLY',
            includeSubsessions: false,
            limit: 200,
            offset,
          });
          if (listGenerationByNode.get(nodeId) !== generation) return;
          if (!page.archiveSupported) {
            commitNodePatch(nodeId, () => empty);
            return;
          }
          items.push(...page.sessions.filter((item) => !isSubSessionSummary(item)));
          offset += page.sessions.length;
          if (!page.sessions.length || !(offset < page.total)) break;
        }
        const connState = useConnectionStore.getState();
        const summary = connState.configSummaryByNode[nodeId] ?? connState.configSummary;
        commitNodePatch(nodeId, (prev) => ({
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
        if (listGenerationByNode.get(nodeId) === generation) throw error;
      } finally {
        if (listGenerationByNode.get(nodeId) === generation) {
          commitNodePatch(nodeId, () => ({ loading: false }));
        }
      }
    },

    setViewing(value) {
      set({ viewing: value && get().supported });
    },

    setPreviewSupported(supported) {
      set({ previewSupported: Boolean(supported) && get().supported });
    },

    syncCapabilities(summary, targetNodeId) {
      const nodeId = resolveArchiveNodeId(targetNodeId ?? get().activeNodeId);
      if (!summary) {
        commitNodePatch(nodeId, () => ({ previewSupported: false, snapshotRetentionDays: 30 }));
        return;
      }
      commitNodePatch(nodeId, (prev) => ({
        previewSupported:
          summary.archivePreviewSupported === true &&
          (prev.supported || summary.archiveSupported === true),
        snapshotRetentionDays: summary.archiveSnapshotRetentionDays,
      }));
    },

    async preview(sessionIds, targetNodeId) {
      const nodeId = resolveArchiveNodeId(targetNodeId);
      const generation = nodeGeneration;
      checkDevice(generation, nodeId);
      const client = getScopedArchiveClient(nodeId);
      if (typeof client.previewArchiveSession !== 'function') {
        if (generation === nodeGeneration) commitNodePatch(nodeId, () => ({ previewSupported: false }));
        throw new Error('UNIMPLEMENTED: SessionService.PreviewArchiveSession');
      }
      try {
        const response = await client.previewArchiveSession({ sessionIds: [...sessionIds] });
        checkDevice(generation, nodeId);
        commitNodePatch(nodeId, () => ({
          previewSupported: true,
          snapshotRetentionDays: response.snapshotRetentionDays,
        }));
        return response;
      } catch (error) {
        if (generation === nodeGeneration && isUnimplementedArchivePreviewError(error)) {
          commitNodePatch(nodeId, () => ({ previewSupported: false }));
        }
        throw error;
      }
    },

    async archive(sessionIdOrReq: string | ArchiveRequest['archive'], force?: boolean, targetNodeId?: string) {
      const req: ArchiveRequest['archive'] =
        typeof sessionIdOrReq === 'string'
          ? { sessionId: sessionIdOrReq, force: Boolean(force) }
          : { ...sessionIdOrReq };
      const sessionId = req.sessionId;
      const nodeId = resolveArchiveNodeId(
        targetNodeId ?? useSessionStore.getState().getSessionNodeId(sessionId),
      );
      const generation = nodeGeneration;
      checkDevice(generation, nodeId);
      const curBucket =
        nodeId === get().activeNodeId ? get() : (get().byNode[nodeId] ?? empty);
      if (curBucket.archivingSessionIds[sessionId]) return undefined;

      commitNodePatch(nodeId, (prev) => ({
        archivingSessionIds: { ...prev.archivingSessionIds, [sessionId]: true },
      }));

      try {
        const response = await getScopedArchiveClient(nodeId).archiveSession(req);
        evictCachedSessionView(sessionId, nodeId);
        checkDevice(generation, nodeId);
        const results = await Promise.allSettled([
          useSessionStore.getState().refreshSessions('', '', nodeId),
          useArchiveStore.getState().load(nodeId),
        ]);
        checkDevice(generation, nodeId);
        if (results.some((result) => result.status === 'rejected')) {
          useUiStore.getState().pushToast('操作已完成，但对话列表刷新失败，请重新加载', 'warning');
        }
        return response;
      } finally {
        if (generation === nodeGeneration || useConnectionStore.getState().devices.length > 0) {
          commitNodePatch(nodeId, (prev) => {
            if (!prev.archivingSessionIds[sessionId]) return {};
            const next = { ...prev.archivingSessionIds };
            delete next[sessionId];
            return { archivingSessionIds: next };
          });
        }
      }
    },

    unarchive: (sessionId, recoveryModeOrOptions, targetNodeId) => {
      const opts: UnarchiveSessionOptions =
        typeof recoveryModeOrOptions === 'string'
          ? { recoveryMode: recoveryModeOrOptions, targetNodeId }
          : { ...(recoveryModeOrOptions ?? {}), targetNodeId: recoveryModeOrOptions?.targetNodeId ?? targetNodeId };
      const recoveryMode = opts.recoveryMode ?? 'ARCHIVE_RECOVERY_MODE_UNSPECIFIED';
      const nodeId = resolveArchiveNodeId(opts.targetNodeId);
      return mutate(nodeId, async () => {
        const mode = Object.values(ArchiveRecoveryMode).find((value) => value === recoveryMode);
        if (!mode) throw new Error('无效的工作区恢复模式');
        const generation = nodeGeneration;
        const result = await getScopedArchiveClient(nodeId).unarchiveSession({
          sessionId,
          recoveryMode: mode,
          ...(opts.targetBranch?.trim() ? { targetBranch: opts.targetBranch.trim() } : {}),
          ...(opts.recloneTempClones ? { recloneTempClones: true } : {}),
        });
        evictCachedSessionView(sessionId, nodeId);
        checkDevice(generation, nodeId);
        if (result.conflictFiles?.length) {
          useUiStore.getState().pushToast(`恢复后请处理文件冲突：${result.conflictFiles.join('、')}`, 'warning');
        }
      });
    },

    reclaim: (sessionId, targetNodeId) => {
      const nodeId = resolveArchiveNodeId(targetNodeId);
      return mutate(nodeId, async () => {
        const result = await getScopedArchiveClient(nodeId).reclaimArchivedWorktree({ sessionId });
        if (!result.reclaimed) throw new Error('设备未释放工作树，请检查回收条件');
      });
    },

    async getSnapshot(sessionId, includePatches = false, mountKey = '', targetNodeId) {
      const nodeId = resolveArchiveNodeId(targetNodeId);
      const generation = nodeGeneration;
      checkDevice(generation, nodeId);
      const response = await getScopedArchiveClient(nodeId).getSessionArchiveSnapshot({
        sessionId,
        includePatches,
        mountKey,
      });
      checkDevice(generation, nodeId);
      return response;
    },
  };
});

// 多节点池下切聚焦节点仅做投影，保留各在线节点归档箱；旧版单节点模式维持切节点清空语义。
useConnectionStore.subscribe((next, prev) => {
  const isMultiNode = next.devices.length > 0 || prev.devices.length > 0;
  const before = prev.focusedNodeId || prev.activeNodeId || prev.connection.endpointAddress || 'default';
  const after = next.focusedNodeId || next.activeNodeId || next.connection.endpointAddress || 'default';

  if (isMultiNode) {
    if (before !== after) {
      useArchiveStore.getState().projectNode(after);
    }
    if (next.configSummary !== prev.configSummary && next.connection.status === 'connected') {
      useArchiveStore.getState().syncCapabilities(next.configSummary, after);
    }
    return;
  }

  const switched = next.activeNodeId !== prev.activeNodeId ||
    (!next.activeNodeId && next.connection.endpointAddress !== prev.connection.endpointAddress);
  if (switched || next.connection.status !== prev.connection.status) {
    ++nodeGeneration;
    listGenerationByNode.clear();
    useArchiveStore.setState({ activeNodeId: after, byNode: {}, ...empty });
    if (switched && prev.activeNodeId !== null) useSessionStore.getState().reset();
    return;
  }
  if (next.configSummary !== prev.configSummary && next.connection.status === 'connected') {
    useArchiveStore.getState().syncCapabilities(next.configSummary, after);
  }
});

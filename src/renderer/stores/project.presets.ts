/**
 * `[Renderer]` 虚拟工作区预设状态切片（`design/0051`），不持久化预设与草稿/会话的关联。
 */
import type { StoreApi } from 'zustand';
import type {
  AddWorkspaceToSessionInput,
  AddWorkspaceToSessionResult,
  DeleteWorkspacePresetInput,
  ProjectSummary__Output,
  SaveWorkspacePresetInput,
  WorkspacePreset__Output,
} from '@shared/types/index';
import { getVerdorClient } from '@/platform/runtime';
import type { ProjectStoreState } from './project.store';
import {
  deriveDraftRepoIdsFromSpecs,
  resolveEffectiveDraftMountSpecs,
} from './project.store';
import { useSessionStore } from './session.store';

/** `[Renderer]` 混入 `ProjectStore` 的虚拟工作区预设状态与增删改查动作切片契约（`design/0051`）。 */
export interface WorkspacePresetSlice {
  workspacePresets: WorkspacePreset__Output[];
  loadingPresets: boolean;
  presetsUnsupported: boolean;
  /** 清单可读不代表节点支持批量挂载。 */
  addWorkspaceUnsupported: boolean;
  /** 仅读取失败时设置。写入异常上抛给表单，不能用它遮住冲突后的最新内容。 */
  presetError: string | null;
  addingWorkspace: boolean;
  draftSelectionWarning: string | null;
  clearDraftSelectionWarning(): void;
  loadWorkspacePresets(targetNodeId?: string): Promise<void>;
  saveWorkspacePreset(
    input: SaveWorkspacePresetInput,
    targetNodeId?: string,
  ): Promise<WorkspacePreset__Output>;
  deleteWorkspacePreset(
    input: DeleteWorkspacePresetInput,
    targetNodeId?: string,
  ): Promise<boolean>;
  addWorkspaceToDraft(preset: WorkspacePreset__Output, targetNodeId?: string): void;
  addWorkspaceToSession(
    input: AddWorkspaceToSessionInput,
    targetNodeId?: string,
  ): Promise<AddWorkspaceToSessionResult>;
}

/** 构造虚拟工作区预设切片的初始空状态对象（供 Store 初始化与节点重置复用）。 */
export function emptyPresetState() {
  return {
    workspacePresets: [],
    loadingPresets: false,
    presetsUnsupported: false,
    addWorkspaceUnsupported: false,
    presetError: null,
    addingWorkspace: false,
    draftSelectionWarning: null,
  };
}

/** 仅在完整登记清单发生变化时清理草稿（同时保留远端临时克隆草稿）；警告保留到用户确认。 */
export function reconcileDraft(state: ProjectStoreState, available: Set<string>) {
  const removed = state.draftRepoIds.filter((id) => !available.has(id));
  if (!removed.length) return {};
  const names = new Map(state.registeredRepos.map((repo) => [repo.repoId, repo.displayName]));
  const nextRepoIds = state.draftRepoIds.filter((id) => available.has(id));
  const nextSpecs = resolveEffectiveDraftMountSpecs(state.draftMountSpecs, nextRepoIds);
  return {
    draftRepoIds: nextRepoIds,
    draftMountSpecs: nextSpecs,
    draftSelectionWarning: `项目 ${removed.map((id) => names.get(id) || id).join('、')} 已移出，请检查本次选择`,
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function statusOf(error: unknown): string {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : '';
  return `${code ?? ''} ${messageOf(error)}`.trim();
}

function unsupported(error: unknown): boolean {
  return /\bUNIMPLEMENTED\b|^12\b|HTTP\s+(404|501)\b|unknown (service|method)/i.test(statusOf(error));
}

function matchesSession({ sessionId, expectedProjectId }: AddWorkspaceToSessionInput): boolean {
  const { activeSessionId, sessions, view } = useSessionStore.getState();
  const summary = sessions.find((item) => item.sessionId === sessionId);
  const session = view.session ?? summary;
  return Boolean(
    expectedProjectId && activeSessionId === sessionId && session?.sessionId === sessionId &&
    session.projectId === expectedProjectId && !session.parentSessionId && !session.subsessionDepth &&
    !sessions.some((item) => item.sessionId !== sessionId && item.projectId === expectedProjectId) &&
    (!summary || (summary.projectId === expectedProjectId && !summary.parentSessionId)),
  );
}

function getScopedProjectClient(targetNodeId?: string) {
  const client = getVerdorClient();
  const clean = (targetNodeId ?? '').trim();
  if (clean && clean !== 'default' && typeof client.forNode === 'function') {
    return client.forNode(clean);
  }
  return client;
}

/** 节点切换及同节点重连均由父 store 递增代次，避免 A → B → A 时误收旧响应。 */
export function createPresetSlice(
  set: StoreApi<ProjectStoreState>['setState'],
  get: StoreApi<ProjectStoreState>['getState'],
  generation: () => number,
  publishProject: (project: ProjectSummary__Output, nodeKey?: string) => void,
  commitNodePresetPatch?: (
    nodeKey: string,
    patch: Partial<
      Pick<
        ProjectStoreState,
        | 'workspacePresets'
        | 'loadingPresets'
        | 'presetsUnsupported'
        | 'addWorkspaceUnsupported'
        | 'presetError'
        | 'addingWorkspace'
        | 'draftRepoIds'
        | 'draftMountSpecs'
        | 'draftSelectionWarning'
      >
    >,
  ) => void,
): WorkspacePresetSlice {
  let pendingByNode = new Map<string, { epoch: number; promise: Promise<void> }>();
  let writingByNode = new Map<string, number>();

  function resolveNodeKey(explicit?: string): string {
    return (explicit ?? '').trim() || get().activeNodeId || 'default';
  }

  function applyPatch(
    nodeKey: string,
    patch: Partial<
      Pick<
        ProjectStoreState,
        | 'workspacePresets'
        | 'loadingPresets'
        | 'presetsUnsupported'
        | 'addWorkspaceUnsupported'
        | 'presetError'
        | 'addingWorkspace'
        | 'draftRepoIds'
        | 'draftMountSpecs'
        | 'draftSelectionWarning'
      >
    >,
  ) {
    if (commitNodePresetPatch) {
      commitNodePresetPatch(nodeKey, patch);
    } else {
      set(patch);
    }
  }

  function presetsForNode(nodeKey: string): WorkspacePreset__Output[] {
    const state = get();
    if (nodeKey === state.activeNodeId) return state.workspacePresets;
    return state.byNode[nodeKey]?.workspacePresets ?? [];
  }

  function registeredReposForNode(nodeKey: string) {
    const state = get();
    if (nodeKey === state.activeNodeId) return state.registeredRepos;
    return state.byNode[nodeKey]?.registeredRepos ?? [];
  }

  function draftRepoIdsForNode(nodeKey: string): string[] {
    const state = get();
    if (nodeKey === state.activeNodeId) return state.draftRepoIds;
    return state.byNode[nodeKey]?.draftRepoIds ?? [];
  }

  function draftMountSpecsForNode(nodeKey: string) {
    const state = get();
    if (nodeKey === state.activeNodeId) return state.draftMountSpecs;
    return state.byNode[nodeKey]?.draftMountSpecs ?? [];
  }

  function presetsUnsupportedForNode(nodeKey: string): boolean {
    const state = get();
    if (nodeKey === state.activeNodeId) return state.presetsUnsupported;
    return Boolean(state.byNode[nodeKey]?.presetsUnsupported);
  }

  function requireRevision(input: DeleteWorkspacePresetInput, nodeKey: string) {
    const preset = presetsForNode(nodeKey).find((item) => item.workspaceId === input.workspaceId);
    if (!preset || preset.revision !== input.expectedRevision || presetsUnsupportedForNode(nodeKey)) {
      throw new Error('工作区已变更，请刷新后重试');
    }
    return preset;
  }

  async function refreshConflict(error: unknown, nodeKey: string) {
    if (/\b(ABORTED|NOT_FOUND)\b|^(10|5) /i.test(statusOf(error))) {
      pendingByNode.delete(nodeKey);
      await get().loadWorkspacePresets(nodeKey);
    }
  }

  async function mutate<T>(
    nodeKey: string,
    request: () => Promise<T>,
    merge: (result: T, currentPresets: WorkspacePreset__Output[]) => WorkspacePreset__Output[],
  ) {
    const epoch = generation();
    if (writingByNode.get(nodeKey) === epoch) throw new Error('工作区正在更新，请稍后重试');
    writingByNode.set(nodeKey, epoch);
    let caughtError: unknown = null;
    let hasError = false;
    try {
      const result = await request();
      if (epoch !== generation()) throw new Error('设备已切换，请刷新工作区');
      const reload = pendingByNode.get(nodeKey)?.epoch === epoch;
      pendingByNode.delete(nodeKey);
      applyPatch(nodeKey, {
        workspacePresets: merge(result, presetsForNode(nodeKey)),
        loadingPresets: false,
      });
      if (reload) void get().loadWorkspacePresets(nodeKey);
      return result;
    } catch (error) {
      caughtError = error;
      hasError = true;
      throw error;
    } finally {
      if (writingByNode.get(nodeKey) === epoch) writingByNode.delete(nodeKey);
      if (hasError && epoch === generation()) {
        void refreshConflict(caughtError, nodeKey).catch(() => {});
      }
    }
  }

  return {
    ...emptyPresetState(),
    clearDraftSelectionWarning: () => set({ draftSelectionWarning: null }),

    loadWorkspacePresets: (targetNodeId) => {
      const nodeKey = resolveNodeKey(targetNodeId);
      const epoch = generation();
      const existingPending = pendingByNode.get(nodeKey);
      if (existingPending?.epoch === epoch) return existingPending.promise;
      applyPatch(nodeKey, { loadingPresets: true, presetError: null });
      const current = () => epoch === generation() && pendingByNode.get(nodeKey)?.promise === promise;
      const promise: Promise<void> = Promise.resolve().then(async () => {
        if (!current()) return;
        try {
          const bridge = getScopedProjectClient(nodeKey).project;
          if (!bridge?.listWorkspacePresets) throw new Error('UNIMPLEMENTED: ListWorkspacePresets');
          const workspacePresets = await bridge.listWorkspacePresets();
          if (current()) {
            pendingByNode.delete(nodeKey);
            applyPatch(nodeKey, {
              workspacePresets,
              loadingPresets: false,
              presetsUnsupported: false,
            });
          }
        } catch (error) {
          if (!current()) return;
          pendingByNode.delete(nodeKey);
          const unavailable = unsupported(error);
          applyPatch(nodeKey, {
            loadingPresets: false,
            presetsUnsupported: unavailable,
            presetError: unavailable ? null : messageOf(error),
            ...(unavailable ? { workspacePresets: [] } : {}),
          });
        }
      });
      pendingByNode.set(nodeKey, { epoch, promise });
      return promise;
    },

    saveWorkspacePreset: (input, targetNodeId) => {
      const nodeKey = resolveNodeKey(targetNodeId);
      return mutate(
        nodeKey,
        async () => {
          if (input.workspaceId) requireRevision(input, nodeKey);
          const bridge = getScopedProjectClient(nodeKey).project;
          if (!bridge?.saveWorkspacePreset) throw new Error('UNIMPLEMENTED: SaveWorkspacePreset');
          return bridge.saveWorkspacePreset(input);
        },
        (preset, currentPresets) =>
          [...currentPresets.filter((item) => item.workspaceId !== preset.workspaceId), preset].sort(
            (a, b) => {
              const left = a.name.toLowerCase();
              const right = b.name.toLowerCase();
              return left === right ? a.workspaceId.localeCompare(b.workspaceId) : left < right ? -1 : 1;
            },
          ),
      );
    },

    deleteWorkspacePreset: (input, targetNodeId) => {
      const nodeKey = resolveNodeKey(targetNodeId);
      return mutate(
        nodeKey,
        async () => {
          requireRevision(input, nodeKey);
          const bridge = getScopedProjectClient(nodeKey).project;
          if (!bridge?.deleteWorkspacePreset) throw new Error('UNIMPLEMENTED: DeleteWorkspacePreset');
          return bridge.deleteWorkspacePreset(input);
        },
        (_, currentPresets) => currentPresets.filter((item) => item.workspaceId !== input.workspaceId),
      );
    },

    addWorkspaceToDraft: (preset, targetNodeId) => {
      const nodeKey = resolveNodeKey(targetNodeId);
      const current = requireRevision(
        { workspaceId: preset.workspaceId, expectedRevision: preset.revision },
        nodeKey,
      );
      if (!current.repoIds.length) {
        throw new Error('该工作区尚未添加任何项目，无法加入当前对话');
      }
      const registered = new Set(registeredReposForNode(nodeKey).map((repo) => repo.repoId));
      const missing = current.repoIds.filter((id) => !registered.has(id));
      if (missing.length) {
        throw new Error(`项目不可用，本次未加入：${missing.join('、')}`);
      }
      const prevDraftRepoIds = draftRepoIdsForNode(nodeKey);
      const prevDraftMountSpecs = draftMountSpecsForNode(nodeKey);
      const nextRepoIds = [...new Set([...prevDraftRepoIds, ...current.repoIds])];
      const nextSpecs = resolveEffectiveDraftMountSpecs(prevDraftMountSpecs, nextRepoIds);
      applyPatch(nodeKey, {
        draftRepoIds: deriveDraftRepoIdsFromSpecs(nextSpecs),
        draftMountSpecs: nextSpecs,
      });
    },

    addWorkspaceToSession: async (input, targetNodeId) => {
      const nodeKey = resolveNodeKey(
        targetNodeId ?? useSessionStore.getState().getSessionNodeId(input.sessionId) ?? undefined,
      );
      if (get().addingWorkspace) throw new Error('正在加入工作区，请稍后重试');
      if (get().addWorkspaceUnsupported) throw new Error('UNIMPLEMENTED: AddWorkspaceToSession');
      if (!matchesSession(input)) throw new Error('会话或项目已变更，无法加入工作区');
      const epoch = generation();
      let switched = false;
      const unsubscribe = useSessionStore.subscribe(() => {
        if (!matchesSession(input)) switched = true;
      });
      const current = () => epoch === generation() && !switched && matchesSession(input);
      applyPatch(nodeKey, { addingWorkspace: true });
      try {
        requireRevision(input, nodeKey);
        const bridge = getScopedProjectClient(nodeKey).project;
        if (!bridge?.addWorkspaceToSession) throw new Error('UNIMPLEMENTED: AddWorkspaceToSession');
        const result = await bridge.addWorkspaceToSession(input);
        if (!current()) throw new Error('设备、会话或项目已变更，请核对加入结果');
        if (result?.project?.projectId !== input.expectedProjectId) {
          throw new Error('加入结果待核对：返回的项目不匹配');
        }
        publishProject(result.project, nodeKey);
        applyPatch(nodeKey, { addWorkspaceUnsupported: false });
        return result;
      } catch (error) {
        if (!current()) throw error;
        const status = statusOf(error);
        if (unsupported(error)) {
          applyPatch(nodeKey, { addWorkspaceUnsupported: true });
        } else if (/待核对|RESULT_(UNKNOWN|UNCERTAIN|CHECK)|DEADLINE_EXCEEDED|UNAVAILABLE|UNKNOWN|timeout|timed out|disconnect|offline|network|fetch failed|failed to fetch|ECONN|断开|超时|^(2|4|14)\b/i.test(status)) {
          const reason = messageOf(error).includes('待核对')
            ? error
            : new Error(`加入结果待核对：${messageOf(error)}`);
          await Promise.allSettled([
            get().loadProject(input.expectedProjectId, current, nodeKey),
            useSessionStore.getState().refreshSessions('', '', nodeKey),
          ]);
          throw reason;
        } else {
          await refreshConflict(error, nodeKey);
        }
        throw error;
      } finally {
        unsubscribe();
        if (epoch === generation()) applyPatch(nodeKey, { addingWorkspace: false });
      }
    },
  };
}

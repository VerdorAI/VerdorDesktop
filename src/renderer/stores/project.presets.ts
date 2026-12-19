/** `[Renderer]` 设计 0051：项目库的工作区预设切片，不持久化预设与草稿/会话的关联。 */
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
import { useSessionStore } from './session.store';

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
  loadWorkspacePresets(): Promise<void>;
  saveWorkspacePreset(input: SaveWorkspacePresetInput): Promise<WorkspacePreset__Output>;
  deleteWorkspacePreset(input: DeleteWorkspacePresetInput): Promise<boolean>;
  addWorkspaceToDraft(preset: WorkspacePreset__Output): void;
  addWorkspaceToSession(input: AddWorkspaceToSessionInput): Promise<AddWorkspaceToSessionResult>;
}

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

/** 仅在完整登记清单发生变化时清理草稿；警告保留到用户确认。 */
export function reconcileDraft(state: ProjectStoreState, available: Set<string>) {
  const removed = state.draftRepoIds.filter((id) => !available.has(id));
  if (!removed.length) return {};
  const names = new Map(state.registeredRepos.map((repo) => [repo.repoId, repo.displayName]));
  return {
    draftRepoIds: state.draftRepoIds.filter((id) => available.has(id)),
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

/** 节点切换及同节点重连均由父 store 递增代次，避免 A → B → A 时误收旧响应。 */
export function createPresetSlice(
  set: StoreApi<ProjectStoreState>['setState'],
  get: StoreApi<ProjectStoreState>['getState'],
  generation: () => number,
  publishProject: (project: ProjectSummary__Output) => void,
): WorkspacePresetSlice {
  let pending: { epoch: number; promise: Promise<void> } | undefined;
  let writing: number | undefined;

  function requireRevision(input: DeleteWorkspacePresetInput) {
    const preset = get().workspacePresets.find((item) => item.workspaceId === input.workspaceId);
    if (!preset || preset.revision !== input.expectedRevision || get().presetsUnsupported) {
      throw new Error('工作区已变更，请刷新后重试');
    }
    return preset;
  }

  async function refreshConflict(error: unknown) {
    if (/\b(ABORTED|NOT_FOUND)\b|^(10|5) /i.test(statusOf(error))) {
      pending = undefined;
      await get().loadWorkspacePresets();
    }
  }

  async function mutate<T>(request: () => Promise<T>, merge: (result: T) => WorkspacePreset__Output[]) {
    const epoch = generation();
    if (writing === epoch) throw new Error('工作区正在更新，请稍后重试');
    writing = epoch;
    let caughtError: unknown = null;
    let hasError = false;
    try {
      const result = await request();
      if (epoch !== generation()) throw new Error('设备已切换，请刷新工作区');
      // 写入完成前发出的清单请求不再权威。
      const reload = pending?.epoch === epoch;
      pending = undefined;
      set({ workspacePresets: merge(result), loadingPresets: false });
      if (reload) void get().loadWorkspacePresets();
      return result;
    } catch (error) {
      caughtError = error;
      hasError = true;
      throw error;
    } finally {
      // BUG 0115：先释放写锁再异步刷新冲突清单，防止 refreshConflict 卡死 writing 锁。
      if (writing === epoch) writing = undefined;
      if (hasError && epoch === generation()) {
        void refreshConflict(caughtError).catch(() => {});
      }
    }
  }

  return {
    ...emptyPresetState(),
    clearDraftSelectionWarning: () => set({ draftSelectionWarning: null }),

    loadWorkspacePresets: () => {
      const epoch = generation();
      if (pending?.epoch === epoch) return pending.promise;
      set({ loadingPresets: true, presetError: null });
      const current = () => epoch === generation() && pending?.promise === promise;
      const promise: Promise<void> = Promise.resolve().then(async () => {
        if (!current()) return;
        try {
          const bridge = getVerdorClient().project;
          if (!bridge?.listWorkspacePresets) throw new Error('UNIMPLEMENTED: ListWorkspacePresets');
          const workspacePresets = await bridge.listWorkspacePresets();
          if (current()) {
            pending = undefined;
            set({ workspacePresets, loadingPresets: false, presetsUnsupported: false });
          }
        } catch (error) {
          if (!current()) return;
          pending = undefined;
          const unavailable = unsupported(error);
          set({
            loadingPresets: false,
            presetsUnsupported: unavailable,
            presetError: unavailable ? null : messageOf(error),
            ...(unavailable ? { workspacePresets: [] } : {}),
          });
        }
      });
      pending = { epoch, promise };
      return promise;
    },

    saveWorkspacePreset: (input) => mutate(async () => {
      if (input.workspaceId) requireRevision(input);
      const bridge = getVerdorClient().project;
      if (!bridge?.saveWorkspacePreset) throw new Error('UNIMPLEMENTED: SaveWorkspacePreset');
      return bridge.saveWorkspacePreset(input);
    }, (preset) => [
      ...get().workspacePresets.filter((item) => item.workspaceId !== preset.workspaceId), preset,
    ].sort((a, b) => {
      const left = a.name.toLowerCase();
      const right = b.name.toLowerCase();
      return left === right ? a.workspaceId.localeCompare(b.workspaceId) : left < right ? -1 : 1;
    })),

    deleteWorkspacePreset: (input) => mutate(async () => {
      requireRevision(input);
      const bridge = getVerdorClient().project;
      if (!bridge?.deleteWorkspacePreset) throw new Error('UNIMPLEMENTED: DeleteWorkspacePreset');
      return bridge.deleteWorkspacePreset(input);
    }, () => get().workspacePresets.filter((item) => item.workspaceId !== input.workspaceId)),

    addWorkspaceToDraft: (preset) => {
      const current = requireRevision({ workspaceId: preset.workspaceId, expectedRevision: preset.revision });
      if (!current.repoIds.length) {
        throw new Error('该工作区尚未添加任何项目，无法加入当前对话');
      }
      const registered = new Set(get().registeredRepos.map((repo) => repo.repoId));
      const missing = current.repoIds.filter((id) => !registered.has(id));
      if (missing.length) {
        throw new Error(`项目不可用，本次未加入：${missing.join('、')}`);
      }
      set((state) => ({ draftRepoIds: [...new Set([...state.draftRepoIds, ...current.repoIds])] }));
    },

    addWorkspaceToSession: async (input) => {
      if (get().addingWorkspace) throw new Error('正在加入工作区，请稍后重试');
      if (get().addWorkspaceUnsupported) throw new Error('UNIMPLEMENTED: AddWorkspaceToSession');
      if (!matchesSession(input)) throw new Error('会话或项目已变更，无法加入工作区');
      const epoch = generation();
      let switched = false;
      const unsubscribe = useSessionStore.subscribe(() => {
        if (!matchesSession(input)) switched = true;
      });
      const current = () => epoch === generation() && !switched && matchesSession(input);
      set({ addingWorkspace: true });
      try {
        requireRevision(input);
        const bridge = getVerdorClient().project;
        if (!bridge?.addWorkspaceToSession) throw new Error('UNIMPLEMENTED: AddWorkspaceToSession');
        const result = await bridge.addWorkspaceToSession(input);
        if (!current()) throw new Error('设备、会话或项目已变更，请核对加入结果');
        if (result?.project?.projectId !== input.expectedProjectId) {
          throw new Error('加入结果待核对：返回的项目不匹配');
        }
        publishProject(result.project);
        set({ addWorkspaceUnsupported: false });
        return result;
      } catch (error) {
        if (!current()) throw error;
        const status = statusOf(error);
        if (unsupported(error)) {
          set({ addWorkspaceUnsupported: true });
        } else if (/待核对|RESULT_(UNKNOWN|UNCERTAIN|CHECK)|DEADLINE_EXCEEDED|UNAVAILABLE|UNKNOWN|timeout|timed out|disconnect|offline|network|fetch failed|failed to fetch|ECONN|断开|超时|^(2|4|14)\b/i.test(status)) {
          // 仅核对服务端实际状态，不能自动重放或尝试客户端补偿。
          const reason = messageOf(error).includes('待核对')
            ? error
            : new Error(`加入结果待核对：${messageOf(error)}`);
          await Promise.allSettled([
            get().loadProject(input.expectedProjectId, current),
            useSessionStore.getState().refreshSessions(),
          ]);
          throw reason;
        } else {
          await refreshConflict(error);
        }
        throw error;
      } finally {
        unsubscribe();
        if (epoch === generation()) set({ addingWorkspace: false });
      }
    },
  };
}

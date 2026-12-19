import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopProjectBridge, VerdorClient } from '@shared/contracts/desktop-api';
import type {
  NoticeFrame__Output,
  ProjectSummary__Output,
  RegisteredRepo__Output,
  SessionSummary__Output,
  WorkspacePreset__Output,
} from '@shared/types/index';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

const state = useProjectStore.getState;
const first: WorkspacePreset__Output = {
  workspaceId: 'one', name: 'One', description: '', pinned: false, revision: '9007199254740993', repoIds: ['A', 'B'],
  createdUnixMs: '1', updatedUnixMs: '2',
};
const second = { ...first, workspaceId: 'two', name: 'Two', repoIds: ['B', 'C'] };
const repos = ['C', 'B', 'A', 'X'].map((repoId) => ({ repoId, displayName: `repo-${repoId}` }) as RegisteredRepo__Output);
const input = { workspaceId: first.workspaceId, expectedRevision: first.revision };
const add = { ...input, sessionId: 's', expectedProjectId: 'p' };
const project = { projectId: 'p', mounts: [{ mountId: 'm', repoId: 'A', status: 'active' }] } as ProjectSummary__Output;
const result = { project, addedRepoIds: ['A'], existingRepoIds: ['B'] };

function client(bridge: Partial<DesktopProjectBridge>) {
  setVerdorClientForTests({ project: bridge } as VerdorClient);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { resolve, promise };
}

beforeEach(() => {
  useConnectionStore.setState({ activeNodeId: 'local' });
  useProjectStore.setState({ registeredRepos: repos, workspacePresets: [first, second] });
  const session = { sessionId: 's', projectId: 'p', mountedRepos: [] } as unknown as SessionSummary__Output;
  useSessionStore.setState({ activeSessionId: 's', sessions: [session] });
});

afterEach(() => {
  vi.restoreAllMocks();
  state().reset();
  useSessionStore.getState().reset();
  useWorkspaceStore.getState().reset();
  setVerdorClientForTests(null);
});

describe('工作区清单与草稿', () => {
  it('设置与选择器共享在途请求，搜索不裁剪草稿，全库删除需明确确认', async () => {
    const listWorkspacePresets = vi.fn(async () => [first]);
    const listRegisteredRepos = vi.fn(async (query?: string) => query ? [] : repos.slice(1));
    client({ listWorkspacePresets, listRegisteredRepos });
    state().setDraftRepoIds(['C', 'X']);
    await state().loadRegisteredRepos('A');
    expect(state().draftRepoIds).toEqual(['C', 'X']);
    const open = () => Promise.all([state().loadWorkspacePresets(), state().loadRegisteredRepos()]);
    await Promise.all([open(), open()]);
    expect(listWorkspacePresets).toHaveBeenCalledTimes(1);
    expect(listRegisteredRepos).toHaveBeenCalledTimes(2);
    expect(state().draftRepoIds).toEqual(['X']);
    expect(state().draftSelectionWarning).toContain('repo-C');
    await open();
    expect(state().draftSelectionWarning).toContain('请检查');
    state().clearDraftSelectionWarning();
    expect(state().draftSelectionWarning).toBeNull();
  });

  it('打开选择器时收到项目描述更新，不复用旧请求或覆盖新版本', async () => {
    const stale = deferred<RegisteredRepo__Output[]>();
    const latest = { ...repos[0], revision: '2', description: '已补全' };
    const listRegisteredRepos = vi.fn().mockReturnValueOnce(stale.promise)
      .mockResolvedValue([latest, ...repos.slice(1)]);
    client({ listRegisteredRepos });
    state().addWorkspaceToDraft(second);
    const opening = state().loadRegisteredRepos();
    state().handleNotice({
      payload: 'repoDescription', repoDescription: { repoId: 'C', updated: true },
    } as NoticeFrame__Output);
    await state().loadRegisteredRepos();
    stale.resolve(repos);
    await opening;
    expect(listRegisteredRepos).toHaveBeenCalledTimes(2);
    expect(state().registeredRepos[0]).toEqual(latest);
    expect(state().draftRepoIds).toEqual(['B', 'C']);
  });

  it('混选按加入顺序去重，单独移除后仅补缺项；失效或旧版本不能部分加入', () => {
    const attachProjectMount = vi.fn();
    client({ attachProjectMount });
    state().addWorkspaceToDraft(first);
    state().toggleDraftRepoId('X');
    state().addWorkspaceToDraft(second);
    expect(state().draftRepoIds).toEqual(['A', 'B', 'X', 'C']);
    state().toggleDraftRepoId('B');
    state().addWorkspaceToDraft(first);
    expect(state().draftRepoIds).toEqual(['A', 'X', 'C', 'B']);
    state().setDraftRepoIds(['X']);
    useProjectStore.setState({ registeredRepos: repos.filter((repo) => repo.repoId !== 'B') });
    expect(() => state().addWorkspaceToDraft(second)).toThrow('B');
    expect(() => state().addWorkspaceToDraft({ ...first, revision: '1' })).toThrow('工作区已变更，请刷新后重试');
    const emptyDraft: WorkspacePreset__Output = {
      ...first, workspaceId: 'empty', name: 'EmptyDraft', description: '草稿说明', pinned: true, repoIds: [],
    };
    useProjectStore.setState({ workspacePresets: [first, second, emptyDraft] });
    expect(() => state().addWorkspaceToDraft(emptyDraft)).toThrow('尚未添加任何项目');
    expect(state().draftRepoIds).toEqual(['X']);
    expect(attachProjectMount).not.toHaveBeenCalled();
  });

  it.each(['旧请求先返回', '旧请求后返回'])('保存后按名称排序，过期清单不覆盖写入：%s', async (order) => {
    const stale = deferred<WorkspacePreset__Output[]>();
    const fresh = deferred<WorkspacePreset__Output[]>();
    const next = { ...first, revision: '9007199254740994', name: 'alpha' };
    const saveWorkspacePreset = vi.fn(async () => next);
    const listWorkspacePresets = vi.fn().mockReturnValueOnce(stale.promise).mockReturnValueOnce(fresh.promise);
    client({ listWorkspacePresets, saveWorkspacePreset, deleteWorkspacePreset: async () => true });
    state().addWorkspaceToDraft(first);
    const loading = state().loadWorkspacePresets();
    await Promise.resolve();
    const edit = { ...input, name: next.name, repoIds: first.repoIds };
    expect(await state().saveWorkspacePreset(edit)).toEqual(next);
    expect(saveWorkspacePreset).toHaveBeenCalledWith(edit);
    // 在新清单返回前单独验证本地排序，避免服务端排序掩盖回归。
    expect(state().workspacePresets).toEqual([next, second]);
    const reloading = state().loadWorkspacePresets();
    expect(listWorkspacePresets).toHaveBeenCalledTimes(2);
    if (order === '旧请求先返回') {
      stale.resolve([first]);
      await loading;
      expect(state().loadingPresets).toBe(true);
      expect(state().workspacePresets).toEqual([next, second]);
    }
    const updatedSecond = { ...second, revision: '9007199254740995' };
    fresh.resolve([next, updatedSecond]);
    await reloading;
    if (order === '旧请求后返回') {
      stale.resolve([first]);
      await loading;
    }
    expect(state().loadingPresets).toBe(false);
    expect(state().workspacePresets).toEqual([next, updatedSecond]);
    expect(await state().deleteWorkspacePreset({ ...input, expectedRevision: next.revision })).toBe(true);
    expect(state().workspacePresets).toEqual([updatedSecond]);
    expect(state().draftRepoIds).toEqual(['A', 'B']);
  });

  it('冲突强制刷新，不重放提交', async () => {
    const deleteWorkspacePreset = vi.fn().mockRejectedValue(new Error('ABORTED'));
    client({ deleteWorkspacePreset, listWorkspacePresets: async () => [second] });
    await expect(state().deleteWorkspacePreset(input)).rejects.toThrow('ABORTED');
    expect(state().workspacePresets).toEqual([second]);
    expect(state().presetError).toBeNull();
    expect(deleteWorkspacePreset).toHaveBeenCalledTimes(1);
  });

  it('设备 A → B → A 不接收迟到的清单、登记或保存结果', async () => {
    const list = deferred<WorkspacePreset__Output[]>();
    const save = deferred<WorkspacePreset__Output>();
    const registry = deferred<RegisteredRepo__Output[]>();
    client({ listWorkspacePresets: () => list.promise, saveWorkspacePreset: () => save.promise, listRegisteredRepos: () => registry.promise });
    const loading = Promise.all([state().loadWorkspacePresets(), state().loadRegisteredRepos()]);
    const saving = state().saveWorkspacePreset({ ...input, name: 'edit', repoIds: ['A'] });
    await Promise.resolve();
    useConnectionStore.setState({ activeNodeId: 'other' });
    expect(() => state().addWorkspaceToDraft(first)).toThrow();
    useConnectionStore.setState({ activeNodeId: 'local' });
    list.resolve([first]);
    registry.resolve(repos);
    save.resolve(first);
    await loading;
    await expect(saving).rejects.toThrow('设备');
    expect(state()).toMatchObject({ workspacePresets: [], registeredRepos: [], loadingPresets: false, presetError: null });
  });

  it('离线保留上次数据，清单与批量加入独立降级，重新连接可探测', async () => {
    const listWorkspacePresets = vi.fn().mockRejectedValueOnce(new Error('UNAVAILABLE: offline'))
      .mockRejectedValueOnce(new Error('UNIMPLEMENTED')).mockResolvedValue([first]);
    client({ listWorkspacePresets, addWorkspaceToSession: vi.fn().mockRejectedValue(new Error('UNIMPLEMENTED')) });
    await state().loadWorkspacePresets();
    expect(state().presetError).toContain('offline');
    expect(state().workspacePresets).toEqual([first, second]);
    await expect(state().addWorkspaceToSession(add)).rejects.toThrow('UNIMPLEMENTED');
    expect(state()).toMatchObject({ presetsUnsupported: false, addWorkspaceUnsupported: true, unsupportedByNode: {} });
    await state().loadWorkspacePresets();
    expect(state()).toMatchObject({ presetsUnsupported: true, unsupportedByNode: {} });
    state().reset();
    await state().loadWorkspacePresets();
    expect(state()).toMatchObject({ presetsUnsupported: false, addWorkspaceUnsupported: false, workspacePresets: [first] });
  });
});

describe('已有会话加入工作区', () => {
  it('一次点击只发一条批量 RPC，保留原焦点并同步会话', async () => {
    const addWorkspaceToSession = vi.fn(async () => result);
    const detachProjectMount = vi.fn();
    client({ addWorkspaceToSession, detachProjectMount });
    useProjectStore.setState({ activeMountIdBySession: { s: 'm' } });
    const firstCall = state().addWorkspaceToSession(add);
    await expect(state().addWorkspaceToSession(add)).rejects.toThrow('正在加入');
    expect(await firstCall).toEqual(result);
    expect(addWorkspaceToSession).toHaveBeenCalledExactlyOnceWith(add);
    expect(detachProjectMount).not.toHaveBeenCalled();
    expect(state().projectsById.p).toEqual(project);
    expect(state().activeMountIdBySession.s).toBe('m');
    expect(useSessionStore.getState().sessions[0].mountedRepos).toEqual(project.mounts);
  });

  it.each(['node', 'session', 'project'])('迟到的成功结果不污染切换后的 %s', async (target) => {
    const rpc = deferred<typeof result>();
    client({ addWorkspaceToSession: () => rpc.promise });
    const pending = state().addWorkspaceToSession(add);
    if (target === 'node') useConnectionStore.setState({ activeNodeId: 'other' });
    if (target === 'session') useSessionStore.setState({ activeSessionId: 'other' });
    if (target === 'project') useSessionStore.setState((prev) => ({ sessions: [{ ...prev.sessions[0], projectId: 'other' }] }));
    rpc.resolve(result);
    await expect(pending).rejects.toThrow();
    expect(state().projectsById).toEqual({});
    expect(state().addingWorkspace).toBe(false);
  });

  it('结果核对期间切换会话再切回，不接受旧的项目响应', async () => {
    const lookup = deferred<ProjectSummary__Output>();
    const getProject = vi.fn(() => lookup.promise);
    vi.spyOn(useSessionStore.getState(), 'refreshSessions').mockResolvedValue([]);
    client({ getProject, addWorkspaceToSession: vi.fn().mockRejectedValue(new Error('timeout')) });
    const pending = state().addWorkspaceToSession(add);
    await vi.waitFor(() => expect(getProject).toHaveBeenCalledWith('p'));
    useSessionStore.setState({ activeSessionId: 'other' });
    useSessionStore.setState({ activeSessionId: 's' });
    lookup.resolve(project);
    await expect(pending).rejects.toThrow('加入结果待核对');
    expect(state().projectsById).toEqual({});
    expect(state().loadingProjectIds).toEqual({});
  });

  it('超时仅刷新项目和会话，不重放、不卸载', async () => {
    const refresh = vi.spyOn(useSessionStore.getState(), 'refreshSessions').mockResolvedValue([]);
    const getProject = vi.fn(async () => project);
    const addWorkspaceToSession = vi.fn().mockRejectedValue(new Error('DEADLINE_EXCEEDED'));
    const detachProjectMount = vi.fn();
    client({ getProject, addWorkspaceToSession, detachProjectMount });
    await expect(state().addWorkspaceToSession(add)).rejects.toThrow('加入结果待核对');
    expect(getProject).toHaveBeenCalledExactlyOnceWith('p');
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(addWorkspaceToSession).toHaveBeenCalledTimes(1);
    expect(detachProjectMount).not.toHaveBeenCalled();
    expect(state().projectsById.p).toEqual(project);
  });
});

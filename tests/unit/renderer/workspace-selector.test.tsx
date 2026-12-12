import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  ProjectMount__Output, RegisteredRepo__Output, SessionSummary__Output, WorkspacePreset__Output,
} from '@shared/types/index';
import { ProjectCommandPopoverBody } from '@/features/project-library/ProjectCommandPopoverBody';
import { useWorkspaceSelector } from '@/features/project-library/useWorkspaceSelector';
import { orderedDraftRepos, projectSelection, workspaceRows } from '@/features/project-library/workspaceSelection';
import { useProjectStore } from '@/stores/project.store';
import { evaluateHarnessCapabilities } from '@/entities/harness/capabilities';
import { useComposerSubmit } from '@/features/composer/useComposerSubmit';
import { useUiStore } from '@/stores/ui.store';
import { useSessionStore } from '@/stores/session.store';

// SSR 中按测试设置的当前状态运行选择器，仍保留真正的草稿操作。
vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  function create(initializer?: unknown): unknown {
    if (!initializer) return create;
    const store = actual.create(initializer as never);
    return Object.assign((select: (state: unknown) => unknown) => select(store.getState()), store);
  }
  return { ...actual, create };
});

const repos = ['c', 'b', 'a', 'outside'].map((repoId) => ({
  repoId, displayName: `项目${repoId}`, originRootPath: `/tmp/code/${repoId}`,
} as RegisteredRepo__Output));
const preset = (name: string, ...repoIds: string[]) => ({
  workspaceId: name, name, repoIds, revision: '9007199254740993',
} as WorkspacePreset__Output);
const groups = [preset('桌面', 'a', 'b'), preset('联调', 'b', 'c')];
const mount = (repoId: string, status = 'active') => ({
  repoId, mountId: repoId, status, originRootPath: `/tmp/code/${repoId}`,
} as ProjectMount__Output);
const session = { sessionId: 's1', projectId: 'p1' } as SessionSummary__Output;
const initialProject = useProjectStore.getState();
const initialSession = useSessionStore.getState();
const initialUi = useUiStore.getState();
afterEach(() => {
  useUiStore.setState(initialUi, true);
  useProjectStore.setState(initialProject, true);
  useSessionStore.setState(initialSession, true);
});

function selector(draft: boolean, target = session) {
  let result: ReturnType<typeof useWorkspaceSelector>;
  function Capture() {
    result = useWorkspaceSelector(true, 'node', draft, target);
    return null;
  }
  renderToStaticMarkup(<Capture />);
  return result;
}

function markup(ids: string[]) {
  return renderToStaticMarkup(
    <ProjectCommandPopoverBody isSessionMode={false} registeredRepos={repos} mounts={[]}
      draftRepoIds={ids} busyKey={null} expandedMountId={null} loadingWtMountId={null}
      worktreesByMountId={{}} onToggleRepo={vi.fn()} onSwitchWorktree={vi.fn()}
      onToggleWorktree={vi.fn()} workspace={selector(true)} />,
  );
}

describe('共用工作区选择器', () => {
  it('草稿混选保留首选与成员顺序，单项移除后重加任意组只补缺项', async () => {
    const addWorkspaceToSession = vi.fn();
    useProjectStore.setState({ registeredRepos: repos, workspacePresets: groups, addWorkspaceToSession });
    const { toggleDraftRepoId } = useProjectStore.getState();
    const { onAddWorkspace } = selector(true)!;
    toggleDraftRepoId('outside');
    await onAddWorkspace(groups[1]);
    await onAddWorkspace(groups[0]);
    expect(useProjectStore.getState().draftRepoIds).toEqual(['outside', 'b', 'c', 'a']);
    toggleDraftRepoId('b');
    await onAddWorkspace(groups[0]);
    const ordered = orderedDraftRepos(useProjectStore.getState().draftRepoIds, repos);
    expect(ordered.map((repo) => repo.repoId)).toEqual(['outside', 'c', 'a', 'b']);
    expect(groups[0].repoIds).toEqual(['a', 'b']);
    expect(addWorkspaceToSession).not.toHaveBeenCalled();
  });

  it.each(['draft', 'session'])('%s：移除共享成员同步重算所有组，手选也能补齐', (mode) => {
    function counts(ids: string[]) {
      const mounts = mode === 'session' ? ids.map((id) => mount(id)) : null;
      const selection = projectSelection(repos, mounts ? [] : ids, mounts);
      return workspaceRows(groups, selection, '', false).map((row) => row.count);
    }
    expect(counts(['outside', 'a', 'b'])).toEqual([0, 1]);
    expect(counts(['a', 'outside', 'c'])).toEqual([1, 1]);
    expect(counts(['c', 'b', 'a', 'outside'])).toEqual([0, 0]);
  });

  it('500 个项目、50 组：按末组成员搜索仍合并完整清单，不拉取逐组详情', async () => {
    const library = Array.from({ length: 500 }, (_, i) => ({
      ...repos[0], repoId: `repo-${i}`, displayName: `项目 ${i}`, originRootPath: `/tmp/test/${i}`,
    }));
    const presets = Array.from({ length: 50 }, (_, i) => preset(
      `工作区 ${i}`, ...library.slice(i * 10, i * 10 + 10).map((repo) => repo.repoId),
    ));
    const reload = vi.fn();
    useProjectStore.setState({ registeredRepos: library, workspacePresets: presets,
      draftRepoIds: ['repo-0', 'repo-490'], loadWorkspacePresets: reload, loadRegisteredRepos: reload });
    const selection = projectSelection(library, useProjectStore.getState().draftRepoIds, null);
    const rows = workspaceRows(presets, selection, '项目 499', false);
    expect(rows).toHaveLength(1);
    expect(rows[0].count).toBe(9);
    await selector(true)!.onAddWorkspace(rows[0].preset);
    expect(useProjectStore.getState().draftRepoIds).toEqual(['repo-0', ...presets[49].repoIds]);
    expect(reload).not.toHaveBeenCalled();
  });

  it('成员或原路径检索跨过前五组，预览保留全组与原始版本', () => {
    const presets = [...Array.from({ length: 5 }, (_, i) => preset(`组${i}`, 'a')), groups[1]];
    const selected = projectSelection(repos, ['b'], null);
    expect(workspaceRows(presets, selected, '', false)).toHaveLength(5);
    expect(workspaceRows(presets, selected, '', true)).toHaveLength(6);
    for (const query of ['项目c', '/code/c', '联调']) {
      const rows = workspaceRows(presets, selected, query, false);
      expect(rows).toHaveLength(1);
      expect(rows[0].preset).toBe(groups[1]);
      expect(rows[0].members.map((item) => item.status)).toEqual(['已加入', '将新增']);
      expect(rows[0].hits.length).toBe(query === '联调' ? 0 : 1);
    }
  });

  it('同仓多挂载只算一次，旧路径可匹配，已移除与不可用成员不得整组加入', () => {
    const selected = projectSelection(repos, [], [
      mount('a'), { ...mount('a'), mountId: 'second' }, mount('c', 'detached'),
      { ...mount('b'), repoId: '', originRootPath: '/private/tmp/code/b' },
    ]);
    expect(selected.linked).toHaveLength(3);
    expect(workspaceRows(groups, selected, '', true).map((r) => r.count)).toEqual([0, 1]);
    const broken = projectSelection(repos, [], [mount('b', 'missing')]);
    expect(workspaceRows([...groups, preset('过期', 'gone')], broken, '', true).every((row) => row.repair)).toBe(true);
  });

  it('项目行、工作区操作和未选项目相互独立，空清单不留标题', () => {
    expect(markup([])).toContain('管理工作区');
    expect(markup([])).not.toContain('workspace-group');
    useProjectStore.setState({ workspacePresets: [...groups, preset('过期', 'gone')] });
    const html = markup(['a', 'b']);
    expect(html.indexOf('data-repo-id="a"')).toBeLessThan(html.indexOf('workspace-group'));
    expect(html.indexOf('workspace-group')).toBeLessThan(html.indexOf('data-repo-id="outside"'));
    expect(html).toContain('已全部加入');
    expect(html).toContain('加入 1 个');
    expect(html).toContain('去修复');
    useProjectStore.setState({ presetsUnsupported: true });
    expect(markup([])).not.toContain('管理工作区');
    expect(markup([])).toContain('repo-mount-option');
  });

  it('已有会话只发一次带精确版本的加入请求，不改手选或卸载，写入中拒绝重复提交', async () => {
    const addWorkspaceToSession = vi.fn();
    const detachMount = vi.fn();
    useProjectStore.setState({ addWorkspaceToSession, detachMount });
    const { onAddWorkspace } = selector(false)!;
    await onAddWorkspace(groups[0]);
    useProjectStore.setState({ addingWorkspace: true });
    await onAddWorkspace(groups[1]);
    expect(addWorkspaceToSession).toHaveBeenCalledTimes(1);
    expect(addWorkspaceToSession).toHaveBeenCalledWith({
      sessionId: 's1', expectedProjectId: 'p1', workspaceId: '桌面', expectedRevision: groups[0].revision,
    });
    expect(detachMount).not.toHaveBeenCalled();
  });

  it.each([true, false])('移出警告拦截发送并保留输入，委托欢迎页：%s', async (welcome) => {
    const createSession = vi.fn();
    const onSubmitDraft = vi.fn();
    const setDraftWithSync = vi.fn();
    useSessionStore.setState({ createSession });
    let submit!: ReturnType<typeof useComposerSubmit>;
    function Probe() {
      submit = useComposerSubmit({
        draftMarkup: '保留这条消息', setDraftWithSync, effectiveSessionId: null,
        effectiveWorkspaceRoot: '', effectiveHarnessKind: 'HARNESS_KIND_BAMBOO',
        isTurnRunning: false, capabilitySummary: evaluateHarnessCapabilities(null),
        closePopovers: vi.fn(), onSubmitDraft: welcome ? onSubmitDraft : undefined,
      });
      return null;
    }
    renderToStaticMarkup(<Probe />);
    useProjectStore.setState({ draftSelectionWarning: '项目 A 已移出，请检查本次选择' });
    expect(await submit.handleSubmit()).toBe('skipped');
    expect(onSubmitDraft).not.toHaveBeenCalled();
    expect(createSession).not.toHaveBeenCalled();
    expect(setDraftWithSync).not.toHaveBeenCalled();
  });

  it('已有会话不支持批量加入时，草稿仍可加入工作区', async () => {
    useProjectStore.setState({ addWorkspaceUnsupported: true, registeredRepos: repos, workspacePresets: groups });
    expect(selector(false)).toBeUndefined();
    await selector(true)!.onAddWorkspace(groups[0]);
    expect(useProjectStore.getState().draftRepoIds).toEqual(['a', 'b']);
  });

  it('旧会话、子会话或已知共享项目不提供批量入口', () => {
    expect(selector(false, { ...session, projectId: '' })).toBeUndefined();
    expect(selector(false, { ...session, parentSessionId: 'parent' })).toBeUndefined();
    useSessionStore.setState({ sessions: [{ ...session, sessionId: 'other' }] });
    expect(selector(false)).toBeUndefined();
    expect(selector(true)).toBeDefined();
  });
});

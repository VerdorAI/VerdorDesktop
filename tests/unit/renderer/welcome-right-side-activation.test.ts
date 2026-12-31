/**
 * `[Test]` Welcome 右侧栏激活求值引擎、冷启动门禁与主目录防 TCC 监听单测（`design/0102`）。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import type { PluginSurfaceActivationDto, RegisteredRepo__Output } from '@shared/types/index';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { buildDraftProjectMounts, useProjectStore } from '@/stores/project.store';
import {
  buildActivationContextFingerprint,
  evaluateBuiltInModuleActivation,
  evaluatePluginClientStaticActivation,
  getCurrentRightSideActivationContext,
  useRightSideActivationStore,
  type RightSideActivationContext,
} from '@/stores/right-side-activation';
import { useSessionStore } from '@/stores/session.store';
import { setRightSideWelcomeManagedProbe, useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

function makeContext(patch: Partial<RightSideActivationContext> = {}): RightSideActivationContext {
  return {
    surface: 'right_side',
    contextKind: 'welcome',
    nodeId: 'local-node',
    sessionId: null,
    isArchivedSession: false,
    hasWorkspace: false,
    repoIds: [],
    workspaceRoots: [],
    hasGitRepo: false,
    gitHostKinds: [],
    nodeHomeDir: '/Users/tester',
    ...patch,
  };
}

function makeGithubActivation(): PluginSurfaceActivationDto {
  const empty = {
    requiresWorkspace: false,
    requiresGitRepo: false,
    gitHostKinds: [] as string[],
    anyWorkspaceFiles: [] as string[],
    allWorkspaceFiles: [] as string[],
    requiredSettings: [] as string[],
    requiredSecrets: [] as string[],
  };
  return {
    ...empty,
    contexts: ['welcome', 'session'],
    allowArchivedSession: true,
    requiresWorkspace: true,
    anyOf: [
      { ...empty, requiresGitRepo: true, gitHostKinds: ['github'] },
      { ...empty, requiresGitRepo: true, requiredSettings: ['github_host'] },
      { ...empty, requiresWorkspace: true, requiredSettings: ['default_repo:{project_id}'] },
    ],
    dynamicCheck: false,
    inactiveHint: '选择关联 GitHub 的项目后可用',
    inactiveAction: 'select_project',
    requiresDaemonEvaluation: true,
  };
}

function makeRepo(
  repoId: string,
  originRootPath: string,
  isGitRepo: boolean,
  hostKind = '',
): RegisteredRepo__Output {
  return {
    repoId,
    displayName: repoId,
    originRootPath,
    description: '',
    tags: [],
    createdUnixMs: '0',
    updatedUnixMs: '0',
    revision: '1',
    gitMeta: {
      isGitRepo,
      hostKind,
      remoteOwner: hostKind ? 'verdor' : '',
      remoteRepo: hostKind ? repoId : '',
      remoteWebUrl: hostKind ? `https://${hostKind}.com/verdor/${repoId}` : '',
      currentBranch: isGitRepo ? 'main' : '',
    },
    iconDataUrl: '',
    iconSource: '',
    tagRefs: [],
  };
}

afterEach(() => {
  setRightSideWelcomeManagedProbe(null);
  useRightSideActivationStore.getState().reset();
  useWorkspaceStore.getState().reset();
  useProjectStore.getState().reset();
  useSessionStore.getState().reset();
  useUiStore.getState().reset();
  useConnectionStore.setState({ homeDirByNode: {}, focusedNodeId: null, activeNodeId: null });
  resetVerdorClientForTests();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('RightSide 内置 6 模块与开放插件静态激活求值（design/0102）', () => {
  it('内置 6 模块矩阵：Welcome 无项目 / 非 Git / Git 与 Session 无挂载 / 有挂载严格对齐', () => {
    const welcomeNoProject = makeContext({ contextKind: 'welcome', hasWorkspace: false });
    expect(evaluateBuiltInModuleActivation('terminal', welcomeNoProject).active).toBe(true);
    expect(evaluateBuiltInModuleActivation('files', welcomeNoProject).active).toBe(true);
    expect(evaluateBuiltInModuleActivation('browser', welcomeNoProject).active).toBe(true);
    expect(evaluateBuiltInModuleActivation('git', welcomeNoProject)).toMatchObject({
      active: false,
      reasonCode: 'workspace_required',
      inactiveAction: 'select_project',
    });
    expect(evaluateBuiltInModuleActivation('board', welcomeNoProject)).toMatchObject({
      active: false,
      reasonCode: 'session_required',
      inactiveAction: 'start_session',
    });
    expect(evaluateBuiltInModuleActivation('artifacts', welcomeNoProject)).toMatchObject({
      active: false,
      reasonCode: 'session_required',
      inactiveAction: 'start_session',
    });

    const welcomeNonGit = makeContext({
      contextKind: 'welcome',
      hasWorkspace: true,
      hasGitRepo: false,
      repoIds: ['plain-folder'],
    });
    expect(evaluateBuiltInModuleActivation('git', welcomeNonGit)).toMatchObject({
      active: false,
      reasonCode: 'git_repo_required',
      inactiveAction: 'select_project',
    });

    const welcomeGit = makeContext({
      contextKind: 'welcome',
      hasWorkspace: true,
      hasGitRepo: true,
      repoIds: ['git-repo'],
    });
    expect(evaluateBuiltInModuleActivation('git', welcomeGit).active).toBe(true);
    expect(evaluateBuiltInModuleActivation('board', welcomeGit).active).toBe(false);

    const sessionNoMounts = makeContext({
      contextKind: 'session',
      sessionId: 'sess-1',
      hasWorkspace: false,
    });
    expect(evaluateBuiltInModuleActivation('board', sessionNoMounts).active).toBe(true);
    expect(evaluateBuiltInModuleActivation('artifacts', sessionNoMounts).active).toBe(true);
    expect(evaluateBuiltInModuleActivation('git', sessionNoMounts).active).toBe(false);
  });

  it('未声明 activation 的插件默认仅在会话态激活，且 allowArchivedSession=false 阻止归档会话', () => {
    const resWelcome = evaluatePluginClientStaticActivation(undefined, makeContext({ contextKind: 'welcome' }));
    expect(resWelcome.needsDaemonEvaluation).toBe(false);
    expect(resWelcome.decision).toMatchObject({
      active: false,
      reasonCode: 'session_required',
      inactiveAction: 'start_session',
    });

    const resSession = evaluatePluginClientStaticActivation(
      undefined,
      makeContext({ contextKind: 'session', sessionId: 'sess-1' }),
    );
    expect(resSession.needsDaemonEvaluation).toBe(false);
    expect(resSession.decision.active).toBe(true);

    const strictArch: PluginSurfaceActivationDto = {
      ...makeGithubActivation(),
      requiresWorkspace: false,
      anyOf: [],
      allowArchivedSession: false,
      requiresDaemonEvaluation: false,
    };
    const resArchived = evaluatePluginClientStaticActivation(
      strictArch,
      makeContext({ contextKind: 'session', sessionId: 'sess-arch', isArchivedSession: true }),
    );
    expect(resArchived.needsDaemonEvaluation).toBe(false);
    expect(resArchived.decision).toMatchObject({
      active: false,
      reasonCode: 'archived_session_readonly',
    });
  });

  it('verdor-github 1 层 anyOf 规则：无项目 0ms 失活、GitHub 0ms 激活、非 GitHub 转 Daemon 查 GHE/手动绑定', () => {
    const ghRule = makeGithubActivation();

    const welcomeEmpty = evaluatePluginClientStaticActivation(ghRule, makeContext({ contextKind: 'welcome' }));
    expect(welcomeEmpty.needsDaemonEvaluation).toBe(false);
    expect(welcomeEmpty.decision).toMatchObject({
      active: false,
      reasonCode: 'workspace_required',
      inactiveAction: 'select_project',
    });

    const welcomeGithub = evaluatePluginClientStaticActivation(
      ghRule,
      makeContext({
        contextKind: 'welcome',
        hasWorkspace: true,
        hasGitRepo: true,
        repoIds: ['r-gh'],
        gitHostKinds: ['github'],
      }),
    );
    expect(welcomeGithub.needsDaemonEvaluation).toBe(false);
    expect(welcomeGithub.decision.active).toBe(true);

    const welcomeGitlab = evaluatePluginClientStaticActivation(
      ghRule,
      makeContext({
        contextKind: 'welcome',
        hasWorkspace: true,
        hasGitRepo: true,
        repoIds: ['r-gl'],
        gitHostKinds: ['gitlab'],
      }),
    );
    expect(welcomeGitlab.needsDaemonEvaluation).toBe(true);
    expect(welcomeGitlab.decision).toMatchObject({
      active: false,
      reasonCode: 'git_host_mismatch',
      evaluating: true,
    });

    const pureGithubRule: PluginSurfaceActivationDto = {
      ...ghRule,
      anyOf: [ghRule.anyOf[0]!],
      requiresDaemonEvaluation: false,
    };
    const pureGitlab = evaluatePluginClientStaticActivation(
      pureGithubRule,
      makeContext({
        contextKind: 'welcome',
        hasWorkspace: true,
        hasGitRepo: true,
        repoIds: ['r-gl'],
        gitHostKinds: ['gitlab'],
      }),
    );
    expect(pureGitlab.needsDaemonEvaluation).toBe(false);
    expect(pureGitlab.decision).toMatchObject({
      active: false,
      reasonCode: 'git_host_mismatch',
      inactiveAction: 'select_project',
    });
  });

  it('Welcome 派生上下文严禁把 nodeHomeDir 当作 hasWorkspace，且草稿项目合成 draft:<repoId> 挂载', () => {
    useUiStore.setState({ rightSideContextKind: 'welcome' });
    useConnectionStore.getState().rememberNodeHomeDir('local-node', '/Users/tester');
    useConnectionStore.setState({ focusedNodeId: 'local-node', activeNodeId: 'local-node' });
    const repo = makeRepo('repo-gh', '/work/verdor', true, 'github');
    useProjectStore.setState({ registeredRepos: [repo], draftRepoIds: [] });

    const ctxNoProject = getCurrentRightSideActivationContext();
    expect(ctxNoProject.contextKind).toBe('welcome');
    expect(ctxNoProject.hasWorkspace).toBe(false);
    expect(ctxNoProject.nodeHomeDir).toBe('/Users/tester');

    useProjectStore.setState({ draftRepoIds: ['repo-gh'] });
    const ctxWithProject = getCurrentRightSideActivationContext();
    expect(ctxWithProject.hasWorkspace).toBe(true);
    expect(ctxWithProject.hasGitRepo).toBe(true);
    expect(ctxWithProject.gitHostKinds).toEqual(['github']);

    const mounts = buildDraftProjectMounts(['repo-gh'], [repo]);
    expect(mounts).toHaveLength(1);
    expect(mounts[0]).toMatchObject({
      mountId: 'draft:repo-gh',
      repoId: 'repo-gh',
      originRootPath: '/work/verdor',
    });
  });
});

describe('Daemon 批量激活评估防抖、UNIMPLEMENTED 静默降级、冷启动与 Home 防 TCC 监听', () => {
  it('120ms 防抖合并批量 RPC，invalidatePlugin 清除缓存，UNIMPLEMENTED 按节点静默降级', async () => {
    vi.useFakeTimers();
    const evaluatePluginActivations = vi.fn().mockResolvedValue({
      results: [
        {
          pluginId: 'demo-dyn',
          active: true,
          reasonCode: '',
          reasonMessage: '',
          inactiveAction: '',
          cacheTtlMs: 30_000,
          degraded: false,
        },
      ],
    });
    setVerdorClientForTests({ evaluatePluginActivations } as unknown as VerdorClient);

    const ctx = makeContext({ nodeId: 'node-eval', hasWorkspace: true, repoIds: ['r1'] });
    const store = useRightSideActivationStore.getState();
    store.scheduleDaemonEvaluation(ctx, ['demo-dyn'], 'zh-CN');
    store.scheduleDaemonEvaluation(ctx, ['demo-dyn'], 'zh-CN');
    await vi.advanceTimersByTimeAsync(150);

    expect(evaluatePluginActivations).toHaveBeenCalledTimes(1);
    const fp = buildActivationContextFingerprint(ctx, 'zh-CN');
    expect(useRightSideActivationStore.getState().cacheByKey[`${fp}::demo-dyn`]?.result.active).toBe(true);

    store.invalidatePlugin('demo-dyn');
    expect(useRightSideActivationStore.getState().cacheByKey[`${fp}::demo-dyn`]).toBeUndefined();

    evaluatePluginActivations.mockRejectedValueOnce(new Error('12 UNIMPLEMENTED: unknown method'));
    store.scheduleDaemonEvaluation(ctx, ['demo-dyn'], 'zh-CN');
    await vi.advanceTimersByTimeAsync(150);
    expect(useRightSideActivationStore.getState().unsupportedByNode['node-eval']).toBe(true);

    store.scheduleDaemonEvaluation(ctx, ['demo-dyn'], 'zh-CN');
    await vi.advanceTimersByTimeAsync(150);
    expect(evaluatePluginActivations).toHaveBeenCalledTimes(2);
  });

  it('冷启动无活跃会话禁止恢复 rightOpen=true，Welcome 态写操作不持久化到 desktop-store', async () => {
    const getPreferences = vi.fn().mockResolvedValue({
      rightOpen: true,
      inspectorOpen: true,
      rightBaseWidth: 480,
    });
    const updatePreferences = vi.fn().mockResolvedValue({});
    setVerdorClientForTests({ getPreferences, updatePreferences } as unknown as VerdorClient);

    await useUiStore.getState().hydrateFromPreferences();
    expect(useUiStore.getState().rightOpen).toBe(false);

    setRightSideWelcomeManagedProbe(() => true);
    useUiStore.getState().setRightOpen(true);
    expect(useUiStore.getState().rightOpen).toBe(true);
    expect(updatePreferences).not.toHaveBeenCalled();
  });

  it('Home 目录监听严禁自动预监听顶层子目录、关闭 includeGitDir 并钳制显式展开目录 <= 16', async () => {
    vi.useFakeTimers();
    const watchWorkspaceDirs = vi.fn().mockResolvedValue({ workspaceRoot: '/Users/tester' });
    setVerdorClientForTests({ watchWorkspaceDirs } as unknown as VerdorClient);

    useConnectionStore.getState().rememberNodeHomeDir('default', '/Users/tester');
    useConnectionStore.setState({ focusedNodeId: 'default', activeNodeId: 'default' });
    const dirEntry = (name: string) => ({
      path: name,
      name,
      isDir: true,
      sizeBytes: '0',
      modTimeUnixMs: '0',
      isIgnored: false,
      gitStatus: '',
    });
    useWorkspaceStore.setState({
      directoryCache: { '/Users/tester::': [dirEntry('Documents'), dirEntry('Desktop')] },
      expandedDirs: { '/Users/tester': Array.from({ length: 20 }, (_, i) => `dir-${i}`) },
    });

    useWorkspaceStore.getState().ensureWorkspaceWatch('/Users/tester', { force: true });
    await vi.advanceTimersByTimeAsync(200);

    expect(watchWorkspaceDirs).toHaveBeenCalledTimes(1);
    const req = watchWorkspaceDirs.mock.calls[0]![0] as {
      relativeDirs: string[];
      includeGitDir: boolean;
    };
    expect(req.includeGitDir).toBe(false);
    expect(req.relativeDirs).not.toContain('Documents');
    expect(req.relativeDirs).not.toContain('Desktop');
    expect(req.relativeDirs).toHaveLength(17);
  });
});

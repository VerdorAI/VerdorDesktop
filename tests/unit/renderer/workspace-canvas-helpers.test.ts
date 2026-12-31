import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  GetGitStatusResponse__Output,
  GitFileChange__Output,
  ProjectMount__Output,
  ProjectSummary__Output,
  RegisteredRepo__Output,
  SessionSummary__Output,
  WorkspacePreset__Output,
  WorktreeInfo__Output,
} from '@shared/types/index';
import { isRightSideRouteVisible } from '@/app/layout/WorkbenchShell';
import { validateProjectsSearch } from '@/app/routes';
import {
  aggregateWorkspaceStats,
  buildDefaultChatScopeRepoIds,
  deriveWorkspaceActivityState,
  groupWorkspaces,
  resolveWorkspaceMeta,
  resolveWorkspaceSessions,
} from '@/features/projects';
import * as runtime from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import {
  buildWorkdirSelectionKey,
  useWorkspaceCanvasStore,
  WORKSPACE_CANVAS_MAX_CONCURRENCY,
  type RepoGitSnapshot,
  type RepoWorktreesSnapshot,
} from '@/stores/workspace-canvas.store';

function makeWorkspace(overrides: Partial<WorkspacePreset__Output> = {}): WorkspacePreset__Output {
  return {
    workspaceId: 'ws-1',
    name: '核心联调',
    description: '',
    pinned: false,
    repoIds: ['repo-a', 'repo-b'],
    revision: '1',
    createdUnixMs: '1000',
    updatedUnixMs: '2000',
    ...overrides,
  };
}

function makeRepo(overrides: Partial<RegisteredRepo__Output> = {}): RegisteredRepo__Output {
  return {
    repoId: 'repo-a',
    displayName: 'VerdorDesktop',
    originRootPath: '/work/verdor-desktop',
    description: '桌面前端',
    tags: [],
    createdUnixMs: '1000',
    updatedUnixMs: '2000',
    revision: '1',
    ...overrides,
  };
}

function makeMount(overrides: Partial<ProjectMount__Output> = {}): ProjectMount__Output {
  return {
    mountId: 'm-1',
    repoId: 'repo-a',
    mountAlias: 'desktop',
    originRootPath: '/work/verdor-desktop',
    activeTargetPath: '/work/verdor-desktop',
    activeWorktreeBranch: 'main',
    status: 'active',
    isWorktree: false,
    sortOrder: 0,
    mountKind: 'repo_link',
    remoteUrl: '',
    cloneRef: '',
    cloneDepth: 0,
    parentMountId: '',
    autoAttachNewWorktrees: false,
    ...overrides,
  };
}

function makeSession(overrides: Partial<SessionSummary__Output> = {}): SessionSummary__Output {
  return {
    sessionId: 'sess-1',
    title: '排查路由',
    workspaceRoot: '',
    effectiveCwd: '',
    worktreePath: '',
    worktreeBranch: '',
    harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
    harnessCapabilities: null,
    externalSessionId: '',
    instructionMeta: null,
    latestSeq: '10',
    activeTurnId: '',
    turnStatus: 'TURN_STATUS_COMPLETED',
    createdUnixMs: '1000',
    updatedUnixMs: '2000',
    modelProvider: '',
    modelId: '',
    undoCount: 0,
    projectId: '',
    projectHash: '',
    mountedRepos: [],
    parentSessionId: '',
    subsessionDepth: 0,
    subsessionState: '',
    spawnPurpose: '',
    configOptions: [],
    tags: [],
    lastReadSeq: '10',
    pendingContextDeltaCount: 0,
    pinned: false,
    forkedFromSessionId: '',
    redoCount: 0,
    archivedUnixMs: '0',
    hasArchiveSnapshot: false,
    archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED',
    providerId: '',
    controlMode: 'SESSION_CONTROL_MODE_UNSPECIFIED',
    spawnedBySessionId: '',
    controlUpdatedUnixMs: '0',
    activeSegmentId: '0',
    segmentCount: 0,
    pendingContinuationId: '',
    continuationState: 'CONTINUATION_PHASE_UNSPECIFIED',
    accountId: '',
    accountLabel: '',
    workspaceId: '',
    waitingForDecision: false,
    foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
    editDiff: null,
    ...overrides,
  };
}

function makeChange(overrides: Partial<GitFileChange__Output> = {}): GitFileChange__Output {
  return {
    path: 'src/index.ts',
    status: '.M',
    staged: false,
    oldPath: '',
    additions: 12,
    deletions: 4,
    hasStats: true,
    isBinary: false,
    stagedAdditions: 0,
    stagedDeletions: 0,
    hasStagedStats: false,
    stagedIsBinary: false,
    ...overrides,
  };
}

describe('workspaceCanvasHelpers', () => {
  it('resolveWorkspaceMeta 优先服务端字段并支持旧 Daemon 本地元数据回退', () => {
    const legacyPreset = makeWorkspace({ description: '', pinned: false });
    expect(
      resolveWorkspaceMeta(legacyPreset, { description: '  本地备注  ', pinned: true }),
    ).toEqual({
      description: '本地备注',
      pinned: true,
    });

    const serverPreset = makeWorkspace({ description: '服务端说明', pinned: true });
    expect(
      resolveWorkspaceMeta(serverPreset, { description: '旧本地说明', pinned: false }),
    ).toEqual({
      description: '服务端说明',
      pinned: true,
    });

    expect(resolveWorkspaceMeta(legacyPreset, undefined)).toEqual({
      description: '',
      pinned: false,
    });
  });

  it('groupWorkspaces 支持三段分组、多字段搜索及本地置顶兜底', () => {
    const repoA = makeRepo({ repoId: 'repo-a', displayName: 'VerdorDesktop' });
    const repoB = makeRepo({ repoId: 'repo-b', displayName: 'VerdorDaemon' });
    const reposById = { [repoA.repoId]: repoA, [repoB.repoId]: repoB };

    const wsPinned = makeWorkspace({
      workspaceId: 'ws-pinned',
      name: '核心发版',
      pinned: true,
      repoIds: ['repo-a'],
    });
    const wsActive = makeWorkspace({
      workspaceId: 'ws-active',
      name: '服务端联调',
      description: 'gRPC 协议升级',
      pinned: false,
      repoIds: ['repo-b'],
    });
    const wsDraft = makeWorkspace({
      workspaceId: 'ws-draft',
      name: '方案草案',
      description: '',
      pinned: false,
      repoIds: [],
    });
    const wsLocalPinnedDraft = makeWorkspace({
      workspaceId: 'ws-local-pin',
      name: '待整理草稿',
      description: '',
      pinned: false,
      repoIds: [],
    });

    const grouped = groupWorkspaces(
      [wsPinned, wsActive, wsDraft, wsLocalPinnedDraft],
      '',
      reposById,
      { 'ws-local-pin': { pinned: true, description: '旧节点本地置顶' } },
    );

    expect(grouped.pinned.map((w) => w.workspaceId)).toEqual(['ws-pinned', 'ws-local-pin']);
    expect(grouped.active.map((w) => w.workspaceId)).toEqual(['ws-active']);
    expect(grouped.drafts.map((w) => w.workspaceId)).toEqual(['ws-draft']);

    // 按项目名搜索
    const byRepo = groupWorkspaces([wsPinned, wsActive, wsDraft], 'verdordaemon', reposById);
    expect(byRepo.active.map((w) => w.workspaceId)).toEqual(['ws-active']);
    expect(byRepo.pinned).toEqual([]);
    expect(byRepo.drafts).toEqual([]);

    // 按备注（含本地兜底备注）搜索
    const byDesc = groupWorkspaces(
      [wsPinned, wsActive, wsDraft, wsLocalPinnedDraft],
      '本地置顶',
      reposById,
      { 'ws-local-pin': { pinned: true, description: '旧节点本地置顶' } },
    );
    expect(byDesc.pinned.map((w) => w.workspaceId)).toEqual(['ws-local-pin']);
    expect(byDesc.active).toEqual([]);
    expect(byDesc.drafts).toEqual([]);
  });

  it('resolveWorkspaceSessions 遵循虚拟工作区共享本质、支持草稿显式归属与单项目聚焦', () => {
    const wsA = makeWorkspace({ workspaceId: 'ws-a', repoIds: ['repo-a', 'repo-b'] });
    const wsB = makeWorkspace({ workspaceId: 'ws-b', repoIds: ['repo-b', 'repo-c'] });
    const wsDraft = makeWorkspace({ workspaceId: 'ws-draft', repoIds: [] });

    const projShared: ProjectSummary__Output = {
      projectId: 'proj-shared',
      projectHash: 'h1',
      displayName: 'shared',
      layoutMode: 'single',
      projectionDir: '/p/h1',
      mounts: [makeMount({ repoId: 'repo-b', status: 'active' })],
      createdUnixMs: '100',
      updatedUnixMs: '200',
      archivedUnixMs: '0',
    };
    const projDetached: ProjectSummary__Output = {
      projectId: 'proj-detached',
      projectHash: 'h2',
      displayName: 'detached',
      layoutMode: 'empty',
      projectionDir: '/p/h2',
      mounts: [makeMount({ repoId: 'repo-a', status: 'detached' })],
      createdUnixMs: '100',
      updatedUnixMs: '200',
      archivedUnixMs: '0',
    };
    const projectsById = {
      [projShared.projectId]: projShared,
      [projDetached.projectId]: projDetached,
    };

    const sharedSession = makeSession({
      sessionId: 's-shared',
      projectId: 'proj-shared',
      updatedUnixMs: '5000',
    });
    const repoASession = makeSession({
      sessionId: 's-repo-a',
      mountedRepos: [makeMount({ repoId: 'repo-a', status: 'active' })],
      workspaceId: 'ws-a', // 同时命中 repoId 交集与 workspaceId，验证去重
      updatedUnixMs: '8000',
    });
    const draftSession = makeSession({
      sessionId: 's-draft-only',
      workspaceId: 'ws-draft',
      updatedUnixMs: '7000',
    });
    const explicitWsASession = makeSession({
      sessionId: 's-explicit-a',
      workspaceId: 'ws-a',
      updatedUnixMs: '6000',
    });
    const archivedSession = makeSession({
      sessionId: 's-archived',
      mountedRepos: [makeMount({ repoId: 'repo-a' })],
      archivedUnixMs: '9999',
      updatedUnixMs: '9000',
    });
    const subSession = makeSession({
      sessionId: 's-sub',
      mountedRepos: [makeMount({ repoId: 'repo-a' })],
      parentSessionId: 's-repo-a',
      subsessionDepth: 1,
      updatedUnixMs: '9500',
    });
    const detachedOnlySession = makeSession({
      sessionId: 's-detached',
      projectId: 'proj-detached',
      updatedUnixMs: '9100',
    });

    const allSessions = [
      sharedSession,
      repoASession,
      draftSession,
      explicitWsASession,
      archivedSession,
      subSession,
      detachedOnlySession,
    ];

    // 多个共享 repo-b 的工作区都自然包含 s-shared，且按 updatedUnixMs 降序、无重复、排除归档/子会话/detached
    expect(resolveWorkspaceSessions(wsA, allSessions, projectsById).map((s) => s.sessionId)).toEqual([
      's-repo-a',
      's-explicit-a',
      's-shared',
    ]);
    expect(resolveWorkspaceSessions(wsB, allSessions, projectsById).map((s) => s.sessionId)).toEqual([
      's-shared',
    ]);

    // 空草稿工作区按显式 workspaceId 归属
    expect(
      resolveWorkspaceSessions(wsDraft, allSessions, projectsById).map((s) => s.sessionId),
    ).toEqual(['s-draft-only']);

    // 单项目聚焦态仅保留挂载包含该 repoId 的对话
    expect(
      resolveWorkspaceSessions(wsA, allSessions, projectsById, 'repo-b').map((s) => s.sessionId),
    ).toEqual(['s-shared']);
    expect(
      resolveWorkspaceSessions(wsA, allSessions, projectsById, 'repo-a').map((s) => s.sessionId),
    ).toEqual(['s-repo-a']);
  });

  it('deriveWorkspaceActivityState 按 attention > running > unread > idle 优先级推导', () => {
    const idleSess = makeSession({ sessionId: 's-idle', latestSeq: '5', lastReadSeq: '5' });
    const unreadSess = makeSession({ sessionId: 's-unread', latestSeq: '8', lastReadSeq: '5' });
    const runningSess = makeSession({
      sessionId: 's-running',
      turnStatus: 'TURN_STATUS_RUNNING',
      latestSeq: '8',
      lastReadSeq: '8',
    });
    const failedSess = makeSession({
      sessionId: 's-failed',
      turnStatus: 'TURN_STATUS_FAILED',
      latestSeq: '8',
      lastReadSeq: '8',
    });

    expect(deriveWorkspaceActivityState([idleSess], {}, {})).toBe('idle');
    expect(deriveWorkspaceActivityState([idleSess, unreadSess], {}, {})).toBe('unread');
    // 本地已读位点追平后回归 idle
    expect(deriveWorkspaceActivityState([idleSess, unreadSess], {}, { 's-unread': 8 })).toBe('idle');
    // running 优先于 unread
    expect(deriveWorkspaceActivityState([unreadSess, runningSess], {}, {})).toBe('running');
    // 待审批优先于 running
    expect(
      deriveWorkspaceActivityState([runningSess, idleSess], { 's-idle': 1 }, {}),
    ).toBe('attention');
    // 失败态优先于 running
    expect(deriveWorkspaceActivityState([runningSess, failedSess], {}, {})).toBe('attention');
  });

  it('aggregateWorkspaceStats 准确聚合多仓改动、增删行数、工作目录与选中目录切换', () => {
    const repoA = makeRepo({
      repoId: 'repo-a',
      displayName: 'Desktop',
      originRootPath: '/work/desktop',
    });
    const repoB = makeRepo({
      repoId: 'repo-b',
      displayName: 'Daemon',
      originRootPath: '/work/daemon',
    });

    const changeA1 = makeChange({
      path: 'src/a.ts',
      additions: 10,
      deletions: 3,
      hasStats: true,
      stagedAdditions: 5,
      stagedDeletions: 2,
      hasStagedStats: true,
    });
    const changeB1 = makeChange({
      path: 'cmd/main.go',
      additions: 20,
      deletions: 7,
      hasStats: false,
      stagedAdditions: 0,
      stagedDeletions: 0,
      hasStagedStats: false,
    });

    const statusOf = (changes: GitFileChange__Output[]): GetGitStatusResponse__Output => ({
      isGitRepo: true,
      branch: 'main',
      headCommit: 'abc',
      dirty: changes.length > 0,
      ahead: 0,
      behind: 0,
      changes,
      unpushedCommits: [],
    });

    const repoGitByPath: Record<string, RepoGitSnapshot> = {
      '/work/desktop-wt-feat': {
        status: statusOf([changeA1]),
        loading: false,
        error: null,
        fetchedAt: 1000,
      },
      '/work/daemon': {
        status: statusOf([changeB1]),
        loading: false,
        error: null,
        fetchedAt: 1000,
      },
    };

    const wt = (path: string, isMain: boolean): WorktreeInfo__Output => ({
      path,
      branch: isMain ? 'main' : 'feat',
      headCommit: 'abc',
      isMain,
      isDetached: false,
      dirty: false,
    });

    const repoWorktreesByPath: Record<string, RepoWorktreesSnapshot> = {
      '/work/desktop': {
        items: [wt('/work/desktop', true), wt('/work/desktop-wt-feat', false)],
        loading: false,
        error: null,
        fetchedAt: 1000,
      },
      // repo-b 尚未拉到 worktrees 列表时默认主仓计 1 个工作目录
    };

    const stats = aggregateWorkspaceStats(
      [repoA, repoB],
      repoGitByPath,
      repoWorktreesByPath,
      { 'ws-1::repo-a': '/work/desktop-wt-feat' },
      'ws-1',
    );

    expect(stats.totalChanged).toBe(2);
    expect(stats.totalPlus).toBe(35);
    expect(stats.totalMinus).toBe(12);
    expect(stats.totalWorkdirs).toBe(3);
    expect(stats.diffItems).toEqual([
      {
        repoId: 'repo-a',
        repoName: 'Desktop',
        workdirPath: '/work/desktop-wt-feat',
        change: changeA1,
      },
      {
        repoId: 'repo-b',
        repoName: 'Daemon',
        workdirPath: '/work/daemon',
        change: changeB1,
      },
    ]);
  });

  it('buildDefaultChatScopeRepoIds 区分单项目聚焦与总览全选并过滤失效项目', () => {
    const ws = makeWorkspace({ repoIds: ['repo-a', 'repo-missing', 'repo-b', 'repo-a'] });
    const registered = ['repo-a', 'repo-b', 'repo-c'];

    expect(buildDefaultChatScopeRepoIds(ws, registered)).toEqual(['repo-a', 'repo-b']);
    expect(buildDefaultChatScopeRepoIds(ws, registered, 'all')).toEqual(['repo-a', 'repo-b']);
    expect(buildDefaultChatScopeRepoIds(ws, registered, 'repo-b')).toEqual(['repo-b']);
    expect(buildDefaultChatScopeRepoIds(ws, registered, 'repo-missing')).toEqual([]);
  });

  it('validateProjectsSearch 严格清洗非法字段与超长参数，且右侧栏在 /projects 不可见', () => {
    expect(
      validateProjectsSearch({
        ws: ' ws-1 ',
        repo: 'repo-a',
        tab: 'changes',
        mode: 'chat',
        session: 'sess-9',
        evil: 'drop',
      }),
    ).toEqual({
      ws: 'ws-1',
      repo: 'repo-a',
      tab: 'changes',
      mode: 'chat',
      session: 'sess-9',
    });

    expect(
      validateProjectsSearch({
        ws: 'x'.repeat(200),
        repo: '   ',
        tab: 'invalid',
        mode: 'invalid',
        session: 123,
      }),
    ).toEqual({});

    expect(isRightSideRouteVisible('/nodes/demo/projects', false)).toBe(false);
    expect(isRightSideRouteVisible('/nodes/demo/sessions/s1', false)).toBe(true);
  });
});

describe('useWorkspaceCanvasStore', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    useConnectionStore.setState(useConnectionStore.getInitialState(), true);
    useWorkspaceCanvasStore.getState().reset();
    useWorkspaceCanvasStore.setState({ localMetaByNode: {} });
  });

  it('refreshRepoPaths 遵循并发上限 4、15s 软缓存与节点切换代次防串写', async () => {
    useConnectionStore.setState({ activeNodeId: 'node-a' });

    let inFlight = 0;
    let peakConcurrency = 0;
    const resolvers: Array<() => void> = [];

    const getGitStatus = vi.fn((root: string) => {
      inFlight += 1;
      peakConcurrency = Math.max(peakConcurrency, inFlight);
      return new Promise<GetGitStatusResponse__Output>((resolve) => {
        resolvers.push(() => {
          inFlight -= 1;
          resolve({
            isGitRepo: true,
            branch: `branch:${root}`,
            headCommit: 'abc',
            dirty: false,
            ahead: 0,
            behind: 0,
            changes: [],
            unpushedCommits: [],
          });
        });
      });
    });
    const listWorktrees = vi.fn(async (root: string): Promise<WorktreeInfo__Output[]> => [
      { path: root, branch: 'main', headCommit: 'abc', isMain: true, isDetached: false, dirty: false },
    ]);

    vi.spyOn(runtime, 'getVerdorClient').mockReturnValue({
      getGitStatus,
      listWorktrees,
    } as unknown as ReturnType<typeof runtime.getVerdorClient>);

    const paths = ['/r/1', '/r/2', '/r/3', '/r/4', '/r/5', '/r/6'];
    const pending = useWorkspaceCanvasStore.getState().refreshRepoPaths(paths);

    // 确认初始在途并发严格不超过上限 4
    await Promise.resolve();
    expect(peakConcurrency).toBeLessThanOrEqual(WORKSPACE_CANVAS_MAX_CONCURRENCY);
    expect(getGitStatus).toHaveBeenCalledTimes(WORKSPACE_CANVAS_MAX_CONCURRENCY);

    // 放行全部请求
    while (resolvers.length > 0 || getGitStatus.mock.calls.length < paths.length) {
      const next = resolvers.shift();
      if (next) {
        next();
        await Promise.resolve();
        await Promise.resolve();
      } else {
        await Promise.resolve();
      }
    }
    await pending;

    expect(peakConcurrency).toBe(WORKSPACE_CANVAS_MAX_CONCURRENCY);
    expect(getGitStatus).toHaveBeenCalledTimes(paths.length);
    expect(useWorkspaceCanvasStore.getState().repoGitByPath['/r/1']?.status?.branch).toBe(
      'branch:/r/1',
    );

    // 15s TTL 内非 force 刷新直接命中缓存，不重复请求
    await useWorkspaceCanvasStore.getState().refreshRepoPaths(['/r/1']);
    expect(getGitStatus).toHaveBeenCalledTimes(paths.length);

    // 发起新的 force 请求并在返回前切换节点，验证过期回包被严格丢弃
    const staleRefresh = useWorkspaceCanvasStore
      .getState()
      .refreshRepoPaths(['/r/1'], { force: true });
    await Promise.resolve();
    useConnectionStore.setState({ activeNodeId: 'node-b' });
    resolvers.shift()?.();
    await staleRefresh;

    expect(useWorkspaceCanvasStore.getState().repoGitByPath['/r/1']).toBeUndefined();
  });

  it('setSelectedWorkdir、setLocalWorkspaceMeta 与 clearLocalWorkspaceMeta 正常工作', () => {
    useConnectionStore.setState({ activeNodeId: 'node-a' });
    const getGitStatus = vi.fn(async () => ({
      isGitRepo: true,
      branch: 'feat',
      headCommit: 'def',
      dirty: false,
      ahead: 0,
      behind: 0,
      changes: [],
      unpushedCommits: [],
    }));
    const listWorktrees = vi.fn(async () => []);
    vi.spyOn(runtime, 'getVerdorClient').mockReturnValue({
      getGitStatus,
      listWorktrees,
    } as unknown as ReturnType<typeof runtime.getVerdorClient>);

    useWorkspaceCanvasStore.getState().setSelectedWorkdir('ws-1', 'repo-a', '/work/wt-feat');
    expect(
      useWorkspaceCanvasStore.getState().selectedWorkdirByKey[
        buildWorkdirSelectionKey('ws-1', 'repo-a')
      ],
    ).toBe('/work/wt-feat');
    expect(getGitStatus).toHaveBeenCalledWith('/work/wt-feat');

    useWorkspaceCanvasStore
      .getState()
      .setLocalWorkspaceMeta('node-a', 'ws-1', { description: '备注 A', pinned: true });
    expect(useWorkspaceCanvasStore.getState().localMetaByNode['node-a']?.['ws-1']).toEqual({
      description: '备注 A',
      pinned: true,
    });

    useWorkspaceCanvasStore.getState().clearLocalWorkspaceMeta('node-a', 'ws-1');
    expect(useWorkspaceCanvasStore.getState().localMetaByNode['node-a']).toBeUndefined();
  });
});

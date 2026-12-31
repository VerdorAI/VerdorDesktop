import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DesktopProjectBridge, VerdorClient } from '@shared/contracts/desktop-api';
import type {
  ProjectMount__Output,
  ProjectSummary__Output,
  RegisteredRepo__Output,
  SessionSummary__Output,
} from '@shared/types/index';
import { setVerdorClientForTests } from '@/platform/runtime';
import { createWebAdapter } from '@/platform/web-adapter';
import { useConnectionStore } from '@/stores/connection.store';
import {
  formatProjectPathDisplay,
  isProjectServiceUnimplemented,
  resolveActiveMountForSession,
  resolveSessionFocusWorkspaceRoot,
  useProjectStore,
} from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

function makeRepo(overrides: Partial<RegisteredRepo__Output> & { repoId: string }): RegisteredRepo__Output {
  return {
    revision: overrides.revision ?? '1',
    repoId: overrides.repoId,
    displayName: overrides.displayName ?? overrides.repoId,
    originRootPath: overrides.originRootPath ?? `/work/${overrides.repoId}`,
    description: overrides.description ?? '',
    tags: overrides.tags ?? [],
    createdUnixMs: overrides.createdUnixMs ?? '1000',
    updatedUnixMs: overrides.updatedUnixMs ?? '1000',
  };
}

function makeMount(overrides: Partial<ProjectMount__Output> & { mountId: string }): ProjectMount__Output {
  return {
    mountId: overrides.mountId,
    repoId: overrides.repoId ?? `repo-${overrides.mountId}`,
    mountAlias: overrides.mountAlias ?? overrides.mountId,
    originRootPath: overrides.originRootPath ?? `/work/${overrides.mountId}`,
    activeTargetPath: overrides.activeTargetPath ?? overrides.originRootPath ?? `/work/${overrides.mountId}`,
    activeWorktreeBranch: overrides.activeWorktreeBranch ?? '',
    status: overrides.status ?? 'active',
    isWorktree: overrides.isWorktree ?? false,
    sortOrder: overrides.sortOrder ?? 0,
    mountKind: overrides.mountKind ?? 'repo_link',
    remoteUrl: overrides.remoteUrl ?? '',
    cloneRef: overrides.cloneRef ?? '',
    cloneDepth: overrides.cloneDepth ?? 0,
    parentMountId: overrides.parentMountId ?? '',
    autoAttachNewWorktrees: overrides.autoAttachNewWorktrees ?? false,
  };
}

function makeProject(
  overrides: Partial<ProjectSummary__Output> & { projectId: string },
): ProjectSummary__Output {
  const mounts = overrides.mounts ?? [];
  return {
    projectId: overrides.projectId,
    projectHash: overrides.projectHash ?? 'a1b2c3d4e5f60708',
    displayName: overrides.displayName ?? '虚拟项目',
    layoutMode:
      overrides.layoutMode ?? (mounts.length === 0 ? 'empty' : mounts.length === 1 ? 'single' : 'multi'),
    projectionDir: overrides.projectionDir ?? `/Users/demo/.verdor/daemon/p/${overrides.projectHash ?? 'a1b2c3d4e5f60708'}`,
    archivedUnixMs: overrides.archivedUnixMs ?? '0',
    mounts,
    createdUnixMs: overrides.createdUnixMs ?? '1000',
    updatedUnixMs: overrides.updatedUnixMs ?? '1000',
  };
}

function makeSession(
  overrides: Partial<SessionSummary__Output> & { sessionId: string },
): SessionSummary__Output {
  return {
    sessionId: overrides.sessionId,
    title: overrides.title ?? '虚拟项目会话',
    workspaceRoot: overrides.workspaceRoot ?? '',
    effectiveCwd: overrides.effectiveCwd ?? '/Users/demo/.verdor/daemon/p/a1b2c3d4e5f60708',
    worktreePath: overrides.worktreePath ?? '',
    worktreeBranch: overrides.worktreeBranch ?? '',
    harnessKind: overrides.harnessKind ?? 'HARNESS_KIND_BAMBOO',
    harnessCapabilities: overrides.harnessCapabilities ?? null,
    externalSessionId: overrides.externalSessionId ?? '',
    instructionMeta: overrides.instructionMeta ?? null,
    latestSeq: overrides.latestSeq ?? '1',
    activeTurnId: overrides.activeTurnId ?? '',
    turnStatus: overrides.turnStatus ?? 'TURN_STATUS_COMPLETED',
    createdUnixMs: overrides.createdUnixMs ?? '1000',
    updatedUnixMs: overrides.updatedUnixMs ?? '1000',
    modelProvider: overrides.modelProvider ?? '',
    modelId: overrides.modelId ?? '',
    undoCount: overrides.undoCount ?? 0,
    redoCount: 0,
    projectId: overrides.projectId ?? 'proj-1',
    projectHash: overrides.projectHash ?? 'a1b2c3d4e5f60708',
    mountedRepos: overrides.mountedRepos ?? [],
    parentSessionId: overrides.parentSessionId ?? '',
    subsessionDepth: overrides.subsessionDepth ?? 0,
    subsessionState: overrides.subsessionState ?? '',
    spawnPurpose: overrides.spawnPurpose ?? '',
    configOptions: overrides.configOptions ?? [],
    tags: overrides.tags ?? [],
    lastReadSeq: overrides.lastReadSeq ?? '0',
    pendingContextDeltaCount: overrides.pendingContextDeltaCount ?? 0,
    pinned: overrides.pinned ?? false,
    archivedUnixMs: overrides.archivedUnixMs ?? '0',
    hasArchiveSnapshot: overrides.hasArchiveSnapshot ?? false,
    archiveWorktreeState: overrides.archiveWorktreeState ?? 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED',
    forkedFromSessionId: overrides.forkedFromSessionId ?? '',
    providerId: overrides.providerId ?? '',
    controlMode: overrides.controlMode ?? 'SESSION_CONTROL_MODE_UNSPECIFIED',
    spawnedBySessionId: overrides.spawnedBySessionId ?? '',
    controlUpdatedUnixMs: overrides.controlUpdatedUnixMs ?? '0',
    activeSegmentId: overrides.activeSegmentId ?? '0',
    segmentCount: overrides.segmentCount ?? 0,
    pendingContinuationId: overrides.pendingContinuationId ?? '',
    continuationState: overrides.continuationState ?? 'CONTINUATION_PHASE_UNSPECIFIED',
    accountId: overrides.accountId ?? 'default',
    accountLabel: overrides.accountLabel ?? '',
    workspaceId: overrides.workspaceId ?? '',
    waitingForDecision: overrides.waitingForDecision ?? false,
    foregroundPhase: overrides.foregroundPhase ?? 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
    editDiff: null,
  };
}

function installClient(project: Partial<DesktopProjectBridge>, extra: Partial<VerdorClient> = {}) {
  const client = {
    listSessions: vi.fn(async () => []),
    getGitStatus: vi.fn(async () => ({
      isGitRepo: true,
      branch: 'main',
      headCommit: 'abc123',
      dirty: false,
      ahead: 0,
      behind: 0,
      changes: [],
    })),
    listWorktrees: vi.fn(async () => []),
    ...extra,
    project: project as DesktopProjectBridge,
  } as unknown as VerdorClient;
  setVerdorClientForTests(client);
  return client;
}

afterEach(() => {
  useProjectStore.getState().reset();
  useSessionStore.getState().reset();
  useWorkspaceStore.getState().reset();
  useConnectionStore.setState({ activeNodeId: 'local-default' });
  setVerdorClientForTests(null);
  vi.restoreAllMocks();
});

describe('project.store: 项目库 CRUD、拓扑同步、多挂载切换与降级', () => {
  it('完成已登记项目库的加载、新增、更新重定位与移出，并清理关联筛选/草稿态', async () => {
    const repo1 = makeRepo({
      repoId: 'r1',
      displayName: 'VerdorDaemon',
      originRootPath: '/work/VerdorDaemon',
      tags: ['go'],
    });
    const repo2 = makeRepo({
      repoId: 'r2',
      displayName: 'VerdorDesktop',
      originRootPath: '/work/VerdorDesktop',
      tags: ['ts', 'electron'],
    });
    const repo2Moved = { ...repo2, originRootPath: '/work/moved/VerdorDesktop', displayName: 'DesktopUI' };

    installClient({
      listRegisteredRepos: vi.fn(async () => [repo1]),
      registerRepo: vi.fn(async () => repo2),
      updateRegisteredRepo: vi.fn(async () => repo2Moved),
      unregisterRepo: vi.fn(async () => true),
    });

    const loaded = await useProjectStore.getState().loadRegisteredRepos();
    expect(loaded).toEqual([repo1]);

    const created = await useProjectStore.getState().registerRepo({
      originRootPath: repo2.originRootPath,
      displayName: repo2.displayName,
      tags: ['ts', 'electron'],
    });
    expect(created.repoId).toBe('r2');
    expect(useProjectStore.getState().registeredRepos.map((r) => r.repoId)).toEqual(['r2', 'r1']);

    useProjectStore.getState().setSelectedFilterRepoId('r2');
    useProjectStore.getState().setDraftRepoIds(['r2', 'r1']);

    const updated = await useProjectStore.getState().updateRegisteredRepo({
      repoId: 'r2',
      displayName: 'DesktopUI',
      originRootPath: '/work/moved/VerdorDesktop',
      updateTags: true,
      tags: ['ui'],
    });
    expect(updated.originRootPath).toBe('/work/moved/VerdorDesktop');

    const removed = await useProjectStore.getState().unregisterRepo('r2');
    expect(removed).toBe(true);
    expect(useProjectStore.getState().registeredRepos.map((r) => r.repoId)).toEqual(['r1']);
    expect(useProjectStore.getState().selectedFilterRepoId).toBeNull();
    expect(useProjectStore.getState().draftRepoIds).toEqual(['r1']);
  });

  it('在多挂载会话中切换活跃挂载，并立即同步聚焦工作区路径与 Git 状态', async () => {
    const mountA = makeMount({
      mountId: 'm-a',
      mountAlias: 'VerdorDaemon',
      originRootPath: '/work/VerdorDaemon',
      activeTargetPath: '/work/VerdorDaemon-wt-feat',
      activeWorktreeBranch: 'feat/project',
      isWorktree: true,
    });
    const mountB = makeMount({
      mountId: 'm-b',
      mountAlias: 'VerdorDesktop',
      originRootPath: '/work/VerdorDesktop',
      activeTargetPath: '/work/VerdorDesktop',
    });
    const project = makeProject({ projectId: 'proj-1', mounts: [mountA, mountB] });
    const session = makeSession({ sessionId: 'sess-1', projectId: 'proj-1', mountedRepos: [mountA, mountB] });

    const client = installClient({
      getProject: vi.fn(async () => project),
    });

    useSessionStore.setState((prev) => ({
      activeSessionId: session.sessionId,
      sessions: [session],
      view: { ...prev.view, session },
    }));

    await useProjectStore.getState().loadProject('proj-1');
    expect(useWorkspaceStore.getState().workspaceRoot).toBe('/work/VerdorDaemon-wt-feat');

    useProjectStore.getState().setActiveMountForSession('sess-1', 'm-b');
    expect(useProjectStore.getState().activeMountIdBySession['sess-1']).toBe('m-b');
    expect(useWorkspaceStore.getState().workspaceRoot).toBe('/work/VerdorDesktop');
    expect(client.getGitStatus).toHaveBeenCalledWith('/work/VerdorDesktop');

    // 验证 0 挂载虚拟项目聚焦根为空串
    const emptySession = makeSession({ sessionId: 'sess-empty', projectId: 'proj-empty', mountedRepos: [] });
    expect(
      resolveSessionFocusWorkspaceRoot(emptySession, {}, {}),
    ).toBe('');
    expect(
      resolveActiveMountForSession(session, { 'proj-1': project }, { 'sess-1': 'm-b' })?.mountAlias,
    ).toBe('VerdorDesktop');
  });

  it('消费 project_topology_changed 通知后刷新项目、会话列表并同步热切后的 Worktree 根路径', async () => {
    const beforeMount = makeMount({
      mountId: 'm-1',
      mountAlias: 'VerdorDaemon',
      originRootPath: '/work/VerdorDaemon',
      activeTargetPath: '/work/VerdorDaemon',
    });
    const afterMount = makeMount({
      mountId: 'm-1',
      mountAlias: 'VerdorDaemon',
      originRootPath: '/work/VerdorDaemon',
      activeTargetPath: '/work/VerdorDaemon-wt-hot',
      activeWorktreeBranch: 'feat/hot-switch',
      isWorktree: true,
    });
    const beforeProject = makeProject({ projectId: 'proj-1', mounts: [beforeMount] });
    const afterProject = makeProject({ projectId: 'proj-1', mounts: [afterMount] });
    const session = makeSession({ sessionId: 'sess-1', projectId: 'proj-1', mountedRepos: [beforeMount] });

    const getProject = vi.fn(async () => afterProject);
    const listSessions = vi.fn(async () => [{ ...session, mountedRepos: [afterMount] }]);
    installClient({ getProject }, { listSessions });

    useProjectStore.setState({ projectsById: { 'proj-1': beforeProject } });
    useSessionStore.setState((prev) => ({
      activeSessionId: session.sessionId,
      sessions: [session],
      view: { ...prev.view, session },
    }));

    await useProjectStore.getState().applyTopologyNotice({
      projectId: 'proj-1',
      action: 'switch_worktree',
      mountId: 'm-1',
      mountAlias: 'VerdorDaemon',
      activeTargetPath: '/work/VerdorDaemon-wt-hot',
      activeWorktreeBranch: 'feat/hot-switch',
      layoutMode: 'single', isWorktree: false,
      mountKind: 'repo_link', remoteUrl: '',
    });

    expect(getProject).toHaveBeenCalledWith('proj-1');
    expect(listSessions).toHaveBeenCalled();
    expect(useProjectStore.getState().projectsById['proj-1'].mounts[0].activeWorktreeBranch).toBe(
      'feat/hot-switch',
    );
    expect(useWorkspaceStore.getState().workspaceRoot).toBe('/work/VerdorDaemon-wt-hot');
  });

  it('命中旧版 Daemon UNIMPLEMENTED 时记录节点级降级标记并安全返回空数组', async () => {
    useConnectionStore.setState({ activeNodeId: 'legacy-node' });
    installClient({
      listRegisteredRepos: vi.fn().mockRejectedValue(
        new Error('[gRPC UNIMPLEMENTED] unknown service verdor.core.v1.ProjectService'),
      ),
    });

    expect(isProjectServiceUnimplemented(new Error('Connect RPC failed (HTTP 501)'))).toBe(true);
    const repos = await useProjectStore.getState().loadRegisteredRepos();
    expect(repos).toEqual([]);
    expect(useProjectStore.getState().isNodeUnsupported('legacy-node')).toBe(true);
  });

  it('遵守 0 挂载 / 1 挂载 / 多挂载克制路径展示规则且绝不泄露 p/<hash> 投影路径', () => {
    const mountA = makeMount({
      mountId: 'm-a',
      mountAlias: 'VerdorDaemon',
      originRootPath: '/work/VerdorDaemon',
      activeTargetPath: '/work/VerdorDaemon',
    });
    const mountB = makeMount({
      mountId: 'm-b',
      mountAlias: 'VerdorDesktop',
      originRootPath: '/work/VerdorDesktop',
      activeTargetPath: '/work/VerdorDesktop',
    });

    const singleProject = makeProject({ projectId: 'p-single', mounts: [mountA] });
    const multiProject = makeProject({ projectId: 'p-multi', mounts: [mountA, mountB] });
    const singleSession = makeSession({ sessionId: 's-1', projectId: 'p-single', mountedRepos: [mountA] });
    const multiSession = makeSession({ sessionId: 's-2', projectId: 'p-multi', mountedRepos: [mountA, mountB] });

    // 1 挂载：剥离物理前缀与投影前缀，直接显示相对路径
    const singleFormatted = formatProjectPathDisplay(
      '/Users/demo/.verdor/daemon/p/a1b2c3d4e5f60708/VerdorDaemon/internal/project/manager.go',
      singleSession,
      { 'p-single': singleProject },
    );
    expect(singleFormatted.displayPath).toBe('internal/project/manager.go');
    expect(singleFormatted.fullPath).toBe('/work/VerdorDaemon/internal/project/manager.go');
    expect(singleFormatted.fullPath).not.toContain('/p/a1b2c3d4e5f60708');

    // 多挂载：标签与相对路径分离。
    const multiFormatted = formatProjectPathDisplay(
      '/work/VerdorDesktop/src/renderer/stores/project.store.ts',
      multiSession,
      { 'p-multi': multiProject },
    );
    expect(multiFormatted.mountAlias).toBe('VerdorDesktop');
    expect(multiFormatted.displayPath).toBe('src/renderer/stores/project.store.ts');
    expect(singleFormatted.mountAlias).toBeUndefined();
    const nested = makeMount({
      ...mountB,
      originRootPath: '/work/VerdorDaemon/sub',
      activeTargetPath: '/work/branch',
    });
    for (const mounts of [[mountA, nested], [nested, mountA]]) {
      const format = (path: string) => formatProjectPathDisplay(path, multiSession, {
        'p-multi': { ...multiProject, mounts },
      });
      for (const root of ['/work/VerdorDaemon/sub', '/work/branch', 'VerdorDesktop',
        '/Users/demo/.verdor/daemon/p/abcde/VerdorDesktop']) {
        expect(format(`${root}/[doc].md`)).toMatchObject({
          mountAlias: 'VerdorDesktop', displayPath: '[doc].md',
          fullPath: `${root === '/work/VerdorDaemon/sub' ? root : '/work/branch'}/[doc].md`,
        });
      }
      for (const other of ['[doc].md', 'src/unknown.ts', '/external/test.ts']) {
        expect(format(other).mountAlias).toBeUndefined();
      }
    }
    expect(multiFormatted.fullPath).toBe('/work/VerdorDesktop/src/renderer/stores/project.store.ts');
  });

  it.each([
    ['1', 1], // 仍为登记版本，提示可手写
    ['3', 0], // 已经手写再清空，静默丢弃旧任务
  ] as const)('描述未生成时对照登记版本，当前版本 %s', async (revision, count) => {
    const repo = makeRepo({ repoId: 'r1' });
    const pushToast = vi.spyOn(useUiStore.getState(), 'pushToast').mockReturnValue('toast-id');
    installClient({
      registerRepo: async () => ({ ...repo, descriptionPending: true }),
      listRegisteredRepos: async () => [{ ...repo, revision }],
    });
    const store = useProjectStore.getState();
    await store.registerRepo({ originRootPath: '/work/r1', generateDescription: true });
    await store.loadRegisteredRepos();
    store.handleNotice({
      payload: 'repoDescription', repoDescription: { repoId: 'r1', updated: false },
      noticeId: '1', timestampUnixMs: '2',
    });
    await vi.waitFor(() => expect(useProjectStore.getState().loadingRepos).toBe(false));
    expect(pushToast).toHaveBeenCalledTimes(count);
    expect(useProjectStore.getState().registeredRepos).toEqual([{ ...repo, revision }]);
  });

  it('描述完成通知只刷新项目库，不重复登记或写回旧描述', async () => {
    const repo = makeRepo({ repoId: 'r1' });
    const completed = { ...repo, revision: '2', description: '生成的简介' };
    const registerRepo = vi.fn(async () => ({ ...repo, descriptionPending: true }));
    const listRegisteredRepos = vi.fn(async () => [completed]);
    const updateRegisteredRepo = vi.fn();
    installClient({ registerRepo, listRegisteredRepos, updateRegisteredRepo });
    const store = useProjectStore.getState();
    expect(await store.registerRepo({ originRootPath: '/work/r1', generateDescription: true }))
      .toMatchObject({ descriptionPending: true });
    expect(useProjectStore.getState().registeredRepos).toEqual([repo]);
    store.handleNotice({
      payload: 'repoDescription', repoDescription: { repoId: 'r1', updated: true },
      noticeId: '1', timestampUnixMs: '2',
    });
    await vi.waitFor(() => expect(useProjectStore.getState().registeredRepos).toEqual([completed]));
    expect(registerRepo).toHaveBeenCalledTimes(1);
    expect(updateRegisteredRepo).not.toHaveBeenCalled();
  });

  it('纯静态 WebConnectAdapter 转发 ProjectService RPC 并归一化 snake_case project_topology_changed 通知帧', async () => {
    const requests: Record<string, unknown>[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/verdor.core.v1.NodeService/Handshake')) {
        return new Response(JSON.stringify({ daemonId: 'd-1', version: '1.0.0' }), { status: 200 });
      }
      if (url.endsWith('/verdor.core.v1.NodeService/ListHarnesses')) {
        return new Response(JSON.stringify({ harnesses: [] }), { status: 200 });
      }
      if (url.endsWith('/verdor.core.v1.ProjectService/ListRegisteredRepos')) {
        return new Response(
          JSON.stringify({
            repos: [makeRepo({ repoId: 'web-r1', displayName: 'WebRepo' })],
          }),
          { status: 200 },
        );
      }
      if (url.includes('/verdor.core.v1.ProjectService/')) {
        const body = JSON.parse(String(init?.body));
        requests.push(body);
        if (url.endsWith('/SuggestRepoName')) {
          return Response.json({ suggestedName: '新候选', revision: '9007199254740993' });
        }
        return Response.json({
          repo: makeRepo({ repoId: 'web-r1', displayName: body.displayName }),
          descriptionPending: Boolean(body.generateDescription),
        });
      }
      return new Response('{}', { status: 200 });
    });

    const adapter = createWebAdapter({ fetchImpl: mockFetch as unknown as typeof fetch });
    await adapter.connect({
      mode: 'remote',
      remote: {
        transport: 'connect_https',
        baseUrl: 'https://daemon.example.test',
        bearerToken: 'secret-token',
      },
    });

    const repos = await adapter.project.listRegisteredRepos('');
    expect(repos).toHaveLength(1);
    expect(repos[0].displayName).toBe('WebRepo');

    const repoId = 'web-r1';
    const { suggestedName, revision } = await adapter.project.suggestRepoName(repoId);
    expect(suggestedName).toBe('新候选');
    expect(requests).toEqual([{ repoId }]);
    const change = { repoId, expectedRevision: revision, displayName: '确认后的名称' };
    await adapter.project.applyRepoName(change);
    await adapter.project.applyRepoName({ ...change, proposalId: 'chat-proposal' });
    await adapter.project.updateRegisteredRepo({ ...change, description: '手写' });
    expect(requests.slice(1)).toEqual([
      change, { ...change, proposalId: 'chat-proposal' }, { ...change, description: '手写' },
    ]);
    expect(requests[1].expectedRevision).toBe('9007199254740993');
    const originRootPath = '/work/web-r1';
    await adapter.project.registerRepo({ originRootPath });
    await adapter.project.registerRepo({ originRootPath, description: '手写', generateDescription: true });
    const pending = await adapter.project.registerRepo({ originRootPath, generateDescription: true });
    expect(pending.descriptionPending).toBe(true);
    expect(requests.slice(4)).toEqual([
      { originRootPath }, { originRootPath, description: '手写' }, { originRootPath, generateDescription: true },
    ]);

    const received: unknown[] = [];
    const unsub = adapter.onNotice((frame) => received.push(frame));
    adapter.ingestNoticeFrame({
      notice_id: '42',
      timestamp_unix_ms: '1700000000000',
      project_topology_changed: {
        project_id: 'proj-web',
        action: 'attach',
        mount_id: 'm-9',
        mount_alias: 'WebRepo',
        active_target_path: '/srv/WebRepo',
        active_worktree_branch: 'main',
        layout_mode: 'single',
      },
    });
    adapter.ingestNoticeFrame({ repo_description: { repo_id: repoId, updated: true } });
    adapter.ingestNoticeFrame({ repoDescription: { repoId } });
    unsub();
    adapter.dispose();

    expect(received).toHaveLength(3);
    expect(received[1]).toMatchObject({ payload: 'repoDescription', repoDescription: { repoId, updated: true } });
    expect(received[2]).toMatchObject({ payload: 'repoDescription', repoDescription: { repoId, updated: false } });
    expect(received[0]).toMatchObject({
      noticeId: '42',
      payload: 'projectTopologyChanged',
      projectTopologyChanged: {
        projectId: 'proj-web',
        action: 'attach',
        mountId: 'm-9',
        mountAlias: 'WebRepo',
        activeTargetPath: '/srv/WebRepo',
        activeWorktreeBranch: 'main',
        layoutMode: 'single', isWorktree: false,
      },
    });
  });
});

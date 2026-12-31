import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Node 环境下无 DOM 订阅，代理 zustand.create 令 SSR 期间直接读取最新 store.getState()
vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (innerInitializer: unknown) => createLive(innerInitializer as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return selector ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return {
    ...actual,
    create: createLive,
  };
});

import type {
  ProjectSummary__Output,
  SessionSummary__Output,
} from '@shared/types/index';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import { ProjectContextCard } from '@/features/right-side/board/ProjectContextCard';
import { resolveBoardSessionProjectTitle } from '@/features/right-side/board/useBoardRepositories';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { renameSessionTitle } from '@/stores/session-title';
import { useUiStore } from '@/stores/ui.store';

function makeSession(
  overrides: Partial<SessionSummary__Output> & { sessionId: string },
): SessionSummary__Output {
  return {
    sessionId: overrides.sessionId,
    title: overrides.title ?? '拉取一下全部的最新代码',
    workspaceRoot: overrides.workspaceRoot ?? '/work/VerdorDesktop',
    effectiveCwd: overrides.effectiveCwd ?? '/Users/dev/.verdor/daemon/p/4c5e74834337869c',
    worktreePath: '',
    worktreeBranch: '',
    harnessKind: 'HARNESS_KIND_BAMBOO',
    harnessCapabilities: null,
    externalSessionId: '',
    instructionMeta: null,
    latestSeq: '5',
    activeTurnId: '',
    turnStatus: 'TURN_STATUS_COMPLETED',
    createdUnixMs: '1000',
    updatedUnixMs: '2000',
    modelProvider: 'anthropic',
    modelId: 'claude-sonnet-4-6',
    undoCount: 0,
    redoCount: 0,
    projectId: overrides.projectId ?? 'proj-1',
    projectHash: '4c5e74834337869c',
    mountedRepos: overrides.mountedRepos ?? [],
    parentSessionId: overrides.parentSessionId ?? '',
    subsessionDepth: overrides.subsessionDepth ?? 0,
    subsessionState: '',
    spawnPurpose: '',
    configOptions: [],
    tags: [],
    lastReadSeq: '5',
    pendingContextDeltaCount: 0,
    pinned: false,
    archivedUnixMs: '0',
    hasArchiveSnapshot: false,
    archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED',
    forkedFromSessionId: overrides.forkedFromSessionId ?? '',
    providerId: 'bamboo',
    controlMode: 'SESSION_CONTROL_MODE_UNSPECIFIED',
    spawnedBySessionId: '',
    controlUpdatedUnixMs: '0',
    activeSegmentId: '0',
    segmentCount: 0,
    pendingContinuationId: '',
    continuationState: 'CONTINUATION_PHASE_UNSPECIFIED',
    accountId: 'default',
    accountLabel: '',
    workspaceId: '',
    waitingForDecision: false,
    foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
    editDiff: null,
  };
}

function makeProject(
  overrides: Partial<ProjectSummary__Output> & { projectId: string },
): ProjectSummary__Output {
  return {
    projectId: overrides.projectId,
    projectHash: overrides.projectHash ?? '4c5e74834337869c',
    displayName: overrides.displayName ?? '拉取一下全部的最新代码',
    layoutMode: overrides.layoutMode ?? 'multi',
    projectionDir: '/Users/dev/.verdor/daemon/p/4c5e74834337869c',
    createdUnixMs: '1000',
    updatedUnixMs: '2000',
    archivedUnixMs: '0',
    mounts: overrides.mounts ?? [],
  };
}

const sampleBoardProject = {
  name: 'VerdorDesktop',
  nodeLabel: '本机',
  workspaceRoleLabel: '独立工作区',
  branch: 'master',
  effectiveCwd: '/Users/dev/.verdor/daemon/p/4c5e74834337869c',
  contextPercent: 18,
  harnessLabel: 'Bamboo',
  modelLabel: 'Sonnet 4.6',
  instructionFiles: [],
  tokensLabel: '',
  costLabel: '',
  pendingApprovalCount: 0,
};

describe('Session title, floating board, and virtual project displayName unified sync', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
    useProjectStore.getState().reset();
    useSessionStore.setState((prev) => ({
      ...prev,
      sessions: [],
      activeSessionId: null,
      subSessionsByParentId: {},
      view: {
        ...prev.view,
        session: null,
        pendingApprovals: [],
      },
    }));
  });

  afterEach(() => {
    resetVerdorClientForTests();
  });

  it('resolves board card title with priority: localAlias > non-placeholder session title > virtual project displayName > fallback', () => {
    const sess = makeSession({
      sessionId: 's-1',
      title: '拉取全部最新代码',
      projectId: 'proj-1',
    });

    expect(
      resolveBoardSessionProjectTitle({
        session: sess,
        projectDisplayName: '拉取一下全部的最新代码',
        localAlias: '我的自定义别名',
      }),
    ).toBe('我的自定义别名');

    expect(
      resolveBoardSessionProjectTitle({
        session: sess,
        projectDisplayName: '拉取一下全部的最新代码',
      }),
    ).toBe('拉取全部最新代码');

    // 默认占位标题回退至虚拟项目名（例如旧版单仓项目名）
    expect(
      resolveBoardSessionProjectTitle({
        session: { ...sess, title: '新对话' },
        projectDisplayName: 'VerdorDesktop',
      }),
    ).toBe('VerdorDesktop');

    // 无会话时回退至虚拟项目名或 undefined（交由 ProjectContextCard 渲染 project.name）
    expect(resolveBoardSessionProjectTitle({ session: null, projectDisplayName: '' })).toBeUndefined();
  });

  it('synchronizes session title, virtual project displayName, and ProjectContextCard on AI auto-rename and manual rename', async () => {
    const initialSession = makeSession({
      sessionId: 's-1',
      title: '拉取一下全部的最新代码',
      projectId: 'proj-1',
    });
    const initialProject = makeProject({
      projectId: 'proj-1',
      displayName: '拉取一下全部的最新代码',
    });

    const getProject = vi.fn(async () => ({
      ...initialProject,
      displayName: '服务端权威新名称',
    }));
    const listSessions = vi.fn(async () => [initialSession]);
    const updateSessionMetadata = vi.fn(async (req: { sessionId: string; title?: string }) => ({
      ...initialSession,
      title: req.title ?? initialSession.title,
    }));

    setVerdorClientForTests({
      listSessions,
      updateSessionMetadata,
      updatePreferences: vi.fn(async () => undefined),
      project: {
        getProject,
      },
    } as unknown as VerdorClient);

    useSessionStore.setState((prev) => ({
      ...prev,
      sessions: [initialSession],
      activeSessionId: 's-1',
      view: { ...prev.view, session: initialSession },
    }));
    useProjectStore.setState({
      projectsById: { 'proj-1': initialProject },
    });

    // 1. 收到 AI 自动改名通知（action='updated'）：同帧更新会话与独占虚拟项目，悬浮看板立即反映新标题
    const aiNotice = {
      noticeId: 'n-ai-title',
      timestampUnixMs: '3000',
      payload: 'sessionChanged' as const,
      sessionChanged: {
        sessionId: 's-1',
        action: 'updated',
        title: '拉取全部最新代码',
        turnStatus: 'TURN_STATUS_COMPLETED' as const,
        latestSeq: '6',
        spawnedBySessionId: '',
        previewSummary: '',
        errorSummary: '',
        waitingForDecision: false,
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED' as const,
        editDiff: null,
      },
    };
    useSessionStore.getState().handleNotice(aiNotice);
    useProjectStore.getState().handleNotice(aiNotice);

    expect(useSessionStore.getState().view.session?.title).toBe('拉取全部最新代码');
    expect(useProjectStore.getState().projectsById['proj-1']?.displayName).toBe('拉取全部最新代码');

    const htmlAfterAi = renderToStaticMarkup(
      React.createElement(ProjectContextCard, { project: sampleBoardProject }),
    );
    expect(htmlAfterAi).toContain('拉取全部最新代码');
    expect(htmlAfterAi).not.toContain('拉取一下全部的最新代码');

    // 2. 用户手工改名（renameSessionTitle）：即时更新会话与独占虚拟项目名，悬浮看板同步更新
    const renameRes = await renameSessionTitle({
      sessionId: 's-1',
      nextTitle: '重构看板与虚拟项目名称同步',
    });
    expect(renameRes.status).toBe('saved');
    expect(useSessionStore.getState().view.session?.title).toBe('重构看板与虚拟项目名称同步');
    expect(useProjectStore.getState().projectsById['proj-1']?.displayName).toBe(
      '重构看板与虚拟项目名称同步',
    );

    const htmlAfterManual = renderToStaticMarkup(
      React.createElement(ProjectContextCard, { project: sampleBoardProject }),
    );
    expect(htmlAfterManual).toContain('重构看板与虚拟项目名称同步');

    // 3. 收到 projectTopologyChanged(action='renamed')：仅精准调用 getProject 刷新权威名，不触发全量 listSessions
    listSessions.mockClear();
    getProject.mockClear();
    await useProjectStore.getState().applyTopologyNotice({
      projectId: 'proj-1',
      action: 'renamed',
      mountId: '',
      mountAlias: '',
      activeTargetPath: '',
      activeWorktreeBranch: '',
      layoutMode: 'multi',
      isWorktree: false,
      mountKind: '',
      remoteUrl: '',
    });
    expect(getProject).toHaveBeenCalledWith('proj-1');
    expect(listSessions).not.toHaveBeenCalled();
    expect(useProjectStore.getState().projectsById['proj-1']?.displayName).toBe('服务端权威新名称');
  });

  it('protects shared virtual project displayName when forked peer renames, while board still shows active session title', () => {
    const parentSess = makeSession({
      sessionId: 's-parent',
      title: '主线对话',
      projectId: 'proj-shared',
    });
    const forkSess = makeSession({
      sessionId: 's-fork',
      title: '主线对话（分支）',
      projectId: 'proj-shared',
      forkedFromSessionId: 's-parent',
    });
    const sharedProject = makeProject({
      projectId: 'proj-shared',
      displayName: '主线对话',
    });

    useSessionStore.setState((prev) => ({
      ...prev,
      sessions: [parentSess, forkSess],
      activeSessionId: 's-fork',
      view: { ...prev.view, session: forkSess },
    }));
    useProjectStore.setState({
      projectsById: { 'proj-shared': sharedProject },
    });

    const forkNotice = {
      noticeId: 'n-fork-rename',
      timestampUnixMs: '4000',
      payload: 'sessionChanged' as const,
      sessionChanged: {
        sessionId: 's-fork',
        action: 'metadata_updated',
        title: '分叉探索方案 B',
        turnStatus: 'TURN_STATUS_COMPLETED' as const,
        latestSeq: '7',
        spawnedBySessionId: '',
        previewSummary: '',
        errorSummary: '',
        waitingForDecision: false,
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED' as const,
        editDiff: null,
      },
    };
    useSessionStore.getState().handleNotice(forkNotice);
    useProjectStore.getState().handleNotice(forkNotice);

    // 共享虚拟项目原名不受单分支改名影响
    expect(useProjectStore.getState().projectsById['proj-shared']?.displayName).toBe('主线对话');
    // 当前打开分叉对话时，悬浮看板准确展示该分叉对话最新标题
    const html = renderToStaticMarkup(
      React.createElement(ProjectContextCard, { project: sampleBoardProject }),
    );
    expect(html).toContain('分叉探索方案 B');
  });
});

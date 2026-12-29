import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Node 环境下无 DOM 订阅触发重渲染，代理 zustand.create 令 SSR 期间直接读取最新 store.getState()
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

import type { VerdorClient } from '@shared/contracts/desktop-api';
import type {
  GetSessionSnapshotResponse__Output,
  PendingApproval__Output,
  ProjectSummary__Output,
  RegisteredRepo__Output,
  SessionSummary__Output,
} from '@shared/types/index';
import { TitleBar } from '@/app/layout/TitleBar';
import { createVerdorRouter } from '@/app/routes';
import { selectLiveOverviewSnapshot } from '@/entities/live-overview';
import {
  applySessionFrame,
  classifyActivityStep,
  createEmptySessionViewState,
  type SessionViewState,
} from '@/entities/timeline/index';
import { ApprovalItem } from '@/features/approval/ApprovalItem';
import { AgentsCard } from '@/features/right-side/board/AgentsCard';
import { ProjectTree, buildSidebarStatusSections } from '@/features/sidebar';
import { setVerdorClientForTests } from '@/platform/runtime';
import {
  createSessionViaConnect,
  getSessionSnapshotViaConnect,
  listSessionsViaConnect,
  normalizeConnectPendingApproval,
} from '@/platform/web/service-rpc';
import {
  normalizeNoticeFrame,
  normalizeSessionServerFrame,
} from '@/platform/web/streams';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

function makeSession(
  overrides: Partial<SessionSummary__Output> & { sessionId: string },
): SessionSummary__Output {
  return {
    sessionId: overrides.sessionId,
    title: overrides.title ?? '默认对话',
    workspaceRoot: overrides.workspaceRoot ?? '/repo/main',
    effectiveCwd: overrides.effectiveCwd ?? overrides.workspaceRoot ?? '/repo/main',
    worktreePath: overrides.worktreePath ?? '',
    worktreeBranch: overrides.worktreeBranch ?? '',
    harnessKind: overrides.harnessKind ?? 'HARNESS_KIND_CLAUDE_CODE',
    harnessCapabilities: overrides.harnessCapabilities ?? null,
    externalSessionId: overrides.externalSessionId ?? '',
    instructionMeta: overrides.instructionMeta ?? null,
    latestSeq: overrides.latestSeq ?? '1',
    activeTurnId: overrides.activeTurnId ?? '',
    turnStatus: overrides.turnStatus ?? 'TURN_STATUS_COMPLETED',
    createdUnixMs: overrides.createdUnixMs ?? '1000',
    updatedUnixMs: overrides.updatedUnixMs ?? '2000',
    modelProvider: overrides.modelProvider ?? 'anthropic',
    modelId: overrides.modelId ?? 'claude-sonnet-4',
    undoCount: overrides.undoCount ?? 0,
    redoCount: 0,
    projectId: overrides.projectId ?? '',
    projectHash: overrides.projectHash ?? '',
    mountedRepos: overrides.mountedRepos ?? [],
    parentSessionId: overrides.parentSessionId ?? '',
    subsessionDepth: overrides.subsessionDepth ?? (overrides.parentSessionId ? 1 : 0),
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

function makeSnapshot(
  session: SessionSummary__Output,
  pendingApprovals: PendingApproval__Output[] = [],
): GetSessionSnapshotResponse__Output {
  return {
    session,
    messages: [],
    recentEvents: [],
    pendingApprovals,
    latestSeq: session.latestSeq || '1',
    hasMoreMessages: false,
    oldestMessageSeq: '0',
    recap: null,
    recapStatus: null,
    externalSubagents: [],
    deliveryQueue: null,
    availableCommands: [],
    continuationMarkers: [],
    activeContinuation: null,
    approvalExecutions: [],
    runtimeState: null,
    composerDraft: null,
    rightSideState: null,
    plans: [],
    sessionTasks: [], latestContextWindow: null,
  };
}

async function createRouterAt(path: string) {
  const router = createVerdorRouter(undefined, {
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  await router.load();
  return router;
}

function findButtonBySlot(
  node: React.ReactNode,
  slot: string,
): React.ReactElement<Record<string, unknown>> | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findButtonBySlot(child, slot);
      if (found) return found;
    }
    return null;
  }
  const el = node as React.ReactElement<Record<string, unknown>>;
  if (el.props?.['data-slot'] === slot) {
    return el;
  }
  return findButtonBySlot(el.props?.children as React.ReactNode, slot);
}

function installMockClient(overrides: Partial<VerdorClient> = {}) {
  const client = {
    listSessions: vi.fn(async () => []),
    createSession: vi.fn(async (req) =>
      makeSession({
        sessionId: 'created-1',
        title: req.title || '新对话',
        parentSessionId: req.parentSessionId || '',
        spawnPurpose: req.spawnPurpose || '',
      }),
    ),
    getSessionSnapshot: vi.fn(async (sessionId: string) =>
      makeSnapshot(makeSession({ sessionId })),
    ),
    watchSession: vi.fn(async () => ({ watching: true })),
    unwatchSession: vi.fn(async () => {}),
    sendSessionCommand: vi.fn(async () => ({
      accepted: true,
      sessionId: 'sub-1',
      turnId: '',
      seq: '1',
    })),
    updatePreferences: vi.fn(async () => ({}) as never),
    ...overrides,
  } as unknown as VerdorClient;
  setVerdorClientForTests(client);
  return client;
}

afterEach(() => {
  vi.restoreAllMocks();
  setVerdorClientForTests(null);
  useSessionStore.getState().reset();
  useProjectStore.getState().reset();
  useUiStore.getState().reset();
  useConnectionStore.setState({ activeNodeId: 'local-node' });
});

describe('Plan 0009 Wave 2A: Connect-Web normalization & Notice decoding', () => {
  it('normalizes omitted repeated fields on PendingApproval, SessionSummary, and Snapshot without undefined crash', async () => {
    const bare = normalizeConnectPendingApproval({
      approvalId: 'appr-bare',
      sessionId: 'parent-1',
      toolName: 'request_project_mount',
    });
    expect(bare.syncProjectIds).toEqual([]);
    expect(bare.expandsParentScope).toBe(false);
    expect(bare.originSessionId).toBe('');

    const expanded = normalizeConnectPendingApproval({
      approvalId: 'appr-exp',
      sessionId: 'parent-1',
      origin_session_id: 'sub-alpha',
      sync_project_ids: ['proj-parent', 'proj-sub'],
      expands_parent_scope: true,
    } as never);
    expect(expanded.originSessionId).toBe('sub-alpha');
    expect(expanded.syncProjectIds).toEqual(['proj-parent', 'proj-sub']);
    expect(expanded.expandsParentScope).toBe(true);

    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const url = String(_url);
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : {};
      if (url.endsWith('/ListSessions')) {
        return new Response(
          JSON.stringify({
            sessions: [
              {
                sessionId: 'sub-1',
                title: '子调研',
                parentSessionId: 'parent-1',
                subsessionDepth: 1,
                subsessionState: 'running',
                spawnPurpose: '排查协议边界',
                // Proto3 JSON 省略空 mountedRepos
              },
            ],
            echoedBody: parsedBody,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/CreateSession')) {
        expect(parsedBody.parentSessionId).toBe('parent-1');
        expect(parsedBody.spawnPurpose).toBe('审计单测');
        return new Response(
          JSON.stringify({
            session: {
              sessionId: 'sub-created',
              parentSessionId: 'parent-1',
              subsessionDepth: 1,
              spawnPurpose: '审计单测',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/GetSessionSnapshot')) {
        return new Response(
          JSON.stringify({
            session: { sessionId: 'parent-1', title: '主会话' },
            // 省略 messages / recentEvents 与 pendingApprovals[0].syncProjectIds
            pendingApprovals: [
              {
                approvalId: 'appr-1',
                sessionId: 'parent-1',
                originSessionId: 'sub-1',
                expandsParentScope: true,
              },
            ],
            latestSeq: '12',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 200 });
    });

    const endpoint = {
      baseUrl: 'https://daemon.test',
      bearerToken: 'tok',
      fetchImpl: fetchMock as unknown as typeof fetch,
    };

    const listed = await listSessionsViaConnect(endpoint, {
      parentSessionId: 'parent-1',
      includeSubsessions: true,
    });
    expect(listed).toHaveLength(1);
    expect(listed[0].mountedRepos).toEqual([]);
    expect(listed[0].parentSessionId).toBe('parent-1');
    expect(listed[0].subsessionState).toBe('running');
    expect(listed[0].spawnPurpose).toBe('排查协议边界');

    const created = await createSessionViaConnect(endpoint, {
      harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
      parentSessionId: 'parent-1',
      spawnPurpose: '审计单测',
    });
    expect(created.sessionId).toBe('sub-created');
    expect(created.mountedRepos).toEqual([]);

    const snap = await getSessionSnapshotViaConnect(endpoint, 'parent-1');
    expect(snap.messages).toEqual([]);
    expect(snap.recentEvents).toEqual([]);
    expect(snap.pendingApprovals).toHaveLength(1);
    expect(snap.pendingApprovals[0].syncProjectIds).toEqual([]);
    expect(snap.pendingApprovals[0].expandsParentScope).toBe(true);
    expect(snap.pendingApprovals[0].originSessionId).toBe('sub-1');
  });

  it('decodes snake_case sub_session_changed and approval_pending notices & normalizes stream approvals', () => {
    const subNotice = normalizeNoticeFrame({
      notice_id: '42',
      timestamp_unix_ms: '1765000001000',
      sub_session_changed: {
        session_id: 'sub-9',
        parent_session_id: 'parent-1',
        action: 'scope_expanded',
        subsession_state: 'running',
        title: '越界调研子会话',
      },
    });
    expect(subNotice.payload).toBe('subSessionChanged');
    expect(subNotice.subSessionChanged).toEqual({
      sessionId: 'sub-9',
      parentSessionId: 'parent-1',
      action: 'scope_expanded',
      subsessionState: 'running',
      title: '越界调研子会话',
      controlMode: 'SESSION_CONTROL_MODE_UNSPECIFIED',
      harnessKind: 'HARNESS_KIND_UNSPECIFIED',
      modelId: '',
    });

    const approvalNotice = normalizeNoticeFrame({
      notice_id: '43',
      approval_pending: {
        session_id: 'sub-9',
        approval_id: 'appr-9',
        tool_call_id: 'tc-9',
        tool_name: 'request_project_mount',
        summary: '申请挂载 RepoC',
        origin_session_id: 'sub-9',
        parent_session_id: 'parent-1',
        expands_parent_scope: true,
      },
    });
    expect(approvalNotice.payload).toBe('approvalPending');
    expect(approvalNotice.approvalPending).toMatchObject({
      sessionId: 'sub-9',
      originSessionId: 'sub-9',
      parentSessionId: 'parent-1',
      expandsParentScope: true,
    });

    const normalizedFrame = normalizeSessionServerFrame({
      sessionId: 'parent-1',
      seq: '9',
      turnId: 't-1',
      timestampUnixMs: '1000',
      event: 'approvalRequested',
      approvalRequested: {
        approval: {
          approvalId: 'appr-stream',
          sessionId: 'parent-1',
          originSessionId: 'sub-9',
          expandsParentScope: true,
        } as PendingApproval__Output,
      },
    });
    expect(normalizedFrame.approvalRequested?.approval?.syncProjectIds).toEqual([]);
    expect(normalizedFrame.approvalRequested?.approval?.expandsParentScope).toBe(true);
  });
});

describe('Plan 0009 Wave 2A: SessionStore subsession lineage & parent-child approval aggregation', () => {
  it('filters subsessions out of refreshSessions, guards stale loadSubSessions, and aggregates parent approval notices', async () => {
    const parent = makeSession({ sessionId: 'parent-1', title: '主架构师', projectId: 'proj-p' });
    const subA = makeSession({
      sessionId: 'sub-a',
      parentSessionId: 'parent-1',
      subsessionDepth: 1,
      subsessionState: 'running',
      title: '协议核对',
      projectId: 'proj-sub-a',
    });
    const subB = makeSession({
      sessionId: 'sub-b',
      parentSessionId: 'parent-1',
      subsessionDepth: 1,
      subsessionState: 'waiting_approval',
      title: '越界挂载检查',
      projectId: 'proj-sub-b',
    });

    let resolveFirstSubLoad!: (val: SessionSummary__Output[]) => void;
    let subLoadCall = 0;
    const listSessions = vi.fn(async (arg?: unknown) => {
      if (arg && typeof arg === 'object' && (arg as { parentSessionId?: string }).parentSessionId) {
        subLoadCall += 1;
        if (subLoadCall === 1) {
          return new Promise<SessionSummary__Output[]>((resolve) => {
            resolveFirstSubLoad = resolve;
          });
        }
        return [subB];
      }
      // 模拟服务端意外混入子会话，验证前端防御性过滤
      return [parent, subA];
    });
    const getProject = vi.fn(async (projectId: string): Promise<ProjectSummary__Output> => ({
      projectId,
      projectHash: `hash-${projectId}`,
      displayName: projectId,
      layoutMode: 'multi',
      projectionDir: `/tmp/${projectId}`,
      archivedUnixMs: '0',
      mounts: [],
      createdUnixMs: '1000',
      updatedUnixMs: '2000',
    }));

    installMockClient({
      listSessions,
      project: {
        getProject,
        listRegisteredRepos: vi.fn(async () => []),
      } as never,
    });

    const topLevel = await useSessionStore.getState().refreshSessions();
    expect(listSessions).toHaveBeenCalledWith(
      expect.objectContaining({ includeSubsessions: true }),
    );
    expect(topLevel.map((s) => s.sessionId)).toEqual(['parent-1']);

    // 并发触发两次 loadSubSessions：第 1 次慢回包应被代次守卫丢弃，不覆盖第 2 次新结果
    const slowReq = useSessionStore.getState().loadSubSessions('parent-1');
    const fastReq = useSessionStore.getState().loadSubSessions('parent-1');
    await fastReq;
    resolveFirstSubLoad([subA]);
    await slowReq;
    expect(useSessionStore.getState().subSessionsByParentId['parent-1'].map((s) => s.sessionId)).toEqual([
      'sub-b',
    ]);

    // 消费 approvalPending（同 approvalId 双路由不重复计数），应自动标活父会话待审批
    useSessionStore.getState().handleNotice({
      noticeId: '10',
      timestampUnixMs: '1000',
      payload: 'approvalPending',
      approvalPending: {
        sessionId: 'sub-b',
        approvalId: 'appr-sync-1',
        toolCallId: 'tc-1',
        toolName: 'request_project_mount',
        summary: '越界挂载',
        originSessionId: 'sub-b',
        parentSessionId: 'parent-1',
        expandsParentScope: true,
        subagentId: '',
        subagentTitle: '',
        interactionKind: '',
        originHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
        originModelId: '',
        originTitle: '',
        decisionContext: '',
      },
    });
    useSessionStore.getState().handleNotice({
      noticeId: '11',
      timestampUnixMs: '1001',
      payload: 'approvalPending',
      approvalPending: {
        sessionId: 'parent-1',
        approvalId: 'appr-sync-1',
        toolCallId: 'tc-1',
        toolName: 'request_project_mount',
        summary: '越界挂载',
        originSessionId: 'sub-b',
        parentSessionId: 'parent-1',
        expandsParentScope: true,
        subagentId: '',
        subagentTitle: '',
        interactionKind: '',
        originHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
        originModelId: '',
        originTitle: '',
        decisionContext: '',
      },
    });
    expect(useSessionStore.getState().pendingApprovalBySession['parent-1']).toBe(1);
    expect(useSessionStore.getState().pendingApprovalBySession['sub-b']).toBe(1);

    // 消费 approvalResolved 后父子待审批计数同时归零
    useSessionStore.getState().handleNotice({
      noticeId: '12',
      timestampUnixMs: '1002',
      payload: 'approvalResolved',
      approvalResolved: {
        sessionId: 'parent-1',
        approvalId: 'appr-sync-1',
        decision: 'APPROVAL_DECISION_KIND_ALLOW',
        resolvedByClientId: 'desktop-1',
      },
    });
    expect(useSessionStore.getState().pendingApprovalBySession['parent-1']).toBe(0);
    expect(useSessionStore.getState().pendingApprovalBySession['sub-b']).toBe(0);

    // 消费 scope_expanded 通知时同步触发父子两个 projectId 的挂载刷新
    useProjectStore.getState().handleNotice({
      noticeId: '13',
      timestampUnixMs: '1003',
      payload: 'subSessionChanged',
      subSessionChanged: {
        sessionId: 'sub-b',
        parentSessionId: 'parent-1',
        action: 'scope_expanded',
        subsessionState: 'running',
        title: '越界挂载检查',
        controlMode: 'SESSION_CONTROL_MODE_AI_MANAGED',
        harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
        modelId: '',
      },
    });
    expect(getProject).toHaveBeenCalledWith('proj-p');
    expect(getProject).toHaveBeenCalledWith('proj-sub-b');

    // 消费 deleted 通知时从 subSessionsByParentId 移除
    useSessionStore.getState().handleNotice({
      noticeId: '14',
      timestampUnixMs: '1004',
      payload: 'subSessionChanged',
      subSessionChanged: {
        sessionId: 'sub-b',
        parentSessionId: 'parent-1',
        action: 'deleted',
        subsessionState: '',
        title: '越界挂载检查',
        controlMode: 'SESSION_CONTROL_MODE_UNSPECIFIED',
        harnessKind: 'HARNESS_KIND_UNSPECIFIED',
        modelId: '',
      },
    });
    expect(useSessionStore.getState().subSessionsByParentId['parent-1']).toEqual([]);
  });
});

describe('Plan 0009 Wave 2A: Quiet Sidebar, Parent-Child Approval Card, Live Board Agents & TitleBar', () => {
  it('keeps SubSessions out of Sidebar main list, shows active badge on parent, and elevates parent to 等待查阅 on subsession approval', async () => {
    const parent1 = makeSession({
      sessionId: 'parent-1',
      title: '主任务 A',
      updatedUnixMs: '5000',
    });
    const parent2 = makeSession({
      sessionId: 'parent-2',
      title: '主任务 B',
      updatedUnixMs: '4000',
    });
    const leakedSub = makeSession({
      sessionId: 'sub-leaked',
      parentSessionId: 'parent-1',
      subsessionDepth: 1,
      subsessionState: 'running',
      title: '绝不能平铺的子会话',
      updatedUnixMs: '9000',
    });
    const subRunning = makeSession({
      sessionId: 'sub-1',
      parentSessionId: 'parent-1',
      subsessionDepth: 1,
      subsessionState: 'running',
      title: '调研子会话',
    });
    const subApproval = makeSession({
      sessionId: 'sub-2',
      parentSessionId: 'parent-1',
      subsessionDepth: 1,
      subsessionState: 'waiting_approval',
      title: '越界挂载子会话',
    });
    const subDone = makeSession({
      sessionId: 'sub-3',
      parentSessionId: 'parent-1',
      subsessionDepth: 1,
      subsessionState: 'completed',
      title: '已完工子会话',
    });

    const sections = buildSidebarStatusSections({
      sessions: [parent1, parent2, leakedSub],
      activeSessionId: 'parent-2',
      sessionReadSeq: { 'parent-1': 1, 'parent-2': 1 },
      subSessionsByParentId: {
        'parent-1': [subRunning, subApproval, subDone],
      },
    });

    // 1. SubSession 绝不出现在任何分组中
    const allRenderedIds = sections.flatMap((sec) => sec.items.map((it) => it.session.sessionId));
    expect(allRenderedIds).not.toContain('sub-leaked');
    expect(allRenderedIds).toEqual(['parent-1', 'parent-2']);

    // 2. parent-1 因 sub-2 处于 waiting_approval 自动跃升至「需处理」，且活跃子会话微标计数为 2（排除 completed）
    const reviewSection = sections.find((sec) => sec.id === 'attention');
    expect(reviewSection?.label).toBe('需处理');
    expect(reviewSection?.items).toHaveLength(1);
    expect(reviewSection?.items[0].session.sessionId).toBe('parent-1');
    expect(reviewSection?.items[0].activeSubSessionCount).toBe(2);
    expect(reviewSection?.items[0].hasSubSessionWaitingApproval).toBe(true);

    // 3. SSR 渲染 ProjectTree 验证微标 DOM 存在且无平铺子会话标题
    useSessionStore.setState({
      sessions: [parent1, parent2, leakedSub],
      activeSessionId: 'parent-2',
      subSessionsByParentId: {
        'parent-1': [subRunning, subApproval, subDone],
      },
    });
    useUiStore.setState({ sessionReadSeq: { 'parent-1': 1, 'parent-2': 1 } });

    const router = await createRouterAt('/nodes/local-node/sessions/parent-2');
    const html = renderToStaticMarkup(
      React.createElement(RouterContextProvider, {
        router,
        children: React.createElement(ProjectTree),
      }),
    );
    expect(html).toContain('需处理');
    expect(html).toContain('data-slot="session-subsession-badge"');
    expect(html).toContain('data-active-subsessions="2"');
    expect(html).not.toContain('绝不能平铺的子会话');
  });

  it('renders semantic parent-child scope expansion card in ApprovalItem with child title and sync notice', () => {
    const sampleRepos: RegisteredRepo__Output[] = [
      {
        revision: '1',
        repoId: 'repo-c',
        displayName: 'VerdorCLI',
        originRootPath: '/Users/demo/Projects/VerdorCLI',
        description: 'Rust CLI',
        tags: ['rust'],
        createdUnixMs: '1000',
        updatedUnixMs: '2000',
      },
    ];
    const parent = makeSession({ sessionId: 'parent-1', title: '主会话', projectId: 'proj-parent-1234' });
    const child = makeSession({
      sessionId: 'sub-abc12345',
      parentSessionId: 'parent-1',
      title: 'CLI 契约排查子会话',
      projectId: 'proj-child-9876',
    });

    useProjectStore.setState({ registeredRepos: sampleRepos });
    useSessionStore.setState({
      activeSessionId: 'parent-1',
      view: { ...createEmptySessionViewState(), session: parent },
      subSessionsByParentId: { 'parent-1': [child] },
    });

    const approval: PendingApproval__Output = {
      approvalId: 'appr-expand-1',
      sessionId: 'parent-1',
      turnId: 'turn-1',
      toolCallId: 'tc-expand',
      toolName: 'request_project_mount',
      inputJson: JSON.stringify({
        action: 'attach',
        repo_id: 'repo-c',
        reason: '需要核对 Rust CLI 侧 proto 字段',
      }),
      reason: '需要核对 Rust CLI 侧 proto 字段',
      supportsRewrite: false,
      createdUnixMs: '1765000000000',
      originSessionId: 'sub-abc12345',
      syncProjectIds: ['proj-parent-1234', 'proj-child-9876'],
      expandsParentScope: true,
      interactionKind: '',
      options: [],
      placeholder: '',
      prefill: '',
      subagentId: '',
      subagentTitle: '',
      elicitationId: '',
      elicitationUrl: '',
      originHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
      originModelId: '',
      originTitle: '',
      decisionContext: '',
      toolMeta: null,
    };

    const html = renderToStaticMarkup(
      React.createElement(ApprovalItem, {
        approval,
        variant: 'dock',
        showConnector: false,
        isPrimaryShortcutTarget: true,
        onDecide: vi.fn(async () => {}),
      }),
    );

    expect(html).toContain('协作任务申请开启新项目');
    expect(html).toContain('协作任务：CLI 契约排查子会话');
    expect(html).toContain('批准后将同时为主对话与该协作任务开启此项目');
    expect(html).toContain('VerdorCLI');
    expect(html).toContain('允许（父子同开）');
    expect(html).toContain('父会话 (proj-par)');
    expect(html).toContain('子会话 (proj-chi)');

    // 找不到子会话标题时回退短 ID
    const fallbackHtml = renderToStaticMarkup(
      React.createElement(ApprovalItem, {
        approval: { ...approval, originSessionId: 'sub-unknown99999' },
        variant: 'dock',
        showConnector: false,
        isPrimaryShortcutTarget: false,
        onDecide: vi.fn(async () => {}),
      }),
    );
    expect(fallbackHtml).toContain('协作任务：sub-unkn');
  });

  it('drives Right Side AgentsCard with real SubSessions, supports focus/cancel, and renders TitleBar return-to-parent breadcrumb safely', async () => {
    const parent = makeSession({
      sessionId: 'parent-1',
      title: '总体架构改造',
      projectId: 'proj-parent',
    });
    const subRunning = makeSession({
      sessionId: 'sub-run',
      parentSessionId: 'parent-1',
      subsessionDepth: 1,
      subsessionState: 'running',
      turnStatus: 'TURN_STATUS_RUNNING',
      title: '代码审计助手',
      spawnPurpose: '排查前端 Hook 顺序红线',
      createdUnixMs: '1765000000000',
      updatedUnixMs: '1765000010000',
    });
    const subCancelled = makeSession({
      sessionId: 'sub-cancel',
      parentSessionId: 'parent-1',
      subsessionDepth: 1,
      subsessionState: 'cancelled',
      turnStatus: 'TURN_STATUS_ABORTED',
      title: '已取消调研',
      spawnPurpose: '旧方案对比',
      createdUnixMs: '1765000000000',
      updatedUnixMs: '1765000005000',
    });

    const snapshot = selectLiveOverviewSnapshot({
      view: { ...createEmptySessionViewState(), session: parent },
      subSessions: [subRunning, subCancelled],
      now: 1765000015000,
    });

    expect(snapshot.agentsAndWatchers.totalCount).toBe(2);
    expect(snapshot.agentsAndWatchers.hasLiveOrApproval).toBe(true);
    expect(snapshot.agentsAndWatchers.subAgents).toMatchObject([
      {
        id: 'sub-run',
        sessionId: 'sub-run',
        role: '代码审计助手',
        status: 'running',
        spawnPurpose: '排查前端 Hook 顺序红线',
      },
      {
        id: 'sub-cancel',
        sessionId: 'sub-cancel',
        role: '已取消调研',
        status: 'cancelled',
        spawnPurpose: '旧方案对比',
      },
    ]);

    const onFocusSession = vi.fn();
    const onCancelSubSession = vi.fn(async () => {});

    const cardHtml = renderToStaticMarkup(
      React.createElement(AgentsCard, {
        agents: snapshot.agentsAndWatchers,
        onFocusSession,
        onCancelSubSession,
      }),
    );
    expect(cardHtml).toContain('代码审计助手');
    expect(cardHtml).toContain('排查前端 Hook 顺序红线');
    expect(cardHtml).toContain('运行中');
    expect(cardHtml).toContain('已中止');
    expect(cardHtml).toContain('查看过程');
    expect(cardHtml).toContain('中止');

    // 验证通过 session.store 取消子会话发送 interrupt 指令并更新状态
    const client = installMockClient({
      listSessions: vi.fn(async (): Promise<SessionSummary__Output[]> => [
        { ...subRunning, subsessionState: 'cancelled', turnStatus: 'TURN_STATUS_ABORTED' },
      ]),
    });
    useSessionStore.setState({
      sessions: [parent],
      subSessionsByParentId: { 'parent-1': [subRunning] },
    });
    await useSessionStore.getState().cancelSubSession('sub-run');
    expect(client.sendSessionCommand).toHaveBeenCalledWith({
      sessionId: 'sub-run',
      interrupt: { reason: 'user_cancel_subsession' },
    });
    expect(useSessionStore.getState().subSessionsByParentId['parent-1'][0].subsessionState).toBe(
      'cancelled',
    );

    // 验证 TitleBar：子会话时显示「返回父会话」面包屑按钮，顶层会话时不显示（无 Hook 顺序错误）
    useConnectionStore.setState((prev) => ({
      activeNodeId: 'local-node',
      connection: { ...prev.connection, status: 'connected' },
    }));
    useSessionStore.setState({
      sessions: [parent],
      activeSessionId: 'sub-run',
      view: { ...createEmptySessionViewState(), session: subRunning },
    });
    const subRouter = await createRouterAt('/nodes/local-node/sessions/sub-run');
    const subTitleHtml = renderToStaticMarkup(
      React.createElement(RouterContextProvider, {
        router: subRouter,
        children: React.createElement(TitleBar),
      }),
    );
    expect(subTitleHtml).toContain('data-slot="return-parent-session-btn"');
    expect(subTitleHtml).toContain('返回父会话');
    expect(subTitleHtml).toContain('总体架构改造');
    expect(subTitleHtml).toContain('代码审计助手');

    // 切回父会话再次渲染 TitleBar，不应渲染返回父会话按钮
    useSessionStore.setState({
      sessions: [parent],
      activeSessionId: 'parent-1',
      view: { ...createEmptySessionViewState(), session: parent },
    });
    const parentRouter = await createRouterAt('/nodes/local-node/sessions/parent-1');
    const parentTitleHtml = renderToStaticMarkup(
      React.createElement(RouterContextProvider, {
        router: parentRouter,
        children: React.createElement(TitleBar),
      }),
    );
    expect(parentTitleHtml).not.toContain('data-slot="return-parent-session-btn"');
    expect(parentTitleHtml).toContain('总体架构改造');

    // 验证 AgentsCard 渲染结果中同时具备聚焦会话与中止按钮标识
    expect(cardHtml).toContain('data-slot="subsession-focus-btn"');
    expect(cardHtml).toContain('data-slot="subsession-cancel-btn"');
    expect(findButtonBySlot(null, 'subsession-focus-btn')).toBeNull();
  });
});

describe('Plan 0009 Neon Audit Fixes: P1-A / P1-B / P2-A / P2-B regressions', () => {
  it('P1-A: merges watchAttached approvals idempotently, accepts forwarded subsession approval frames, keeps active parent ApprovalDock synced, and deduplicates dual-route ApprovalResolvedNotice', async () => {
    const parent = makeSession({
      sessionId: 'parent-1',
      title: '主会话',
      latestSeq: '10',
      projectId: 'proj-parent',
    });
    const existingApproval: PendingApproval__Output = {
      approvalId: 'appr-parent-1',
      sessionId: 'parent-1',
      turnId: 'turn-1',
      toolCallId: 'tc-p1',
      toolName: 'bash',
      inputJson: '{"cmd":"ls"}',
      reason: '需要审批',
      supportsRewrite: false,
      createdUnixMs: '1000',
      originSessionId: '',
      syncProjectIds: [],
      expandsParentScope: false,
      interactionKind: '',
      options: [],
      placeholder: '',
      prefill: '',
      subagentId: '',
      subagentTitle: '',
      elicitationId: '',
      elicitationUrl: '',
      originHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
      originModelId: '',
      originTitle: '',
      decisionContext: '',
      toolMeta: null,
    };
    const subApproval: PendingApproval__Output = {
      approvalId: 'appr-sub-1',
      sessionId: 'parent-1',
      turnId: 'turn-sub-1',
      toolCallId: 'tc-sub-1',
      toolName: 'request_project_mount',
      inputJson: JSON.stringify({
        action: 'attach',
        repo_id: 'repo-c',
        display_name: 'RepoC',
      }),
      reason: '子会话越界挂载',
      supportsRewrite: false,
      createdUnixMs: '1005',
      originSessionId: 'sub-1',
      syncProjectIds: ['proj-parent', 'proj-sub-1'],
      expandsParentScope: true,
      interactionKind: '',
      options: [],
      placeholder: '',
      prefill: '',
      subagentId: '',
      subagentTitle: '',
      elicitationId: '',
      elicitationUrl: '',
      originHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
      originModelId: '',
      originTitle: '',
      decisionContext: '',
      toolMeta: null,
    };

    // 1. Reducer: watchAttached 不应丢弃既有未决审批，且应幂等合并新审批
    let view: SessionViewState = {
      ...createEmptySessionViewState(),
      session: parent,
      latestSeq: '10',
      pendingApprovals: [existingApproval],
    };
    view = applySessionFrame(view, {
      sessionId: 'parent-1',
      seq: '10',
      turnId: '',
      timestampUnixMs: '1002',
      event: 'watchAttached',
      watchAttached: {
        deliveryQueue: null,
        daemonEpoch: 'epoch-1',
        latestSeq: '10',
        replayFromSeq: '10',
        activeTurnId: 'turn-1',
        turnStatus: 'TURN_STATUS_RUNNING',
        harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
        harnessCapabilities: null,
        pendingApprovals: [],
        configOptions: [],
        externalSubagents: [],
        availableCommands: [],
        controlMode: 'SESSION_CONTROL_MODE_USER_STANDARD',
        providerId: 'claude-code',
        recovery: null,
        runtimeState: null,
        accountId: 'default',
        accountLabel: '',
        plans: [],
        sessionTasks: [], latestContextWindow: null,
      },
    });
    expect(view.pendingApprovals.map((a) => a.approvalId)).toEqual(['appr-parent-1']);

    // Daemon 推送带 originSessionId 的实时子审批帧（即使 seq='0' 或 seq <= latestSeq）必须被父视图消费
    view = applySessionFrame(view, {
      sessionId: 'parent-1',
      seq: '3',
      turnId: 'turn-sub-1',
      timestampUnixMs: '1005',
      event: 'approvalRequested',
      approvalRequested: { approval: subApproval },
    });
    expect(view.pendingApprovals.map((a) => a.approvalId)).toEqual([
      'appr-parent-1',
      'appr-sub-1',
    ]);
    expect(view.pendingApprovals[1]).toMatchObject({
      originSessionId: 'sub-1',
      expandsParentScope: true,
      syncProjectIds: ['proj-parent', 'proj-sub-1'],
    });

    // 子审批结束帧（seq='4' <= latestSeq='10'）同样应被父视图正确消费收敛
    view = applySessionFrame(view, {
      sessionId: 'parent-1',
      seq: '4',
      turnId: 'turn-sub-1',
      timestampUnixMs: '1010',
      event: 'approvalResolved',
      approvalResolved: {
        approvalId: 'appr-sub-1',
        toolCallId: 'tc-sub-1',
        toolName: '',
        decision: 'APPROVAL_DECISION_KIND_ALLOW',
        resolvedByClientId: 'desktop-1',
        updatedInputJson: '',
        reason: '',
      },
    });
    expect(view.pendingApprovals.map((a) => a.approvalId)).toEqual(['appr-parent-1']);

    // 2. Store: 同一父会话存在两笔未决审批，双路 ApprovalResolvedNotice 对同一 approvalId 绝不重复扣减
    const getSessionSnapshot = vi.fn(async () =>
      makeSnapshot(parent, [existingApproval, subApproval]),
    );
    installMockClient({ getSessionSnapshot });

    useSessionStore.setState({
      sessions: [parent],
      activeSessionId: 'parent-1',
      view: {
        ...createEmptySessionViewState(),
        session: parent,
        pendingApprovals: [existingApproval],
      },
      pendingApprovalBySession: { 'parent-1': 1 },
      pendingApprovalIdsBySession: { 'parent-1': ['appr-parent-1'] },
    });

    // 父会话驻留期间收到子会话 ApprovalPendingNotice：立即合并进父 pendingApprovals 并拉取父快照补齐完整字段
    useSessionStore.getState().handleNotice({
      noticeId: '101',
      timestampUnixMs: '1005',
      payload: 'approvalPending',
      approvalPending: {
        sessionId: 'sub-1',
        approvalId: 'appr-sub-1',
        toolCallId: 'tc-sub-1',
        toolName: 'request_project_mount',
        summary: '子会话越界挂载',
        originSessionId: 'sub-1',
        parentSessionId: 'parent-1',
        expandsParentScope: true,
        subagentId: '',
        subagentTitle: '',
        interactionKind: '',
        originHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
        originModelId: '',
        originTitle: '',
        decisionContext: '',
      },
    });

    // 同步阶段父 ApprovalDock 已可见该子审批，计数精准为 2
    expect(useSessionStore.getState().pendingApprovalBySession['parent-1']).toBe(2);
    expect(useSessionStore.getState().pendingApprovalIdsBySession['parent-1']).toEqual([
      'appr-parent-1',
      'appr-sub-1',
    ]);
    expect(useSessionStore.getState().view.pendingApprovals.map((a) => a.approvalId)).toEqual([
      'appr-parent-1',
      'appr-sub-1',
    ]);

    // 等待异步父快照回包补齐 syncProjectIds / inputJson
    await Promise.resolve();
    await Promise.resolve();
    expect(getSessionSnapshot).toHaveBeenCalledWith('parent-1', 200);
    const hydratedSub = useSessionStore
      .getState()
      .view.pendingApprovals.find((a) => a.approvalId === 'appr-sub-1');
    expect(hydratedSub?.syncProjectIds).toEqual(['proj-parent', 'proj-sub-1']);
    expect(hydratedSub?.inputJson).toContain('repo-c');

    // 收到 appr-sub-1 的父/子双路 ApprovalResolvedNotice：只能扣减一次，剩余 appr-parent-1 计数必须为 1
    useSessionStore.getState().handleNotice({
      noticeId: '102',
      timestampUnixMs: '1010',
      payload: 'approvalResolved',
      approvalResolved: {
        sessionId: 'sub-1',
        approvalId: 'appr-sub-1',
        decision: 'APPROVAL_DECISION_KIND_ALLOW',
        resolvedByClientId: 'desktop-1',
      },
    });
    useSessionStore.getState().handleNotice({
      noticeId: '103',
      timestampUnixMs: '1011',
      payload: 'approvalResolved',
      approvalResolved: {
        sessionId: 'parent-1',
        approvalId: 'appr-sub-1',
        decision: 'APPROVAL_DECISION_KIND_ALLOW',
        resolvedByClientId: 'desktop-1',
      },
    });

    expect(useSessionStore.getState().pendingApprovalBySession['parent-1']).toBe(1);
    expect(useSessionStore.getState().pendingApprovalIdsBySession['parent-1']).toEqual([
      'appr-parent-1',
    ]);
    expect(useSessionStore.getState().pendingApprovalBySession['sub-1']).toBe(0);
    expect(useSessionStore.getState().view.pendingApprovals.map((a) => a.approvalId)).toEqual([
      'appr-parent-1',
    ]);
  });

  it('P1-B: hydrates background parent subsessions on cold-start refreshSessions so unseen parents show badge and elevate to 等待查阅', async () => {
    const activeParent = makeSession({
      sessionId: 'parent-active',
      title: '当前选中父会话',
      updatedUnixMs: '4000',
    });
    const bgParent = makeSession({
      sessionId: 'parent-bg',
      title: '后台未选中父会话',
      updatedUnixMs: '5000',
    });
    const bgSubRunning = makeSession({
      sessionId: 'sub-bg-run',
      parentSessionId: 'parent-bg',
      subsessionDepth: 1,
      subsessionState: 'running',
      title: '后台运行中子会话',
      updatedUnixMs: '5100',
    });
    const bgSubWaiting = makeSession({
      sessionId: 'sub-bg-wait',
      parentSessionId: 'parent-bg',
      subsessionDepth: 1,
      subsessionState: 'waiting_approval',
      title: '后台待审子会话',
      updatedUnixMs: '5200',
    });

    const listSessions = vi.fn(async (req?: { includeSubsessions?: boolean }) => {
      if (req?.includeSubsessions) {
        return [activeParent, bgParent, bgSubRunning, bgSubWaiting];
      }
      return [activeParent, bgParent];
    });
    installMockClient({ listSessions });

    const topLevel = await useSessionStore.getState().refreshSessions();
    // 主列表严守安静侧栏约定，只保留顶层父会话
    expect(topLevel.map((s) => s.sessionId)).toEqual(['parent-active', 'parent-bg']);
    expect(
      useSessionStore.getState().subSessionsByParentId['parent-bg'].map((s) => s.sessionId),
    ).toEqual(['sub-bg-wait', 'sub-bg-run']);

    // 未选中 parent-bg 时，冷启动即展示活跃子会话微标（2）并自动进入 Sidebar「需处理」
    const sections = buildSidebarStatusSections({
      sessions: useSessionStore.getState().sessions,
      activeSessionId: 'parent-active',
      sessionReadSeq: { 'parent-active': 1, 'parent-bg': 1 },
      subSessionsByParentId: useSessionStore.getState().subSessionsByParentId,
    });
    const reviewSection = sections.find((sec) => sec.id === 'attention');
    expect(reviewSection?.label).toBe('需处理');
    expect(reviewSection?.items).toHaveLength(1);
    expect(reviewSection?.items[0].session.sessionId).toBe('parent-bg');
    expect(reviewSection?.items[0].activeSubSessionCount).toBe(2);
    expect(reviewSection?.items[0].hasSubSessionWaitingApproval).toBe(true);
  });

  it('P2-A: deduplicates live-overview Agents rows by subsession_id / subSessionId against real subSessions', () => {
    const parent = makeSession({ sessionId: 'parent-1', title: '父会话' });
    const subSnake = makeSession({
      sessionId: 'sub-snake-1',
      parentSessionId: 'parent-1',
      subsessionDepth: 1,
      subsessionState: 'running',
      turnStatus: 'TURN_STATUS_RUNNING',
      title: '蛇形 ID 子会话',
      spawnPurpose: '核对协议',
      createdUnixMs: '1765000000000',
    });
    const subCamel = makeSession({
      sessionId: 'sub-camel-2',
      parentSessionId: 'parent-1',
      subsessionDepth: 1,
      subsessionState: 'completed',
      turnStatus: 'TURN_STATUS_COMPLETED',
      title: '驼峰 ID 子会话',
      spawnPurpose: '单测补全',
      createdUnixMs: '1765000000000',
      updatedUnixMs: '1765000008000',
    });

    const view: SessionViewState = {
      ...createEmptySessionViewState(),
      session: parent,
      items: [
        {
          id: 'tc-spawn-snake',
          kind: 'tool_call' as const,
          turnId: 'turn-1',
          toolCallId: 'tc-spawn-snake',
          toolName: 'spawn_subsession',
          inputJson: JSON.stringify({ title: '蛇形 ID 子会话' }),
          output: JSON.stringify({ subsession_id: 'sub-snake-1', status: 'running' }),
          status: 'completed' as const,
          isError: false,
          timestampUnixMs: 1765000001000,
          activity: classifyActivityStep(
            'spawn_subsession',
            JSON.stringify({ title: '蛇形 ID 子会话' }),
          ),
        },
        {
          id: 'tc-spawn-camel',
          kind: 'tool_call' as const,
          turnId: 'turn-1',
          toolCallId: 'tc-spawn-camel',
          toolName: 'spawn_subsession',
          inputJson: JSON.stringify({ title: '驼峰 ID 子会话' }),
          output: JSON.stringify({ subSessionId: 'sub-camel-2', status: 'completed' }),
          status: 'completed' as const,
          isError: false,
          timestampUnixMs: 1765000002000,
          activity: classifyActivityStep(
            'spawn_subsession',
            JSON.stringify({ title: '驼峰 ID 子会话' }),
          ),
        },
      ],
    };

    const snapshot = selectLiveOverviewSnapshot({
      view,
      subSessions: [subSnake, subCamel],
      now: 1765000010000,
    });

    // 必须按真实 subsession_id / subSessionId 合并去重为 2 行，绝不重复展示 4 行
    expect(snapshot.agentsAndWatchers.totalCount).toBe(2);
    expect(snapshot.agentsAndWatchers.subAgents).toHaveLength(2);
    expect(snapshot.agentsAndWatchers.subAgents.map((a) => a.id)).toEqual([
      'sub-snake-1',
      'sub-camel-2',
    ]);
    expect(snapshot.agentsAndWatchers.subAgents.every((a) => a.isSubSession && Boolean(a.sessionId))).toBe(
      true,
    );
  });

  it('P2-B: labels parent vs child projects accurately in ApprovalItem even when focused on the subsession timeline', () => {
    const parent = makeSession({
      sessionId: 'parent-1',
      title: '主会话',
      projectId: 'proj-parent-1234',
    });
    const child = makeSession({
      sessionId: 'sub-abc12345',
      parentSessionId: 'parent-1',
      subsessionDepth: 1,
      title: 'CLI 契约排查子会话',
      projectId: 'proj-child-9876',
    });

    const approval: PendingApproval__Output = {
      approvalId: 'appr-focus-sub',
      sessionId: 'sub-abc12345',
      turnId: 'turn-sub-1',
      toolCallId: 'tc-expand',
      toolName: 'request_project_mount',
      inputJson: JSON.stringify({
        action: 'attach',
        repo_id: 'repo-c',
        reason: '越界挂载校验',
      }),
      reason: '越界挂载校验',
      supportsRewrite: false,
      createdUnixMs: '1765000000000',
      originSessionId: 'sub-abc12345',
      syncProjectIds: ['proj-parent-1234', 'proj-child-9876'],
      expandsParentScope: true,
      interactionKind: '',
      options: [],
      placeholder: '',
      prefill: '',
      subagentId: '',
      subagentTitle: '',
      elicitationId: '',
      elicitationUrl: '',
      originHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
      originModelId: '',
      originTitle: '',
      decisionContext: '',
      toolMeta: null,
    };

    // 聚焦在子会话时间线，且父会话在 sessions 列表中
    useSessionStore.setState({
      sessions: [parent],
      activeSessionId: 'sub-abc12345',
      view: { ...createEmptySessionViewState(), session: child },
      subSessionsByParentId: { 'parent-1': [child] },
    });

    const focusedHtml = renderToStaticMarkup(
      React.createElement(ApprovalItem, {
        approval,
        variant: 'dock',
        showConnector: false,
        isPrimaryShortcutTarget: true,
        onDecide: vi.fn(async () => {}),
      }),
    );

    expect(focusedHtml).toContain('父会话 (proj-par)');
    expect(focusedHtml).toContain('子会话 (proj-chi)');
    expect(focusedHtml).not.toContain('父会话 (proj-chi)');
    expect(focusedHtml).not.toContain('子会话 (proj-par)');

    // 即使父会话尚未出现在 sessions 列表中，聚焦子会话时也绝不把子项目误标成父会话
    useSessionStore.setState({
      sessions: [],
      activeSessionId: 'sub-abc12345',
      view: { ...createEmptySessionViewState(), session: child },
      subSessionsByParentId: {},
    });

    const fallbackHtml = renderToStaticMarkup(
      React.createElement(ApprovalItem, {
        approval,
        variant: 'dock',
        showConnector: false,
        isPrimaryShortcutTarget: false,
        onDecide: vi.fn(async () => {}),
      }),
    );

    expect(fallbackHtml).toContain('子会话 (proj-chi)');
    expect(fallbackHtml).toContain('父会话 (proj-par)');
    expect(fallbackHtml).not.toContain('父会话 (proj-chi)');
  });

  it('returns to default empty state and blocks stale NOT_FOUND re-entry when deleting the active top-level session', async () => {
    const active = makeSession({ sessionId: 'sess-active', title: '当前对话' });
    const other = makeSession({ sessionId: 'sess-other', title: '其他对话' });
    const getSessionSnapshot = vi.fn(async (sessionId: string) =>
      makeSnapshot(sessionId === 'sess-active' ? active : other),
    );
    const updateSessionMetadata = vi.fn(async () => active);
    const deleteSessionRpc = vi.fn(async () => ({
      deleted: true,
      worktreeRemoved: false,
      killedTaskCount: 0,
      externalPurgeStatus: 'EXTERNAL_PURGE_STATUS_UNSPECIFIED' as const,
      purgedExternalCount: 0,
      queuedExternalCount: 0,
    }));
    installMockClient({
      listSessions: vi.fn(async () => [other]),
      getSessionSnapshot,
      deleteSession: deleteSessionRpc,
      updateSessionMetadata,
    });
    useConnectionStore.setState({
      activeNodeId: 'local-node',
      connection: { ...useConnectionStore.getState().connection, status: 'connected' },
    });

    await useSessionStore.getState().selectSession('sess-active');
    expect(useSessionStore.getState().activeSessionId).toBe('sess-active');
    getSessionSnapshot.mockClear();
    updateSessionMetadata.mockClear();

    await useSessionStore.getState().deleteSession({ sessionId: 'sess-active' });
    expect(deleteSessionRpc).toHaveBeenCalledWith({ sessionId: 'sess-active' });
    expect(useSessionStore.getState().activeSessionId).toBeNull();
    expect(useSessionStore.getState().view.session).toBeNull();

    // 删除后若对已删会话取消置顶，不应再发 updateSessionMetadata 触发服务端 NOT_FOUND
    useUiStore.setState({ pinnedSessionIds: ['sess-active'] });
    useUiStore.getState().togglePinSession('sess-active');
    expect(updateSessionMetadata).not.toHaveBeenCalled();

    // 路由重入已删会话路径时，beforeLoad 应直接重定向至节点默认欢迎路由，绝不请求快照
    const redirectedRouter = await createRouterAt('/nodes/local-node/sessions/sess-active');
    expect(redirectedRouter.state.location.pathname).toBe('/nodes/local-node');
    expect(getSessionSnapshot).not.toHaveBeenCalled();
  });

  it('clears active session on external deleted notice and resets on NOT_FOUND snapshot errors', async () => {
    const active = makeSession({ sessionId: 'sess-ext-del', title: '外部删除对话' });
    const getSessionSnapshot = vi.fn(async (sessionId: string) => {
      if (sessionId === 'sess-missing') {
        throw new Error('[gRPC NOT_FOUND] session "sess-missing" not found');
      }
      return makeSnapshot(active);
    });
    installMockClient({
      listSessions: vi.fn(async () => []),
      getSessionSnapshot,
    });
    useConnectionStore.setState({
      activeNodeId: 'local-node',
      connection: { ...useConnectionStore.getState().connection, status: 'connected' },
    });

    await useSessionStore.getState().selectSession('sess-ext-del');
    useSessionStore.getState().handleNotice({
      noticeId: 'n-del-1',
      timestampUnixMs: '100',
      payload: 'sessionChanged',
      sessionChanged: {
        sessionId: 'sess-ext-del',
        action: 'deleted',
        title: '外部删除对话',
        turnStatus: 'TURN_STATUS_COMPLETED',
        latestSeq: '1',
        spawnedBySessionId: '',
        previewSummary: '',
        errorSummary: '',
        waitingForDecision: false,
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
        editDiff: null,
      },
    });
    expect(useSessionStore.getState().activeSessionId).toBeNull();

    // 已删会话的延迟流错误不会污染当前默认空视图
    useSessionStore.getState().handleStreamError({
      stream: 'session',
      key: 'sess-ext-del',
      error: '[gRPC NOT_FOUND] session "sess-ext-del" not found',
    });
    expect(useSessionStore.getState().view.lastError).toBeNull();

    // 直接访问不存在的会话时清理回空态而非保留报错死视图
    await useSessionStore.getState().selectSession('sess-missing');
    expect(useSessionStore.getState().activeSessionId).toBeNull();
    expect(useSessionStore.getState().view.lastError).toBeNull();
  });
});

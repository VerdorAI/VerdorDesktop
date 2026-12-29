import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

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
  GetSessionSnapshotResponse__Output,
  SessionServerFrame__Output,
  SessionSummary__Output,
} from '@shared/types/index';
import { selectLiveOverviewSnapshot } from '@/entities/live-overview';
import {
  applySessionFrame,
  buildSubagentTimelineTurn,
  classifyActivityStep,
  createEmptySessionViewState,
  hydrateSessionSnapshot,
  type ToolCallTimelineItem,
} from '@/entities/timeline';
import { ActivityTimeline, partitionActivityTimelineNodes } from '@/features/chat-timeline/ActivityTimeline';
import { ActiveTurnTail } from '@/features/chat-timeline/ActiveTurnTail';
import { SessionChatPage } from '@/features/chat-timeline/SessionChatPage';
import { SubagentConversationView } from '@/features/chat-timeline/SubagentConversationView';
import { TimelineStep } from '@/features/chat-timeline/TimelineStep';
import { AgentsCard } from '@/features/right-side/board/AgentsCard';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

function makeBaseFrame(
  overrides: Partial<SessionServerFrame__Output> & {
    event: SessionServerFrame__Output['event'];
    seq: string;
  },
): SessionServerFrame__Output {
  return {
    sessionId: 'sess-parent',
    turnId: 'turn-1',
    timestampUnixMs: '1765000010000',
    ...overrides,
  };
}

function makeParentSession(overrides: Partial<SessionSummary__Output> = {}): SessionSummary__Output {
  return {
    sessionId: 'sess-parent',
    title: '主对话',
    workspaceRoot: '/repo/main',
    effectiveCwd: '/repo/main',
    worktreePath: '',
    worktreeBranch: '',
    harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
    harnessCapabilities: null,
    externalSessionId: 'ext-parent',
    instructionMeta: null,
    latestSeq: '10',
    activeTurnId: 'turn-1',
    turnStatus: 'TURN_STATUS_RUNNING',
    createdUnixMs: '1765000000000',
    updatedUnixMs: '1765000010000',
    modelProvider: 'google',
    modelId: 'gemini-4',
    undoCount: 0,
    redoCount: 0,
    projectId: '',
    projectHash: '',
    mountedRepos: [],
    parentSessionId: '',
    subsessionDepth: 0,
    subsessionState: '',
    spawnPurpose: '',
    configOptions: [],
    tags: [],
    lastReadSeq: '0',
    pendingContextDeltaCount: 0,
    pinned: false,
    archivedUnixMs: '0',
    hasArchiveSnapshot: false,
    archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED',
    forkedFromSessionId: '',
    providerId: '',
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
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  setVerdorClientForTests(null);
  useSessionStore.getState().reset();
  useUiStore.getState().reset();
});

describe('ACP SubAgent 分类、状态归约、时间线与实况看板协同', () => {
  it('classifyActivityStep 识别 invoke_subagent 与主流子代理工具并提取人类可读元数据', () => {
    const meta = classifyActivityStep(
      'invoke_subagent',
      JSON.stringify({
        TypeName: 'research',
        Role: '代码库调研员',
        Prompt: '梳理 VerdorDesktop 右侧实况看板与时间线的子代理渲染链路',
        Model: 'flash',
      }),
      JSON.stringify({ conversationId: 'conv-sub-1', status: 'running' }),
    );

    expect(meta.verb).toBe('subagent');
    expect(meta.verbLabel).toEqual({ active: '创建子代理中', done: '已创建子代理' });
    expect(meta.subagent).toEqual({
      role: '代码库调研员',
      agentType: 'research',
      prompt: '梳理 VerdorDesktop 右侧实况看板与时间线的子代理渲染链路',
      model: 'flash',
      childId: 'conv-sub-1',
    });
    expect(meta.target).toContain('代码库调研员');
    expect(meta.target).not.toContain('invoke_subagent');

    const namespaced = classifyActivityStep(
      'default_api:invoke_subagent',
      JSON.stringify({ TypeName: 'self', Role: 'UI 精修助手', Prompt: '检查语义 Token 合规性' }),
    );
    expect(namespaced.verb).toBe('subagent');
    expect(namespaced.subagent?.role).toBe('UI 精修助手');

    const linkedHint = classifyActivityStep(
      'custom_delegate',
      JSON.stringify({ description: '异步排查测试日志' }),
      '',
      null,
      { linkedSubagentId: 'child-acp-9', recognitionTier: 'acp_native' },
    );
    expect(linkedHint.verb).toBe('subagent');
    expect(linkedHint.subagent?.childId).toBe('child-acp-9');
  });

  it('归约器与快照水合器旁路吸收外部子代理事件流，绝不污染父会话正文', () => {
    let view = createEmptySessionViewState();

    // 1. 父会话发起委派工具并关联 L1 子代理 ID
    view = applySessionFrame(
      view,
      makeBaseFrame({
        seq: '1',
        event: 'toolCallStarted',
        toolCallStarted: {
          toolCallId: 'tc-delegate-1',
          toolName: 'invoke_subagent',
          inputJson: JSON.stringify({
            Role: '协议审计员',
            TypeName: 'research',
            Prompt: '核对 ACP subagent_update 协议映射',
          }),
          subagentId: '',
          parentToolCallId: '',
          linkedSubagentId: 'child-acp-1',
          recognitionTier: 'acp_native',
          toolMeta: null,
        },
      }),
    );

    // 2. 收到外部子代理宣告更新
    view = applySessionFrame(
      view,
      makeBaseFrame({
        seq: '2',
        event: 'subagentUpdated',
        subagentUpdated: {
          subagent: {
            subagentId: 'child-acp-1',
            parentSubagentId: '',
            parentToolCallId: 'tc-delegate-1',
            recognitionTier: 'acp_native',
            title: '协议审计员',
            description: '核对 ACP subagent_update 协议映射',
            state: 'running',
            canCancel: true,
            cwd: '/repo/main',
            updatedUnixMs: '1765000011000',
            modelId: '',
            modelProvider: '',
          },
        },
      }),
    );

    // 3. 子代理内部流式思考、工具与正文帧必须旁路进入 externalSubagents，绝不污染父正文
    view = applySessionFrame(
      view,
      makeBaseFrame({
        seq: '3',
        event: 'toolCallStarted',
        toolCallStarted: {
          toolCallId: 'child-tc-1',
          toolName: 'read_file',
          inputJson: JSON.stringify({ file_path: 'internal/harness/external/acp_client.go' }),
          subagentId: 'child-acp-1',
          parentToolCallId: '',
          linkedSubagentId: '',
          recognitionTier: 'acp_native',
          toolMeta: null,
        },
      }),
    );
    view = applySessionFrame(
      view,
      makeBaseFrame({
        seq: '4',
        event: 'toolCallCompleted',
        toolCallCompleted: {
          toolCallId: 'child-tc-1',
          toolName: 'read_file',
          output: 'package external',
          isError: false,
          durationMs: '18',
          subagentId: 'child-acp-1',
          linkedSubagentId: '',
          toolMeta: null,
        },
      }),
    );
    view = applySessionFrame(
      view,
      makeBaseFrame({
        seq: '5',
        event: 'textDelta',
        textDelta: {
          itemId: 'child-msg-1',
          delta: '已完成 ACP 协议核验',
          subagentId: 'child-acp-1',
        },
      }),
    );

    // 父时间线只有 1 条父级委派工具调用，绝无子代理正文或子代理 read_file
    expect(view.items).toHaveLength(1);
    expect(view.items[0].kind).toBe('tool_call');
    const parentTool = view.items[0] as ToolCallTimelineItem;
    expect(parentTool.linkedSubagentId).toBe('child-acp-1');
    expect(parentTool.activity.verb).toBe('subagent');

    // 外部子代理列表完整记录状态、摘要与同构标准 TimelineItem[]（供只读对话视图复用 MessageTurn）
    expect(view.externalSubagents).toHaveLength(1);
    expect(view.externalSubagents[0]).toMatchObject({
      subagentId: 'child-acp-1',
      title: '协议审计员',
      state: 'running',
      canCancel: true,
      latestText: '已完成 ACP 协议核验',
    });
    expect(view.externalSubagents[0].activities.length).toBe(2);
    expect(view.externalSubagents[0].activities[0].label).toContain('acp_client.go');
    expect(view.externalSubagents[0].items.map((item) => item.kind)).toEqual([
      'tool_call',
      'assistant',
    ]);
    const builtTurn = buildSubagentTimelineTurn({
      subagentId: 'child-acp-1',
      externalSubagent: view.externalSubagents[0],
      parentTool,
    });
    expect(builtTurn.items.map((item) => item.kind)).toEqual(['user', 'tool_call', 'assistant']);

    // 4. 验证快照水合也能完整恢复 externalSubagents
    const snapRes: GetSessionSnapshotResponse__Output = {
      deliveryQueue: null,
      session: makeParentSession(),
      messages: [],
      recentEvents: [],
      pendingApprovals: [],
      latestSeq: '10',
      hasMoreMessages: false,
      oldestMessageSeq: '0',
      recap: null,
      recapStatus: null,
      externalSubagents: [
        {
          subagentId: 'child-acp-1',
          parentSubagentId: '',
          parentToolCallId: 'tc-delegate-1',
          recognitionTier: 'acp_native',
          title: '协议审计员',
          description: '核对 ACP subagent_update 协议映射',
          state: 'running',
          canCancel: true,
          cwd: '/repo/main',
          updatedUnixMs: '1765000011000',
          modelId: '',
          modelProvider: '',
        },
      ],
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
    const hydrated = hydrateSessionSnapshot(snapRes);
    expect(hydrated.externalSubagents).toHaveLength(1);
    expect(hydrated.externalSubagents[0].title).toBe('协议审计员');
  });

  it('实况看板合并 L1 外部子代理与 L3 invoke_subagent 工具且严格去重，并正确渲染 UI', () => {
    const parentToolL1: ToolCallTimelineItem = {
      id: 'tool-tc-l1',
      kind: 'tool_call',
      turnId: 'turn-1',
      toolCallId: 'tc-l1',
      toolName: 'invoke_subagent',
      inputJson: JSON.stringify({
        Role: '代码库调研员',
        TypeName: 'research',
        Prompt: '排查右侧看板为何未渲染外部子代理',
      }),
      output: JSON.stringify({ conversationId: 'child-acp-1' }),
      isError: false,
      status: 'completed',
      durationMs: 12,
      timestampUnixMs: 1765000010000,
      linkedSubagentId: 'child-acp-1',
      recognitionTier: 'acp_native',
      activity: classifyActivityStep(
        'invoke_subagent',
        JSON.stringify({
          Role: '代码库调研员',
          TypeName: 'research',
          Prompt: '排查右侧看板为何未渲染外部子代理',
        }),
        JSON.stringify({ conversationId: 'child-acp-1' }),
        null,
        { linkedSubagentId: 'child-acp-1', recognitionTier: 'acp_native' },
      ),
    };

    const parentToolL3: ToolCallTimelineItem = {
      id: 'tool-tc-l3',
      kind: 'tool_call',
      turnId: 'turn-1',
      toolCallId: 'tc-l3',
      toolName: 'invoke_subagent',
      inputJson: JSON.stringify({
        Role: '测试验证员',
        TypeName: 'self',
        Prompt: '补充 Vitest 与 Go 单测',
      }),
      output: JSON.stringify({ conversationId: 'conv-l3-2' }),
      isError: false,
      status: 'completed',
      durationMs: 5,
      timestampUnixMs: 1765000012000,
      activity: classifyActivityStep(
        'invoke_subagent',
        JSON.stringify({
          Role: '测试验证员',
          TypeName: 'self',
          Prompt: '补充 Vitest 与 Go 单测',
        }),
        JSON.stringify({ conversationId: 'conv-l3-2' }),
      ),
    };

    const view = {
      ...createEmptySessionViewState(),
      session: makeParentSession(),
      turnStatus: 'TURN_STATUS_RUNNING',
      items: [parentToolL1, parentToolL3],
      externalSubagents: [
        {
          subagentId: 'child-acp-1',
          parentSubagentId: '',
          parentToolCallId: 'tc-l1',
          recognitionTier: 'acp_native',
          title: '代码库调研员',
          description: '排查右侧看板为何未渲染外部子代理',
          state: 'running',
          canCancel: true,
          cwd: '/repo/main',
          createdUnixMs: 1765000010000,
          updatedUnixMs: 1765000015000,
          activities: [
            {
              id: 'tool-c1',
              kind: 'tool_call' as const,
              toolCallId: 'c1',
              toolName: 'read_file',
              label: '已读取 AgentsCard.tsx',
              status: 'completed' as const,
              timestampUnixMs: 1765000014000,
            },
          ],
          items: [
            {
              id: 'sub-tool-child-acp-1-c1',
              kind: 'tool_call' as const,
              turnId: 'subagent-turn-child-acp-1',
              toolCallId: 'c1',
              toolName: 'read_file',
              inputJson: JSON.stringify({ file_path: 'src/renderer/features/right-side/board/AgentsCard.tsx' }),
              output: 'export function AgentsCard() {}',
              isError: false,
              status: 'completed' as const,
              durationMs: 14,
              timestampUnixMs: 1765000014000,
              activity: classifyActivityStep(
                'read_file',
                JSON.stringify({ file_path: 'src/renderer/features/right-side/board/AgentsCard.tsx' }),
              ),
            },
            {
              id: 'sub-assistant-child-acp-1-m1',
              kind: 'assistant' as const,
              turnId: 'subagent-turn-child-acp-1',
              text: '## 链路排查结论\n\n已定位看板选择器遗漏外部子代理快照。',
              timestampUnixMs: 1765000015000,
            },
          ],
          latestText: '已定位看板选择器遗漏 externalSubagents。',
        },
      ],
    };

    const overview = selectLiveOverviewSnapshot({
      view,
      now: 1765000020000,
    });

    // L1 工具与 externalSubagents 合并为 1 条，加上 L3 工具共 2 条，无双卡片
    expect(overview.agentsAndWatchers.totalCount).toBe(2);
    expect(overview.agentsAndWatchers.hasLiveOrApproval).toBe(true);
    expect(overview.agentsAndWatchers.subAgents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'child-acp-1',
          subagentId: 'child-acp-1',
          kind: 'external_subagent',
          role: '代码库调研员',
          agentType: 'research',
          status: 'running',
          canCancel: true,
          latestActivity: '已读取 AgentsCard.tsx',
        }),
        expect.objectContaining({
          id: 'conv-l3-2',
          kind: 'tool_delegate',
          role: '测试验证员',
          agentType: 'self',
          status: 'running',
        }),
      ]),
    );

    // 父回合结束后，纯启发式 L3 工具自动收敛为 done，不卡死在 running
    const settledOverview = selectLiveOverviewSnapshot({
      view: { ...view, turnStatus: 'TURN_STATUS_COMPLETED' },
      now: 1765000030000,
    });
    const settledL3 = settledOverview.agentsAndWatchers.subAgents.find((a) => a.id === 'conv-l3-2');
    expect(settledL3?.status).toBe('done');

    // 验证折叠组摘要使用「委派 2」而非笼统「调用 2」
    const segments = partitionActivityTimelineNodes([parentToolL1, parentToolL3]);
    expect(segments).toHaveLength(1);
    expect(segments[0].kind === 'tool_group' && segments[0].summary).toBe('子代理 2');

    // 验证 TimelineStep 渲染极简无交互单行「已创建子代理」节点（无大卡片、无过程交互按钮、不裸露原始 invoke_subagent）
    useSessionStore.setState((prev) => ({ ...prev, view }));
    const stepHtml = renderToStaticMarkup(
      React.createElement(TimelineStep, {
        step: { kind: 'tool_call', item: parentToolL1 },
        showConnector: true,
        enterDelayMs: null,
      }),
    );
    expect(stepHtml).toContain('data-step-verb="subagent"');
    expect(stepHtml).toContain('data-step-expandable="false"');
    expect(stepHtml).toContain('已创建子代理');
    expect(stepHtml).toContain('代码库调研员');
    expect(stepHtml).toContain('research');
    expect(stepHtml).not.toContain('data-slot="subagent-mini-card"');
    expect(stepHtml).not.toContain('data-slot="subagent-step-cancel-btn"');
    expect(stepHtml).not.toContain('查看过程');
    expect(stepHtml).not.toContain('invoke_subagent');
    expect(stepHtml).not.toContain('已调用');

    // 验证 ActivityTimeline 完整渲染无报错
    const timelineHtml = renderToStaticMarkup(
      React.createElement(ActivityTimeline, {
        nodes: [parentToolL1, parentToolL3],
        isHydrated: true,
      }),
    );
    expect(timelineHtml).toContain('子代理 2');
    expect(timelineHtml).toContain('测试验证员');

    // 验证看板 AgentsCard 完整展示外部子代理、「查看」直达入口与高亮「查看中」态
    const boardHtml = renderToStaticMarkup(
      React.createElement(AgentsCard, {
        agents: overview.agentsAndWatchers,
        activeSubagentId: 'child-acp-1',
      }),
    );
    expect(boardHtml).toContain('代码库调研员');
    expect(boardHtml).toContain('已读取 AgentsCard.tsx');
    expect(boardHtml).toContain('测试验证员');
    expect(boardHtml).toContain('data-slot="subagent-inspecting-badge"');
    expect(boardHtml).toContain('data-slot="subagent-inspect-btn"');
    expect(boardHtml).toContain('data-slot="external-subagent-cancel-btn"');

    // 验证只读子代理对话视图：完整复用 MessageTurn（含委派任务、文件读取步骤与 Markdown 正文），且严格无对话框/输入舱
    const detailHtml = renderToStaticMarkup(
      React.createElement(SubagentConversationView, {
        subagentId: 'child-acp-1',
        onBack: () => {},
      }),
    );
    const detailPlainText = detailHtml.replace(/<[^>]+>/g, '');
    expect(detailHtml).toContain('data-slot="subagent-conversation-view"');
    expect(detailPlainText).toContain('返回主对话');
    expect(detailPlainText).toContain('代码库调研员');
    expect(detailPlainText).toContain('排查右侧看板为何未渲染外部子代理');
    expect(detailPlainText).toContain('AgentsCard.tsx');
    expect(detailPlainText).toContain('链路排查结论');
    expect(detailPlainText).toContain('只读观察模式');
    expect(detailHtml).not.toContain('<textarea');

    // 验证 SessionChatPage 切入 activeSubagentId 时替换为只读子代理视图，不渲染 ComposerBar
    useSessionStore.setState((prev) => ({
      ...prev,
      activeSessionId: 'sess-parent',
      activeSubagentId: 'child-acp-1',
      view,
    }));
    const pageHtml = renderToStaticMarkup(
      React.createElement(SessionChatPage, { sessionId: 'sess-parent' }),
    );
    expect(pageHtml).toContain('data-slot="subagent-conversation-view"');
    expect(pageHtml).not.toContain('data-slot="composer-bar"');
  });

  it('focusExternalSubagent 切换只读子代理视图，且 revealBoardForSubagent 在看板关闭时被动打开', () => {
    const store = useSessionStore.getState();
    store.focusExternalSubagent('child-acp-1');
    expect(useSessionStore.getState().activeSubagentId).toBe('child-acp-1');
    store.focusExternalSubagent(null);
    expect(useSessionStore.getState().activeSubagentId).toBeNull();

    // 看板原本处于关闭态（或停留在文件 Tab）时，创建新 SubAgent 自动被动打开看板并递增展开信号
    const ui = useUiStore.getState();
    ui.reset();
    ui.setBoardPlacement('embedded');
    ui.openModuleInPane(0, 'files');
    ui.setRightOpen(false);
    expect(useUiStore.getState().rightOpen).toBe(false);
    const prevSeq = useUiStore.getState().subagentRevealSeq;

    ui.revealBoardForSubagent();
    const after = useUiStore.getState();
    expect(after.rightOpen).toBe(true);
    expect(after.panes[0].activeTab).toBe('board');
    expect(after.subagentRevealSeq).toBe(prevSeq + 1);
  });

  it('单焦点审批原则：子代理与子会话权限审批仅在 Main 对话呈现，不在 SubAgent 或 SubSession 视图弹出审批卡', () => {
    const subApproval = {
      approvalId: 'appr-sub-99',
      sessionId: 'sess-parent',
      turnId: 'turn-1',
      toolCallId: 'child-tc-99',
      toolName: 'run_command',
      inputJson: JSON.stringify({ command: 'pnpm test' }),
      reason: '子代理申请运行测试命令',
      supportsRewrite: false,
      createdUnixMs: '1765000020000',
      originSessionId: '',
      syncProjectIds: [],
      expandsParentScope: false,
      interactionKind: '',
      options: [],
      placeholder: '',
      prefill: '',
      subagentId: 'child-acp-1',
      subagentTitle: '代码库调研员',
      elicitationId: '',
      elicitationUrl: '',
      originHarnessKind: 'HARNESS_KIND_UNSPECIFIED' as const,
      originModelId: '',
      originTitle: '',
      decisionContext: '',
      toolMeta: null,
    };

    const mainView = {
      ...createEmptySessionViewState(),
      session: makeParentSession(),
      pendingApprovals: [subApproval],
      externalSubagents: [
        {
          subagentId: 'child-acp-1',
          parentSubagentId: '',
          parentToolCallId: 'tc-l1',
          recognitionTier: 'acp_native',
          title: '代码库调研员',
          description: '调研权限边界',
          state: 'requires_action',
          canCancel: true,
          cwd: '/repo/main',
          createdUnixMs: 1765000010000,
          updatedUnixMs: 1765000020000,
          activities: [],
          items: [],
          latestText: '',
        },
      ],
    };

    // 1. Main 对话：子代理权限审批绝不插入时间轴正文（ActiveTurnTail），也不独立浮空于 topDockSlot，
    // 而是贴合在主对话框（ComposerBar）顶沿的融合式 DockedRim 托盘（workRimSlot / approval-rim-dock）中
    useSessionStore.setState((prev) => ({
      ...prev,
      activeSessionId: 'sess-parent',
      activeSubagentId: null,
      activeTurn: null,
      view: mainView,
    }));
    const mainTailHtml = renderToStaticMarkup(
      React.createElement(ActiveTurnTail, { animatedStepIds: new Set<string>() }),
    );
    expect(mainTailHtml).not.toContain('data-slot="approval-panel"');

    const mainPageHtml = renderToStaticMarkup(
      React.createElement(SessionChatPage, { sessionId: 'sess-parent' }),
    );
    expect(mainPageHtml).not.toContain('data-slot="composer-top-dock-slot"');
    expect(mainPageHtml).not.toContain('data-slot="composer-work-rim-slot"');
    expect(mainPageHtml).toContain('data-slot="composer-floating-rim-slot"');
    expect(mainPageHtml).toContain('data-rim-surface="glass"');
    expect(mainPageHtml).toContain('data-slot="approval-rim-dock"');
    expect(mainPageHtml).not.toContain('backdrop-blur-sm');
    expect(mainPageHtml).toContain('data-slot="approval-rim-item"');
    expect(mainPageHtml).toContain('data-slot="approval-panel"');
    expect(mainPageHtml).toContain('data-slot="approval-subagent-badge"');
    expect(mainPageHtml).toContain('来自子代理：代码库调研员');

    // 2. SubAgent 只读对话视图绝不渲染审批卡，仅在底栏引导前往主对话审批
    const subagentHtml = renderToStaticMarkup(
      React.createElement(SubagentConversationView, {
        subagentId: 'child-acp-1',
        onBack: () => {},
      }),
    );
    expect(subagentHtml).not.toContain('data-slot="approval-panel"');
    expect(subagentHtml).toContain('前往主对话审批');

    // 3. SubSession 会话视图绝不渲染审批卡，默认 AI_MANAGED 态卸载 ComposerBar 并由 SubSessionManagedBar 展示前往主对话引导条（绝不插进时间轴正文）
    const subSessionView = {
      ...createEmptySessionViewState(),
      session: makeParentSession({
        sessionId: 'sess-child-1',
        title: '验证子会话',
        parentSessionId: 'sess-parent',
        subsessionDepth: 1,
      }),
      pendingApprovals: [
        {
          ...subApproval,
          approvalId: 'appr-subsession-1',
          sessionId: 'sess-child-1',
          originSessionId: 'sess-child-1',
          subagentId: '',
          subagentTitle: '',
        },
      ],
    };
    useSessionStore.setState((prev) => ({
      ...prev,
      activeSessionId: 'sess-child-1',
      activeTurn: null,
      view: subSessionView,
    }));
    const subSessionTailHtml = renderToStaticMarkup(
      React.createElement(ActiveTurnTail, { animatedStepIds: new Set<string>() }),
    );
    expect(subSessionTailHtml).not.toContain('data-slot="approval-panel"');
    expect(subSessionTailHtml).not.toContain('data-slot="subsession-approval-redirect-banner"');

    const subSessionPageHtml = renderToStaticMarkup(
      React.createElement(SessionChatPage, { sessionId: 'sess-child-1' }),
    );
    expect(subSessionPageHtml).not.toContain('data-slot="approval-panel"');
    expect(subSessionPageHtml).not.toContain('data-slot="composer-work-rim-slot"');
    expect(subSessionPageHtml).toContain('data-slot="subsession-managed-bar"');
    expect(subSessionPageHtml).toContain('data-slot="subsession-approval-redirect-banner"');
    expect(subSessionPageHtml).toContain('前往主对话');

    // 4. 主会话自身普通工具审批也全部收敛到 ComposerBar 顶沿 DockedRim 托盘，绝不内联插入对话时间轴正文
    const mainSelfApproval: typeof subApproval = {
      ...subApproval,
      approvalId: 'appr-main-bash-1',
      toolCallId: 'tc-main-bash-1',
      subagentId: '',
      subagentTitle: '',
      originSessionId: '',
      reason: '执行主对话构建校验',
    };
    useSessionStore.setState((prev) => ({
      ...prev,
      activeSessionId: 'sess-parent',
      activeSubagentId: null,
      activeTurn: null,
      view: {
        ...createEmptySessionViewState(),
        session: makeParentSession(),
        pendingApprovals: [mainSelfApproval],
      },
    }));
    const mainSelfTailHtml = renderToStaticMarkup(
      React.createElement(ActiveTurnTail, { animatedStepIds: new Set<string>() }),
    );
    expect(mainSelfTailHtml).not.toContain('data-slot="approval-panel"');
    const mainSelfPageHtml = renderToStaticMarkup(
      React.createElement(SessionChatPage, { sessionId: 'sess-parent' }),
    );
    expect(mainSelfPageHtml).not.toContain('data-slot="composer-work-rim-slot"');
    expect(mainSelfPageHtml).toContain('data-slot="composer-floating-rim-slot"');
    expect(mainSelfPageHtml).toContain('data-rim-surface="glass"');
    expect(mainSelfPageHtml).toContain('data-slot="approval-rim-dock"');
    expect(mainSelfPageHtml).toContain('申请执行终端命令');
    expect(mainSelfPageHtml).toContain('执行主对话构建校验');
  });

  it('spawn_subsession 工具调用独立归类为「创建子会话」，时间线静默展示并在智能体看板呈现子会话行', () => {
    const activity = classifyActivityStep(
      'mcp__verdor__spawn_subsession',
      JSON.stringify({
        title: '重构路由模块',
        prompt: '在隔离工作树中重构路由并补齐单测',
        isolated_worktree: true,
      }),
      JSON.stringify({
        subsession_id: 'sess-child-spawn-1',
        title: '重构路由模块',
        state: 'running',
      }),
      null,
      { recognitionTier: 'heuristic' },
    );

    expect(activity.verb).toBe('subsession');
    expect(activity.verbLabel.active).toBe('创建子会话中');
    expect(activity.verbLabel.done).toBe('已创建子会话');
    expect(activity.subagent?.role).toBe('重构路由模块');
    expect(activity.subagent?.childId).toBe('sess-child-spawn-1');
    expect(activity.subagent?.isolatedWorktree).toBe(true);

    const spawnItem: ToolCallTimelineItem = {
      id: 'tool-spawn-sub-1',
      kind: 'tool_call',
      turnId: 'turn-1',
      toolCallId: 'tc-spawn-sub-1',
      toolName: 'mcp__verdor__spawn_subsession',
      inputJson: JSON.stringify({
        title: '重构路由模块',
        prompt: '在隔离工作树中重构路由并补齐单测',
        isolated_worktree: true,
      }),
      output: JSON.stringify({
        subsession_id: 'sess-child-spawn-1',
        title: '重构路由模块',
        state: 'running',
      }),
      status: 'completed',
      isError: false,
      durationMs: 42,
      activity,
      timestampUnixMs: 1765000030000,
    };

    const stepHtml = renderToStaticMarkup(
      React.createElement(TimelineStep, {
        step: { kind: 'tool_call', item: spawnItem },
        showConnector: false,
        enterDelayMs: null,
      }),
    );
    expect(stepHtml).toContain('data-step-verb="subsession"');
    expect(stepHtml).toContain('data-step-expandable="false"');
    expect(stepHtml).toContain('已创建子会话');
    expect(stepHtml).toContain('重构路由模块');
    expect(stepHtml).toContain('隔离工作树');
    expect(stepHtml).not.toContain('spawn_subsession');
    expect(stepHtml).not.toContain('<button');

    const snapshot = selectLiveOverviewSnapshot({
      view: {
        ...createEmptySessionViewState(),
        session: makeParentSession(),
        turnStatus: 'TURN_STATUS_RUNNING',
        items: [spawnItem],
      },
      now: 1765000040000,
    });
    expect(snapshot.agentsAndWatchers.subAgents).toHaveLength(1);
    const boardSub = snapshot.agentsAndWatchers.subAgents[0];
    expect(boardSub?.kind).toBe('subsession');
    expect(boardSub?.isSubSession).toBe(true);
    expect(boardSub?.sessionId).toBe('sess-child-spawn-1');
    expect(boardSub?.role).toBe('重构路由模块');
    expect(boardSub?.status).toBe('running');

    const boardHtml = renderToStaticMarkup(
      React.createElement(AgentsCard, {
        agents: snapshot.agentsAndWatchers,
      }),
    );
    expect(boardHtml).toContain('重构路由模块');
    expect(boardHtml).toContain('协作任务 · 隔离工作树');
    expect(boardHtml).toContain('data-subsession-id="sess-child-spawn-1"');
  });

  it('session.store.cancelExternalSubagent 向后端发送 CancelSubagentCommand', async () => {
    const sendSessionCommand = vi.fn(async () => ({
      accepted: true,
      sessionId: 'sess-parent',
      turnId: '',
      seq: '11',
    }));
    setVerdorClientForTests({ sendSessionCommand } as never);
    useSessionStore.setState((prev) => ({
      ...prev,
      activeSessionId: 'sess-parent',
      view: { ...prev.view, session: makeParentSession() },
    }));

    await useSessionStore.getState().cancelExternalSubagent('child-acp-1');
    expect(sendSessionCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'sess-parent',
        cancelSubagent: { subagentId: 'child-acp-1' },
      }),
    );
  });

  it('BUG 0040 回归：meta:<tcID> 前置流与迟到 L1 SessionReference 无损归并，且 SubagentConversationView 别名跟踪不空屏', () => {
    let view = createEmptySessionViewState();
    view = { ...view, session: makeParentSession() };

    // 1. 父工具先行启动（尚无 linkedSubagentId）
    view = applySessionFrame(
      view,
      makeBaseFrame({
        seq: '1',
        timestampUnixMs: '1765000010000',
        event: 'toolCallStarted',
        toolCallStarted: {
          toolCallId: 'tc-race-1',
          toolName: 'Agent',
          inputJson: JSON.stringify({
            role: '架构调研员',
            prompt: '追踪 ACP 子代理事件流',
          }),
          subagentId: '',
          parentToolCallId: '',
          linkedSubagentId: '',
          recognitionTier: 'heuristic',
          toolMeta: null,
        },
      }),
    );

    // 2. 子代理思考、子工具与文本先落入 meta:tc-race-1
    view = applySessionFrame(
      view,
      makeBaseFrame({
        seq: '2',
        timestampUnixMs: '1765000010500',
        event: 'thinkingDelta',
        thinkingDelta: {
          itemId: 'th-race',
          delta: '正在检查 acp_client.go 路由表',
          subagentId: 'meta:tc-race-1',
        },
      }),
    );
    view = applySessionFrame(
      view,
      makeBaseFrame({
        seq: '3',
        timestampUnixMs: '1765000010800',
        event: 'toolCallStarted',
        toolCallStarted: {
          toolCallId: 'sub-inner-tc-1',
          toolName: 'read_file',
          inputJson: JSON.stringify({ path: 'internal/harness/external/acp_client.go' }),
          subagentId: 'meta:tc-race-1',
          parentToolCallId: 'tc-race-1',
          linkedSubagentId: '',
          recognitionTier: 'meta_transcript',
          toolMeta: null,
        },
      }),
    );
    view = applySessionFrame(
      view,
      makeBaseFrame({
        seq: '4',
        timestampUnixMs: '1765000011000',
        event: 'textDelta',
        textDelta: {
          itemId: 'msg-race',
          delta: '已发现路由丢帧点',
          subagentId: 'meta:tc-race-1',
        },
      }),
    );

    // 3. 随后父工具收到 L1 SessionReference（linkedSubagentId=child-l1-race）与 subagentUpdated
    view = applySessionFrame(
      view,
      makeBaseFrame({
        seq: '5',
        timestampUnixMs: '1765000011200',
        event: 'toolCallStarted',
        toolCallStarted: {
          toolCallId: 'tc-race-1',
          toolName: 'Agent',
          inputJson: JSON.stringify({
            role: '架构调研员',
            prompt: '追踪 ACP 子代理事件流',
          }),
          subagentId: '',
          parentToolCallId: '',
          linkedSubagentId: 'child-l1-race',
          recognitionTier: 'acp_native',
          toolMeta: null,
        },
      }),
    );
    view = applySessionFrame(
      view,
      makeBaseFrame({
        seq: '6',
        timestampUnixMs: '1765000011300',
        event: 'subagentUpdated',
        subagentUpdated: {
          subagent: {
            subagentId: 'child-l1-race',
            parentSubagentId: '',
            parentToolCallId: 'tc-race-1',
            recognitionTier: 'acp_native',
            title: '架构调研员',
            description: '追踪 ACP 子代理事件流',
            state: 'running',
            canCancel: true,
            cwd: '/repo/main',
            updatedUnixMs: '1765000011300',
            modelId: '',
            modelProvider: '',
          },
        },
      }),
    );
    // 4. 迟到的 meta:tc-race-1 文本帧与不带 sender/recipient 的 subagentMessage chunk 也必须归入 child-l1-race
    view = applySessionFrame(
      view,
      makeBaseFrame({
        seq: '7',
        timestampUnixMs: '1765000011500',
        event: 'textDelta',
        textDelta: {
          itemId: 'msg-race-2',
          delta: '，准备进入修复阶段',
          subagentId: 'meta:tc-race-1',
        },
      }),
    );
    view = applySessionFrame(
      view,
      makeBaseFrame({
        seq: '8',
        timestampUnixMs: '1765000011600',
        event: 'subagentMessage',
        subagentMessage: {
          messageId: 'sm-chunk-1',
          senderSubagentId: 'child-l1-race',
          recipientSubagentId: '',
          content: '同步进展：',
          isChunk: false,
        },
      }),
    );
    view = applySessionFrame(
      view,
      makeBaseFrame({
        seq: '9',
        timestampUnixMs: '1765000011700',
        event: 'subagentMessage',
        subagentMessage: {
          messageId: 'sm-chunk-1',
          senderSubagentId: '',
          recipientSubagentId: '',
          content: '3 个文件已定位',
          isChunk: true,
        },
      }),
    );

    // 验证仅存在 1 个规范 child-l1-race 条目，无 meta:* 双卡片残留，且完整保留了所有前置与后续步骤
    expect(view.externalSubagents).toHaveLength(1);
    const mergedSub = view.externalSubagents[0];
    expect(mergedSub.subagentId).toBe('child-l1-race');
    expect(mergedSub.parentToolCallId).toBe('tc-race-1');
    expect(mergedSub.items.some((i) => i.kind === 'thinking')).toBe(true);
    expect(
      mergedSub.items.some((i) => i.kind === 'tool_call' && i.toolCallId === 'sub-inner-tc-1'),
    ).toBe(true);
    expect(
      mergedSub.items.some(
        (i) => i.kind === 'assistant' && i.text.includes('同步进展：3 个文件已定位'),
      ),
    ).toBe(true);

    // 即使视图打开时传入的是旧别名 meta:tc-race-1 或 tool-tc-race-1，也应自动命中 child-l1-race 渲染完整时间线
    useSessionStore.setState((prev) => ({
      ...prev,
      activeSessionId: 'sess-parent',
      view,
    }));
    const htmlFromMetaAlias = renderToStaticMarkup(
      React.createElement(SubagentConversationView, {
        subagentId: 'meta:tc-race-1',
        onBack: () => undefined,
      }),
    );
    const plainFromMetaAlias = htmlFromMetaAlias.replace(/<[^>]+>/g, '');
    expect(plainFromMetaAlias).toContain('架构调研员');
    expect(plainFromMetaAlias).toContain('acp_client.go');
    expect(plainFromMetaAlias).toContain('已发现路由丢帧点');
    expect(plainFromMetaAlias).toContain('同步进展：3 个文件已定位');
    expect(htmlFromMetaAlias).toContain('data-slot="subagent-live-progress"');
  });

  it('BUG 0040 回归：快照重水合还原已完成历史轮次的 SubAgent 时间线，且 L3 运行中 toolCallDelta 实时渲染', () => {
    // 1. 快照重水合（已提交历史轮次 + 归并的历史子代理帧）
    const snapRes: GetSessionSnapshotResponse__Output = {
      deliveryQueue: null,
      session: {
        ...makeParentSession(),
        turnStatus: 'TURN_STATUS_COMPLETED',
        activeTurnId: '',
      },
      messages: [
        {
          requestedModel: null,
          messageId: 'msg-user-1',
          sessionId: 'sess-parent',
          turnId: 'turn-hist',
          role: 'MESSAGE_ROLE_USER',
          seq: '1',
          createdUnixMs: '1765000010000',
          segmentId: '0',
          segmentProviderId: '',
          segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
          segmentAccountId: '',
          blocks: [{ block: 'text', text: { text: '请派发子代理检查存储层' } }],
        },
        {
          requestedModel: null,
          messageId: 'msg-asst-1',
          sessionId: 'sess-parent',
          turnId: 'turn-hist',
          role: 'MESSAGE_ROLE_ASSISTANT',
          seq: '20',
          createdUnixMs: '1765000020000',
          segmentId: '0',
          segmentProviderId: '',
          segmentHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
          segmentAccountId: '',
          blocks: [
            {
              block: 'toolUse',
              toolUse: {
                toolCallId: 'tc-hist-1',
                toolName: 'invoke_subagent',
                inputJson: JSON.stringify({ Role: '存储审计员', Prompt: '检查快照恢复逻辑' }),
                toolMeta: null,
              },
            },
            {
              block: 'toolResult',
              toolResult: {
                toolCallId: 'tc-hist-1',
                toolName: 'invoke_subagent',
                output: JSON.stringify({ status: 'completed' }),
                isError: false,
                toolMeta: null,
              },
            },
            { block: 'text', text: { text: '子代理已汇报完毕。' } },
          ],
        },
      ],
      recentEvents: [
        makeBaseFrame({
          seq: '2',
          turnId: 'turn-hist',
          timestampUnixMs: '1765000011000',
          event: 'toolCallStarted',
          toolCallStarted: {
            toolCallId: 'tc-hist-1',
            toolName: 'invoke_subagent',
            inputJson: JSON.stringify({ Role: '存储审计员', Prompt: '检查快照恢复逻辑' }),
            subagentId: '',
            parentToolCallId: '',
            linkedSubagentId: 'sub-hist-1',
            recognitionTier: 'acp_native',
            toolMeta: null,
          },
        }),
        makeBaseFrame({
          seq: '3',
          turnId: 'turn-hist',
          timestampUnixMs: '1765000012000',
          event: 'thinkingDelta',
          thinkingDelta: {
            itemId: 'th-1',
            delta: '检查 event_repo.go 快照事务',
            subagentId: 'sub-hist-1',
          },
        }),
        makeBaseFrame({
          seq: '4',
          turnId: 'turn-hist',
          timestampUnixMs: '1765000013000',
          event: 'toolCallStarted',
          toolCallStarted: {
            toolCallId: 'sub-hist-tc-1',
            toolName: 'read_file',
            inputJson: JSON.stringify({ path: 'internal/storage/event_repo.go' }),
            subagentId: 'sub-hist-1',
            parentToolCallId: '',
            linkedSubagentId: '',
            recognitionTier: 'acp_native',
            toolMeta: null,
          },
        }),
        makeBaseFrame({
          seq: '5',
          turnId: 'turn-hist',
          timestampUnixMs: '1765000014000',
          event: 'toolCallCompleted',
          toolCallCompleted: {
            toolCallId: 'sub-hist-tc-1',
            toolName: 'read_file',
            output: 'package storage',
            isError: false,
            durationMs: '9',
            subagentId: 'sub-hist-1',
            linkedSubagentId: '',
            toolMeta: null,
          },
        }),
        makeBaseFrame({
          seq: '6',
          turnId: 'turn-hist',
          timestampUnixMs: '1765000015000',
          event: 'textDelta',
          textDelta: {
            itemId: 'txt-1',
            delta: '已补齐历史子代理时间线回放。',
            subagentId: 'sub-hist-1',
          },
        }),
      ],
      pendingApprovals: [],
      latestSeq: '100',
      hasMoreMessages: false,
      oldestMessageSeq: '1',
      recap: null,
      recapStatus: null,
      externalSubagents: [
        {
          subagentId: 'sub-hist-1',
          parentSubagentId: '',
          parentToolCallId: 'tc-hist-1',
          recognitionTier: 'acp_native',
          title: '存储审计员',
          description: '检查快照恢复逻辑',
          state: 'idle',
          canCancel: false,
          cwd: '/repo/main',
          updatedUnixMs: '1765000019000',
          modelId: '',
          modelProvider: '',
        },
      ],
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

    const hydrated = hydrateSessionSnapshot(snapRes);
    const parentTool = hydrated.items.find(
      (i): i is ToolCallTimelineItem => i.kind === 'tool_call' && i.toolCallId === 'tc-hist-1',
    );
    expect(parentTool?.linkedSubagentId).toBe('sub-hist-1');
    expect(hydrated.externalSubagents).toHaveLength(1);
    expect(hydrated.externalSubagents[0].items.map((i) => i.kind)).toEqual([
      'thinking',
      'tool_call',
      'assistant',
    ]);

    // 2. L3 运行中工具通过 toolCallDelta 推流输出时，buildSubagentTimelineTurn 应实时呈现流式输出
    let l3View = createEmptySessionViewState();
    l3View = { ...l3View, session: makeParentSession() };
    l3View = applySessionFrame(
      l3View,
      makeBaseFrame({
        seq: '1',
        event: 'toolCallStarted',
        toolCallStarted: {
          toolCallId: 'tc-l3-stream',
          toolName: 'spawn_agent',
          inputJson: JSON.stringify({ role: '编译检查员', prompt: '执行类型校验与构建' }),
          subagentId: '',
          parentToolCallId: '',
          linkedSubagentId: '',
          recognitionTier: 'heuristic',
          toolMeta: null,
        },
      }),
    );
    l3View = applySessionFrame(
      l3View,
      makeBaseFrame({
        seq: '2',
        event: 'toolCallDelta',
        toolCallDelta: {
          toolCallId: 'tc-l3-stream',
          toolName: 'spawn_agent',
          outputDelta: '步骤 1/2：正在扫描 TypeScript 编译错误…',
          isStderr: false,
          subagentId: '',
        },
      }),
    );
    const l3ParentTool = l3View.items[0] as ToolCallTimelineItem;
    const l3Turn = buildSubagentTimelineTurn({
      subagentId: l3ParentTool.id,
      externalSubagent: null,
      parentTool: l3ParentTool,
    });
    expect(l3Turn.status).toBe('running');
    expect(l3Turn.items.map((i) => i.kind)).toEqual(['user', 'assistant']);
    expect((l3Turn.items[1] as { text: string }).text).toContain(
      '步骤 1/2：正在扫描 TypeScript 编译错误…',
    );
  });

  it('外部 SubAgent 运行态实时展示且无论运行中或完成后均显示执行的 Harness 图标而非打勾', () => {
    const parentSession = makeParentSession({
      harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
      providerId: 'claude-code',
      modelId: 'claude-sonnet-4-6',
      turnStatus: 'TURN_STATUS_RUNNING',
    });

    // 1. 首次宣告无 state 字段或 state='in_progress' 时，活跃回合中必须视为 running 直接展现于看板（绝不折叠到已完成）
    const liveView = {
      ...createEmptySessionViewState(),
      session: parentSession,
      turnStatus: 'TURN_STATUS_RUNNING' as const,
      externalSubagents: [
        {
          subagentId: 'claude-task:tu-1',
          parentSubagentId: '',
          parentToolCallId: 'tu-1',
          recognitionTier: 'meta_transcript',
          title: '代码库检索员',
          description: '排查实时看板渲染链路',
          state: '',
          canCancel: false,
          cwd: '/repo/main',
          createdUnixMs: 1_765_000_000_000,
          updatedUnixMs: 1_765_000_005_000,
          activities: [],
          items: [],
          latestText: '',
        },
      ],
    };
    const liveSnap = selectLiveOverviewSnapshot({
      view: liveView,
      now: 1_765_000_010_000,
    });
    expect(liveSnap.agentsAndWatchers.subAgents).toHaveLength(1);
    expect(liveSnap.agentsAndWatchers.subAgents[0]).toMatchObject({
      status: 'running',
      harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
      providerId: 'claude-code',
    });
    const liveHtml = renderToStaticMarkup(
      React.createElement(AgentsCard, { agents: liveSnap.agentsAndWatchers }),
    );
    expect(liveHtml).toContain('代码库检索员');
    expect(liveHtml).toContain('data-brand-id="claudecode"');
    expect(liveHtml).not.toContain('data-slot="board-completed"');

    // 2. 子代理完成后仍保留执行的 Harness 图标（claudecode），严禁降级成打勾图标（lucide-check）
    const doneView = {
      ...liveView,
      turnStatus: 'TURN_STATUS_COMPLETED' as const,
      externalSubagents: [
        {
          ...liveView.externalSubagents[0],
          state: 'idle',
        },
      ],
    };
    const doneSnap = selectLiveOverviewSnapshot({
      view: doneView,
      now: 1_765_000_020_000,
    });
    expect(doneSnap.agentsAndWatchers.subAgents[0]).toMatchObject({
      status: 'done',
      harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
      providerId: 'claude-code',
    });
    // 直接渲染已完成的单行（展开态下不走 BoardCompleted 懒挂载以核验实际图标节点）
    const doneRowAgents = {
      ...doneSnap.agentsAndWatchers,
      subAgents: [{ ...doneSnap.agentsAndWatchers.subAgents[0], status: 'running' as const }],
    };
    const runningBrandHtml = renderToStaticMarkup(
      React.createElement(AgentsCard, { agents: doneRowAgents }),
    );
    expect(runningBrandHtml).toContain('data-brand-id="claudecode"');
    expect(runningBrandHtml).not.toContain('lucide-check');

    // 3. 纯 L3 tool_delegate 在 Claude/Antigravity 会话下同样继承父 Harness 图标，且无 Harness 信息时已完成也退回 Bot 而非打勾
    const delegateTool: ToolCallTimelineItem = {
      id: 'tool-tc-agy-1',
      kind: 'tool_call',
      turnId: 'turn-1',
      toolCallId: 'tc-agy-1',
      toolName: 'invoke_subagent',
      inputJson: JSON.stringify({ Role: '调研员', TypeName: 'research', Prompt: '分析设计稿' }),
      output: '',
      isError: false,
      status: 'running',
      timestampUnixMs: 1_765_000_000_000,
      activity: classifyActivityStep(
        'invoke_subagent',
        JSON.stringify({ Role: '调研员', TypeName: 'research', Prompt: '分析设计稿' }),
      ),
    };
    const agySnap = selectLiveOverviewSnapshot({
      view: {
        ...createEmptySessionViewState(),
        session: makeParentSession({
          harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
          providerId: 'antigravity',
        }),
        turnStatus: 'TURN_STATUS_RUNNING',
        items: [delegateTool],
      },
      now: 1_765_000_008_000,
    });
    expect(agySnap.agentsAndWatchers.subAgents[0]).toMatchObject({
      kind: 'tool_delegate',
      status: 'running',
      harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
      providerId: 'antigravity',
    });
    const agyHtml = renderToStaticMarkup(
      React.createElement(AgentsCard, { agents: agySnap.agentsAndWatchers }),
    );
    expect(agyHtml).toContain('data-brand-id="antigravity"');
    expect(agyHtml).not.toContain('lucide-check');
  });

  it('Antigravity 异步 invoke_subagent 在 30ms 无输出完成后仍于运行期实时展示于看板，并在回合结算与跨轮次时精准收敛', () => {
    // 1. 兼容旧 Daemon / 纯 L3 场景：agy acp 的 invoke_subagent 30ms 返回 completed 且无 rawOutput（childId 为空），
    //    在活跃回合期间必须保持 running 展现于看板在线区与只读子代理视图，且耗时随实时时钟推进而非锁死 0s。
    const agyInvokeTool: ToolCallTimelineItem = {
      id: 'tool-call_agy_1',
      kind: 'tool_call',
      turnId: 'turn-agy-1',
      toolCallId: 'call_agy_1',
      toolName: 'invoke_subagent',
      inputJson: JSON.stringify({
        Model: 'flash_lite',
        Role: 'File Reader',
        TypeName: 'research',
        Prompt: 'Read hello.txt and summarize',
      }),
      output: '',
      isError: false,
      status: 'completed',
      durationMs: 30,
      timestampUnixMs: 1_765_000_000_000,
      recognitionTier: 'heuristic',
      activity: classifyActivityStep(
        'invoke_subagent',
        JSON.stringify({
          Model: 'flash_lite',
          Role: 'File Reader',
          TypeName: 'research',
          Prompt: 'Read hello.txt and summarize',
        }),
        '',
        null,
        { recognitionTier: 'heuristic' },
      ),
    };

    const liveFallbackView = {
      ...createEmptySessionViewState(),
      session: makeParentSession({
        harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
        providerId: 'antigravity',
        turnStatus: 'TURN_STATUS_RUNNING',
        activeTurnId: 'turn-agy-1',
      }),
      activeTurnId: 'turn-agy-1',
      turnStatus: 'TURN_STATUS_RUNNING' as const,
      activeTurn: {
        turnId: 'turn-agy-1',
        status: 'running' as const,
        items: [agyInvokeTool],
        startedUnixMs: 1_765_000_000_000,
      },
      items: [agyInvokeTool],
    };

    const liveFallbackSnap = selectLiveOverviewSnapshot({
      view: liveFallbackView,
      now: 1_765_000_009_000,
    });
    expect(liveFallbackSnap.agentsAndWatchers.subAgents).toHaveLength(1);
    expect(liveFallbackSnap.agentsAndWatchers.subAgents[0]).toMatchObject({
      kind: 'tool_delegate',
      role: 'File Reader',
      agentType: 'research',
      status: 'running',
      elapsedLabel: '9s',
      harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
      providerId: 'antigravity',
    });

    const liveFallbackBoardHtml = renderToStaticMarkup(
      React.createElement(AgentsCard, { agents: liveFallbackSnap.agentsAndWatchers }),
    );
    expect(liveFallbackBoardHtml).toContain('File Reader');
    expect(liveFallbackBoardHtml).toContain('data-brand-id="antigravity"');
    expect(liveFallbackBoardHtml).not.toContain('data-slot="board-completed"');

    // 只读子代理观察视图在无 externalSubagent 时同样准确呈现运行态
    useSessionStore.setState((prev) => ({
      ...prev,
      activeSessionId: 'sess-parent',
      view: liveFallbackView,
    }));
    const fallbackDetailHtml = renderToStaticMarkup(
      React.createElement(SubagentConversationView, {
        subagentId: agyInvokeTool.id,
        onBack: () => undefined,
      }),
    );
    expect(fallbackDetailHtml).toContain('运行中');

    // 2. 跨轮隔离：第 1 轮已提交为 completed 后，即便第 2 轮进入 TURN_STATUS_RUNNING，
    //    第 1 轮的历史 invoke_subagent 绝不得倒退复活为 running。
    const turn2View = {
      ...liveFallbackView,
      activeTurnId: 'turn-agy-2',
      turnStatus: 'TURN_STATUS_RUNNING' as const,
      committedTurns: [
        {
          turnId: 'turn-agy-1',
          status: 'completed' as const,
          items: [agyInvokeTool],
          startedUnixMs: 1_765_000_000_000,
          settledUnixMs: 1_765_000_020_000,
        },
      ],
      activeTurn: {
        turnId: 'turn-agy-2',
        status: 'running' as const,
        items: [],
        startedUnixMs: 1_765_000_030_000,
      },
      items: [agyInvokeTool],
    };
    const turn2Snap = selectLiveOverviewSnapshot({
      view: turn2View,
      now: 1_765_000_035_000,
    });
    expect(turn2Snap.agentsAndWatchers.subAgents).toHaveLength(1);
    expect(turn2Snap.agentsAndWatchers.subAgents[0]?.status).toBe('done');

    // 3. 新 Daemon 发射 agy-subagent:<tcID> 与工具返回 conversationId 共存时严格去重为单条在线卡片。
    const agyToolWithOutput: ToolCallTimelineItem = {
      ...agyInvokeTool,
      output: JSON.stringify({ conversationId: 'conv-agy-99' }),
      activity: classifyActivityStep(
        'invoke_subagent',
        agyInvokeTool.inputJson,
        JSON.stringify({ conversationId: 'conv-agy-99' }),
        null,
        { recognitionTier: 'heuristic' },
      ),
    };
    const syncedSnap = selectLiveOverviewSnapshot({
      view: {
        ...liveFallbackView,
        items: [agyToolWithOutput],
        externalSubagents: [
          {
            subagentId: 'agy-subagent:call_agy_1',
            parentSubagentId: '',
            parentToolCallId: 'call_agy_1',
            recognitionTier: 'heuristic',
            title: 'File Reader',
            description: 'Read hello.txt and summarize',
            state: 'running',
            canCancel: false,
            cwd: '/repo/main',
            createdUnixMs: 1_765_000_000_000,
            updatedUnixMs: 1_765_000_001_000,
            activities: [],
            items: [],
            latestText: '',
          },
        ],
      },
      now: 1_765_000_010_000,
    });
    expect(syncedSnap.agentsAndWatchers.subAgents).toHaveLength(1);
    expect(syncedSnap.agentsAndWatchers.subAgents[0]).toMatchObject({
      id: 'agy-subagent:call_agy_1',
      kind: 'external_subagent',
      role: 'File Reader',
      agentType: 'research',
      status: 'running',
      harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
      providerId: 'antigravity',
    });

    // 4. 覆盖 ACP Title 前导动词（Run invoke_subagent）、browser_subagent 与 swarm(add/status) 分类
    expect(
      classifyActivityStep(
        'Run invoke_subagent',
        JSON.stringify({ Role: 'Title 回退校验员', Prompt: '检查标题识别' }),
      ).verb,
    ).toBe('subagent');
    expect(
      classifyActivityStep(
        'default_api:browser_subagent',
        JSON.stringify({ TaskName: '页面巡检', Task: '核验看板布局' }),
      ),
    ).toMatchObject({
      verb: 'subagent',
      subagent: { role: '页面巡检', prompt: '核验看板布局' },
    });
    expect(
      classifyActivityStep('swarm', JSON.stringify({ action: 'add', name: 'auditor', brief: '审查' }))
        .verb,
    ).toBe('subagent');
    expect(classifyActivityStep('swarm', JSON.stringify({ action: 'status' })).verb).not.toBe(
      'subagent',
    );
  });
});

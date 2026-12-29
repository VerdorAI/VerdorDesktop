import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  normalizePendingApproval,
  type PendingApproval__Output,
  type SessionRuntimeState__Output,
  type SessionSummary__Output,
} from '@shared/types/index';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  applySessionFrame,
  createEmptySessionViewState,
  type TimelineTurn,
} from '@/entities/timeline/index';
import {
  buildDirectAskQuestionApprovalPayload,
  canApprovalAcceptDirectTextReply,
  findPendingTurnAskQuestion,
  hasPendingAskQuestionDecision,
  isAskUserQuestionToolName,
} from '@/features/approval/index';
import { buildSidebarStatusSections, hasPendingTimelineDecision } from '@/features/sidebar/projectTreeHelpers';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useSessionStore } from '@/stores/session.store';

function makeSummary(overrides: Partial<SessionSummary__Output> = {}): SessionSummary__Output {
  return {
    sessionId: 'sess-ask-opt',
    title: '修复对话 Timeline 部分 BUG',
    workspaceRoot: '/work/VerdorDesktop',
    effectiveCwd: '/work/VerdorDesktop',
    worktreePath: '',
    worktreeBranch: '',
    harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
    harnessCapabilities: null,
    externalSessionId: '',
    instructionMeta: null,
    latestSeq: '10',
    activeTurnId: '',
    turnStatus: 'TURN_STATUS_COMPLETED',
    createdUnixMs: '1765000000000',
    updatedUnixMs: '1765000000000',
    modelProvider: 'google',
    modelId: 'gemini-3-pro',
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
    lastReadSeq: '10',
    pendingContextDeltaCount: 0,
    pinned: false,
    archivedUnixMs: '0',
    hasArchiveSnapshot: false,
    archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED',
    forkedFromSessionId: '',
    providerId: 'antigravity',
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
    waitingForDecision: true,
    foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
    editDiff: null,
    ...overrides,
  };
}

function makeAskTurn(turnId = 'turn-ask-1'): TimelineTurn {
  return {
    turnId,
    status: 'completed',
    startedUnixMs: 1_000,
    settledUnixMs: 1_500,
    items: [
      {
        id: 'u-1',
        kind: 'user',
        turnId,
        text: '请排查 Timeline 的问题',
        timestampUnixMs: 1_000,
      },
      {
        id: 'tc-ask-1',
        kind: 'tool_call',
        turnId,
        toolCallId: 'tc-ask-1',
        toolName: 'ask_question',
        inputJson: JSON.stringify({
          questions: [
            {
              id: 'q1',
              question: '这次 BUG 属于哪类现象？',
              options: [{ label: '视觉布局' }, { label: '状态同步' }],
            },
          ],
        }),
        output: '',
        status: 'running',
        isError: false,
        timestampUnixMs: 1_200,
        activity: {
          verb: 'question',
          verbLabel: { active: '等待回答', done: '已提问' },
          target: '这次 BUG 属于哪类现象？',
        },
      },
    ],
  };
}

function makeRuntimeState(
  overrides: Partial<SessionRuntimeState__Output> = {},
): SessionRuntimeState__Output {
  return {
    revision: '5',
    activeTurnId: '',
    turnStatus: 'TURN_STATUS_COMPLETED',
    waitingForDecision: true,
    waitingDecisionTurnId: 'turn-ask-1',
    harnessState: 'HARNESS_RUNTIME_STATE_ACTIVE',
    modeSwitchPending: false,
    workspaceSyncPending: false,
    interruptPending: false,
    queue: null,
    approvalExecutions: [],
    turnEndArchivePending: false,
    turnEndArchiveAction: 'ARCHIVE_WORKTREE_ACTION_UNSPECIFIED',
    promptSuggestion: '',
    promptSuggestionTurnId: '',
    foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
    asyncWait: null,
    lastMainActivityUnixMs: '0',
    ...overrides,
  };
}

function makeBlockingAskApproval(
  overrides: Partial<PendingApproval__Output> = {},
): PendingApproval__Output {
  return normalizePendingApproval({
    approvalId: 'apr-ask-1',
    sessionId: 'sess-ask-opt',
    turnId: 'turn-blocking-1',
    toolCallId: 'tc-blocking-ask-1',
    toolName: 'AskUserQuestion',
    inputJson: JSON.stringify({
      questions: [
        {
          id: 'q_scope',
          question: '优先修复哪一个模块？',
          options: [{ label: 'Timeline' }, { label: 'Sidebar' }],
        },
      ],
    }),
    reason: '等待你的回答',
    supportsRewrite: true,
    createdUnixMs: '1765000001000',
    originSessionId: '',
    syncProjectIds: [],
    expandsParentScope: false,
    interactionKind: 'select',
    options: ['Timeline', 'Sidebar'],
    placeholder: '',
    prefill: '',
    ...overrides,
  });
}

describe('AskQuestion 启用后直接发送消息：0ms 乐观异步清除「需处理」并支持无损回滚', () => {
  beforeEach(() => {
    useSessionStore.getState().reset();
  });

  afterEach(() => {
    useSessionStore.getState().reset();
    resetVerdorClientForTests();
  });

  it('非阻塞 ask_question 下直接乐观发送消息：0ms 立即关闭问答卡与侧栏「需处理」切入「进行中」，拒单时精准还原', async () => {
    const summary = makeSummary({ waitingForDecision: true });
    const askTurn = makeAskTurn('turn-ask-1');
    const runtimeState = makeRuntimeState({
      revision: '5',
      waitingForDecision: true,
      waitingDecisionTurnId: 'turn-ask-1',
    });

    const baseView = {
      ...createEmptySessionViewState(),
      session: summary,
      committedTurns: [askTurn],
      activeTurn: null,
      items: askTurn.items,
      latestSeq: '10',
      turnStatus: 'TURN_STATUS_COMPLETED' as const,
      runtimeState,
    };

    useSessionStore.setState({
      sessions: [summary],
      activeSessionId: summary.sessionId,
      view: baseView,
      committedTurns: [askTurn],
      activeTurn: null,
      pendingDecisionBySession: { [summary.sessionId]: 1 },
    });

    // 发送前：Sidebar 位于「需处理」，问答浮层开启
    const beforeSections = buildSidebarStatusSections({
      sessions: useSessionStore.getState().sessions,
      activeSessionId: summary.sessionId,
      pendingDecisionBySession: useSessionStore.getState().pendingDecisionBySession,
      sessionReadSeq: { [summary.sessionId]: 10 },
    });
    expect(beforeSections[0]?.id).toBe('attention');
    expect(
      findPendingTurnAskQuestion(
        useSessionStore.getState().committedTurns,
        useSessionStore.getState().activeTurn,
        {
          runtimeWaitingForDecision: true,
          runtimeWaitingDecisionTurnId: 'turn-ask-1',
        },
      ),
    ).not.toBeNull();

    // 0ms 乐观直接发送消息（不等待 Daemon 响应）
    useSessionStore.getState().recordOptimisticUserTurn({
      sessionId: summary.sessionId,
      clientCmdId: 'cmd-direct-reply-1',
      prompt: '直接排查 Timeline 乐观异步问题',
    });

    const afterOpt = useSessionStore.getState();
    expect(afterOpt.activeTurn?.status).toBe('running');
    expect(afterOpt.view.runtimeState?.waitingForDecision).toBe(false);
    expect(afterOpt.view.runtimeState?.waitingDecisionTurnId).toBe('');
    // 保留原 revision 不递增，确保 Daemon 后续权威帧可无条件覆写
    expect(afterOpt.view.runtimeState?.revision).toBe('5');
    expect(afterOpt.view.session?.waitingForDecision).toBe(false);
    expect(afterOpt.sessions[0]?.waitingForDecision).toBe(false);
    expect(afterOpt.sessions[0]?.turnStatus).toBe('TURN_STATUS_RUNNING');
    expect(afterOpt.pendingDecisionBySession[summary.sessionId]).toBeUndefined();

    // 问答卡片 0ms 立即消失，Sidebar 0ms 切入「进行中」
    expect(
      findPendingTurnAskQuestion(afterOpt.committedTurns, afterOpt.activeTurn, {
        runtimeWaitingForDecision: afterOpt.view.runtimeState?.waitingForDecision,
        runtimeWaitingDecisionTurnId: afterOpt.view.runtimeState?.waitingDecisionTurnId,
      }),
    ).toBeNull();
    expect(
      hasPendingTimelineDecision(
        afterOpt.committedTurns,
        afterOpt.activeTurn,
        afterOpt.view.pendingApprovals,
        afterOpt.view.runtimeState,
      ),
    ).toBe(false);

    const optSections = buildSidebarStatusSections({
      sessions: afterOpt.sessions,
      activeSessionId: summary.sessionId,
      isActiveTurnRunning: afterOpt.activeTurn?.status === 'running',
      pendingDecisionBySession: afterOpt.pendingDecisionBySession,
      sessionReadSeq: { [summary.sessionId]: 10 },
    });
    expect(optSections.map((s) => s.id)).toEqual(['running']);

    // 在途期间若旧 ListSessions 刷新或迟到 sessionChanged(updated, waitingForDecision=true) 抵达，均不得把侧栏反写回「需处理」
    setVerdorClientForTests({
      listSessions: vi.fn().mockResolvedValue([
        makeSummary({
          waitingForDecision: true,
          foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
          editDiff: null,
          turnStatus: 'TURN_STATUS_COMPLETED',
          latestSeq: '10',
        }),
      ]),
    } as unknown as VerdorClient);
    await useSessionStore.getState().refreshSessions();
    useSessionStore.getState().handleNotice({
      noticeSeq: '1',
      timestampUnixMs: String(Date.now()),
      payload: 'sessionChanged',
      sessionChanged: {
        sessionId: summary.sessionId,
        action: 'updated',
        title: summary.title,
        turnStatus: 'TURN_STATUS_COMPLETED',
        latestSeq: '10',
        waitingForDecision: true,
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_UNSPECIFIED',
        editDiff: null,
        spawnedBySessionId: '',
        previewSummary: '',
        errorSummary: '',
      },
    } as never);
    expect(useSessionStore.getState().pendingDecisionBySession[summary.sessionId]).toBeUndefined();
    expect(useSessionStore.getState().sessions[0]?.waitingForDecision).toBe(false);
    expect(useSessionStore.getState().sessions[0]?.turnStatus).toBe('TURN_STATUS_RUNNING');

    // 模拟后台预检拒单/发送失败 -> 回滚乐观回合，问答卡与侧栏「需处理」必须完整恢复（守住 BUG 0159）
    useSessionStore.getState().rollbackOptimisticUserTurn(summary.sessionId, 'cmd-direct-reply-1');
    const afterRollback = useSessionStore.getState();
    expect(afterRollback.activeTurn).toBeNull();
    expect(afterRollback.view.runtimeState?.waitingForDecision).toBe(true);
    expect(afterRollback.view.runtimeState?.waitingDecisionTurnId).toBe('turn-ask-1');
    expect(afterRollback.view.session?.waitingForDecision).toBe(true);
    expect(afterRollback.sessions[0]?.waitingForDecision).toBe(true);
    expect(afterRollback.pendingDecisionBySession[summary.sessionId]).toBe(1);
    expect(
      findPendingTurnAskQuestion(afterRollback.committedTurns, afterRollback.activeTurn, {
        runtimeWaitingForDecision: afterRollback.view.runtimeState?.waitingForDecision,
        runtimeWaitingDecisionTurnId: afterRollback.view.runtimeState?.waitingDecisionTurnId,
      }),
    ).not.toBeNull();
  });

  it('Daemon 下发 userTurnCommitted 与 runtimeStateChanged(false) 后彻底清除 waitingForDecision，不被陈旧 view.session 锁死', () => {
    const summary = makeSummary({ waitingForDecision: true });
    const askTurn = makeAskTurn('turn-ask-1');
    let view = {
      ...createEmptySessionViewState(),
      session: summary,
      committedTurns: [askTurn],
      activeTurn: null,
      items: askTurn.items,
      latestSeq: '10',
      turnStatus: 'TURN_STATUS_COMPLETED' as const,
      runtimeState: makeRuntimeState({
        revision: '5',
        waitingForDecision: true,
        waitingDecisionTurnId: 'turn-ask-1',
      }),
    };

    // 1. 单独验证 reducer：runtimeStateChanged(false) 必须同步清掉 view.session.waitingForDecision
    const afterRt = applySessionFrame(view, {
      sessionId: summary.sessionId,
      seq: '0',
      turnId: 'turn-2',
      timestampUnixMs: '2000',
      event: 'runtimeStateChanged',
      runtimeStateChanged: {
        runtimeState: makeRuntimeState({
          revision: '6',
          activeTurnId: 'turn-2',
          turnStatus: 'TURN_STATUS_RUNNING',
          waitingForDecision: false,
          waitingDecisionTurnId: '',
        }),
      },
    });
    expect(afterRt.runtimeState?.waitingForDecision).toBe(false);
    expect(afterRt.session?.waitingForDecision).toBe(false);

    // 2. 验证 Store applyBatchedFrames 收到 userTurnCommitted + runtimeStateChanged(false) 后彻底退出「需处理」
    useSessionStore.setState({
      sessions: [summary],
      activeSessionId: summary.sessionId,
      view,
      committedTurns: [askTurn],
      activeTurn: null,
      pendingDecisionBySession: { [summary.sessionId]: 1 },
    });

    useSessionStore.getState().applyBatchedFrames([
      {
        sessionId: summary.sessionId,
        seq: '11',
        turnId: 'turn-2',
        timestampUnixMs: '2000',
        event: 'userTurnCommitted',
        userTurnCommitted: {
          messageId: 'msg-u2',
          clientCmdId: 'cmd-2',
          clientId: 'desktop',
          prompt: '直接继续',
          mentions: [],
          sourceDeliveryIds: [],
          attachments: [],
          requestedModel: null,
        },
      },
      {
        sessionId: summary.sessionId,
        seq: '0',
        turnId: 'turn-2',
        timestampUnixMs: '2001',
        event: 'runtimeStateChanged',
        runtimeStateChanged: {
          runtimeState: makeRuntimeState({
            revision: '6',
            activeTurnId: 'turn-2',
            turnStatus: 'TURN_STATUS_RUNNING',
            waitingForDecision: false,
            waitingDecisionTurnId: '',
          }),
        },
      },
    ]);

    const converged = useSessionStore.getState();
    expect(converged.view.session?.waitingForDecision).toBe(false);
    expect(converged.view.runtimeState?.waitingForDecision).toBe(false);
    expect(converged.sessions[0]?.waitingForDecision).toBe(false);
    expect(converged.pendingDecisionBySession[summary.sessionId]).toBeUndefined();
    expect(
      hasPendingAskQuestionDecision(converged.committedTurns, converged.activeTurn, {
        runtimeWaitingForDecision: converged.view.runtimeState?.waitingForDecision,
        runtimeWaitingDecisionTurnId: converged.view.runtimeState?.waitingDecisionTurnId,
      }),
    ).toBe(false);
  });

  it('阻塞审批式 AskUserQuestion（Claude Code / Codex）支持纯文本直答载荷构造、0ms 乐观隐藏审批与失败精准回滚', () => {
    const approval = makeBlockingAskApproval();
    const payload = buildDirectAskQuestionApprovalPayload(approval, '优先修 Timeline 状态同步');
    expect(payload.selectedValue).toBe('优先修 Timeline 状态同步');
    expect(payload.reason).toBe('优先修 Timeline 状态同步');
    expect(JSON.parse(payload.updatedInputJson ?? '{}')).toMatchObject({
      answers: {
        '优先修复哪一个模块？': '优先修 Timeline 状态同步',
      },
    });

    const summary = makeSummary({
      turnStatus: 'TURN_STATUS_RUNNING',
      activeTurnId: 'turn-blocking-1',
      waitingForDecision: true,
    });
    const baseView = {
      ...createEmptySessionViewState(),
      session: summary,
      activeTurnId: 'turn-blocking-1',
      turnStatus: 'TURN_STATUS_RUNNING' as const,
      pendingApprovals: [approval],
      runtimeState: makeRuntimeState({
        revision: '8',
        activeTurnId: 'turn-blocking-1',
        turnStatus: 'TURN_STATUS_RUNNING',
        waitingForDecision: true,
        waitingDecisionTurnId: 'turn-blocking-1',
      }),
    };

    useSessionStore.setState({
      sessions: [summary],
      activeSessionId: summary.sessionId,
      view: baseView,
      pendingApprovalIdsBySession: { [summary.sessionId]: [approval.approvalId] },
      pendingApprovalBySession: { [summary.sessionId]: 1 },
      pendingDecisionBySession: { [summary.sessionId]: 1 },
    });

    // 0ms 乐观隐藏该阻塞式提问审批
    const snap = useSessionStore
      .getState()
      .optimisticallyDismissPendingApproval(summary.sessionId, approval.approvalId);
    expect(snap).not.toBeNull();

    const afterDismiss = useSessionStore.getState();
    expect(afterDismiss.view.pendingApprovals).toHaveLength(0);
    expect(afterDismiss.pendingApprovalBySession[summary.sessionId]).toBe(0);
    expect(afterDismiss.pendingDecisionBySession[summary.sessionId]).toBeUndefined();
    expect(afterDismiss.view.runtimeState?.waitingForDecision).toBe(false);
    expect(afterDismiss.sessions[0]?.waitingForDecision).toBe(false);

    const sectionsWhileInFlight = buildSidebarStatusSections({
      sessions: afterDismiss.sessions,
      activeSessionId: summary.sessionId,
      isActiveTurnRunning: true,
      pendingApprovalBySession: afterDismiss.pendingApprovalBySession,
      pendingDecisionBySession: afterDismiss.pendingDecisionBySession,
      sessionReadSeq: { [summary.sessionId]: 10 },
    });
    expect(sectionsWhileInFlight.map((s) => s.id)).toEqual(['running']);

    // 模拟后台审批失败回滚：返回 true 且审批项与「需处理」完整恢复
    const restored = useSessionStore.getState().restoreOptimisticallyDismissedApproval(snap);
    expect(restored).toBe(true);
    const afterRestore = useSessionStore.getState();
    expect(afterRestore.view.pendingApprovals.map((a) => a.approvalId)).toEqual([
      approval.approvalId,
    ]);
    expect(afterRestore.pendingApprovalBySession[summary.sessionId]).toBe(1);
    expect(afterRestore.pendingDecisionBySession[summary.sessionId]).toBe(1);
    expect(afterRestore.view.runtimeState?.waitingForDecision).toBe(true);

    // 若随后收到服务端 approvalResolved 确认收敛，再次误调回滚返回 false 且绝不复活已裁决审批
    const snap2 = useSessionStore
      .getState()
      .optimisticallyDismissPendingApproval(summary.sessionId, approval.approvalId);
    useSessionStore.getState().handleNotice({
      noticeSeq: '2',
      timestampUnixMs: String(Date.now()),
      payload: 'approvalResolved',
      approvalResolved: {
        sessionId: summary.sessionId,
        approvalId: approval.approvalId,
        decision: 'APPROVAL_DECISION_KIND_ALLOW',
      },
    } as never);
    expect(useSessionStore.getState().restoreOptimisticallyDismissedApproval(snap2)).toBe(false);
    expect(useSessionStore.getState().view.pendingApprovals).toHaveLength(0);
    expect(useSessionStore.getState().pendingApprovalBySession[summary.sessionId]).toBe(0);
  });

  it('P0-1 回归：阻塞式 AskUserQuestion 携带同轮 running tool_call 时，乐观隐藏与审批终结均绝不复活为非阻塞问答卡，且兼容 Claude Code "User has answered" 与后端工具名集合', () => {
    const approval = makeBlockingAskApproval();
    const activeTurnWithRunningAsk: TimelineTurn = {
      turnId: 'turn-blocking-1',
      status: 'running',
      startedUnixMs: 1000,
      items: [
        { id: 'u-b1', kind: 'user', turnId: 'turn-blocking-1', text: '帮我查一下', timestampUnixMs: 1001 },
        {
          id: approval.toolCallId,
          kind: 'tool_call',
          turnId: 'turn-blocking-1',
          toolCallId: approval.toolCallId,
          toolName: approval.toolName,
          inputJson: approval.inputJson,
          output: '',
          isError: false,
          status: 'running',
          timestampUnixMs: 1002,
          activity: {
            verb: 'question',
            verbLabel: { active: '等待回复', done: '已回复' },
            target: 'AskUserQuestion',
          },
        },
      ],
    };
    const summary = makeSummary({
      turnStatus: 'TURN_STATUS_RUNNING',
      activeTurnId: 'turn-blocking-1',
      waitingForDecision: true,
    });
    const baseView = {
      ...createEmptySessionViewState(),
      session: summary,
      activeTurnId: 'turn-blocking-1',
      activeTurn: activeTurnWithRunningAsk,
      turnStatus: 'TURN_STATUS_RUNNING' as const,
      pendingApprovals: [approval],
      runtimeState: makeRuntimeState({
        revision: '9',
        activeTurnId: 'turn-blocking-1',
        turnStatus: 'TURN_STATUS_RUNNING',
        waitingForDecision: true,
        waitingDecisionTurnId: 'turn-blocking-1',
      }),
    };
    useSessionStore.setState({
      sessions: [summary],
      activeSessionId: summary.sessionId,
      view: baseView,
      activeTurn: activeTurnWithRunningAsk,
      pendingApprovalIdsBySession: { [summary.sessionId]: [approval.approvalId] },
      pendingApprovalBySession: { [summary.sessionId]: 1 },
      pendingDecisionBySession: { [summary.sessionId]: 1 },
    });

    // 1. 0ms 乐观隐藏后，store 暴露 dismissed toolCallId，防止同轮 running tool_call 降级复活为 mode="turn" 卡片
    useSessionStore
      .getState()
      .optimisticallyDismissPendingApproval(summary.sessionId, approval.approvalId);
    const afterDismiss = useSessionStore.getState();
    const dismissedIds = new Set(
      afterDismiss.optimisticallyDismissedQuestionToolIdsBySession[summary.sessionId] ?? [],
    );
    expect(dismissedIds.has(approval.toolCallId)).toBe(true);
    expect(
      findPendingTurnAskQuestion(afterDismiss.committedTurns, afterDismiss.activeTurn, {
        dismissedQuestionToolIds: dismissedIds,
        runtimeWaitingForDecision: afterDismiss.view.runtimeState?.waitingForDecision,
        runtimeWaitingDecisionTurnId: afterDismiss.view.runtimeState?.waitingDecisionTurnId,
      }),
    ).toBeNull();
    expect(
      hasPendingAskQuestionDecision(afterDismiss.committedTurns, afterDismiss.activeTurn, {
        dismissedQuestionToolIds: dismissedIds,
        runtimeWaitingForDecision: afterDismiss.view.runtimeState?.waitingForDecision,
        runtimeWaitingDecisionTurnId: afterDismiss.view.runtimeState?.waitingDecisionTurnId,
      }),
    ).toBe(false);

    // 2. 审批裁决后，带 approvalGranted 或 approval_resolved 或 Claude Code "User has answered" 均视为已终结
    const settledWithClaudeOutput: TimelineTurn = {
      ...activeTurnWithRunningAsk,
      status: 'completed',
      items: [
        activeTurnWithRunningAsk.items[0]!,
        {
          ...(activeTurnWithRunningAsk.items[1] as Extract<TimelineTurn['items'][number], { kind: 'tool_call' }>),
          status: 'completed',
          output: 'User has answered your questions: "优先修复哪一个模块？"="Timeline". You can now continue.',
        },
      ],
    };
    expect(findPendingTurnAskQuestion([settledWithClaudeOutput], null)).toBeNull();
    expect(hasPendingAskQuestionDecision([settledWithClaudeOutput], null)).toBe(false);

    const settledByApprovalDeny: TimelineTurn = {
      ...activeTurnWithRunningAsk,
      status: 'completed',
      items: [
        ...activeTurnWithRunningAsk.items,
        {
          id: 'apr-res-1',
          kind: 'approval_resolved',
          turnId: 'turn-blocking-1',
          approvalId: approval.approvalId,
          toolCallId: approval.toolCallId,
          toolName: approval.toolName,
          decision: 'APPROVAL_DECISION_KIND_DENY',
          resolvedByClientId: 'desktop-test',
          timestampUnixMs: 1003,
        },
      ],
    };
    expect(findPendingTurnAskQuestion([settledByApprovalDeny], null)).toBeNull();
    expect(hasPendingAskQuestionDecision([settledByApprovalDeny], null)).toBe(false);

    // 3. 纯权限审批（supportsRewrite=false & interactionKind=''）禁止直答吞字；前后端工具名集合对齐
    expect(canApprovalAcceptDirectTextReply(approval)).toBe(true);
    expect(
      canApprovalAcceptDirectTextReply({
        ...approval,
        supportsRewrite: false,
        interactionKind: '',
      }),
    ).toBe(false);
    expect(
      canApprovalAcceptDirectTextReply({
        ...approval,
        supportsRewrite: false,
        interactionKind: 'input',
      }),
    ).toBe(true);
    expect(isAskUserQuestionToolName('request_user_input')).toBe(true);
    expect(isAskUserQuestionToolName('ask-user-question')).toBe(true);
    expect(isAskUserQuestionToolName('mcp__survey__ask_question')).toBe(true);
  });
});

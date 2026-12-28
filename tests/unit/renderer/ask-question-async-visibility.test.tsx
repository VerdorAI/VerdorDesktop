import { beforeEach, describe, expect, it } from 'vitest';
import type {
  GetSessionSnapshotResponse__Output,
  PendingApproval__Output,
  SessionRuntimeState__Output,
  SessionServerFrame__Output,
  SessionSummary__Output,
} from '@shared/types/index';
import {
  applySessionFrame,
  classifyActivityStep,
  createEmptySessionViewState,
  hydrateSessionSnapshot,
  type SessionViewState,
  type TimelineTurn,
  type ToolCallTimelineItem,
} from '@/entities/timeline/index';
import {
  findPendingTurnAskQuestion,
  hasPendingAskQuestionDecision,
} from '@/features/approval/index';
import { useSessionStore } from '@/stores/session.store';

const DEFAULT_ASK_INPUT = JSON.stringify({
  questions: [{ question: '是否应用本次修改？', options: ['确认', '取消'] }],
});

function makeSummary(overrides: Partial<SessionSummary__Output> = {}): SessionSummary__Output {
  return {
    sessionId: 'sess-ask-vis-1',
    title: '异步问答可见性回归',
    workspaceRoot: '/tmp/ws',
    effectiveCwd: '/tmp/ws',
    harnessKind: 'HARNESS_KIND_ACP',
    providerId: 'antigravity',
    turnStatus: 'TURN_STATUS_COMPLETED',
    activeTurnId: '',
    latestSeq: '10',
    lastReadSeq: '10',
    createdUnixMs: '1000',
    updatedUnixMs: '2000',
    undoCount: 0,
    redoCount: 0,
    archivedUnixMs: '0',
    pinned: false,
    waitingForDecision: false,
    configOptions: [],
    tags: [],
    ...overrides,
  } as SessionSummary__Output;
}

function makeRuntime(
  overrides: Partial<SessionRuntimeState__Output> = {},
): SessionRuntimeState__Output {
  return {
    revision: '5',
    turnStatus: 'TURN_STATUS_COMPLETED',
    activeTurnId: '',
    waitingForDecision: false,
    waitingDecisionTurnId: '',
    harnessState: 'HARNESS_STATE_READY',
    ...overrides,
  } as SessionRuntimeState__Output;
}

function makeAskToolItem(
  turnId: string,
  toolCallId: string,
  overrides: Partial<ToolCallTimelineItem> = {},
): ToolCallTimelineItem {
  const toolName = overrides.toolName ?? 'ask_question';
  const inputJson = overrides.inputJson ?? DEFAULT_ASK_INPUT;
  return {
    id: `tool-${toolCallId}`,
    kind: 'tool_call',
    turnId,
    toolCallId,
    toolName,
    inputJson,
    output: '',
    isError: false,
    status: 'completed',
    timestampUnixMs: 2000,
    activity: classifyActivityStep(toolName, inputJson, '', null),
    ...overrides,
  };
}

function makeBlockingAskApproval(
  overrides: Partial<PendingApproval__Output> = {},
): PendingApproval__Output {
  return {
    approvalId: 'apr-ask-no-tc',
    sessionId: 'sess-ask-vis-1',
    turnId: 'turn-1',
    toolCallId: '',
    toolName: 'AskUserQuestion',
    inputJson: JSON.stringify({
      questions: [{ question: '选择构建目标？', options: ['Desktop', 'Daemon'] }],
    }),
    reason: '',
    supportsRewrite: true,
    interactionKind: 'select',
    options: ['Desktop', 'Daemon'],
    placeholder: '',
    prefill: '',
    createdUnixMs: '1500',
    originSessionId: '',
    syncProjectIds: [],
    expandsParentScope: false,
    subagentId: '',
    subagentTitle: '',
    elicitationId: '',
    elicitationUrl: '',
    originHarnessKind: 'HARNESS_KIND_UNSPECIFIED',
    originModelId: '',
    originTitle: '',
    decisionContext: '',
    toolMeta: null,
    ...overrides,
  };
}

describe('AskQuestion 异步可见性回归（防卡片莫名消失）', () => {
  beforeEach(() => {
    useSessionStore.getState().reset();
  });

  it('根因 1：approvalResolved Notice 命中 changed 时同步清理 dismissed 缓存，且缺 toolCallId 按 turnId 隔离不封杀后续提问', () => {
    const summary = makeSummary({ turnStatus: 'TURN_STATUS_RUNNING', activeTurnId: 'turn-1' });
    const approval = makeBlockingAskApproval({
      approvalId: 'apr-no-tc-1',
      turnId: 'turn-1',
      toolCallId: '',
    });
    const view: SessionViewState = {
      ...createEmptySessionViewState(),
      session: summary,
      turnStatus: 'TURN_STATUS_RUNNING',
      activeTurnId: 'turn-1',
      pendingApprovals: [approval],
      runtimeState: makeRuntime({
        revision: '1',
        turnStatus: 'TURN_STATUS_RUNNING',
        activeTurnId: 'turn-1',
        waitingForDecision: true,
        waitingDecisionTurnId: 'turn-1',
      }),
    };
    useSessionStore.setState({
      sessions: [summary],
      activeSessionId: summary.sessionId,
      view,
      pendingApprovalIdsBySession: { [summary.sessionId]: [approval.approvalId] },
      pendingApprovalBySession: { [summary.sessionId]: 1 },
      pendingDecisionBySession: { [summary.sessionId]: 1 },
    });

    // 1. 0ms 乐观隐藏缺 toolCallId 的审批时，仅写入 turn-1 作用域标记，不封杀 turn-2 的新 AskQuestion
    useSessionStore
      .getState()
      .optimisticallyDismissPendingApproval(summary.sessionId, approval.approvalId);
    const dismissedSet = new Set(
      useSessionStore.getState().optimisticallyDismissedQuestionToolIdsBySession[
        summary.sessionId
      ] ?? [],
    );
    expect(dismissedSet.has('__ask_question_dismissed_turn__:turn-1')).toBe(true);
    expect(dismissedSet.has('__ask_question_dismissed__')).toBe(false);

    const turn2Ask: TimelineTurn = {
      turnId: 'turn-2',
      status: 'completed',
      startedUnixMs: 3000,
      settledUnixMs: 3100,
      items: [makeAskToolItem('turn-2', 'tc-ask-turn-2')],
    };
    expect(
      findPendingTurnAskQuestion([turn2Ask], null, { dismissedQuestionToolIds: dismissedSet }),
    ).not.toBeNull();

    // 2. 即使 pendingApprovalIdsBySession 仍残留审批 ID（changed === true），approvalResolved Notice 仍必须同步清空 store 映射
    useSessionStore.setState({
      pendingApprovalIdsBySession: { [summary.sessionId]: [approval.approvalId] },
    });
    useSessionStore.getState().handleNotice({
      payload: 'approvalResolved',
      approvalResolved: {
        sessionId: summary.sessionId,
        approvalId: approval.approvalId,
        decision: 'APPROVAL_DECISION_KIND_ALLOW',
        resolvedByClientId: 'desktop-test',
      },
    } as never);
    expect(
      useSessionStore.getState().optimisticallyDismissedQuestionToolIdsBySession[summary.sessionId],
    ).toBeUndefined();
  });

  it('根因 2：异步乐观发送期间收到 watchAttached 不伪造高 revision，发送失败回滚后完整恢复 AskQuestion 卡片', () => {
    const summary = makeSummary({ waitingForDecision: true, latestSeq: '10' });
    const turn1: TimelineTurn = {
      turnId: 'turn-ask-1',
      status: 'completed',
      startedUnixMs: 1000,
      settledUnixMs: 2000,
      items: [makeAskToolItem('turn-ask-1', 'tc-ask-1')],
    };
    const baseView: SessionViewState = {
      ...createEmptySessionViewState(),
      session: summary,
      latestSeq: '10',
      committedTurns: [turn1],
      items: [...turn1.items],
      runtimeState: makeRuntime({
        revision: '10',
        waitingForDecision: true,
        waitingDecisionTurnId: 'turn-ask-1',
      }),
    };
    useSessionStore.setState({
      sessions: [summary],
      activeSessionId: summary.sessionId,
      view: baseView,
      committedTurns: baseView.committedTurns,
      activeTurn: null,
      pendingDecisionBySession: { [summary.sessionId]: 1 },
    });

    useSessionStore.getState().recordOptimisticUserTurn({
      sessionId: summary.sessionId,
      clientCmdId: 'cmd-opt-1',
      prompt: '附带截图回答',
    });
    expect(useSessionStore.getState().view.runtimeState?.waitingForDecision).toBe(false);

    const watchFrame = {
      sessionId: summary.sessionId,
      seq: '0',
      turnId: '',
      timestampUnixMs: '2100',
      event: 'watchAttached',
      watchAttached: {
        latestSeq: '10',
        activeTurnId: '',
        turnStatus: 'TURN_STATUS_COMPLETED',
        pendingApprovals: [],
        configOptions: [],
        runtimeState: makeRuntime({
          revision: '15',
          waitingForDecision: true,
          waitingDecisionTurnId: 'turn-ask-1',
        }),
      },
    } as unknown as SessionServerFrame__Output;
    useSessionStore.getState().applyBatchedFrames([watchFrame]);

    // 压制 waitingForDecision 期间 revision 不应被篡改拉高至 15
    expect(useSessionStore.getState().view.runtimeState?.waitingForDecision).toBe(false);
    expect(useSessionStore.getState().view.runtimeState?.revision).toBe('10');

    // 后台发送被上游拒单失败，回滚后必须完整恢复 waitingForDecision 与 AskQuestion 卡片
    useSessionStore.getState().rollbackOptimisticUserTurn(summary.sessionId, 'cmd-opt-1');
    const afterRollback = useSessionStore.getState();
    expect(afterRollback.view.runtimeState?.waitingForDecision).toBe(true);
    expect(afterRollback.view.runtimeState?.waitingDecisionTurnId).toBe('turn-ask-1');
    expect(afterRollback.pendingDecisionBySession[summary.sessionId]).toBe(1);
    expect(
      findPendingTurnAskQuestion(afterRollback.committedTurns, afterRollback.activeTurn, {
        runtimeWaitingForDecision: afterRollback.view.runtimeState?.waitingForDecision,
        runtimeWaitingDecisionTurnId: afterRollback.view.runtimeState?.waitingDecisionTurnId,
      })?.tool.toolCallId,
    ).toBe('tc-ask-1');
  });

  it('根因 3：迟到的旧 turn_started Notice 不得跨通道擦除活跃视图刚建立的 AskQuestion 等待态，撤回排队回复后可重新校准恢复', () => {
    const summary = makeSummary({ latestSeq: '25', waitingForDecision: true });
    const askTurn: TimelineTurn = {
      turnId: 'turn-ask-25',
      status: 'completed',
      startedUnixMs: 2000,
      settledUnixMs: 2500,
      items: [makeAskToolItem('turn-ask-25', 'tc-ask-25')],
    };
    const baseView: SessionViewState = {
      ...createEmptySessionViewState(),
      session: summary,
      latestSeq: '25',
      committedTurns: [askTurn],
      items: [...askTurn.items],
      runtimeState: makeRuntime({
        revision: '25',
        waitingForDecision: true,
        waitingDecisionTurnId: 'turn-ask-25',
      }),
    };
    useSessionStore.setState({
      sessions: [summary],
      activeSessionId: summary.sessionId,
      view: baseView,
      committedTurns: [askTurn],
      pendingDecisionBySession: { [summary.sessionId]: 1 },
    });

    useSessionStore.getState().handleNotice({
      payload: 'sessionChanged',
      sessionChanged: {
        sessionId: summary.sessionId,
        action: 'turn_started',
        latestSeq: '22',
        waitingForDecision: false,
      },
    } as never);
    expect(useSessionStore.getState().view.runtimeState?.waitingForDecision).toBe(true);
    expect(useSessionStore.getState().view.runtimeState?.waitingDecisionTurnId).toBe('turn-ask-25');
    expect(useSessionStore.getState().pendingDecisionBySession[summary.sessionId]).toBe(1);

    useSessionStore.setState((prev) => ({
      pendingDecisionBySession: {},
      view: {
        ...prev.view,
        session: prev.view.session ? { ...prev.view.session, waitingForDecision: false } : null,
        runtimeState: prev.view.runtimeState
          ? { ...prev.view.runtimeState, waitingForDecision: false, waitingDecisionTurnId: '' }
          : null,
      },
    }));
    useSessionStore.getState().reconcilePendingDecisionFromView(summary.sessionId);
    expect(useSessionStore.getState().pendingDecisionBySession[summary.sessionId]).toBe(1);
    expect(useSessionStore.getState().view.runtimeState?.waitingForDecision).toBe(true);
  });

  it('根因 4：toolCallCompleted 补全通用占位名 other -> ask_question，以及已结算轮次延迟 inputJson 在实时帧与快照重放中均原位富化', () => {
    const questionsJson = JSON.stringify({
      questions: [{ question: '请选择目标环境', options: ['test', 'test2'] }],
    });

    let state = createEmptySessionViewState();
    state = applySessionFrame(state, {
      sessionId: 'sess-1', seq: '1', turnId: 'turn-1', timestampUnixMs: '1000',
      event: 'toolCallStarted',
      toolCallStarted: { toolCallId: 'tc-other-1', toolName: 'other', inputJson: questionsJson },
    } as unknown as SessionServerFrame__Output);
    state = applySessionFrame(state, {
      sessionId: 'sess-1', seq: '2', turnId: 'turn-1', timestampUnixMs: '1100',
      event: 'toolCallCompleted',
      toolCallCompleted: { toolCallId: 'tc-other-1', toolName: 'ask_question', output: '', isError: false },
    } as unknown as SessionServerFrame__Output);
    const livePending = findPendingTurnAskQuestion(state.committedTurns, state.activeTurn);
    expect(livePending?.tool.toolName).toBe('ask_question');
    expect(livePending?.parsed.questions[0]?.question).toBe('请选择目标环境');

    const settledState: SessionViewState = {
      ...createEmptySessionViewState(),
      latestSeq: '5',
      committedTurns: [{
        turnId: 'turn-settled-1', status: 'completed', startedUnixMs: 1000, settledUnixMs: 1500,
        items: [makeAskToolItem('turn-settled-1', 'tc-late-input', { inputJson: '{}' })],
      }],
    };
    const enrichedState = applySessionFrame(settledState, {
      sessionId: 'sess-1', seq: '6', turnId: 'turn-settled-1', timestampUnixMs: '1600',
      event: 'toolCallStarted',
      toolCallStarted: { toolCallId: 'tc-late-input', toolName: 'ask_question', inputJson: questionsJson },
    } as unknown as SessionServerFrame__Output);
    expect(enrichedState.activeTurn).toBeNull();
    expect(
      findPendingTurnAskQuestion(enrichedState.committedTurns, enrichedState.activeTurn)?.parsed
        .questions[0]?.question,
    ).toBe('请选择目标环境');

    const snapshot = {
      session: makeSummary({ sessionId: 'sess-snap-1', latestSeq: '10', waitingForDecision: true }),
      latestSeq: '10', oldestMessageSeq: '1', hasMoreMessages: false,
      messages: [{
        messageId: 'm-1', seq: '5', turnId: 'turn-snap-1', role: 'MESSAGE_ROLE_ASSISTANT', createdUnixMs: '1000',
        blocks: [
          { block: 'toolUse', toolUse: { toolCallId: 'tc-snap-ask', toolName: 'other', inputJson: '{}' } },
          { block: 'toolResult', toolResult: { toolCallId: 'tc-snap-ask', toolName: 'ask_question', output: '', isError: false } },
        ],
      }],
      recentEvents: [{
        sessionId: 'sess-snap-1', seq: '6', turnId: 'turn-snap-1', timestampUnixMs: '1100',
        event: 'toolCallStarted',
        toolCallStarted: { toolCallId: 'tc-snap-ask', toolName: 'ask_question', inputJson: questionsJson },
      }],
      pendingApprovals: [],
      runtimeState: makeRuntime({ revision: '10', waitingForDecision: true, waitingDecisionTurnId: 'turn-snap-1' }),
    } as unknown as GetSessionSnapshotResponse__Output;
    const hydrated = hydrateSessionSnapshot(snapshot);
    expect(hasPendingAskQuestionDecision(hydrated.committedTurns, hydrated.activeTurn)).toBe(true);
    expect(
      findPendingTurnAskQuestion(hydrated.committedTurns, hydrated.activeTurn)?.parsed.questions[0]
        ?.question,
    ).toBe('请选择目标环境');
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  type SessionViewState,
  type TimelineTurn,
  type ToolCallTimelineItem,
} from '@/entities/timeline/index';
import { hasPendingTimelineDecision } from '@/features/sidebar/projectTreeHelpers';
import { getVerdorClient } from '@/platform/runtime';
import { useSessionStore } from '@/stores/session.store';

const QUESTIONS_JSON = JSON.stringify({
  questions: [{ question: '确认继续执行？', options: ['确认', '取消'] }],
});

const makeSummary = (overrides: Partial<SessionSummary__Output> = {}): SessionSummary__Output =>
  ({
    sessionId: 'sess-0204-1', title: 'BUG 0204 竞态测试', workspaceRoot: '/tmp/ws', effectiveCwd: '/tmp/ws',
    harnessKind: 'HARNESS_KIND_ACP', providerId: 'antigravity', turnStatus: 'TURN_STATUS_COMPLETED',
    activeTurnId: '', latestSeq: '10', lastReadSeq: '10', createdUnixMs: '1000', updatedUnixMs: '2000',
    undoCount: 0, redoCount: 0, archivedUnixMs: '0', pinned: false, waitingForDecision: false,
    foregroundPhase: 'SESSION_FOREGROUND_PHASE_IDLE', configOptions: [], tags: [],
    ...overrides,
  }) as SessionSummary__Output;

const makeRuntime = (overrides: Partial<SessionRuntimeState__Output> = {}): SessionRuntimeState__Output =>
  ({
    revision: '10', turnStatus: 'TURN_STATUS_COMPLETED', activeTurnId: '', waitingForDecision: false,
    waitingDecisionTurnId: '', foregroundPhase: 'SESSION_FOREGROUND_PHASE_IDLE', harnessState: 'HARNESS_STATE_READY',
    ...overrides,
  }) as SessionRuntimeState__Output;

const makeAskToolItem = (
  turnId: string,
  toolCallId: string,
  overrides: Partial<ToolCallTimelineItem> = {},
): ToolCallTimelineItem => {
  const toolName = overrides.toolName ?? 'ask_question';
  const inputJson = overrides.inputJson ?? QUESTIONS_JSON;
  return {
    id: `tool-${toolCallId}`, kind: 'tool_call', turnId, toolCallId, toolName, inputJson,
    output: '', isError: false, status: 'completed', timestampUnixMs: 2000,
    activity: classifyActivityStep(toolName, inputJson, '', null),
    ...overrides,
  };
};

const makeSnapshot = (
  session: SessionSummary__Output,
  overrides: Partial<GetSessionSnapshotResponse__Output> = {},
): GetSessionSnapshotResponse__Output =>
  ({
    session, latestSeq: session.latestSeq, oldestMessageSeq: '1', hasMoreMessages: false,
    messages: [], recentEvents: [], pendingApprovals: [],
    runtimeState: makeRuntime({ revision: session.latestSeq }),
    ...overrides,
  }) as unknown as GetSessionSnapshotResponse__Output;

const makeAskApproval = (overrides: Partial<PendingApproval__Output> = {}): PendingApproval__Output =>
  ({
    approvalId: 'apr-main-ask-1', sessionId: 'sess-notice-reconcile', turnId: 'turn-1',
    toolCallId: 'tc-apr-ask-1', toolName: 'AskUserQuestion', inputJson: QUESTIONS_JSON,
    reason: '', supportsRewrite: true, interactionKind: 'select', options: ['确认', '取消'],
    placeholder: '', prefill: '', createdUnixMs: '3000', originSessionId: '', syncProjectIds: [],
    expandsParentScope: false, subagentId: '', subagentTitle: '', elicitationId: '', elicitationUrl: '',
    originHarnessKind: 'HARNESS_KIND_UNSPECIFIED', originModelId: '', originTitle: '', decisionContext: '', toolMeta: null,
    ...overrides,
  }) as PendingApproval__Output;

describe('BUG 0204 · SessionStore / Reducer AskQuestion 竞态回归', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useSessionStore.getState().reset();
  });

  afterEach(() => {
    useSessionStore.getState().reset();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('#6a：空视图（latestSeq=0）收到 WatchAttached(replayFromSeq=1, latestSeq=3) 不跃迁跳过首段重放帧', () => {
    const empty: SessionViewState = {
      ...createEmptySessionViewState(),
      session: makeSummary({ sessionId: 'sess-new', latestSeq: '0' }),
      latestSeq: '0',
    };
    const afterWatch = applySessionFrame(empty, {
      sessionId: 'sess-new',
      seq: '0',
      turnId: '',
      timestampUnixMs: '1000',
      event: 'watchAttached',
      watchAttached: {
        latestSeq: '3',
        replayFromSeq: '1',
        activeTurnId: 'turn-1',
        turnStatus: 'TURN_STATUS_RUNNING',
        pendingApprovals: [],
        configOptions: [],
        runtimeState: makeRuntime({
          revision: '3',
          turnStatus: 'TURN_STATUS_RUNNING',
          activeTurnId: 'turn-1',
          waitingForDecision: true,
          waitingDecisionTurnId: 'turn-1',
        }),
      },
    } as unknown as SessionServerFrame__Output);
    expect(afterWatch.latestSeq).toBe('0');

    const afterAskReplay = applySessionFrame(afterWatch, {
      sessionId: 'sess-new',
      seq: '2',
      turnId: 'turn-1',
      timestampUnixMs: '1100',
      event: 'toolCallStarted',
      toolCallStarted: { toolCallId: 'tc-first-ask', toolName: 'ask_question', inputJson: QUESTIONS_JSON },
    } as unknown as SessionServerFrame__Output);
    expect(afterAskReplay.latestSeq).toBe('2');
    expect(
      afterAskReplay.activeTurn?.items.some(
        (item) => item.kind === 'tool_call' && item.toolCallId === 'tc-first-ask',
      ),
    ).toBe(true);
  });

  it('#3：WAITING_ASYNC 乐观直发期收到 runtimeStateChanged(waitingForDecision=true) 锁 revision，回滚恢复等待态', () => {
    const summary = makeSummary({
      sessionId: 'sess-wait-async',
      turnStatus: 'TURN_STATUS_RUNNING',
      activeTurnId: 'turn-1',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
    });
    const runningTurn: TimelineTurn = {
      turnId: 'turn-1',
      status: 'running',
      startedUnixMs: 1000,
      items: [makeAskToolItem('turn-1', 'tc-ask-async', { status: 'running' })],
    };
    const baseView: SessionViewState = {
      ...createEmptySessionViewState(),
      session: summary,
      latestSeq: '10',
      turnStatus: 'TURN_STATUS_RUNNING',
      activeTurnId: 'turn-1',
      activeTurn: runningTurn,
      items: [...runningTurn.items],
      runtimeState: makeRuntime({
        revision: '10',
        turnStatus: 'TURN_STATUS_RUNNING',
        activeTurnId: 'turn-1',
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
      }),
    };
    useSessionStore.setState({
      sessions: [summary],
      activeSessionId: summary.sessionId,
      view: baseView,
      committedTurns: [],
      activeTurn: runningTurn,
    });

    useSessionStore.getState().recordOptimisticUserTurn({
      sessionId: summary.sessionId,
      clientCmdId: 'cmd-opt-async',
      prompt: '顺便帮我看看日志',
    });
    useSessionStore.getState().applyBatchedFrames([
      {
        sessionId: summary.sessionId,
        seq: '0',
        turnId: '',
        timestampUnixMs: '2100',
        event: 'runtimeStateChanged',
        runtimeStateChanged: {
          runtimeState: makeRuntime({
            revision: '15',
            turnStatus: 'TURN_STATUS_RUNNING',
            activeTurnId: 'turn-1',
            waitingForDecision: true,
            waitingDecisionTurnId: 'turn-1',
            foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_DECISION',
          }),
        },
      } as unknown as SessionServerFrame__Output,
    ]);
    expect(useSessionStore.getState().view.runtimeState?.revision).toBe('10');

    useSessionStore.getState().rollbackOptimisticUserTurn(summary.sessionId, 'cmd-opt-async');
    const after = useSessionStore.getState();
    expect(after.activeTurn?.turnId).toBe('turn-1');
    expect(after.view.runtimeState?.waitingForDecision).toBe(true);
    expect(after.view.runtimeState?.waitingDecisionTurnId).toBe('turn-1');
    expect(after.view.runtimeState?.foregroundPhase).toBe(
      'SESSION_FOREGROUND_PHASE_WAITING_DECISION',
    );
    expect(after.pendingDecisionBySession[summary.sessionId]).toBe(1);
  });

  it('#5b：历史残留 submittedQuestionIds 不压制新提问决策态，且快照刷新自动回收陈旧项', () => {
    const turn2: TimelineTurn = {
      turnId: 'turn-2',
      status: 'completed',
      startedUnixMs: 2000,
      settledUnixMs: 2500,
      items: [makeAskToolItem('turn-2', 'tc-ask-new')],
    };
    expect(
      hasPendingTimelineDecision(
        [turn2],
        null,
        [],
        { waitingForDecision: true, waitingDecisionTurnId: 'turn-2' },
        { submittedQuestionIds: ['tc-ask-old'] },
      ),
    ).toBe(true);

    const summary = makeSummary({ sessionId: 'sess-stale-sub', waitingForDecision: true, latestSeq: '20' });
    const view: SessionViewState = {
      ...createEmptySessionViewState(),
      session: summary,
      latestSeq: '20',
      committedTurns: [turn2],
      items: [...turn2.items],
      runtimeState: makeRuntime({ revision: '20', waitingForDecision: true, waitingDecisionTurnId: 'turn-2' }),
    };
    useSessionStore.setState({
      sessions: [summary],
      activeSessionId: summary.sessionId,
      view,
      committedTurns: [turn2],
      activeTurn: null,
    });

    useSessionStore.getState().markQuestionReplySubmitted(summary.sessionId, 'tc-ask-old');
    expect(useSessionStore.getState().pendingDecisionBySession[summary.sessionId]).toBe(1);

    useSessionStore.getState().applySnapshotRefresh({
      sessionId: summary.sessionId,
      reason: 'reconnect',
      snapshot: makeSnapshot(summary, {
        messages: [
          {
            messageId: 'm-2',
            seq: '18',
            turnId: 'turn-2',
            role: 'MESSAGE_ROLE_ASSISTANT',
            createdUnixMs: '2000',
            blocks: [
              { block: 'toolUse', toolUse: { toolCallId: 'tc-ask-new', toolName: 'ask_question', inputJson: QUESTIONS_JSON } },
            ],
          },
        ] as unknown as GetSessionSnapshotResponse__Output['messages'],
        runtimeState: makeRuntime({ revision: '20', waitingForDecision: true, waitingDecisionTurnId: 'turn-2' }),
      }),
    });
    expect(useSessionStore.getState().submittedQuestionToolIdsBySession[summary.sessionId]).toBeUndefined();
    expect(useSessionStore.getState().pendingDecisionBySession[summary.sessionId]).toBe(1);
  });

  it('#1：同 seq 收到 updated(waitingForDecision=true) 驱逐 LRU，且绝不复用旧占位 toolName 缓存', async () => {
    const client = getVerdorClient();
    const s1 = makeSummary({ sessionId: 'sess-lru-ask', latestSeq: '10' });
    const s2 = makeSummary({ sessionId: 'sess-lru-other', latestSeq: '10' });
    const staleTurn: TimelineTurn = {
      turnId: 'turn-1',
      status: 'completed',
      startedUnixMs: 1000,
      settledUnixMs: 1500,
      items: [makeAskToolItem('turn-1', 'tc-lru-1', { toolName: 'other' })],
    };
    useSessionStore.setState({
      sessions: [s1, s2],
      activeSessionId: s1.sessionId,
      view: {
        ...createEmptySessionViewState(),
        session: s1,
        latestSeq: '10',
        committedTurns: [staleTurn],
        items: [...staleTurn.items],
        runtimeState: makeRuntime({ revision: '10' }),
      },
      committedTurns: [staleTurn],
    });
    vi.spyOn(client, 'watchSession').mockResolvedValue({ watching: true });
    vi.spyOn(client, 'listSessions').mockResolvedValue([s1, s2]);
    vi.spyOn(client, 'getSessionSnapshot').mockImplementation(async (sid) =>
      sid === s2.sessionId
        ? makeSnapshot(s2)
        : makeSnapshot(
            { ...s1, waitingForDecision: true },
            {
              messages: [
                {
                  messageId: 'm-1',
                  seq: '10',
                  turnId: 'turn-1',
                  role: 'MESSAGE_ROLE_ASSISTANT',
                  createdUnixMs: '1000',
                  blocks: [
                    { block: 'toolUse', toolUse: { toolCallId: 'tc-lru-1', toolName: 'ask_question', inputJson: QUESTIONS_JSON } },
                  ],
                },
              ] as unknown as GetSessionSnapshotResponse__Output['messages'],
              runtimeState: makeRuntime({
                revision: '10',
                waitingForDecision: true,
                waitingDecisionTurnId: 'turn-1',
                foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_DECISION',
              }),
            },
          ),
    );

    await useSessionStore.getState().selectSession(s2.sessionId);
    useSessionStore.getState().handleNotice({
      payload: 'sessionChanged',
      sessionChanged: { sessionId: s1.sessionId, action: 'updated', latestSeq: '10', waitingForDecision: true },
    } as never);
    await useSessionStore.getState().selectSession(s1.sessionId);

    const toolItem = useSessionStore.getState().committedTurns[0]?.items[0];
    expect(toolItem?.kind === 'tool_call' ? toolItem.toolName : '').toBe('ask_question');
  });

  it('#6b / #6c：活跃主会话收到 approvalPending 与 sessionChanged(waitingForDecision=true) 后补齐视图', async () => {
    const client = getVerdorClient();
    const askApproval = makeAskApproval();

    const summary = makeSummary({ sessionId: 'sess-notice-reconcile', latestSeq: '5' });
    const snapshotSpy = vi.spyOn(client, 'getSessionSnapshot').mockResolvedValue(
      makeSnapshot(
        { ...summary, latestSeq: '6', waitingForDecision: true },
        {
          pendingApprovals: [askApproval],
          runtimeState: makeRuntime({ revision: '6', waitingForDecision: true, waitingDecisionTurnId: 'turn-1' }),
        },
      ),
    );
    vi.spyOn(client, 'listSessions').mockResolvedValue([summary]);

    useSessionStore.setState({
      sessions: [summary],
      activeSessionId: summary.sessionId,
      view: { ...createEmptySessionViewState(), session: summary, latestSeq: '5', runtimeState: makeRuntime({ revision: '5' }) },
    });

    useSessionStore.getState().handleNotice({
      payload: 'approvalPending',
      timestampUnixMs: '3000',
      approvalPending: {
        sessionId: summary.sessionId,
        approvalId: askApproval.approvalId,
        toolCallId: askApproval.toolCallId,
        toolName: askApproval.toolName,
        summary: '',
        originSessionId: '',
        parentSessionId: '',
        expandsParentScope: false,
      },
    } as never);

    await vi.advanceTimersByTimeAsync(150);
    expect(snapshotSpy).toHaveBeenCalledWith(summary.sessionId, 200);
    expect(useSessionStore.getState().view.pendingApprovals.some((item) => item.approvalId === askApproval.approvalId)).toBe(true);

    useSessionStore.setState((prev) => ({
      view: { ...prev.view, runtimeState: makeRuntime({ revision: '5', waitingForDecision: false }) },
    }));
    useSessionStore.getState().handleNotice({
      payload: 'sessionChanged',
      sessionChanged: {
        sessionId: summary.sessionId,
        action: 'updated',
        latestSeq: '6',
        waitingForDecision: true,
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_DECISION',
      },
    } as never);
    expect(useSessionStore.getState().view.runtimeState?.waitingForDecision).toBe(true);
    expect(useSessionStore.getState().view.runtimeState?.foregroundPhase).toBe(
      'SESSION_FOREGROUND_PHASE_WAITING_DECISION',
    );
  });
});

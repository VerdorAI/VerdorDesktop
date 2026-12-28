import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((init?: unknown) => {
    if (typeof init !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(init as never);
    const useLive = (sel?: (s: unknown) => unknown) => (sel ? sel(store.getState()) : store.getState());
    return Object.assign(useLive, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import type {
  SessionRuntimeState__Output,
  SessionServerFrame__Output,
  SessionSummary__Output,
} from '@shared/types/index';
import {
  applySessionFrame,
  createEmptySessionViewState,
  type TimelineTurn,
} from '@/entities/timeline/index';
import { useSessionStore } from '@/stores/session.store';
import { makeSessionSummary } from './helpers/timeline-fixtures';

const makeRuntime = (
  overrides: Partial<SessionRuntimeState__Output> = {},
): SessionRuntimeState__Output => ({
  revision: '5',
  activeTurnId: 'turn-1',
  turnStatus: 'TURN_STATUS_RUNNING',
  harnessState: 'HARNESS_RUNTIME_STATE_ACTIVE',
  interruptPending: false,
  modeSwitchPending: false,
  workspaceSyncPending: false,
  waitingForDecision: false,
  waitingDecisionTurnId: '',
  queue: null,
  approvalExecutions: [],
  turnEndArchivePending: false,
  turnEndArchiveAction: 'ARCHIVE_WORKTREE_ACTION_UNSPECIFIED',
  promptSuggestion: '',
  promptSuggestionTurnId: '',
  foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
  asyncWait: {
    activeSubagentCount: 1,
    activeScheduleCount: 0,
    activeCommandCount: 0,
    primarySubagentId: 'agy-subagent:tc-1',
    primaryTaskId: '',
    primaryTitle: 'Auditor',
    waitingSinceUnixMs: '1000000',
  },
  lastMainActivityUnixMs: '1000000',
  ...overrides,
});

function seedWaitingAsyncSession(sessionId = 'sess-adv') {
  const summary: SessionSummary__Output = makeSessionSummary({
    sessionId,
    activeTurnId: 'turn-1',
    turnStatus: 'TURN_STATUS_RUNNING',
    latestSeq: '10',
    foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
  });
  const turn1: TimelineTurn = {
    turnId: 'turn-1',
    status: 'running',
    startedUnixMs: 1_000_000,
    items: [
      { id: 'u-1', kind: 'user', turnId: 'turn-1', text: 'first', timestampUnixMs: 1_000_000 },
      { id: 'a-1', kind: 'assistant', turnId: 'turn-1', text: 'done 1', timestampUnixMs: 1_001_000 },
    ],
  };
  useSessionStore.setState({
    activeSessionId: sessionId,
    sessions: [summary],
    activeTurn: turn1,
    committedTurns: [],
    view: {
      ...createEmptySessionViewState(),
      session: summary,
      latestSeq: '10',
      activeTurnId: 'turn-1',
      turnStatus: 'TURN_STATUS_RUNNING',
      activeTurn: turn1,
      items: turn1.items,
      runtimeState: makeRuntime(),
      lastMainActivityUnixMs: 1_001_000,
      lastMainActivityKind: 'text',
      turnDispatchedAsyncWaiter: true,
    },
  });
}

describe('BUG 0195 对抗性乱序与回滚守卫回归（Q-07 / Q-08 / Q-09 / Q-10）', () => {
  beforeEach(() => {
    const empty = createEmptySessionViewState();
    useSessionStore.setState({
      sessions: [],
      sessionsByNode: {},
      activeSessionId: null,
      activeSubagentId: null,
      view: empty,
      committedTurns: empty.committedTurns,
      activeTurn: empty.activeTurn,
    });
  });

  it('Q-07：RPC ACK 先将乐观轮升级为真实 turn-2 后，迟到的 turnSettled(turn-1) 绝不误终结 turn-2 且不产生双份气泡', () => {
    seedWaitingAsyncSession('sess-q07');
    useSessionStore.getState().recordOptimisticUserTurn({
      sessionId: 'sess-q07',
      clientCmdId: 'cmd-q07',
      prompt: '第二条消息',
    });
    // RPC ACK 早于 Watch 事件流到达，将 activeTurn.turnId 升级为真实 turn-2
    useSessionStore.getState().recordOptimisticUserTurn({
      sessionId: 'sess-q07',
      turnId: 'turn-2',
      clientCmdId: 'cmd-q07',
      prompt: '第二条消息',
    });
    expect(useSessionStore.getState().activeTurn?.turnId).toBe('turn-2');

    // 迟到的旧轮 turnSettled(turn-1) 到达
    const afterOldSettle = applySessionFrame(
      useSessionStore.getState().view,
      {
        sessionId: 'sess-q07',
        seq: '11',
        timestampUnixMs: '1002000',
        turnId: 'turn-1',
        event: 'turnSettled',
        turnSettled: { status: 'TURN_STATUS_COMPLETED', undoCount: 1 },
      } as SessionServerFrame__Output,
      false,
      1_002_000,
    );
    expect(afterOldSettle.activeTurn?.turnId).toBe('turn-2');
    expect(afterOldSettle.activeTurn?.status).toBe('running');
    expect(afterOldSettle.committedTurns).toHaveLength(1);
    expect(afterOldSettle.committedTurns[0]?.turnId).toBe('turn-1');
    expect(afterOldSettle.committedTurns[0]?.optimisticallyFrozenFromWaitingAsync).toBeUndefined();

    // 紧随到达 userTurnCommitted(turn-2, cmd-q07) 原位去重升级，时间线内仅有 1 条「第二条消息」
    const afterCommit = applySessionFrame(
      afterOldSettle,
      {
        sessionId: 'sess-q07',
        seq: '12',
        timestampUnixMs: '1002100',
        turnId: 'turn-2',
        event: 'userTurnCommitted',
        userTurnCommitted: {
          messageId: 'msg-2',
          clientCmdId: 'cmd-q07',
          clientId: 'desktop-1',
          prompt: '第二条消息',
          mentions: [],
          attachments: [],
          requestedModel: null,
          sourceDeliveryIds: [],
        },
      } as SessionServerFrame__Output,
      false,
      1_002_100,
    );
    const secondUserBubbles = afterCommit.items.filter(
      (i) => i.kind === 'user' && i.text === '第二条消息',
    );
    expect(secondUserBubbles).toHaveLength(1);
    expect(afterCommit.activeTurn?.turnId).toBe('turn-2');
    expect(afterCommit.committedTurns).toHaveLength(1);
  });

  it('Q-08：ACK 到达前旧轮 textDelta(turn-1) 原位归入 committedTurns[turn-1]，绝不把新乐观轮冻结进 committedTurns', () => {
    seedWaitingAsyncSession('sess-q08');
    useSessionStore.getState().recordOptimisticUserTurn({
      sessionId: 'sess-q08',
      clientCmdId: 'cmd-q08',
      prompt: '新问题',
    });

    const afterLateDelta = applySessionFrame(
      useSessionStore.getState().view,
      {
        sessionId: 'sess-q08',
        seq: '11',
        timestampUnixMs: '1002000',
        turnId: 'turn-1',
        event: 'textDelta',
        textDelta: { itemId: 'tail', delta: '（补尾）', subagentId: '' },
      } as SessionServerFrame__Output,
      false,
      1_002_000,
    );
    expect(afterLateDelta.committedTurns).toHaveLength(1);
    expect(afterLateDelta.committedTurns[0]?.turnId).toBe('turn-1');
    expect(
      afterLateDelta.committedTurns[0]?.items.some(
        (item) => item.kind === 'assistant' && item.text.includes('（补尾）'),
      ),
    ).toBe(true);
    const optItem = afterLateDelta.activeTurn?.items[0];
    expect(optItem?.kind).toBe('user');
    expect(optItem?.kind === 'user' && optItem.optimistic).toBe(true);
  });

  it('Q-08 / Q-10：Tier 2 原生 Steer 收到 steerCommitted(turn-1, clientCmdId) 时无痕恢复 turn-1 并原位升级乐观气泡', () => {
    seedWaitingAsyncSession('sess-q10');
    useSessionStore.getState().recordOptimisticUserTurn({
      sessionId: 'sess-q10',
      clientCmdId: 'cmd-steer-1',
      prompt: '补充一句指令',
    });
    expect(useSessionStore.getState().committedTurns[0]?.turnId).toBe('turn-1');

    const afterSteer = applySessionFrame(
      useSessionStore.getState().view,
      {
        sessionId: 'sess-q10',
        seq: '11',
        timestampUnixMs: '1002500',
        turnId: 'turn-1',
        event: 'steerCommitted',
        steerCommitted: {
          clientCmdId: 'cmd-steer-1',
          clientId: 'desktop-1',
          text: '补充一句指令',
          messageId: 'msg-steer-1',
          mentions: [],
          attachments: [],
        },
      } as SessionServerFrame__Output,
      false,
      1_002_500,
    );
    expect(afterSteer.committedTurns).toHaveLength(0);
    expect(afterSteer.activeTurn?.turnId).toBe('turn-1');
    expect(afterSteer.activeTurn?.status).toBe('running');
    const matched = afterSteer.activeTurn?.items.filter(
      (i) => i.kind === 'user' && i.text === '补充一句指令',
    );
    expect(matched).toHaveLength(1);
    expect(matched?.[0]?.id).toBe('msg-steer-1');
    expect(matched?.[0]?.kind === 'user' && matched[0].optimistic).toBeFalsy();
  });

  it('Q-09：权威 turnSettled(turn-1) 到达后触发回滚绝不复活已终结旧轮，且绝不倒退已前进的 runtimeState.revision', () => {
    seedWaitingAsyncSession('sess-q09');
    useSessionStore.getState().recordOptimisticUserTurn({
      sessionId: 'sess-q09',
      clientCmdId: 'cmd-q09',
      prompt: '可能失败的消息',
    });

    // 场景 A：服务端已权威结算 turn-1 且推进 revision 到 9
    const settledView = applySessionFrame(
      useSessionStore.getState().view,
      {
        sessionId: 'sess-q09',
        seq: '11',
        timestampUnixMs: '1002000',
        turnId: 'turn-1',
        event: 'turnSettled',
        turnSettled: { status: 'TURN_STATUS_COMPLETED', undoCount: 1 },
      } as SessionServerFrame__Output,
      false,
      1_002_000,
    );
    useSessionStore.setState({
      view: {
        ...settledView,
        runtimeState: makeRuntime({
          revision: '9',
          activeTurnId: '',
          turnStatus: 'TURN_STATUS_COMPLETED',
          foregroundPhase: 'SESSION_FOREGROUND_PHASE_IDLE',
          asyncWait: null,
        }),
      },
      committedTurns: settledView.committedTurns,
      activeTurn: settledView.activeTurn,
    });

    // 随后新发送 RPC 失败触发 rollback -> 绝不可将已权威结算的 turn-1 复活为 running，且 revision 保持 9！
    useSessionStore.getState().rollbackOptimisticUserTurn('sess-q09', 'cmd-q09');
    const afterRb = useSessionStore.getState();
    expect(afterRb.activeTurn).toBeNull();
    expect(afterRb.committedTurns).toHaveLength(1);
    expect(afterRb.committedTurns[0]?.turnId).toBe('turn-1');
    expect(afterRb.committedTurns[0]?.status).toBe('completed');
    expect(afterRb.view.runtimeState?.revision).toBe('9');
  });
});

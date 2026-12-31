/**
 * `[Test]` 侧栏前景阶段 Store 跨通道与多节点审计回归（Q-04、Q-06、Q-07、Q-10、Q-11、Q-12）。
 *
 * @remarks
 * 严守 `spec/0003`（`<= 400` 行）：验证缓存视图/断流恢复 vs 实时 Watch 独占拦截、换轮刷新、
 * 非活跃后台会话在途 `ListSessions` 保护、多节点同名会话隔离、畸形 `revision` 容错、
 * 同值 Notice 水位推进及 `NoticeHeartbeat` 换 epoch / `noticeGap` 节点级清理边界。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((init?: unknown) => {
    if (typeof init !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(init as never);
    const useLive = (sel?: (s: unknown) => unknown) =>
      sel ? sel(store.getState()) : store.getState();
    return Object.assign(useLive, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import type {
  NoticeFrame__Output,
  SessionRuntimeState__Output,
  SessionServerFrame__Output,
  SessionSummary__Output,
} from '@shared/types/index';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import { createEmptySessionViewState, type TimelineTurn } from '@/entities/timeline/index';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform';
import { useSessionStore } from '@/stores/session.store';
import { makeSessionSummary } from './helpers/timeline-fixtures';

const makeRuntimeState = (
  overrides: Partial<SessionRuntimeState__Output> = {},
): SessionRuntimeState__Output => ({
  revision: '8', activeTurnId: 'turn-1', turnStatus: 'TURN_STATUS_RUNNING',
  harnessState: 'HARNESS_RUNTIME_STATE_ACTIVE', interruptPending: false,
  modeSwitchPending: false, workspaceSyncPending: false, waitingForDecision: false,
  waitingDecisionTurnId: '', queue: null, approvalExecutions: [],
  turnEndArchivePending: false, turnEndArchiveAction: 'ARCHIVE_WORKTREE_ACTION_UNSPECIFIED',
  promptSuggestion: '', promptSuggestionTurnId: '',
  foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE', asyncWait: null,
  lastMainActivityUnixMs: '2000000', ...overrides,
});

const makeRunningTurn = (turnId = 'turn-1'): TimelineTurn => ({
  turnId, status: 'running', startedUnixMs: 1_990_000,
  items: [
    { id: 'u-1', kind: 'user', turnId, text: '主任务推进中', timestampUnixMs: 1_990_000 },
    { id: 'a-1', kind: 'assistant', turnId, text: '继续执行中', timestampUnixMs: 2_000_000 },
  ],
});

const makePhaseNotice = (opts: {
  noticeId: string; sessionId: string;
  foregroundPhase: SessionSummary__Output['foregroundPhase'];
  latestSeq?: string; nodeId?: string;
}): NoticeFrame__Output & { nodeId?: string } => ({
  noticeId: opts.noticeId, timestampUnixMs: '2002000', payload: 'sessionChanged',
  ...(opts.nodeId ? { nodeId: opts.nodeId } : {}),
  sessionChanged: {
    sessionId: opts.sessionId, action: 'runtime_phase_changed', title: '会话',
    turnStatus: 'TURN_STATUS_RUNNING', latestSeq: opts.latestSeq ?? '50',
    spawnedBySessionId: '', previewSummary: '', errorSummary: '',
    waitingForDecision: false, foregroundPhase: opts.foregroundPhase, editDiff: null,
  },
});

describe('侧栏前景阶段 Store 跨通道与多节点审计回归', () => {
  beforeEach(() => {
    useSessionStore.getState().reset();
  });

  afterEach(() => {
    resetVerdorClientForTests();
    useSessionStore.getState().reset();
  });

  it('Q-04：未建连/断流后允许 WatchNotices 恢复前景态；Watch 建连后屏蔽同序号迟到 Notice；换轮刷新不投射旧轮态', async () => {
    const waitingSummary = makeSessionSummary({
      sessionId: 'sess-q04',
      activeTurnId: 'turn-1',
      turnStatus: 'TURN_STATUS_RUNNING',
      latestSeq: '50',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
    });
    const turn = makeRunningTurn('turn-1');
    useSessionStore.setState({
      activeSessionId: 'sess-q04',
      sessions: [waitingSummary],
      sessionsByNode: { default: [waitingSummary] },
      activeTurn: turn,
      view: {
        ...createEmptySessionViewState(),
        session: waitingSummary,
        latestSeq: '50',
        activeTurnId: 'turn-1',
        turnStatus: 'TURN_STATUS_RUNNING',
        activeTurn: turn,
        items: turn.items,
        runtimeState: makeRuntimeState({
          revision: '8',
          foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
        }),
      },
    });

    // 1. 仅存在缓存视图、尚未收到真实 Watch 帧时，合法 ACTIVE Notice 必须恢复侧栏与 view.runtimeState
    useSessionStore.getState().handleNotice(
      makePhaseNotice({
        noticeId: '10',
        sessionId: 'sess-q04',
        latestSeq: '50',
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE',
      }),
    );
    expect(useSessionStore.getState().sessions[0]?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_ACTIVE');
    expect(useSessionStore.getState().view.runtimeState?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_ACTIVE');

    // 2. Watch 真实建连并推过帧后，同 seq 的迟到 WAITING_ASYNC Notice 必须被屏蔽
    useSessionStore.getState().applyBatchedFrames([
      {
        sessionId: 'sess-q04',
        seq: '0',
        timestampUnixMs: '2002500',
        turnId: 'turn-1',
        event: 'runtimeStateChanged',
        runtimeStateChanged: {
          runtimeState: makeRuntimeState({ revision: '9', foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE' }),
        },
      } as SessionServerFrame__Output,
    ]);
    useSessionStore.getState().handleNotice(
      makePhaseNotice({
        noticeId: '11',
        sessionId: 'sess-q04',
        latestSeq: '50',
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
      }),
    );
    expect(useSessionStore.getState().sessions[0]?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_ACTIVE');

    // 3. Watch 断流报错后解除独占锁，新 Notice 可重新接管恢复
    useSessionStore.getState().handleStreamError({ stream: 'session', key: 'sess-q04', error: 'eof' });
    useSessionStore.getState().handleNotice(
      makePhaseNotice({
        noticeId: '12',
        sessionId: 'sess-q04',
        latestSeq: '50',
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
      }),
    );
    expect(useSessionStore.getState().view.runtimeState?.foregroundPhase).toBe(
      'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
    );

    // 4. 换轮刷新（turn-2）：Watch 在旧轮 ACTIVE 也不得覆写新轮摘要
    const turn2Waiting = makeSessionSummary({
      sessionId: 'sess-q04',
      activeTurnId: 'turn-2',
      turnStatus: 'TURN_STATUS_RUNNING',
      latestSeq: '50',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
    });
    setVerdorClientForTests({ listSessions: vi.fn(async () => [turn2Waiting]) } as unknown as VerdorClient);
    useSessionStore.getState().applyBatchedFrames([
      {
        sessionId: 'sess-q04',
        seq: '0',
        timestampUnixMs: '2003000',
        turnId: 'turn-1',
        event: 'runtimeStateChanged',
        runtimeStateChanged: {
          runtimeState: makeRuntimeState({
            revision: '10',
            activeTurnId: 'turn-1',
            foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE',
          }),
        },
      } as SessionServerFrame__Output,
    ]);
    await useSessionStore.getState().refreshSessions();
    expect(useSessionStore.getState().sessions[0]?.activeTurnId).toBe('turn-2');
    expect(useSessionStore.getState().sessions[0]?.foregroundPhase).toBe(
      'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
    );
  });

  it('Q-06：非活跃后台会话在 ListSessions 在途期间收到同序号 ACTIVE Notice，回包绝不可倒退为 WAITING_ASYNC', async () => {
    const bgInit = makeSessionSummary({
      sessionId: 'sess-bg-q06',
      activeTurnId: 'turn-1',
      turnStatus: 'TURN_STATUS_RUNNING',
      latestSeq: '20',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
    });
    let resolveList!: (items: SessionSummary__Output[]) => void;
    setVerdorClientForTests({
      listSessions: vi.fn(
        () => new Promise<SessionSummary__Output[]>((resolve) => { resolveList = resolve; }),
      ),
    } as unknown as VerdorClient);

    useSessionStore.setState({
      activeSessionId: 'sess-other',
      sessions: [bgInit],
      sessionsByNode: { default: [bgInit] },
    });

    const refreshPromise = useSessionStore.getState().refreshSessions();
    useSessionStore.getState().handleNotice(
      makePhaseNotice({
        noticeId: '30',
        sessionId: 'sess-bg-q06',
        latestSeq: '20',
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE',
      }),
    );
    expect(useSessionStore.getState().sessions[0]?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_ACTIVE');

    resolveList([{ ...bgInit, foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC' }]);
    await refreshPromise;
    expect(useSessionStore.getState().sessions[0]?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_ACTIVE');
  });

  it('Q-07：多节点存在相同 sessionId 时，node-b 的 runtime_phase_changed 绝不污染 node-a 的活跃视图与摘要', () => {
    const nodeASummary = makeSessionSummary({
      sessionId: 'shared-sess',
      activeTurnId: 'turn-a',
      turnStatus: 'TURN_STATUS_RUNNING',
      latestSeq: '40',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE',
    });
    const nodeBSummary = makeSessionSummary({
      sessionId: 'shared-sess',
      activeTurnId: 'turn-b',
      turnStatus: 'TURN_STATUS_RUNNING',
      latestSeq: '40',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE',
    });
    const turnA = makeRunningTurn('turn-a');
    useSessionStore.setState({
      activeSessionId: 'shared-sess',
      activeSessionKey: { nodeId: 'node-a', sessionId: 'shared-sess' },
      sessions: [nodeASummary],
      sessionsByNode: { 'node-a': [nodeASummary], 'node-b': [nodeBSummary] },
      activeTurn: turnA,
      view: {
        ...createEmptySessionViewState(),
        session: nodeASummary,
        latestSeq: '40',
        activeTurnId: 'turn-a',
        turnStatus: 'TURN_STATUS_RUNNING',
        activeTurn: turnA,
        items: turnA.items,
        runtimeState: makeRuntimeState({
          activeTurnId: 'turn-a',
          foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE',
        }),
      },
    });

    useSessionStore.getState().handleNotice(
      makePhaseNotice({
        noticeId: '50',
        nodeId: 'node-b',
        sessionId: 'shared-sess',
        latestSeq: '40',
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
      }),
    );

    const state = useSessionStore.getState();
    expect(state.sessionsByNode['node-b']?.[0]?.foregroundPhase).toBe(
      'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
    );
    expect(state.sessionsByNode['node-a']?.[0]?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_ACTIVE');
    expect(state.view.session?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_ACTIVE');
    expect(state.view.runtimeState?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_ACTIVE');
  });

  it('Q-10/Q-11/Q-12：畸形 revision 不抛异常；同值 Notice 推进水位拒旧重放；心跳换 epoch 与 gap 仅清目标节点', () => {
    const sA = makeSessionSummary({
      sessionId: 'sess-q10',
      activeTurnId: 'turn-1',
      turnStatus: 'TURN_STATUS_RUNNING',
      latestSeq: '30',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE',
    });
    const sB = makeSessionSummary({
      sessionId: 'sess-q10',
      activeTurnId: 'turn-1',
      turnStatus: 'TURN_STATUS_RUNNING',
      latestSeq: '30',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE',
    });
    useSessionStore.setState({
      activeSessionId: 'sess-q10',
      activeSessionKey: { nodeId: 'node-a', sessionId: 'sess-q10' },
      sessions: [sA],
      sessionsByNode: { 'node-a': [sA], 'node-b': [sB] },
      view: {
        ...createEmptySessionViewState(),
        session: sA,
        latestSeq: '30',
        activeTurnId: 'turn-1',
        turnStatus: 'TURN_STATUS_RUNNING',
        runtimeState: makeRuntimeState({ revision: '5', foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE' }),
      },
    });

    // Q-12：畸形 revision 不抛 SyntaxError 且保持原相位
    expect(() =>
      useSessionStore.getState().applyBatchedFrames([
        {
          sessionId: 'sess-q10',
          seq: '0',
          timestampUnixMs: '2004000',
          turnId: 'turn-1',
          event: 'runtimeStateChanged',
          runtimeStateChanged: {
            runtimeState: makeRuntimeState({
              revision: 'undefined',
              foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
            }),
          },
        } as SessionServerFrame__Output,
      ]),
    ).not.toThrow();
    expect(useSessionStore.getState().view.runtimeState?.foregroundPhase).toBe(
      'SESSION_FOREGROUND_PHASE_ACTIVE',
    );

    // Q-10：同值 Notice(ACTIVE, id=200) 须推进 node-b 水位，从而拒绝更旧的 id=150
    useSessionStore.getState().handleNotice(
      makePhaseNotice({
        noticeId: '200',
        nodeId: 'node-b',
        sessionId: 'sess-q10',
        latestSeq: '30',
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE',
      }),
    );
    useSessionStore.getState().handleNotice(
      makePhaseNotice({
        noticeId: '150',
        nodeId: 'node-b',
        sessionId: 'sess-q10',
        latestSeq: '30',
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
      }),
    );
    expect(useSessionStore.getState().sessionsByNode['node-b']?.[0]?.foregroundPhase).toBe(
      'SESSION_FOREGROUND_PHASE_ACTIVE',
    );

    // Q-11：default 的 noticeGap 与 node-a 心跳换 epoch 均不得误清 node-b 水位
    useSessionStore.getState().handleNotice({
      noticeId: '1',
      timestampUnixMs: '2004100',
      payload: 'noticeGap',
      noticeGap: { earliestAvailableNoticeId: '1', requestedAfterNoticeId: '0' },
    } as NoticeFrame__Output);
    useSessionStore.getState().handleNotice({
      noticeId: '2',
      timestampUnixMs: '2004200',
      payload: 'heartbeat',
      nodeId: 'node-a',
      heartbeat: { daemonEpoch: 'ep-a-1', latestNoticeId: '2', recovery: null },
    } as NoticeFrame__Output & { nodeId?: string });
    useSessionStore.getState().handleNotice({
      noticeId: '3',
      timestampUnixMs: '2004300',
      payload: 'heartbeat',
      nodeId: 'node-a',
      heartbeat: { daemonEpoch: 'ep-a-2', latestNoticeId: '3', recovery: null },
    } as NoticeFrame__Output & { nodeId?: string });

    useSessionStore.getState().handleNotice(
      makePhaseNotice({
        noticeId: '160',
        nodeId: 'node-b',
        sessionId: 'sess-q10',
        latestSeq: '30',
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
      }),
    );
    expect(useSessionStore.getState().sessionsByNode['node-b']?.[0]?.foregroundPhase).toBe(
      'SESSION_FOREGROUND_PHASE_ACTIVE',
    );
  });
});

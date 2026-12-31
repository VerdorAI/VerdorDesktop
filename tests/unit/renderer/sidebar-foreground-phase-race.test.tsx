import { beforeEach, describe, expect, it, vi } from 'vitest';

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
import {
  createEmptySessionViewState,
  type TimelineTurn,
} from '@/entities/timeline/index';
import { buildSidebarStatusSections } from '@/features/sidebar/projectTreeHelpers';
import { setVerdorClientForTests } from '@/platform';
import {
  mergeSessionSummaryMonotonic,
  useSessionStore,
} from '@/stores/session.store';
import { makeSessionSummary } from './helpers/timeline-fixtures';

const makeRuntimeState = (
  overrides: Partial<SessionRuntimeState__Output> = {},
): SessionRuntimeState__Output => ({
  revision: '8',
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
  foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE',
  asyncWait: null,
  lastMainActivityUnixMs: '2000000',
  ...overrides,
});

function makeRunningTurn(turnId = 'turn-1'): TimelineTurn {
  return {
    turnId,
    status: 'running',
    startedUnixMs: 1_990_000,
    items: [
      { id: 'u-1', kind: 'user', turnId, text: '主任务进行中', timestampUnixMs: 1_990_000 },
      { id: 'a-1', kind: 'assistant', turnId, text: '正在继续处理', timestampUnixMs: 2_000_000 },
    ],
  };
}

describe('侧栏前景阶段跨通道竞态回归（WatchSession / WatchNotices / ListSessions）', () => {
  beforeEach(() => {
    const empty = createEmptySessionViewState();
    useSessionStore.setState({
      sessions: [],
      sessionsByNode: {},
      nodeIdBySessionId: {},
      activeSessionId: null,
      activeSessionKey: null,
      activeSubagentId: null,
      loadingSnapshot: false,
      view: empty,
      committedTurns: empty.committedTurns,
      activeTurn: empty.activeTurn,
    });
  });

  it('WatchSession 收到 RuntimeStateChanged(ACTIVE) 必须同步刷新 sessions 摘要，避免侧栏残留 WAITING_ASYNC', () => {
    const waitingSummary = makeSessionSummary({
      sessionId: 'sess-sync-1',
      activeTurnId: 'turn-1',
      turnStatus: 'TURN_STATUS_RUNNING',
      latestSeq: '10',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
      editDiff: null,
    });
    const turn = makeRunningTurn('turn-1');
    useSessionStore.setState({
      activeSessionId: 'sess-sync-1',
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
          revision: '7',
          foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
        }),
      },
    });

    useSessionStore.getState().applyBatchedFrames([
      {
        sessionId: 'sess-sync-1',
        seq: '51',
        timestampUnixMs: '2001000',
        turnId: 'turn-1',
        event: 'textDelta',
        textDelta: { itemId: 'a-1', delta: '继续写入代码', subagentId: '' },
      } as SessionServerFrame__Output,
      {
        sessionId: 'sess-sync-1',
        seq: '0',
        timestampUnixMs: '2001000',
        turnId: 'turn-1',
        event: 'runtimeStateChanged',
        runtimeStateChanged: {
          runtimeState: makeRuntimeState({
            revision: '8',
            foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE',
          }),
        },
      } as SessionServerFrame__Output,
    ]);

    const state = useSessionStore.getState();
    expect(state.view.runtimeState?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_ACTIVE');
    expect(state.sessions[0]?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_ACTIVE');
    expect(state.sessionsByNode.default?.[0]?.foregroundPhase).toBe(
      'SESSION_FOREGROUND_PHASE_ACTIVE',
    );
  });

  it('流式期间 sessions.latestSeq 冻结在旧序号时，迟到的 WatchNotices(WAITING_ASYNC) 绝不可把侧栏回退为 idle', () => {
    const activeSummary = makeSessionSummary({
      sessionId: 'sess-race-notice',
      activeTurnId: 'turn-1',
      turnStatus: 'TURN_STATUS_RUNNING',
      latestSeq: '10', // 流式期间故意冻结在旧序号
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE',
      editDiff: null,
    });
    const turn = makeRunningTurn('turn-1');
    useSessionStore.setState({
      activeSessionId: 'sess-race-notice',
      sessions: [activeSummary],
      sessionsByNode: { default: [activeSummary] },
      activeTurn: turn,
      view: {
        ...createEmptySessionViewState(),
        session: { ...activeSummary, latestSeq: '51' },
        latestSeq: '51',
        activeTurnId: 'turn-1',
        turnStatus: 'TURN_STATUS_RUNNING',
        activeTurn: turn,
        items: turn.items,
        runtimeState: makeRuntimeState({
          revision: '8',
          foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE',
        }),
      },
    });

    const delayedWaitingNotice: NoticeFrame__Output = {
      noticeId: '101',
      timestampUnixMs: '2000500',
      payload: 'sessionChanged',
      sessionChanged: {
        sessionId: 'sess-race-notice',
        action: 'runtime_phase_changed',
        title: activeSummary.title,
        turnStatus: 'TURN_STATUS_RUNNING',
        latestSeq: '50', // 比冻结的 sessions.latestSeq(10) 新，但比 view.latestSeq(51) 旧
        spawnedBySessionId: '',
        previewSummary: '',
        errorSummary: '',
        waitingForDecision: false,
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
        editDiff: null,
      },
    };
    useSessionStore.getState().handleNotice(delayedWaitingNotice);

    const state = useSessionStore.getState();
    expect(state.sessions[0]?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_ACTIVE');
    expect(state.sessionsByNode.default?.[0]?.foregroundPhase).toBe(
      'SESSION_FOREGROUND_PHASE_ACTIVE',
    );
    expect(state.view.session?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_ACTIVE');
  });

  it('mergeSessionSummaryMonotonic 与并发 refreshSessions 不得用陈旧 ListSessions 的 WAITING_ASYNC 覆写活跃 ACTIVE 态', async () => {
    const existing = makeSessionSummary({
      sessionId: 'sess-stale-merge',
      activeTurnId: 'turn-1',
      turnStatus: 'TURN_STATUS_RUNNING',
      latestSeq: '60',
      updatedUnixMs: '2005000',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE',
      editDiff: null,
    });
    const staleIncoming = makeSessionSummary({
      sessionId: 'sess-stale-merge',
      activeTurnId: 'turn-1',
      turnStatus: 'TURN_STATUS_RUNNING',
      latestSeq: '50',
      updatedUnixMs: '2001000',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
      editDiff: null,
    });
    const merged = mergeSessionSummaryMonotonic(existing, staleIncoming);
    expect(merged.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_ACTIVE');

    // 活跃会话流式期间 sessions.latestSeq 冻结为 10，但 view.latestSeq 已推进到 80 且 runtimeState=ACTIVE；
    // 此时在途 ListSessions 返回 seq=50, WAITING_ASYNC 绝不可把侧栏翻回 WAITING_ASYNC
    const frozenSummary = makeSessionSummary({
      sessionId: 'sess-refresh-race',
      activeTurnId: 'turn-1',
      turnStatus: 'TURN_STATUS_RUNNING',
      latestSeq: '10',
      updatedUnixMs: '1990000',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE',
      editDiff: null,
    });
    const staleListItem = makeSessionSummary({
      sessionId: 'sess-refresh-race',
      activeTurnId: 'turn-1',
      turnStatus: 'TURN_STATUS_RUNNING',
      latestSeq: '50',
      updatedUnixMs: '2000000',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
      editDiff: null,
    });
    setVerdorClientForTests({
      listSessions: vi.fn(async () => [staleListItem]),
    } as unknown as VerdorClient);

    const turn = makeRunningTurn('turn-1');
    useSessionStore.setState({
      activeSessionId: 'sess-refresh-race',
      sessions: [frozenSummary],
      sessionsByNode: { default: [frozenSummary] },
      activeTurn: turn,
      view: {
        ...createEmptySessionViewState(),
        session: { ...frozenSummary, latestSeq: '80' },
        latestSeq: '80',
        activeTurnId: 'turn-1',
        turnStatus: 'TURN_STATUS_RUNNING',
        activeTurn: turn,
        items: turn.items,
        runtimeState: makeRuntimeState({
          revision: '12',
          foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE',
        }),
      },
    });

    await useSessionStore.getState().refreshSessions();

    const state = useSessionStore.getState();
    expect(state.sessions[0]?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_ACTIVE');
    expect(state.view.session?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_ACTIVE');
  });

  it('侧栏分组对活跃会话优先采信权威 activeForegroundPhase，防止摘要滞后导致进行中与今天间闪跳', () => {
    const laggingSummary = makeSessionSummary({
      sessionId: 'sess-sb-race',
      title: '主对话+子代理',
      activeTurnId: 'turn-1',
      turnStatus: 'TURN_STATUS_RUNNING',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
      latestSeq: '10',
      lastReadSeq: '10',
      editDiff: null,
    });
    const sections = buildSidebarStatusSections({
      sessions: [laggingSummary],
      projectsById: {},
      subSessionsByParentId: {},
      pendingApprovalBySession: {},
      pendingDecisionBySession: {},
      activeSessionId: 'sess-sb-race',
      isActiveTurnRunning: true,
      activeForegroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE',
      activeSessionPendingApprovals: [],
      pinnedSessionIds: [],
      sessionReadSeq: {},
      localSessionAliases: {},
      kindFilter: 'all',
      filterRepo: null,
      query: '',
      nowUnixMs: Date.now(),
    });
    const runningSection = sections.find((g) => g.id === 'running');
    expect(runningSection?.items.map((item) => item.session.sessionId)).toEqual(['sess-sb-race']);
  });
});

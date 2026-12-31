import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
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
  NoticeFrame__Output,
  SessionRuntimeState__Output,
  SessionServerFrame__Output,
  SessionSummary__Output,
} from '@shared/types/index';
import {
  applySessionFrame,
  createEmptySessionViewState,
  type TimelineTurn,
} from '@/entities/timeline/index';
import { ActiveTurnTail } from '@/features/chat-timeline/ActiveTurnTail';
import { WorkRimBar } from '@/features/chat-timeline/WorkRimBar';
import { buildSidebarStatusSections } from '@/features/sidebar/projectTreeHelpers';
import { useSessionStore } from '@/stores/session.store';
import { makeSessionSummary } from './helpers/timeline-fixtures';

const makeRuntimeState = (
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
    primaryTitle: 'Carbon Reviewer',
    waitingSinceUnixMs: '1000000',
  },
  lastMainActivityUnixMs: '1000000',
  ...overrides,
});

describe('异步等待态主对话零提示与直接乐观发送闭环', () => {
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

  it('WAITING_ASYNC 下 ActiveTurnTail 与 WorkRimBar 均不渲染底部子代理/后台等待提示，且正文自然呈现完成态操作栏', () => {
    const waitingSummary: SessionSummary__Output = makeSessionSummary({
      sessionId: 'sess-quiet',
      activeTurnId: 'turn-1',
      turnStatus: 'TURN_STATUS_RUNNING',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
      editDiff: null,
    });
    const turn1: TimelineTurn = {
      turnId: 'turn-1',
      status: 'running',
      startedUnixMs: 1_000_000,
      items: [
        {
          id: 'u-1',
          kind: 'user',
          turnId: 'turn-1',
          text: '启动后台子代理分析代码',
          timestampUnixMs: 1_000_000,
        },
        {
          id: 'a-1',
          kind: 'assistant',
          turnId: 'turn-1',
          text: '已派发子代理，稍后会在看板同步结果。',
          timestampUnixMs: 1_001_000,
        },
      ],
    };
    const runtimeState = makeRuntimeState();
    useSessionStore.setState({
      activeSessionId: 'sess-quiet',
      sessions: [waitingSummary],
      activeTurn: turn1,
      committedTurns: [],
      view: {
        ...createEmptySessionViewState(),
        session: waitingSummary,
        activeTurnId: 'turn-1',
        turnStatus: 'TURN_STATUS_RUNNING',
        activeTurn: turn1,
        items: turn1.items,
        runtimeState,
        lastMainActivityUnixMs: 1_001_000,
        lastMainActivityKind: 'text',
        turnDispatchedAsyncWaiter: true,
      },
    });

    const tailHtml = renderToStaticMarkup(
      React.createElement(ActiveTurnTail, { animatedStepIds: new Set<string>() }),
    );
    expect(tailHtml).toContain('已派发子代理');
    expect(tailHtml).not.toContain('active-turn-live-indicator');
    expect(tailHtml).not.toContain('active-turn-view-subagent-btn');
    expect(tailHtml).not.toContain('等待子代理');
    expect(tailHtml).toContain('data-block-kind="turn_footer_actions"');
    expect(tailHtml).toContain('data-slot="turn-actions"');

    const rimHtml = renderToStaticMarkup(React.createElement(WorkRimBar));
    expect(rimHtml).toBe('');
  });

  it('侧边栏分组将 WAITING_ASYNC 维持在「进行中」（绝不判定为已完成显示绿色）', () => {
    const waitingSession = makeSessionSummary({
      sessionId: 'sess-sb-1',
      title: '后台跑子代理',
      activeTurnId: 'turn-1',
      turnStatus: 'TURN_STATUS_RUNNING',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
      editDiff: null,
      latestSeq: '20',
      lastReadSeq: '10',
    });
    const sections = buildSidebarStatusSections({
      sessions: [waitingSession],
      projectsById: {},
      subSessionsByParentId: {},
      pendingApprovalBySession: {},
      pendingDecisionBySession: {},
      activeSessionId: 'sess-other',
      isActiveTurnRunning: false,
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
    const unreadSection = sections.find((g) => g.id === 'completed_unread');
    expect(runningSection?.items.map((item) => item.session.sessionId)).toEqual(['sess-sb-1']);
    expect(runningSection?.items[0]?.indicator).toBe('running');
    expect(unreadSection?.items ?? []).toHaveLength(0);
  });

  it('WAITING_ASYNC 下 0ms 乐观直发：保留旧轮入 committedTurns、抵御迟到旧帧覆盖，并在拒单回滚时无损还原旧 WAITING_ASYNC 轮', () => {
    const waitingSummary: SessionSummary__Output = makeSessionSummary({
      sessionId: 'sess-opt-handoff',
      activeTurnId: 'turn-1',
      turnStatus: 'TURN_STATUS_RUNNING',
      latestSeq: '10',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
      editDiff: null,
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
    const runtimeState = makeRuntimeState();
    useSessionStore.setState({
      activeSessionId: 'sess-opt-handoff',
      sessions: [waitingSummary],
      activeTurn: turn1,
      committedTurns: [],
      view: {
        ...createEmptySessionViewState(),
        session: waitingSummary,
        latestSeq: '10',
        activeTurnId: 'turn-1',
        turnStatus: 'TURN_STATUS_RUNNING',
        activeTurn: turn1,
        items: turn1.items,
        runtimeState,
        lastMainActivityUnixMs: 1_001_000,
        lastMainActivityKind: 'text',
        turnDispatchedAsyncWaiter: true,
      },
    });

    // 1. 0ms 乐观发送新消息 -> 旧轮进 committedTurns，新乐观轮立即 ACTIVE
    useSessionStore.getState().recordOptimisticUserTurn({
      sessionId: 'sess-opt-handoff',
      clientCmdId: 'cmd-opt-2',
      prompt: '直接发第二条消息',
    });
    const afterOpt = useSessionStore.getState();
    expect(afterOpt.committedTurns).toHaveLength(1);
    expect(afterOpt.committedTurns[0]?.turnId).toBe('turn-1');
    expect(afterOpt.activeTurn?.items[0]?.kind).toBe('user');
    expect(afterOpt.view.runtimeState?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_ACTIVE');

    // 2. 迟到的旧轮 runtime_phase_changed(WAITING_ASYNC) 与 runtimeStateChanged(turn-1, WAITING_ASYNC) 不得把新乐观轮翻回 WAITING_ASYNC
    const lateNotice: NoticeFrame__Output = {
      noticeId: 'n-late-wait',
      timestampUnixMs: '1002000',
      payload: 'sessionChanged',
      sessionChanged: {
        sessionId: 'sess-opt-handoff',
        action: 'runtime_phase_changed',
        title: waitingSummary.title,
        turnStatus: 'TURN_STATUS_RUNNING',
        latestSeq: '10',
        spawnedBySessionId: '',
        previewSummary: '',
        errorSummary: '',
        waitingForDecision: false,
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
        editDiff: null,
      },
    };
    useSessionStore.getState().handleNotice(lateNotice);
    expect(useSessionStore.getState().view.session?.foregroundPhase).toBe(
      'SESSION_FOREGROUND_PHASE_ACTIVE',
    );

    const afterLateRt = applySessionFrame(
      useSessionStore.getState().view,
      {
        sessionId: 'sess-opt-handoff',
        seq: '11',
        timestampUnixMs: '1002500',
        turnId: 'turn-1',
        event: 'runtimeStateChanged',
        runtimeStateChanged: {
          runtimeState: makeRuntimeState({ revision: '6', activeTurnId: 'turn-1' }),
        },
      } as SessionServerFrame__Output,
      false,
      1_002_500,
    );
    expect(afterLateRt.runtimeState?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_ACTIVE');
    expect(afterLateRt.activeTurn?.items[0]?.kind).toBe('user');

    // 3. 若后台发送失败或被旧 Daemon 判为排队 -> rollbackOptimisticUserTurn 精准把 turn-1 恢复回 activeTurn + WAITING_ASYNC
    useSessionStore.getState().rollbackOptimisticUserTurn('sess-opt-handoff', 'cmd-opt-2');
    const afterRollback = useSessionStore.getState();
    expect(afterRollback.committedTurns).toHaveLength(0);
    expect(afterRollback.activeTurn?.turnId).toBe('turn-1');
    expect(afterRollback.activeTurn?.status).toBe('running');
    expect(afterRollback.view.runtimeState?.foregroundPhase).toBe(
      'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
    );
    expect(afterRollback.sessions[0]?.foregroundPhase).toBe(
      'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
    );
  });
});

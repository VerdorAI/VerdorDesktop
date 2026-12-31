/**
 * `[Test]` SubAgent 进行中但主对话停下时的四端协同契约回归：
 * 1. Sidebar 保持「进行中」(`running`)，绝不判定为绿色已完成 (`unread`)；
 * 2. 系统通知与灵动岛保持「进行中」，绝不触发绿色已完成通知，待全部 SubAgent 结束后再通知；
 * 3. Inline 对话区不渲染底部「正在执行 · MM:SS」(`active-turn-live-indicator`)；
 * 4. 用户随时可以发起下一句对话（0ms 乐观直发或直接开启新轮）。
 */

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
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

import { buildNotificationFromNotice } from '@shared/notifications-policy';
import { DEFAULT_NOTIFICATION_PREFERENCES } from '@shared/types/notifications';
import type {
  NoticeFrame__Output,
  SessionRuntimeState__Output,
  SessionServerFrame__Output,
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
  revision: '6',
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
    primarySubagentId: 'claude-task:bg-1',
    primaryTaskId: '',
    primaryTitle: 'Background Reviewer',
    waitingSinceUnixMs: '1000000',
  },
  lastMainActivityUnixMs: '1000000',
  ...overrides,
});

describe('SubAgent 运行中主对话停下：Sidebar/通知维持进行中，Inline 隐藏执行条且随时可发下一句', () => {
  beforeEach(() => {
    useSessionStore.getState().reset();
  });

  afterEach(() => {
    useSessionStore.getState().reset();
  });

  it('Sidebar：无论同回合 WAITING_ASYNC、跨回合外部 SubAgent 还是派生 SubSession 运行中，均归入「进行中」绝不显示绿色未读', () => {
    const sameTurnWaiting = makeSessionSummary({
      sessionId: 'sess-same-turn',
      title: '同回合等子代理',
      activeTurnId: 'turn-1',
      turnStatus: 'TURN_STATUS_RUNNING',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
      latestSeq: '30',
      lastReadSeq: '10',
    });
    const postTurnExtSub = makeSessionSummary({
      sessionId: 'sess-post-turn-ext',
      title: '主回合已停但外部子代理运行中',
      activeTurnId: '',
      turnStatus: 'TURN_STATUS_COMPLETED',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
      latestSeq: '30',
      lastReadSeq: '10',
    });
    const postTurnSubSession = makeSessionSummary({
      sessionId: 'sess-post-turn-sub',
      title: '主回合已停但派生子会话运行中',
      activeTurnId: '',
      turnStatus: 'TURN_STATUS_COMPLETED',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_IDLE',
      latestSeq: '30',
      lastReadSeq: '10',
    });
    const trulyDone = makeSessionSummary({
      sessionId: 'sess-truly-done',
      title: '全部完成待查看',
      activeTurnId: '',
      turnStatus: 'TURN_STATUS_COMPLETED',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_IDLE',
      latestSeq: '30',
      lastReadSeq: '10',
    });
    const runningChildSub = makeSessionSummary({
      sessionId: 'child-sub-1',
      parentSessionId: 'sess-post-turn-sub',
      subsessionDepth: 1,
      subsessionState: 'running',
      turnStatus: 'TURN_STATUS_RUNNING',
    });

    const sections = buildSidebarStatusSections({
      sessions: [sameTurnWaiting, postTurnExtSub, postTurnSubSession, trulyDone],
      subSessionsByParentId: { 'sess-post-turn-sub': [runningChildSub] },
      projectsById: {},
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

    const runningIds = (sections.find((s) => s.id === 'running')?.items ?? []).map(
      (item) => item.session.sessionId,
    );
    const unreadIds = (sections.find((s) => s.id === 'completed_unread')?.items ?? []).map(
      (item) => item.session.sessionId,
    );

    expect(runningIds).toContain('sess-same-turn');
    expect(runningIds).toContain('sess-post-turn-ext');
    expect(runningIds).toContain('sess-post-turn-sub');
    expect(runningIds).not.toContain('sess-truly-done');
    expect(unreadIds).toEqual(['sess-truly-done']);
  });

  it('通知策略：主回合停下但携带 WAITING_ASYNC 时绝不弹出绿色「已完成」通知，全部子代理收敛至 IDLE 后才发完成通知', () => {
    const baseNotice = (
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC' | 'SESSION_FOREGROUND_PHASE_IDLE',
    ): NoticeFrame__Output => ({
      noticeId: '100',
      timestampUnixMs: '2000000',
      payload: 'sessionChanged',
      sessionChanged: {
        sessionId: 'sess-notify-1',
        action: 'turn_settled',
        title: '后台分析任务',
        turnStatus: 'TURN_STATUS_COMPLETED',
        latestSeq: '40',
        spawnedBySessionId: '',
        previewSummary: '已派出子代理分析',
        errorSummary: '',
        waitingForDecision: false,
        foregroundPhase,
        editDiff: null,
      },
    });

    const suppressed = buildNotificationFromNotice(
      baseNotice('SESSION_FOREGROUND_PHASE_WAITING_ASYNC'),
      { prefs: DEFAULT_NOTIFICATION_PREFERENCES, isLocked: false },
    );
    expect(suppressed).toBeNull();

    const completed = buildNotificationFromNotice(
      baseNotice('SESSION_FOREGROUND_PHASE_IDLE'),
      { prefs: DEFAULT_NOTIFICATION_PREFERENCES, isLocked: false },
    );
    expect(completed?.category).toBe('turnCompleted');
    expect(completed?.level).toBe('success');
  });

  it('Inline 与随时发下一句：WAITING_ASYNC 下隐藏底部「正在执行」且允许 0ms 乐观直发；跨回合 SubAgent 结算不闪回 IDLE', () => {
    const summary = makeSessionSummary({
      sessionId: 'sess-inline-quiet',
      activeTurnId: 'turn-1',
      turnStatus: 'TURN_STATUS_RUNNING',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
      latestSeq: '20',
    });
    const turn1: TimelineTurn = {
      turnId: 'turn-1',
      status: 'running',
      startedUnixMs: 1_000_000,
      items: [
        { id: 'u-1', kind: 'user', turnId: 'turn-1', text: '启动子代理', timestampUnixMs: 1_000_000 },
        { id: 'a-1', kind: 'assistant', turnId: 'turn-1', text: '已启动子代理。', timestampUnixMs: 1_001_000 },
      ],
    };
    const prevView = {
      ...createEmptySessionViewState(),
      session: summary,
      latestSeq: '20',
      activeTurnId: 'turn-1',
      turnStatus: 'TURN_STATUS_RUNNING',
      activeTurn: turn1,
      items: turn1.items,
      runtimeState: makeRuntimeState(),
      externalSubagents: [
        {
          subagentId: 'claude-task:bg-1',
          parentSubagentId: '',
          parentToolCallId: 'tc-1',
          recognitionTier: 'acp_native',
          title: 'Background Reviewer',
          description: '',
          state: 'running',
          canCancel: false,
          cwd: '',
          createdUnixMs: 1_000_000,
          updatedUnixMs: 1_001_000,
          activities: [],
          items: [],
          latestText: '',
        },
      ],
    };

    useSessionStore.setState({
      activeSessionId: 'sess-inline-quiet',
      sessions: [summary],
      sessionsByNode: { default: [summary] },
      activeTurn: turn1,
      committedTurns: [],
      view: prevView,
    });

    // 1. Inline 不渲染底部「正在执行 · MM:SS」及顶沿 WorkRimBar
    const tailHtml = renderToStaticMarkup(
      React.createElement(ActiveTurnTail, { animatedStepIds: new Set<string>() }),
    );
    expect(tailHtml).not.toContain('data-slot="active-turn-live-indicator"');
    expect(renderToStaticMarkup(React.createElement(WorkRimBar))).toBe('');

    // 2. 跨回合外部 SubAgent 存活时收到 turnSettled(COMPLETED)：Inline 清除 activeTurn，但前景相位维持 WAITING_ASYNC 绝不闪绿
    const settled = applySessionFrame(
      prevView,
      {
        sessionId: 'sess-inline-quiet',
        seq: '21',
        timestampUnixMs: '1002000',
        turnId: 'turn-1',
        event: 'turnSettled',
        turnSettled: {
          status: 'TURN_STATUS_COMPLETED',
          errorMessage: '',
          turnUsage: null,
          contextWindow: null,
          undoCount: 1,
          errorReason: '',
          errorMetadata: {},
        },
      } as SessionServerFrame__Output,
      false,
      1_002_000,
    );
    expect(settled.activeTurn).toBeNull();
    expect(settled.session?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_WAITING_ASYNC');
    expect(settled.runtimeState?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_WAITING_ASYNC');

    // 3. 随时可以发起下一句对话（无需等待后台 SubAgent 结束）
    useSessionStore.getState().recordOptimisticUserTurn({
      sessionId: 'sess-inline-quiet',
      clientCmdId: 'cmd-next-msg',
      prompt: '不等子代理，先聊下一件事',
    });
    const afterNext = useSessionStore.getState();
    expect(afterNext.activeTurn?.items[0]?.kind).toBe('user');
    expect(afterNext.view.runtimeState?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_ACTIVE');
  });
});

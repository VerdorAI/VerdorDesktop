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
  SessionServerFrame__Output,
  SessionSummary__Output,
} from '@shared/types/index';
import { selectLiveOverviewSnapshot } from '@/entities/live-overview';
import {
  applySessionFrame,
  createEmptySessionViewState,
  deriveLiveActivitySnapshot,
  hydrateSessionSnapshot,
  LIVE_ASYNC_WAIT_AFTER_TEXT_MS,
  LIVE_STALL_THRESHOLD_MS,
  type ExternalSubagentState,
  type TimelineTurn,
} from '@/entities/timeline/index';
import { AgentsCard } from '@/features/right-side/board/AgentsCard';
import { BoardActivity } from '@/features/right-side/board/BoardRecord';
import { SidebarSessionRow } from '@/features/sidebar/SidebarSessionRow';
import { rendererI18n } from '@/i18n';
import { useSessionStore } from '@/stores/session.store';
import { makeSessionSummary } from './helpers/timeline-fixtures';

const makeSub = (overrides: Partial<ExternalSubagentState> = {}): ExternalSubagentState => ({
  subagentId: 'sub-1',
  parentSubagentId: '',
  parentToolCallId: 'tc-1',
  recognitionTier: 'acp_native',
  title: 'Auditor',
  description: '',
  state: 'running',
  canCancel: false,
  cwd: '',
  createdUnixMs: 1_000_000,
  updatedUnixMs: 1_001_000,
  activities: [],
  items: [],
  latestText: '',
  ...overrides,
});

describe('BUG 0195 · Carbon 终审加固回归（别名交接 / 乐观重置 / 乱序守卫 / 侧栏沉静态 / 看板未知态）', () => {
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

  it('P1-2: 同毫秒 superseded 交接不反杀规范 L1 running，严格更新时间戳才可推进终态或复燃 running', () => {
    const baseSnapshot = {
      session: makeSessionSummary({ sessionId: 'sess-1', activeTurnId: 'turn-1', turnStatus: 'TURN_STATUS_RUNNING' }),
      latestSeq: '10',
      messages: [],
      pendingApprovals: [],
      recentEvents: [],
      hasMoreMessages: false,
      oldestMessageSeq: '0',
      availableCommands: [],
      continuationMarkers: [],
      activeContinuation: null,
      approvalExecutions: [],
      runtimeState: null,
      composerDraft: null,
      rightSideState: null,
      plans: [],
      sessionTasks: [], latestContextWindow: null,
      deliveryQueue: null,
      recap: null,
      recapStatus: null,
    };

    // 1. 同毫秒交接（即使旧别名发 idle 或 unknown）优先信任规范 L1 running
    const sameMs = hydrateSessionSnapshot({
      ...baseSnapshot,
      externalSubagents: [
        {
          subagentId: 'l1-child-1', parentSubagentId: '', parentToolCallId: 'tc-1',
          recognitionTier: 'acp_native', title: 'L1 Worker', description: '', state: 'running',
          canCancel: true, cwd: '', updatedUnixMs: '2000', modelId: '', modelProvider: '',
        },
        {
          subagentId: 'meta:tc-1', parentSubagentId: '', parentToolCallId: 'tc-1',
          recognitionTier: 'meta_transcript', title: 'L1 Worker', description: '', state: 'idle',
          canCancel: false, cwd: '', updatedUnixMs: '2000', modelId: '', modelProvider: '',
        },
      ],
    });
    expect(sameMs.externalSubagents).toHaveLength(1);
    expect(sameMs.externalSubagents[0]?.state).toBe('running');

    // 2. 别名时间戳严格更新且为 unknown 时绝不覆盖 L1 running
    const unknownAlias = hydrateSessionSnapshot({
      ...baseSnapshot,
      externalSubagents: [
        {
          subagentId: 'l1-child-1', parentSubagentId: '', parentToolCallId: 'tc-1',
          recognitionTier: 'acp_native', title: 'L1 Worker', description: '', state: 'running',
          canCancel: true, cwd: '', updatedUnixMs: '2000', modelId: '', modelProvider: '',
        },
        {
          subagentId: 'agy-subagent:tc-1', parentSubagentId: '', parentToolCallId: 'tc-1',
          recognitionTier: 'heuristic', title: 'L1 Worker', description: '', state: 'unknown',
          canCancel: false, cwd: '', updatedUnixMs: '2005', modelId: '', modelProvider: '',
        },
      ],
    });
    expect(unknownAlias.externalSubagents[0]?.state).toBe('running');

    // 3. 别名时间戳严格更新且为复燃 running 时推进原 idle 主条目
    const reactivated = hydrateSessionSnapshot({
      ...baseSnapshot,
      externalSubagents: [
        {
          subagentId: 'l1-child-1', parentSubagentId: '', parentToolCallId: 'tc-1',
          recognitionTier: 'acp_native', title: 'L1 Worker', description: '', state: 'idle',
          canCancel: false, cwd: '', updatedUnixMs: '2000', modelId: '', modelProvider: '',
        },
        {
          subagentId: 'agy-subagent:tc-1', parentSubagentId: '', parentToolCallId: 'tc-1',
          recognitionTier: 'heuristic', title: 'L1 Worker', description: '', state: 'running',
          canCancel: false, cwd: '', updatedUnixMs: '3000', modelId: '', modelProvider: '',
        },
      ],
    });
    expect(reactivated.externalSubagents[0]?.state).toBe('running');
  });

  it('P1-4 & P3-1: 乐观 SEND_NOW 清理旧等待态、turnSettled 归零、乱序 Notice 防覆写、权威 ACTIVE 抑制本地兜底、WAITING_DECISION 免疫 stalled', () => {
    const waitingSummary: SessionSummary__Output = makeSessionSummary({
      sessionId: 'sess-opt',
      activeTurnId: 'turn-1',
      turnStatus: 'TURN_STATUS_RUNNING',
      latestSeq: '20',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
      editDiff: null,
    });
    const waitingView = {
      ...createEmptySessionViewState(),
      session: waitingSummary,
      latestSeq: '20',
      activeTurnId: 'turn-1',
      turnStatus: 'TURN_STATUS_RUNNING' as const,
      turnDispatchedAsyncWaiter: true,
      runtimeState: {
        revision: '3',
        activeTurnId: 'turn-1',
        turnStatus: 'TURN_STATUS_RUNNING' as const,
        harnessState: 'HARNESS_RUNTIME_STATE_ACTIVE' as const,
        interruptPending: false,
        reopeningHarness: false,
        modeSwitchPending: false,
        workspaceSyncPending: false,
        waitingForDecision: false,
        waitingDecisionTurnId: '',
        queue: null,
        approvalExecutions: [],
        turnEndArchivePending: false,
        turnEndArchiveAction: 'ARCHIVE_WORKTREE_ACTION_UNSPECIFIED' as const,
        promptSuggestion: '',
        promptSuggestionTurnId: '',
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC' as const,
        editDiff: null,
        asyncWait: {
          activeSubagentCount: 1,
          activeScheduleCount: 0,
          activeCommandCount: 0,
          primarySubagentId: 'sub-old',
          primaryTaskId: '',
          primaryTitle: 'Old Worker',
          waitingSinceUnixMs: '1000',
        },
        lastMainActivityUnixMs: '1000',
      },
    };
    useSessionStore.setState({
      sessions: [waitingSummary],
      activeSessionId: 'sess-opt',
      view: waitingView,
    });

    // 1. 乐观新轮（SEND_NOW）立即重置 foregroundPhase=ACTIVE 且清空旧 asyncWait
    useSessionStore.getState().recordOptimisticUserTurn({
      sessionId: 'sess-opt',
      clientCmdId: 'cmd-new',
      prompt: 'new task',
      turnId: 'turn-2',
    });
    const afterOpt = useSessionStore.getState();
    expect(afterOpt.view.session?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_ACTIVE');
    expect(afterOpt.view.runtimeState?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_ACTIVE');
    expect(afterOpt.view.runtimeState?.asyncWait).toBeNull();
    expect(afterOpt.view.turnDispatchedAsyncWaiter).toBe(false);

    // 2. turnSettled 同步收敛 session & runtimeState 的 foregroundPhase=IDLE 与 asyncWait=null
    const settled = applySessionFrame(
      waitingView,
      {
        sessionId: 'sess-opt',
        seq: '21',
        timestampUnixMs: '2000',
        turnId: 'turn-1',
        event: 'turnSettled',
        turnSettled: {
          status: 'TURN_STATUS_COMPLETED',
          errorMessage: '',
          turnUsage: null,
          contextWindow: null,
          undoCount: 0,
          errorReason: '',
          errorMetadata: {},
        },
      } as SessionServerFrame__Output,
      false,
      2000,
    );
    expect(settled.session?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_IDLE');
    expect(settled.runtimeState?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_IDLE');
    expect(settled.runtimeState?.asyncWait).toBeNull();

    // 3. 乱序迟到的 runtime_phase_changed(WAITING_ASYNC) 不得覆写已结算会话
    const doneSummary = makeSessionSummary({
      sessionId: 'sess-done',
      activeTurnId: '',
      turnStatus: 'TURN_STATUS_COMPLETED',
      latestSeq: '30',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_IDLE',
      editDiff: null,
    });
    useSessionStore.setState({
      sessions: [doneSummary],
      activeSessionId: 'sess-done',
      view: { ...createEmptySessionViewState(), session: doneSummary, latestSeq: '30', turnStatus: 'TURN_STATUS_COMPLETED' },
    });
    const staleNotice: NoticeFrame__Output = {
      noticeId: 'n-stale',
      timestampUnixMs: '3000',
      payload: 'sessionChanged',
      sessionChanged: {
        sessionId: 'sess-done',
        action: 'runtime_phase_changed',
        title: doneSummary.title,
        turnStatus: 'TURN_STATUS_RUNNING',
        latestSeq: '25',
        spawnedBySessionId: '',
        previewSummary: '',
        errorSummary: '',
        waitingForDecision: false,
        foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
        editDiff: null,
      },
    };
    useSessionStore.getState().handleNotice(staleNotice);
    expect(useSessionStore.getState().sessions[0]?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_IDLE');
    expect(useSessionStore.getState().view.session?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_IDLE');

    // 4. 服务端权威 ACTIVE 严格抑制本地兜底，WAITING_DECISION 免疫 30s stalled
    const turn: TimelineTurn = {
      turnId: 't-1',
      status: 'running',
      startedUnixMs: 1_000_000,
      items: [{ id: 'a-1', kind: 'assistant', turnId: 't-1', text: 'working', timestampUnixMs: 1_001_000 }],
    };
    const activeAuth = deriveLiveActivitySnapshot({
      activeTurn: turn,
      pendingApprovals: [],
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE',
      externalSubagents: [makeSub({ state: 'running' })],
      lastMainActivityUnixMs: 1_001_000,
      lastMainActivityKind: 'text',
      turnDispatchedAsyncWaiter: true,
      nowMs: 1_001_000 + LIVE_ASYNC_WAIT_AFTER_TEXT_MS + 1_000,
    });
    expect(activeAuth.phase).toBe('writing');

    const decisionAuth = deriveLiveActivitySnapshot({
      activeTurn: turn,
      pendingApprovals: [],
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_DECISION',
      lastMainActivityUnixMs: 1_001_000,
      nowMs: 1_001_000 + LIVE_STALL_THRESHOLD_MS + 5_000,
    });
    expect(decisionAuth.phase).toBe('approval');
    expect(decisionAuth.isStalled).toBe(false);
  });

  it('P1-4 & P2-1: 侧栏 WAITING_ASYNC 维持进行态运行书脊与后台角标，实况看板 AgentsCard 对 unknown 渲染状态未知而非已完成', () => {
    const waitingSession = makeSessionSummary({
      sessionId: 'sess-row-1',
      title: 'Waiting Task',
      activeTurnId: 'turn-1',
      turnStatus: 'TURN_STATUS_RUNNING',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
      editDiff: null,
    });
    const rowHtml = renderToStaticMarkup(
      React.createElement(SidebarSessionRow, {
        sectionId: 'running',
        session: waitingSession,
        displayTitle: 'Waiting Task',
        indicator: 'running',
        isActive: false,
        isPinned: false,
        mountBadgeLabel: null,
        activeSubSessionCount: 0,
        bgBrowserControlState: null,
        hoverCardDisabled: true,
        isArchiving: false,
        isEditing: false,
        editingInitialTitle: 'Waiting Task',
        isSavingRename: false,
        relativeTimeLabel: '刚刚',
        onHoverTarget: () => {},
        onSelectSession: () => {},
        onStartInlineRename: () => {},
        onQuickMarkRead: () => {},
        onQuickPinToggle: () => {},
        onRowContextMenu: () => {},
        onOpenContextMenuFromButton: () => {},
        onCommitInlineRename: async () => {},
        onCancelInlineRename: () => {},
      }),
    );
    expect(rowHtml).toContain('data-slot="session-status-spine"');
    expect(rowHtml).toContain('verdor-spine-running');
    expect(rowHtml).toContain('data-waiting-async="true"');
    expect(rowHtml).toContain('data-slot="session-bg-running-indicator"');

    const liveOverview = selectLiveOverviewSnapshot({
      view: {
        ...createEmptySessionViewState(),
        session: makeSessionSummary({ sessionId: 'sess-2', turnStatus: 'TURN_STATUS_COMPLETED' }),
        turnStatus: 'TURN_STATUS_COMPLETED',
        externalSubagents: [makeSub({ subagentId: 'sub-unk', title: 'Lost Worker', state: 'unknown' })],
      },
      now: 1_010_000,
    });
    const unkAgent = liveOverview.agentsAndWatchers.subAgents[0];
    expect(unkAgent?.status).toBe('unknown');
    const cardHtml = renderToStaticMarkup(
      React.createElement(AgentsCard, { agents: liveOverview.agentsAndWatchers }),
    );
    expect(cardHtml).toContain('data-slot="board-completed"');
    expect(cardHtml).not.toContain('个运行中');
    const activityHtml = renderToStaticMarkup(
      React.createElement(BoardActivity, {
        icon: null,
        title: unkAgent!.role,
        subtitle: '',
        status: unkAgent!.status,
        label: String(rendererI18n.t('rightSide:board.agents.statusUnknown', { lng: 'zh-CN' })),
      }),
    );
    expect(activityHtml).toContain('状态未知');
  });
});

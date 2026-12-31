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

import type { BackgroundTaskSummary__Output, NoticeFrame__Output, SessionServerFrame__Output, SessionSummary__Output } from '@shared/types/index';
import type { VerdorClient } from '@shared/contracts/index';
import { resolveAmbientLifecyclePhase } from '@/app/layout/WorkbenchAmbientCanvas';
import {
  applySessionFrame,
  createEmptySessionViewState,
  deriveLiveActivitySnapshot,
  hydrateSessionSnapshot,
  LIVE_ASYNC_WAIT_AFTER_TEXT_MS,
  LIVE_ASYNC_WAIT_AFTER_TOOL_MS,
  LIVE_STALL_THRESHOLD_MS,
  type ExternalSubagentState,
  type SessionViewState,
  type TimelineTurn,
} from '@/entities/timeline/index';
import { SubagentConversationView } from '@/features/chat-timeline/SubagentConversationView';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useSessionStore } from '@/stores/session.store';
import { makeSessionSummary } from './helpers/timeline-fixtures';

const makeRunningTurn = (items: TimelineTurn['items'], startedUnixMs = 1_000_000): TimelineTurn => ({
  turnId: 'turn-1',
  status: 'running',
  items,
  startedUnixMs,
});

const makeSubagent = (overrides: Partial<ExternalSubagentState> = {}): ExternalSubagentState => ({
  subagentId: 'agy-subagent:tc-1',
  parentSubagentId: '',
  parentToolCallId: 'tc-1',
  recognitionTier: 'heuristic',
  title: 'Carbon Reviewer',
  description: 'Audit changes',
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

const makeScheduleTask = (overrides: Partial<BackgroundTaskSummary__Output> = {}): BackgroundTaskSummary__Output => ({
  taskId: 'sched-1',
  sessionId: 'sess-1',
  workspaceRoot: '/tmp/ws',
  scope: 'TASK_SCOPE_SESSION',
  category: 'TASK_CATEGORY_SCHEDULE_OR_TIMER',
  status: 'TASK_STATUS_SCHEDULED',
  kind: 'timer',
  title: 'Wait 30s',
  command: '',
  cols: 80,
  rows: 24,
  exitCode: 0,
  viewportOwnerClientId: '',
  createdUnixMs: '1000000',
  updatedUnixMs: '1001000',
  sourceEngine: 'antigravity',
  externalTaskId: 'timer-1',
  toolCallId: 'tc-sched',
  subagentId: '',
  detectedLocalUrl: '',
  logFormat: 'TASK_LOG_FORMAT_STRUCTURED_TIMELINE',
  hasExitCode: false,
  logTruncated: false,
  logSizeBytes: '0',
  finishedUnixMs: '0',
  statusReason: '',
  workingDir: '',
  quickShellSource: 'QUICK_SHELL_SOURCE_UNSPECIFIED',
  transcriptAvailable: false,
  transcriptSizeBytes: '0',
  transcriptTotalLines: 0,
  sourceMessageId: '',
  sourceBlockIndex: 0,
  scheduleMeta: {
    kind: 'timer', expression: '30s', timezone: 'UTC', promptSummary: 'check status',
    recurring: false, durable: false, nextFireUnixMs: '1031000', fireCount: 0, maxIterations: 1, automationId: '',
  },
  capabilities: { canWriteInput: false, canResizeViewport: false, canStopDirectly: false, canRequestAgentStop: true },
  ...overrides,
});

describe('BUG 0195 · 前景静默双轨态、主活动隔离与子代理状态收敛', () => {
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

  it('reducer 严格隔离 lastMainActivityUnixMs：子代理流、后台任务、心跳与 watchAttached 均不得冲掉主静默基线', () => {
    let state: SessionViewState = {
      ...createEmptySessionViewState(),
      session: makeSessionSummary({ sessionId: 'sess-1', activeTurnId: 'turn-1', turnStatus: 'TURN_STATUS_RUNNING' }),
    };

    state = applySessionFrame(
      state,
      {
        sessionId: 'sess-1',
        seq: '1',
        timestampUnixMs: '1000000',
        turnId: 'turn-1',
        event: 'userTurnCommitted',
        userTurnCommitted: {
          messageId: 'm-1',
          clientCmdId: 'c-1',
          clientId: 'desktop',
          prompt: 'start subagent',
          mentions: [],
          sourceDeliveryIds: [],
          requestedModel: null,
          attachments: [],
        },
      } as SessionServerFrame__Output,
      false,
      1_000_000,
    );

    state = applySessionFrame(
      state,
      {
        sessionId: 'sess-1',
        seq: '2',
        timestampUnixMs: '1001000',
        turnId: 'turn-1',
        event: 'textDelta',
        textDelta: { itemId: 'a-1', delta: '已委派子代理。', subagentId: '' },
      } as SessionServerFrame__Output,
      false,
      1_001_000,
    );
    expect(state.lastMainActivityUnixMs).toBe(1_001_000);
    expect(state.lastMainActivityKind).toBe('text');

    // 子代理更新、子代理流输出与心跳帧绝不可刷新 lastMainActivityUnixMs
    state = applySessionFrame(
      state,
      {
        sessionId: 'sess-1',
        seq: '3',
        timestampUnixMs: '1005000',
        turnId: 'turn-1',
        event: 'subagentUpdated',
        subagentUpdated: {
          subagent: {
            subagentId: 'agy-subagent:tc-1',
            parentSubagentId: '',
            parentToolCallId: 'tc-1',
            recognitionTier: 'heuristic',
            title: 'Worker',
            description: 'work',
            state: 'running',
            canCancel: false,
            cwd: '',
            updatedUnixMs: '1005000',
            modelId: '',
            modelProvider: '',
          },
        },
      } as SessionServerFrame__Output,
      false,
      1_005_000,
    );
    state = applySessionFrame(
      state,
      {
        sessionId: 'sess-1',
        seq: '4',
        timestampUnixMs: '1008000',
        turnId: 'turn-1',
        event: 'textDelta',
        textDelta: { itemId: 'sub-t1', delta: 'child thinking...', subagentId: 'agy-subagent:tc-1' },
      } as SessionServerFrame__Output,
      false,
      1_008_000,
    );
    state = applySessionFrame(
      state,
      {
        sessionId: 'sess-1',
        seq: '0',
        timestampUnixMs: '1012000',
        turnId: 'turn-1',
        event: 'heartbeat',
        heartbeat: { daemonEpoch: 'ep-1', latestSeq: '4', daemonUnixMs: '1012000' },
      } as SessionServerFrame__Output,
      false,
      1_012_000,
    );

    expect(state.lastMainActivityUnixMs).toBe(1_001_000);
    expect(state.turnDispatchedAsyncWaiter).toBe(true);
    expect(state.lastFrameReceivedUnixMs).toBe(1_012_000);
  });

  it('deriveLiveActivitySnapshot：权威 WAITING_ASYNC 免疫 30s stalled；本地兜底遵守 2.5s/4s 防抖并排除 IsDaemon 与 Durable', () => {
    const turn = makeRunningTurn([
      { id: 'a-1', kind: 'assistant', turnId: 'turn-1', text: '已安排子代理与定时器。', timestampUnixMs: 1_005_000 },
    ]);

    // 1. Daemon 权威 WAITING_ASYNC：超过 30s 绝不误报 stalled
    const authSnap = deriveLiveActivitySnapshot({
      activeTurn: turn,
      pendingApprovals: [],
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_WAITING_ASYNC',
      asyncWait: {
        activeSubagentCount: 1,
        activeScheduleCount: 0,
        activeCommandCount: 0,
        primarySubagentId: 'agy-subagent:tc-1',
        primaryTaskId: '',
        primaryTitle: 'Carbon Reviewer',
        waitingSinceUnixMs: '1008000',
      },
      lastMainActivityUnixMs: 1_005_000,
      nowMs: 1_005_000 + LIVE_STALL_THRESHOLD_MS + 10_000,
    });
    expect(authSnap.phase).toBe('waiting_async');
    expect(authSnap.isWaitingAsync).toBe(true);
    expect(authSnap.isStalled).toBe(false);
    expect(authSnap.asyncWaitInfo?.primarySubagentId).toBe('agy-subagent:tc-1');

    // 2. 本地兜底（旧 Daemon 未传 foregroundPhase）：1.5s TTFT 仍在 writing，>=2.5s 转 waiting_async
    const sub = makeSubagent({ state: 'running' });
    const baseOpts = {
      activeTurn: turn,
      pendingApprovals: [] as never[],
      externalSubagents: [sub],
      lastMainActivityUnixMs: 1_005_000,
      lastMainActivityKind: 'text' as const,
      turnDispatchedAsyncWaiter: true,
    };
    expect(deriveLiveActivitySnapshot({ ...baseOpts, nowMs: 1_005_000 + 1_500 }).phase).toBe('writing');
    const afterText = deriveLiveActivitySnapshot({ ...baseOpts, nowMs: 1_005_000 + LIVE_ASYNC_WAIT_AFTER_TEXT_MS + 100 });
    expect(afterText.phase).toBe('waiting_async');
    expect(afterText.isStalled).toBe(false);

    // 3. 工具完成后等待 4s 防抖（避免 1.5s TTFT 误闪）
    const toolOpts = {
      activeTurn: makeRunningTurn([]),
      pendingApprovals: [] as never[],
      activeBackgroundTasks: [makeScheduleTask()],
      lastMainActivityUnixMs: 1_005_000,
      lastMainActivityKind: 'tool_completed' as const,
      turnDispatchedAsyncWaiter: true,
    };
    expect(deriveLiveActivitySnapshot({ ...toolOpts, nowMs: 1_005_000 + LIVE_ASYNC_WAIT_AFTER_TOOL_MS - 500 }).phase).toBe('thinking');
    expect(deriveLiveActivitySnapshot({ ...toolOpts, nowMs: 1_005_000 + LIVE_ASYNC_WAIT_AFTER_TOOL_MS + 100 }).phase).toBe('waiting_async');

    // 4. 反例：IsDaemon=true 与 Durable=true Cron 超过 30s 保持正常 writing，既不误判 waiting_async 也不再误报 stalled
    const daemonCmd = makeScheduleTask({
      taskId: 'daemon-1',
      category: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND',
      status: 'TASK_STATUS_RUNNING',
      kind: 'daemon',
      scheduleMeta: null,
    });
    const durableCron = makeScheduleTask({
      taskId: 'cron-durable',
      scheduleMeta: { ...makeScheduleTask().scheduleMeta!, durable: true },
    });
    const counter = deriveLiveActivitySnapshot({
      activeTurn: turn,
      pendingApprovals: [],
      activeBackgroundTasks: [daemonCmd, durableCron],
      lastMainActivityUnixMs: 1_005_000,
      lastMainActivityKind: 'text',
      turnDispatchedAsyncWaiter: true,
      nowMs: 1_005_000 + LIVE_STALL_THRESHOLD_MS + 2_000,
    });
    expect(counter.phase).toBe('writing');
    expect(counter.isWaitingAsync).toBeUndefined();
    expect(counter.isStalled).toBe(false);
  });

  it('reconcileSubagentAliases 保留别名终态 idle，SubagentConversationView 对 unknown 显式渲染中性状态未知', () => {
    const hydrated = hydrateSessionSnapshot({
      session: makeSessionSummary({ sessionId: 'sess-1', activeTurnId: 'turn-1', turnStatus: 'TURN_STATUS_RUNNING' }),
      latestSeq: '10',
      messages: [],
      pendingApprovals: [],
      recentEvents: [],
      hasMoreMessages: false,
      oldestMessageSeq: '0',
      externalSubagents: [
        {
          subagentId: 'real-child-1', parentSubagentId: '', parentToolCallId: 'tc-1',
          recognitionTier: 'acp_native', title: 'Auditor', description: '', state: 'running',
          canCancel: false, cwd: '', updatedUnixMs: '1000', modelId: '', modelProvider: '',
        },
        {
          subagentId: 'agy-subagent:tc-1', parentSubagentId: '', parentToolCallId: 'tc-1',
          recognitionTier: 'heuristic', title: 'Auditor', description: '', state: 'idle',
          canCancel: false, cwd: '', updatedUnixMs: '2000', modelId: '', modelProvider: '',
        },
      ],
      availableCommands: [], continuationMarkers: [], activeContinuation: null, approvalExecutions: [],
      runtimeState: null, composerDraft: null, rightSideState: null, plans: [], sessionTasks: [], latestContextWindow: null,
      deliveryQueue: null, recap: null, recapStatus: null,
    });

    expect(hydrated.externalSubagents).toHaveLength(1);
    expect(hydrated.externalSubagents[0]?.subagentId).toBe('real-child-1');
    expect(hydrated.externalSubagents[0]?.state).toBe('idle');

    useSessionStore.setState({
      activeSessionId: 'sess-1',
      view: {
        ...createEmptySessionViewState(),
        session: makeSessionSummary({ sessionId: 'sess-1' }),
        externalSubagents: [makeSubagent({ subagentId: 'sub-u1', state: 'unknown' })],
      },
    });
    const html = renderToStaticMarkup(
      React.createElement(SubagentConversationView, { subagentId: 'sub-u1', onBack: () => {} }),
    );
    expect(html).toContain('data-subagent-state="unknown"');
    expect(html).toContain('状态未知');
  });

  it('runtime_phase_changed 轻量同步前景阶段且零 refreshSessions 回声，氛围画布等待态沉静无收尾闪光', () => {
    const listSessions = vi.fn(async () => []);
    setVerdorClientForTests({ listSessions } as unknown as VerdorClient);

    const summary: SessionSummary__Output = makeSessionSummary({
      sessionId: 'sess-bg',
      activeTurnId: 'turn-1',
      turnStatus: 'TURN_STATUS_RUNNING',
      foregroundPhase: 'SESSION_FOREGROUND_PHASE_ACTIVE',
      editDiff: null,
    });
    useSessionStore.setState({
      sessions: [summary],
      activeSessionId: 'sess-bg',
      view: { ...createEmptySessionViewState(), session: summary },
    });

    const notice: NoticeFrame__Output = {
      noticeId: 'n-phase-1',
      timestampUnixMs: '2000000',
      payload: 'sessionChanged',
      sessionChanged: {
        sessionId: 'sess-bg',
        action: 'runtime_phase_changed',
        title: summary.title,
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
    useSessionStore.getState().handleNotice(notice);

    expect(useSessionStore.getState().sessions[0]?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_WAITING_ASYNC');
    expect(useSessionStore.getState().view.session?.foregroundPhase).toBe('SESSION_FOREGROUND_PHASE_WAITING_ASYNC');
    expect(listSessions).not.toHaveBeenCalled();

    expect(
      resolveAmbientLifecyclePhase({
        activeSessionId: 'sess-bg',
        isBootstrapping: false,
        isSending: false,
        isTurnRunning: true,
        isWaitingAsync: true,
        prevSessionId: 'sess-bg',
        prevPhase: 'streaming',
      }),
    ).toBe('idle');
  });
});

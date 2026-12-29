import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  normalizeBackgroundTaskSummary,
  normalizeTaskCategory,
  normalizeTaskLogFormat,
  normalizeTaskScope,
  normalizeTaskStatus,
  type BackgroundTaskSummary__Output,
  type SerializedBackgroundTaskHistory,
  type TaskTimelineEvent__Output,
} from '@shared/types/index';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useSessionStore } from '@/stores/session.store';
import {
  inferTaskCategory,
  inferTaskLogFormat,
  isTaskStatusActive,
  isTaskStatusTerminal,
  resolveTaskCapabilities,
  selectMergedTasksForContext,
  useTerminalStore,
} from '@/stores/terminal.store';

function makeTask(
  overrides: Partial<BackgroundTaskSummary__Output> & { taskId: string },
): BackgroundTaskSummary__Output {
  return normalizeBackgroundTaskSummary({
    sessionId: '',
    workspaceRoot: '/repo',
    scope: 'TASK_SCOPE_WORKSPACE',
    status: 'TASK_STATUS_RUNNING',
    title: overrides.taskId,
    kind: 'user_pty',
    command: 'pnpm dev',
    cols: 100,
    rows: 30,
    exitCode: 0,
    viewportOwnerClientId: '',
    createdUnixMs: '1000',
    updatedUnixMs: '1000',
    ...overrides,
  });
}

function makeEvent(
  eventId: string,
  timestampUnixMs: string,
  summary = eventId,
): TaskTimelineEvent__Output {
  return { eventId, kind: 'triggered', summary, detail: '', linkedSessionId: '', timestampUnixMs };
}

afterEach(() => {
  useTerminalStore.getState().reset();
  useSessionStore.getState().reset();
  resetVerdorClientForTests();
  vi.restoreAllMocks();
});

describe('分桶隔离与代次防迟到响应', () => {
  it('工作区与 sessionTasksBySessionId 相互隔离并按最新 updatedUnixMs 去重合并', async () => {
    const wsTask = makeTask({ taskId: 'ws-1', workspaceRoot: '/repo-a', scope: 'TASK_SCOPE_WORKSPACE', updatedUnixMs: '1000' });
    const otherWsTask = makeTask({ taskId: 'ws-2', workspaceRoot: '/repo-b', scope: 'TASK_SCOPE_WORKSPACE', updatedUnixMs: '1000' });
    const oldSessionCopy = makeTask({ taskId: 'sess-cmd-1', sessionId: 's-1', workspaceRoot: '/repo-a', scope: 'TASK_SCOPE_SESSION', title: 'stale', updatedUnixMs: '1000' });
    const freshSessionTask = makeTask({
      taskId: 'sess-cmd-1',
      sessionId: 's-1',
      workspaceRoot: '/repo-a',
      scope: 'TASK_SCOPE_SESSION',
      title: 'fresh',
      detectedLocalUrl: 'http://localhost:5173',
      updatedUnixMs: '2000',
    });
    const otherSessionTask = makeTask({ taskId: 'sess-cmd-2', sessionId: 's-2', scope: 'TASK_SCOPE_SESSION', updatedUnixMs: '3000' });

    const listBackgroundTasks = vi.fn(async () => [wsTask]);
    setVerdorClientForTests({ listBackgroundTasks } as unknown as VerdorClient);

    useTerminalStore.setState({ tasks: [otherWsTask, oldSessionCopy], activeTaskId: 'sess-cmd-1' });
    useTerminalStore.getState().hydrateSessionTasks('s-1', [freshSessionTask]);
    useTerminalStore.getState().hydrateSessionTasks('s-2', [otherSessionTask]);

    await useTerminalStore.getState().refreshWorkspaceTasks('/repo-a');

    const state = useTerminalStore.getState();
    expect(state.sessionTasksBySessionId['s-1']).toHaveLength(1);
    expect(state.sessionTasksBySessionId['s-2']).toHaveLength(1);
    expect(state.activeTaskId).toBe('sess-cmd-1');
    expect(state.detectedLocalUrls['sess-cmd-1']).toBe('http://localhost:5173');

    const merged = selectMergedTasksForContext(state, 's-1', '/repo-a');
    expect(merged.map((t) => `${t.taskId}:${t.title}`).sort()).toEqual([
      'sess-cmd-1:fresh',
      'ws-1:ws-1',
    ]);

    const zeroMount = selectMergedTasksForContext(state, 's-1', '');
    expect(zeroMount.map((t) => t.taskId)).toEqual(['sess-cmd-1']);
  });

  it('切会话时单调递增 sessionFetchGen 丢弃迟到响应，避免旧会话数据覆盖新状态', async () => {
    let resolveFirst!: (tasks: BackgroundTaskSummary__Output[]) => void;
    let resolveSecond!: (tasks: BackgroundTaskSummary__Output[]) => void;
    const listBackgroundTasks = vi
      .fn()
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }))
      .mockImplementationOnce(() => new Promise((r) => { resolveSecond = r; }));
    setVerdorClientForTests({ listBackgroundTasks } as unknown as VerdorClient);

    const p1 = useTerminalStore.getState().refreshSessionTasks('s-old');
    const p2 = useTerminalStore.getState().refreshSessionTasks('s-new');

    const newTask = makeTask({ taskId: 't-new', sessionId: 's-new', scope: 'TASK_SCOPE_SESSION' });
    resolveSecond([newTask]);
    await p2;
    expect(useTerminalStore.getState().sessionTasksBySessionId['s-new']?.map((t) => t.taskId)).toEqual(['t-new']);

    const staleTask = makeTask({ taskId: 't-old', sessionId: 's-old', scope: 'TASK_SCOPE_SESSION' });
    resolveFirst([staleTask]);
    await p1;
    expect(useTerminalStore.getState().sessionTasksBySessionId['s-old']).toBeUndefined();
    expect(useTerminalStore.getState().sessionTasksBySessionId['s-new']?.map((t) => t.taskId)).toEqual(['t-new']);
  });

  it('会话帧 watchAttached 与 backgroundTaskUpdated 实时联动更新分桶而不触碰工作区任务', () => {
    const wsTask = makeTask({ taskId: 'ws-keep', scope: 'TASK_SCOPE_WORKSPACE' });
    useTerminalStore.setState({ tasks: [wsTask] });
    useSessionStore.setState({ activeSessionId: 's-live' });

    const attachedTask = makeTask({
      taskId: 'ext-1',
      sessionId: 's-live',
      scope: 'TASK_SCOPE_SESSION',
      category: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND',
      status: 'TASK_STATUS_RUNNING',
    });
    useSessionStore.getState().enqueueSessionFrame({
      sessionId: 's-live',
      turnId: '',
      seq: '10',
      timestampUnixMs: '1000',
      event: 'watchAttached',
      watchAttached: {
        daemonEpoch: 'ep-1',
        latestSeq: '10',
        replayFromSeq: '0',
        harnessKind: 'HARNESS_KIND_CLAUDE_CODE',
        harnessCapabilities: null,
        activeTurnId: '',
        turnStatus: 'TURN_STATUS_UNSPECIFIED',
        pendingApprovals: [],
        configOptions: [],
        externalSubagents: [],
        availableCommands: [],
        controlMode: 'SESSION_CONTROL_MODE_UNSPECIFIED',
        providerId: 'claude-code',
        deliveryQueue: null,
        recovery: null,
        runtimeState: null,
        accountId: '',
        accountLabel: '',
        plans: [],
        sessionTasks: [attachedTask], latestContextWindow: null,
      },
    });
    expect(useTerminalStore.getState().sessionTasksBySessionId['s-live']?.map((t) => t.taskId)).toEqual(['ext-1']);
    expect(useTerminalStore.getState().tasks.map((t) => t.taskId)).toEqual(['ws-keep']);

    useSessionStore.getState().enqueueSessionFrame({
      sessionId: 's-live',
      turnId: '',
      seq: '11',
      timestampUnixMs: '2000',
      event: 'backgroundTaskUpdated',
      backgroundTaskUpdated: { ...attachedTask, status: 'TASK_STATUS_EXITED', exitCode: 0, hasExitCode: true },
    });
    expect(useTerminalStore.getState().sessionTasksBySessionId['s-live']?.[0]).toMatchObject({
      taskId: 'ext-1',
      status: 'TASK_STATUS_EXITED',
      hasExitCode: true,
    });
    expect(useTerminalStore.getState().tasks.map((t) => t.taskId)).toEqual(['ws-keep']);
  });
});

describe('resolveTaskCapabilities 与旧版分类/日志格式推断', () => {
  it('准确识别活跃态、终态，并对五大类别与旧 Daemon 能力回退求值', () => {
    expect(isTaskStatusActive('TASK_STATUS_RUNNING')).toBe(true);
    expect(isTaskStatusActive('TASK_STATUS_SCHEDULED')).toBe(true);
    expect(isTaskStatusActive('TASK_STATUS_EXITED')).toBe(false);
    expect(isTaskStatusTerminal('TASK_STATUS_EXITED')).toBe(true);
    expect(isTaskStatusTerminal('TASK_STATUS_KILLED')).toBe(true);
    expect(isTaskStatusTerminal('TASK_STATUS_FAILED')).toBe(true);
    expect(isTaskStatusTerminal('TASK_STATUS_CANCELLED')).toBe(true);
    expect(isTaskStatusTerminal('TASK_STATUS_UNKNOWN')).toBe(true);
    expect(isTaskStatusTerminal('TASK_STATUS_SCHEDULED')).toBe(false);

    const legacyWorkspace = makeTask({ taskId: 'c1', category: 'TASK_CATEGORY_UNSPECIFIED', kind: '', scope: 'TASK_SCOPE_WORKSPACE' });
    expect(inferTaskCategory(legacyWorkspace)).toBe('TASK_CATEGORY_USER_PTY');
    expect(inferTaskLogFormat(legacyWorkspace)).toBe('TASK_LOG_FORMAT_ANSI_STREAM');
    expect(resolveTaskCapabilities(legacyWorkspace)).toEqual({
      canWriteInput: true, canResizeViewport: true, canStopDirectly: true, canRequestAgentStop: false,
    });

    const legacyAgent = makeTask({ taskId: 'c2', category: 'TASK_CATEGORY_UNSPECIFIED', kind: '', scope: 'TASK_SCOPE_SESSION', sessionId: 's1' });
    expect(inferTaskCategory(legacyAgent)).toBe('TASK_CATEGORY_AGENT_PTY');
    expect(resolveTaskCapabilities(legacyAgent)).toEqual({
      canWriteInput: true, canResizeViewport: true, canStopDirectly: true, canRequestAgentStop: false,
    });

    const acpTerminal = makeTask({ taskId: 'c3', category: 'TASK_CATEGORY_ACP_HOSTED_TERMINAL', scope: 'TASK_SCOPE_SESSION', sessionId: 's1' });
    expect(resolveTaskCapabilities(acpTerminal)).toEqual({
      canWriteInput: false, canResizeViewport: false, canStopDirectly: true, canRequestAgentStop: false,
    });

    const extAsync = makeTask({ taskId: 'c4', category: 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND', scope: 'TASK_SCOPE_SESSION', sessionId: 's1' });
    expect(resolveTaskCapabilities(extAsync, true)).toEqual({
      canWriteInput: false, canResizeViewport: false, canStopDirectly: false, canRequestAgentStop: true,
    });
    expect(resolveTaskCapabilities(extAsync, false)).toEqual({
      canWriteInput: false, canResizeViewport: false, canStopDirectly: false, canRequestAgentStop: false,
    });

    const sessionSchedule = makeTask({
      taskId: 'c5',
      category: 'TASK_CATEGORY_SCHEDULE_OR_TIMER',
      status: 'TASK_STATUS_SCHEDULED',
      scheduleMeta: { kind: 'cron', expression: '*/5 * * * *', timezone: 'UTC', promptSummary: '', recurring: true, durable: false, nextFireUnixMs: '0', fireCount: 0, maxIterations: 0, automationId: '' },
    });
    expect(inferTaskLogFormat(sessionSchedule)).toBe('TASK_LOG_FORMAT_STRUCTURED_TIMELINE');
    expect(resolveTaskCapabilities(sessionSchedule, true).canRequestAgentStop).toBe(true);
    expect(resolveTaskCapabilities(sessionSchedule, false).canRequestAgentStop).toBe(false);

    const automationSchedule = makeTask({
      ...sessionSchedule,
      taskId: 'c6',
      scheduleMeta: { ...sessionSchedule.scheduleMeta!, automationId: 'auto-1' },
    });
    expect(resolveTaskCapabilities(automationSchedule, true).canRequestAgentStop).toBe(false);
  });

  it('终态恒定归零四项能力，非可写会话覆盖服务端显式 canRequestAgentStop', () => {
    const serverExplicit = makeTask({
      taskId: 'srv-1',
      status: 'TASK_STATUS_RUNNING',
      capabilities: { canWriteInput: false, canResizeViewport: false, canStopDirectly: false, canRequestAgentStop: true },
    });
    expect(resolveTaskCapabilities(serverExplicit, true).canRequestAgentStop).toBe(true);
    expect(resolveTaskCapabilities(serverExplicit, false).canRequestAgentStop).toBe(false);

    for (const status of [
      'TASK_STATUS_EXITED', 'TASK_STATUS_KILLED', 'TASK_STATUS_FAILED', 'TASK_STATUS_CANCELLED', 'TASK_STATUS_UNKNOWN',
    ] as const) {
      expect(resolveTaskCapabilities({ ...serverExplicit, status }, true)).toEqual({
        canWriteInput: false, canResizeViewport: false, canStopDirectly: false, canRequestAgentStop: false,
      });
    }
  });
});

describe('终态保护、历史分片分页、时间线事件与删除清理', () => {
  it('终态与结构化时间线任务跳过 watchBackground，NOT_FOUND 绝不覆写已终态任务为 FAILED (-1)', async () => {
    const watchBackground = vi.fn(async () => ({ watching: true }));
    setVerdorClientForTests({ watchBackground } as unknown as VerdorClient);

    const exitedTask = makeTask({ taskId: 'done-1', sessionId: 's-1', scope: 'TASK_SCOPE_SESSION', status: 'TASK_STATUS_EXITED', exitCode: 0, hasExitCode: true });
    const scheduleTask = makeTask({ taskId: 'sched-1', sessionId: 's-1', scope: 'TASK_SCOPE_SESSION', status: 'TASK_STATUS_SCHEDULED', category: 'TASK_CATEGORY_SCHEDULE_OR_TIMER', logFormat: 'TASK_LOG_FORMAT_STRUCTURED_TIMELINE' });
    useTerminalStore.getState().hydrateSessionTasks('s-1', [exitedTask, scheduleTask]);

    await useTerminalStore.getState().ensureWatchTask('done-1');
    await useTerminalStore.getState().ensureWatchTask('sched-1');
    expect(watchBackground).not.toHaveBeenCalled();

    useTerminalStore.setState({ watchedTaskIds: { 'done-1': true } });
    useTerminalStore.getState().applyBackgroundFrame({
      taskId: 'done-1',
      offset: '100',
      timestampUnixMs: '2000',
      event: 'taskStateChanged',
      taskStateChanged: { status: 'TASK_STATUS_FAILED', exitCode: -1, message: 'NOT_FOUND' },
    });

    const kept = useTerminalStore.getState().sessionTasksBySessionId['s-1']?.find((t) => t.taskId === 'done-1');
    expect(kept).toMatchObject({ status: 'TASK_STATUS_EXITED', exitCode: 0 });
    expect(useTerminalStore.getState().watchedTaskIds['done-1']).toBeUndefined();
  });

  it('loadTaskHistory 与 loadEarlierHistory 向前头插有序分片（裁剪重叠）、递增 version 并去重追加时间线事件', async () => {
    const tailBytes = new TextEncoder().encode('TAIL');
    const earlierBytes = new TextEncoder().encode('HEAD..'); // [6..12] 与尾部 [10..14] 重叠 2 字节
    const getBackgroundTaskHistory = vi
      .fn<(req: unknown) => Promise<SerializedBackgroundTaskHistory>>()
      .mockResolvedValueOnce({
        task: makeTask({ taskId: 'log-1', sessionId: 's-1', scope: 'TASK_SCOPE_SESSION', status: 'TASK_STATUS_RUNNING' }),
        logChunk: tailBytes,
        startOffset: '10',
        endOffset: '14',
        earliestAvailableOffset: '0',
        hasMoreBefore: true,
        events: [makeEvent('ev-1', '1000', 'started')],
      })
      .mockResolvedValueOnce({
        task: null,
        logChunk: earlierBytes,
        startOffset: '6',
        endOffset: '12',
        earliestAvailableOffset: '0',
        hasMoreBefore: true,
        events: [],
      });
    const watchBackground = vi.fn(async () => ({ watching: true }));
    const unwatchBackground = vi.fn(async () => {});
    setVerdorClientForTests({ getBackgroundTaskHistory, watchBackground, unwatchBackground } as unknown as VerdorClient);

    const first = await useTerminalStore.getState().loadTaskHistory('log-1');
    expect(first).toMatchObject({ oldestLoadedOffset: '10', latestLoadedOffset: '14', hasMoreBefore: true, loaded: true, version: 1 });
    expect(useTerminalStore.getState().latestOffsets['log-1']).toBe('14');
    expect(useTerminalStore.getState().timelineEventsByTaskId['log-1']?.map((e) => e.eventId)).toEqual(['ev-1']);

    await useTerminalStore.getState().ensureWatchTask('log-1');
    expect(watchBackground).toHaveBeenCalledWith('log-1', '14');

    const earlier = await useTerminalStore.getState().loadEarlierHistory('log-1', 1024);
    expect(earlier?.version).toBe(2);
    expect(earlier?.oldestLoadedOffset).toBe('6');
    expect(earlier?.chunks.map((c) => `${c.startOffset}-${c.endOffset}:${new TextDecoder().decode(c.data)}`)).toEqual(['6-10:HEAD', '10-14:TAIL']);
    expect(getBackgroundTaskHistory).toHaveBeenNthCalledWith(2, { taskId: 'log-1', beforeOffset: '10', tailBytes: 1024, eventLimit: 0 });

    useTerminalStore.getState().applyBackgroundFrame({
      taskId: 'log-1', offset: '14', timestampUnixMs: '2000', event: 'taskTimelineEvent',
      taskTimelineEvent: makeEvent('ev-1', '1000', 'started-updated'),
    });
    useTerminalStore.getState().applyBackgroundFrame({
      taskId: 'log-1', offset: '15', timestampUnixMs: '2500', event: 'taskTimelineEvent',
      taskTimelineEvent: makeEvent('ev-2', '2500', 'finished'),
    });
    expect(useTerminalStore.getState().timelineEventsByTaskId['log-1']).toEqual([
      makeEvent('ev-1', '1000', 'started-updated'),
      makeEvent('ev-2', '2500', 'finished'),
    ]);
  });

  it('deleteTaskHistory 清理分桶记录与历史缓存，并在删除当前选中任务后自动切至下一可用任务', async () => {
    const deleteBackgroundTaskHistory = vi.fn(async (taskId: string) => ({ deleted: true, taskId }));
    setVerdorClientForTests({ deleteBackgroundTaskHistory } as unknown as VerdorClient);

    const t1 = makeTask({ taskId: 'hist-1', sessionId: 's-1', scope: 'TASK_SCOPE_SESSION', status: 'TASK_STATUS_EXITED' });
    const t2 = makeTask({ taskId: 'hist-2', sessionId: 's-1', scope: 'TASK_SCOPE_SESSION', status: 'TASK_STATUS_EXITED' });
    useTerminalStore.getState().hydrateSessionTasks('s-1', [t1, t2]);
    useTerminalStore.setState({
      activeTaskId: 'hist-1',
      historyByTaskId: {
        'hist-1': {
          chunks: [{ startOffset: '0', endOffset: '2', data: Uint8Array.of(65, 66) }],
          earliestAvailableOffset: '0', oldestLoadedOffset: '0', latestLoadedOffset: '2',
          hasMoreBefore: false, loading: false, loadingEarlier: false, loaded: true, version: 1,
        },
      },
      timelineEventsByTaskId: { 'hist-1': [makeEvent('ev-del', '1000')] },
    });

    const res = await useTerminalStore.getState().deleteTaskHistory('hist-1');
    expect(res).toEqual({ deleted: true, taskId: 'hist-1' });
    expect(deleteBackgroundTaskHistory).toHaveBeenCalledExactlyOnceWith('hist-1');

    const state = useTerminalStore.getState();
    expect(state.sessionTasksBySessionId['s-1']?.map((t) => t.taskId)).toEqual(['hist-2']);
    expect(state.historyByTaskId['hist-1']).toBeUndefined();
    expect(state.timelineEventsByTaskId['hist-1']).toBeUndefined();
    expect(state.activeTaskId).toBe('hist-2');
  });

  it('数值枚举与 Proto 定义 100% 对齐（scope 1=SESSION, 2=WORKSPACE，覆盖 status/category/logFormat）', () => {
    expect([0, 1, 2].map(normalizeTaskScope)).toEqual([
      'TASK_SCOPE_UNSPECIFIED', 'TASK_SCOPE_SESSION', 'TASK_SCOPE_WORKSPACE',
    ]);
    expect([0, 1, 2, 3, 4, 5, 6, 7].map(normalizeTaskStatus)).toEqual([
      'TASK_STATUS_UNSPECIFIED', 'TASK_STATUS_RUNNING', 'TASK_STATUS_EXITED', 'TASK_STATUS_KILLED',
      'TASK_STATUS_FAILED', 'TASK_STATUS_SCHEDULED', 'TASK_STATUS_CANCELLED', 'TASK_STATUS_UNKNOWN',
    ]);
    expect([0, 1, 2, 3, 4, 5].map(normalizeTaskCategory)).toEqual([
      'TASK_CATEGORY_UNSPECIFIED', 'TASK_CATEGORY_USER_PTY', 'TASK_CATEGORY_AGENT_PTY',
      'TASK_CATEGORY_ACP_HOSTED_TERMINAL', 'TASK_CATEGORY_EXTERNAL_ASYNC_COMMAND', 'TASK_CATEGORY_SCHEDULE_OR_TIMER',
    ]);
    expect([0, 1, 2].map(normalizeTaskLogFormat)).toEqual([
      'TASK_LOG_FORMAT_UNSPECIFIED', 'TASK_LOG_FORMAT_ANSI_STREAM', 'TASK_LOG_FORMAT_STRUCTURED_TIMELINE',
    ]);
    expect(normalizeBackgroundTaskSummary({ task_id: 's1', scope: 1, status: 5, category: 5, log_format: 2 })).toMatchObject({
      scope: 'TASK_SCOPE_SESSION', status: 'TASK_STATUS_SCHEDULED',
      category: 'TASK_CATEGORY_SCHEDULE_OR_TIMER', logFormat: 'TASK_LOG_FORMAT_STRUCTURED_TIMELINE',
    });
    expect(normalizeBackgroundTaskSummary({ task_id: 'w1', scope: 2, status: 1, category: 1, log_format: 1 })).toMatchObject({
      scope: 'TASK_SCOPE_WORKSPACE', status: 'TASK_STATUS_RUNNING',
      category: 'TASK_CATEGORY_USER_PTY', logFormat: 'TASK_LOG_FORMAT_ANSI_STREAM',
    });
  });
});

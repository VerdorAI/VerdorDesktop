import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  normalizeBackgroundTaskSummary,
  type AutomationScheduleDto,
  type BackgroundTaskSummary__Output,
  type SerializedBackgroundTaskHistory,
  type UpdateAutomationInputDto,
} from '@shared/types/index';
import {
  createDeferred,
  findElement,
  mountHookHarness,
  type HookDispatcher,
} from './helpers/settings-test-harness';

const bridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  const hooks = Object.fromEntries(
    Object.entries(actual).map(([name, original]) => {
      const key = name === 'useLayoutEffect' ? 'useEffect' : name;
      if (typeof original !== 'function' || !/^use(State|Effect|Ref|Callback|Memo|Context)$/.test(key)) {
        return [name, original];
      }
      return [name, (...args: unknown[]) => Reflect.apply(bridge.current?.[key as keyof HookDispatcher] ?? original, null, args)];
    }),
  );
  return { ...hooks, default: hooks };
});

vi.mock('zustand', async (importOriginal) => {
  const actual = await importOriginal<typeof import('zustand')>();
  function create(init?: unknown): unknown {
    if (!init) return create;
    const store = actual.create(init as never);
    return Object.assign((select = (state: unknown) => state) => select(store.getState()), store);
  }
  return { ...actual, create };
});

import { ReadOnlyScheduleViewport } from '@/features/terminal/ReadOnlyScheduleViewport';
import {
  formatTaskStatusLabel,
  resolveTaskStatusReasonLabel,
} from '@/features/terminal/ViewportClaimBar';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useAutomationStore } from '@/stores/automation.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';

function makeTask(
  overrides: Partial<BackgroundTaskSummary__Output> & { taskId: string },
): BackgroundTaskSummary__Output {
  return normalizeBackgroundTaskSummary({
    sessionId: 'sess-1',
    workspaceRoot: '/repo',
    scope: 'TASK_SCOPE_SESSION',
    status: 'TASK_STATUS_RUNNING',
    title: overrides.taskId,
    kind: 'schedule',
    command: '',
    cols: 0,
    rows: 0,
    exitCode: 0,
    viewportOwnerClientId: '',
    createdUnixMs: '1700000000000',
    updatedUnixMs: '1700000000000',
    ...overrides,
  });
}

function makeSchedule(overrides: Partial<AutomationScheduleDto> = {}): AutomationScheduleDto {
  return {
    scheduleId: 'auto-1',
    revision: 3,
    enabled: false,
    title: '每小时巡检',
    triggerKind: 'time',
    timeRule: { kind: 'cron', atUnixMs: 0, everySeconds: 0, cronExpr: '0 * * * *', timezone: 'Asia/Shanghai' },
    anchorUnixMs: 1_700_000_000_000,
    nextUnixMs: 0,
    sessionMode: 'existing_session',
    targetSessionId: 'sess-1',
    projectId: '',
    workspaceRoot: '/repo',
    harnessKind: 'HARNESS_KIND_BAMBOO',
    providerId: '',
    accountId: '',
    modelProvider: '',
    modelId: '',
    instructionText: '检查服务健康度',
    maxRetries: 1,
    busyPolicy: '',
    upcomingUnixMs: [],
    createdUnixMs: 1_700_000_000_000,
    updatedUnixMs: 1_700_000_000_000,
    ...overrides,
  };
}

function emptyHistory(): SerializedBackgroundTaskHistory {
  return {
    task: null,
    logChunk: new Uint8Array(0),
    startOffset: '0',
    endOffset: '0',
    earliestAvailableOffset: '0',
    hasMoreBefore: false,
    events: [],
  };
}

afterEach(() => {
  vi.useRealTimers();
  useAutomationStore.getState().reset();
  useTerminalStore.getState().reset();
  useSessionStore.getState().reset();
  resetVerdorClientForTests();
  vi.restoreAllMocks();
});

describe('自动化暂停态文案、未水合切换恢复、WatchAttached 空数组清空与流级错误收敛', () => {
  it('暂停中的自动化计划（TASK_STATUS_CANCELLED + schedule_paused/paused）显示「已暂停」而非「已取消」', () => {
    const t = (key: string) =>
      ({
        'board.terminals.reasonPaused': '已暂停',
        'terminal.tab.cancelled': '已取消',
      })[key] ?? key;

    const pausedSchedule = makeTask({
      taskId: 'auto_sched-1',
      title: '每日巡检',
      status: 'TASK_STATUS_CANCELLED',
      statusReason: 'schedule_paused',
      category: 'TASK_CATEGORY_SCHEDULE_OR_TIMER',
      logFormat: 'TASK_LOG_FORMAT_STRUCTURED_TIMELINE',
      scheduleMeta: {
        kind: 'cron', expression: '0 9 * * *', timezone: 'Asia/Shanghai',
        promptSummary: '巡检', recurring: true, durable: true,
        nextFireUnixMs: '0', fireCount: 1, maxIterations: 0, automationId: 'auto-1',
      },
    });
    const plainCancelled = makeTask({
      taskId: 'cmd-cancel',
      status: 'TASK_STATUS_CANCELLED',
      statusReason: '',
    });

    expect(resolveTaskStatusReasonLabel('schedule_paused', t)).toBe('已暂停');
    expect(resolveTaskStatusReasonLabel('paused', t)).toBe('已暂停');
    expect(formatTaskStatusLabel(pausedSchedule, t)).toBe('已暂停');
    expect(formatTaskStatusLabel({ ...pausedSchedule, statusReason: 'paused' }, t)).toBe('已暂停');
    expect(formatTaskStatusLabel(plainCancelled, t)).toBe('已取消');

    const html = renderToStaticMarkup(
      React.createElement(ReadOnlyScheduleViewport, { task: pausedSchedule, connected: false, sessionId: 'sess-1' }),
    );
    expect(html).toContain('已暂停');
    expect(html).not.toContain('已取消');
    expect(html).toContain('恢复计划');
  });

  it('未预水合 automation.store 时，暂停计划正在试跑（RUNNING）点击切换以 !schedule.enabled (true) 恢复并 upsert 进 store', async () => {
    useConnectionStore.setState({ activeNodeId: 'node-1' });
    const pausedSchedule = makeSchedule({ scheduleId: 'auto-trial', revision: 4, enabled: false });
    const resumedSchedule = makeSchedule({ scheduleId: 'auto-trial', revision: 5, enabled: true });

    const mountFetch = createDeferred<AutomationScheduleDto>();
    const getAutomation = vi
      .fn<(id: string) => Promise<AutomationScheduleDto>>()
      .mockImplementationOnce(() => mountFetch.promise)
      .mockResolvedValueOnce(pausedSchedule);
    const updateAutomation = vi.fn(async (_req: UpdateAutomationInputDto) => resumedSchedule);
    const listBackgroundTasks = vi.fn(async () => []);
    const getBackgroundTaskHistory = vi.fn(async () => emptyHistory());

    setVerdorClientForTests({
      getAutomation,
      updateAutomation,
      listBackgroundTasks,
      getBackgroundTaskHistory,
    } as unknown as VerdorClient);

    const trialRunningTask = makeTask({
      taskId: 'auto_trial',
      status: 'TASK_STATUS_RUNNING',
      statusReason: '',
      category: 'TASK_CATEGORY_SCHEDULE_OR_TIMER',
      logFormat: 'TASK_LOG_FORMAT_STRUCTURED_TIMELINE',
      scheduleMeta: {
        kind: 'cron', expression: '0 * * * *', timezone: 'Asia/Shanghai',
        promptSummary: '手动试跑中', recurring: true, durable: true,
        nextFireUnixMs: '0', fireCount: 2, maxIterations: 0, automationId: 'auto-trial',
      },
    });

    const harness = mountHookHarness(bridge, ReadOnlyScheduleViewport, {
      task: trialRunningTask,
      connected: true,
      sessionId: 'sess-1',
    });

    // 未水合阶段即点击切换按钮：应基于真实 schedule.enabled === false 反转传 enabled: true
    const toggleBtn = findElement(
      harness.getTree(),
      (el) => el.props?.['data-slot'] === 'schedule-automation-toggle',
    );
    expect(toggleBtn).not.toBeNull();
    (toggleBtn?.props.onClick as () => void)();

    await vi.waitFor(() => {
      expect(updateAutomation).toHaveBeenCalledTimes(1);
    });
    expect(updateAutomation.mock.calls[0]?.[0]).toMatchObject({
      scheduleId: 'auto-trial',
      expectedRevision: 4,
      input: { enabled: true },
    });
    await vi.waitFor(() => {
      expect(useAutomationStore.getState().schedules).toEqual([resumedSchedule]);
    });

    // 迟到的挂载静默预拉回包绝不覆写已更新的 revision: 5
    mountFetch.resolve(pausedSchedule);
    await Promise.resolve();
    await Promise.resolve();
    expect(useAutomationStore.getState().schedules).toEqual([resumedSchedule]);
    harness.unmount();
  });

  it('挂载 ReadOnlyScheduleViewport 时若 automation.store 未水合，静默拉取计划并写入 store', async () => {
    const pausedSchedule = makeSchedule({ scheduleId: 'auto-mount-1', revision: 2, enabled: false });
    const getAutomation = vi.fn(async () => pausedSchedule);
    const getBackgroundTaskHistory = vi.fn(async () => emptyHistory());
    setVerdorClientForTests({ getAutomation, getBackgroundTaskHistory } as unknown as VerdorClient);

    const task = makeTask({
      taskId: 'auto_mount_1',
      status: 'TASK_STATUS_RUNNING',
      statusReason: '',
      category: 'TASK_CATEGORY_SCHEDULE_OR_TIMER',
      logFormat: 'TASK_LOG_FORMAT_STRUCTURED_TIMELINE',
      scheduleMeta: {
        kind: 'cron', expression: '0 * * * *', timezone: 'Asia/Shanghai',
        promptSummary: '试跑中', recurring: true, durable: true,
        nextFireUnixMs: '0', fireCount: 1, maxIterations: 0, automationId: 'auto-mount-1',
      },
    });

    const harness = mountHookHarness(bridge, ReadOnlyScheduleViewport, {
      task,
      connected: true,
      sessionId: 'sess-1',
    });
    await vi.waitFor(() => {
      expect(useAutomationStore.getState().schedules).toEqual([pausedSchedule]);
    });
    expect(getAutomation).toHaveBeenCalledWith('auto-mount-1');
    harness.unmount();
  });

  it('WatchAttached 携带空 sessionTasks 数组时正常清空会话残留任务且不影响工作区任务', () => {
    const wsTask = makeTask({ taskId: 'ws-keep', sessionId: '', scope: 'TASK_SCOPE_WORKSPACE' });
    const staleSessionTask = makeTask({ taskId: 'stale-cmd', sessionId: 'sess-1', scope: 'TASK_SCOPE_SESSION' });

    useTerminalStore.setState({ tasks: [wsTask] });
    useTerminalStore.getState().hydrateSessionTasks('sess-1', [staleSessionTask]);
    useSessionStore.setState({ activeSessionId: 'sess-1' });

    useSessionStore.getState().enqueueSessionFrame({
      sessionId: 'sess-1',
      turnId: '',
      seq: '20',
      timestampUnixMs: '2000',
      event: 'watchAttached',
      watchAttached: {
        daemonEpoch: 'ep-2',
        latestSeq: '20',
        replayFromSeq: '20',
        harnessKind: 'HARNESS_KIND_BAMBOO',
        harnessCapabilities: null,
        activeTurnId: '',
        turnStatus: 'TURN_STATUS_UNSPECIFIED',
        pendingApprovals: [],
        configOptions: [],
        externalSubagents: [],
        availableCommands: [],
        controlMode: 'SESSION_CONTROL_MODE_UNSPECIFIED',
        providerId: 'bamboo',
        deliveryQueue: null,
        recovery: null,
        runtimeState: null,
        accountId: '',
        accountLabel: '',
        plans: [],
        sessionTasks: [], latestContextWindow: null,
      },
    });

    expect(useTerminalStore.getState().sessionTasksBySessionId['sess-1']).toEqual([]);
    expect(useTerminalStore.getState().tasks.map((item) => item.taskId)).toEqual(['ws-keep']);
  });

  it('handleBackgroundStreamError 保护终态不覆写、对运行态 NOT_FOUND 清理监控并安全收敛且不再 60s 重连', async () => {
    vi.useFakeTimers();
    const watchBackground = vi.fn(async () => ({ watching: true }));
    setVerdorClientForTests({ watchBackground } as unknown as VerdorClient);

    const doneTask = makeTask({
      taskId: 'done-keep',
      status: 'TASK_STATUS_EXITED',
      exitCode: 0,
      hasExitCode: true,
    });
    const liveTask = makeTask({
      taskId: 'live-missing',
      status: 'TASK_STATUS_RUNNING',
      capabilities: {
        canWriteInput: true,
        canResizeViewport: true,
        canStopDirectly: true,
        canRequestAgentStop: false,
      },
    });
    const transientTask = makeTask({
      taskId: 'live-transient',
      status: 'TASK_STATUS_RUNNING',
    });

    useTerminalStore.getState().hydrateSessionTasks('sess-1', [doneTask, liveTask, transientTask]);
    useTerminalStore.setState({ watchedTaskIds: { 'done-keep': true } });

    await useTerminalStore.getState().ensureWatchTask('live-missing');
    await useTerminalStore.getState().ensureWatchTask('live-transient');
    expect(watchBackground).toHaveBeenCalledTimes(2);
    expect(useTerminalStore.getState().watchedTaskIds['live-missing']).toBe(true);

    // 1. 已知终态遇 NOT_FOUND 绝不覆写为 FAILED (-1)
    useTerminalStore.getState().handleBackgroundStreamError('done-keep', '[not_found] background task not found');
    const kept = useTerminalStore.getState().sessionTasksBySessionId['sess-1']?.find((t) => t.taskId === 'done-keep');
    expect(kept).toMatchObject({ status: 'TASK_STATUS_EXITED', exitCode: 0 });
    expect(useTerminalStore.getState().watchedTaskIds['done-keep']).toBeUndefined();

    // 2. 运行态遇 NOT_FOUND 立即清理定时器与订阅，安全收敛终态并归零能力，推进 120s 不再重连
    useTerminalStore.getState().handleBackgroundStreamError('live-missing', '[not_found] background task not found');
    const converged = useTerminalStore.getState().sessionTasksBySessionId['sess-1']?.find((t) => t.taskId === 'live-missing');
    expect(converged).toMatchObject({
      status: 'TASK_STATUS_FAILED',
      exitCode: -1,
      capabilities: {
        canWriteInput: false,
        canResizeViewport: false,
        canStopDirectly: false,
        canRequestAgentStop: false,
      },
    });
    expect(useTerminalStore.getState().watchedTaskIds['live-missing']).toBeUndefined();

    // 3. 运行态遇非 NOT_FOUND 瞬时错误仅释放监控，不误改任务终态
    useTerminalStore.getState().handleBackgroundStreamError('live-transient', '[unavailable] stream reset');
    const stillLive = useTerminalStore.getState().sessionTasksBySessionId['sess-1']?.find((t) => t.taskId === 'live-transient');
    expect(stillLive?.status).toBe('TASK_STATUS_RUNNING');
    expect(useTerminalStore.getState().watchedTaskIds['live-transient']).toBeUndefined();

    await vi.advanceTimersByTimeAsync(120_000);
    expect(watchBackground).toHaveBeenCalledTimes(2);
  });
});

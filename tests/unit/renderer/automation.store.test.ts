/**
 * `[Test]` 自动化管理状态库 `(nodeKey, requestGen)` 竞态守卫、旧版后台 `UNIMPLEMENTED` 降级、
 * `AutomationChangedNotice` 实时联动与 Web Connect-Web RPC 路径测试（`plan/0068` M3）。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import type {
  AutomationRunDetailDto,
  AutomationRunSummaryDto,
  AutomationScheduleDto,
  ListAutomationsResultDto,
} from '@shared/types/index';
import { validateAutomationsSearch } from '@/app/routes';
import {
  resetVerdorClientForTests,
  setVerdorClientForTests,
} from '@/platform/runtime';
import { listAutomationsViaConnect } from '@/platform/web/service-rpc';
import { normalizeNoticeFrame } from '@/platform/web/streams';
import { useAutomationStore } from '@/stores/automation.store';
import { useConnectionStore } from '@/stores/connection.store';

function makeSchedule(overrides: Partial<AutomationScheduleDto> = {}): AutomationScheduleDto {
  return {
    scheduleId: 'sched-1',
    revision: 1,
    enabled: true,
    title: '每日巡检',
    triggerKind: 'time',
    timeRule: {
      kind: 'cron',
      atUnixMs: 0,
      everySeconds: 0,
      cronExpr: '0 9 * * 1-5',
      timezone: 'Asia/Shanghai',
    },
    anchorUnixMs: 1_700_000_000_000,
    nextUnixMs: 1_700_003_600_000,
    sessionMode: 'new_session',
    targetSessionId: '',
    projectId: '',
    workspaceRoot: '/repo',
    harnessKind: 'HARNESS_KIND_BAMBOO',
    providerId: '',
    accountId: '',
    modelProvider: '',
    modelId: '',
    instructionText: '检查仓库状态',
    maxRetries: 1,
    busyPolicy: '',
    upcomingUnixMs: [1_700_003_600_000],
    createdUnixMs: 1_700_000_000_000,
    updatedUnixMs: 1_700_000_000_000,
    ...overrides,
  };
}

function makeListResult(
  schedules: AutomationScheduleDto[] = [makeSchedule()],
): ListAutomationsResultDto {
  return {
    schedules,
    automationEnabled: true,
    webhookEnabled: true,
    webhookListenAddr: '127.0.0.1:4243',
    activeRunCount: 0,
    maxConcurrentRuns: 2,
  };
}

function makeRun(overrides: Partial<AutomationRunSummaryDto> = {}): AutomationRunSummaryDto {
  return {
    runId: 'run-1',
    scheduleId: 'sched-1',
    scheduleRevision: 1,
    source: 'time',
    triggerKey: 'time:1',
    scheduledUnixMs: 1_700_000_000_000,
    triggeredUnixMs: 1_700_000_001_000,
    state: 'succeeded',
    reasonCode: '',
    reasonMessage: '',
    sessionId: 'sess-1',
    turnId: 'turn-1',
    attemptNo: 1,
    maxRetries: 1,
    retryUnixMs: 0,
    startedUnixMs: 1_700_000_001_000,
    finishedUnixMs: 1_700_000_006_000,
    durationMs: 5_000,
    ...overrides,
  };
}

describe('useAutomationStore', () => {
  beforeEach(() => {
    useAutomationStore.getState().reset();
    useConnectionStore.setState({ activeNodeId: 'node-a' });
  });

  afterEach(() => {
    resetVerdorClientForTests();
    useAutomationStore.getState().reset();
  });

  it('drops stale responses across node switches via (nodeKey, requestGen) guard', async () => {
    let resolveNodeA!: (value: ListAutomationsResultDto) => void;
    const nodeAPromise = new Promise<ListAutomationsResultDto>((resolve) => {
      resolveNodeA = resolve;
    });
    const listAutomations = vi
      .fn()
      .mockImplementationOnce(() => nodeAPromise)
      .mockImplementationOnce(async () =>
        makeListResult([makeSchedule({ scheduleId: 'sched-b', title: '节点 B 计划' })]),
      );

    setVerdorClientForTests({ listAutomations } as unknown as VerdorClient);

    const loadA = useAutomationStore.getState().loadAutomations();
    useConnectionStore.setState({ activeNodeId: 'node-b' });
    const loadB = useAutomationStore.getState().loadAutomations();

    await loadB;
    resolveNodeA(makeListResult([makeSchedule({ scheduleId: 'sched-a', title: '节点 A 计划' })]));
    await loadA;

    const state = useAutomationStore.getState();
    expect(state.schedules).toHaveLength(1);
    expect(state.schedules[0]?.scheduleId).toBe('sched-b');
    expect(state.lastLoadedNodeKey).toBe('node-b');
  });

  it('drops out-of-order responses on the same node using monotonic requestGen', async () => {
    let resolveFirst!: (value: ListAutomationsResultDto) => void;
    const firstPromise = new Promise<ListAutomationsResultDto>((resolve) => {
      resolveFirst = resolve;
    });
    const listAutomations = vi
      .fn()
      .mockImplementationOnce(() => firstPromise)
      .mockImplementationOnce(async () =>
        makeListResult([makeSchedule({ scheduleId: 'sched-new', title: '最新列表' })]),
      );

    setVerdorClientForTests({ listAutomations } as unknown as VerdorClient);

    const p1 = useAutomationStore.getState().loadAutomations();
    const p2 = useAutomationStore.getState().loadAutomations();
    await p2;
    resolveFirst(makeListResult([makeSchedule({ scheduleId: 'sched-old', title: '过期列表' })]));
    await p1;

    expect(useAutomationStore.getState().schedules[0]?.scheduleId).toBe('sched-new');
  });

  it.each([
    ['gRPC 12 code', Object.assign(new Error('[gRPC UNIMPLEMENTED] unknown'), { grpcCode: 12 })],
    ['HTTP 404', new Error('Connect RPC failed with HTTP 404 Not Found')],
    ['HTTP 501', new Error('Connect RPC failed with HTTP 501 Not Implemented')],
  ])('degrades gracefully on %s without setting error banner', async (_label, err) => {
    setVerdorClientForTests({
      listAutomations: vi.fn(async () => {
        throw err;
      }),
    } as unknown as VerdorClient);

    const ok = await useAutomationStore.getState().loadAutomations();
    const state = useAutomationStore.getState();

    expect(ok).toBe(false);
    expect(state.unsupportedByOldDaemon).toBe(true);
    expect(state.error).toBeNull();
    expect(state.loading).toBe(false);
    expect(state.schedules).toEqual([]);
  });

  it('refreshes schedules, runs, and cached run detail silently on AutomationChangedNotice', async () => {
    const listAutomations = vi.fn(async () => makeListResult());
    const listAutomationRuns = vi.fn(async () => ({
      runs: [makeRun({ runId: 'run-42', state: 'running' })],
      nextCursor: '',
    }));
    const getAutomationRun = vi.fn(
      async (): Promise<AutomationRunDetailDto> => ({
        run: makeRun({ runId: 'run-42', state: 'succeeded' }),
        attempts: [],
      }),
    );

    setVerdorClientForTests({
      listAutomations,
      listAutomationRuns,
      getAutomationRun,
    } as unknown as VerdorClient);

    await useAutomationStore.getState().loadAutomations();
    await useAutomationStore.getState().loadRunDetail('run-42');

    listAutomations.mockClear();
    listAutomationRuns.mockClear();
    getAutomationRun.mockClear();

    const frame = normalizeNoticeFrame({
      notice_id: '10',
      timestamp_unix_ms: '1700000010000',
      automation_changed: {
        schedule_id: 'sched-1',
        run_id: 'run-42',
        action: 'run_changed',
        revision: '2',
        state: 'succeeded',
      },
    });

    expect(frame.payload).toBe('automationChanged');
    expect(frame.automationChanged?.scheduleId).toBe('sched-1');

    useAutomationStore.getState().handleNotice(frame);
    await vi.waitFor(() => {
      expect(listAutomations).toHaveBeenCalledTimes(1);
      expect(listAutomationRuns).toHaveBeenCalledTimes(1);
      expect(getAutomationRun).toHaveBeenCalledWith('run-42');
    });
  });

  it('calls Connect HTTP/1.1 path /verdor.core.v1.AutomationService/ListAutomations', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      expect(url).toBe('https://daemon.local/verdor.core.v1.AutomationService/ListAutomations');
      return new Response(
        JSON.stringify({
          schedules: [
            {
              scheduleId: 'sched-web',
              revision: '3',
              enabled: true,
              title: 'Web 计划',
              triggerKind: 'AUTOMATION_TRIGGER_KIND_WEBHOOK',
              sessionMode: 'AUTOMATION_SESSION_MODE_NEW_SESSION',
              webhookTrigger: {
                secretConfigured: true,
                secretHint: '9f2a',
                endpointPath: '/webhooks/automations/sched-web',
              },
            },
          ],
          automationEnabled: true,
          webhookEnabled: true,
          activeRunCount: 1,
          maxConcurrentRuns: 4,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const result = await listAutomationsViaConnect(
      {
        baseUrl: 'https://daemon.local',
        bearerToken: 'token',
        clientId: 'web-test',
        fetchImpl: fetchMock as unknown as typeof fetch,
      },
      { triggerKind: 'webhook' },
    );

    expect(result.schedules).toHaveLength(1);
    expect(result.schedules[0]?.triggerKind).toBe('webhook');
    expect(result.schedules[0]?.webhookTrigger?.secretHint).toBe('9f2a');
    expect(result.maxConcurrentRuns).toBe(4);
  });

  it('validates /nodes/$nodeId/automations route search parameters safely', () => {
    expect(
      validateAutomationsSearch({
        schedule: ' sched-1 ',
        tab: 'runs',
        create: 'true',
      }),
    ).toEqual({
      schedule: 'sched-1',
      tab: 'runs',
      create: true,
    });

    expect(
      validateAutomationsSearch({
        schedule: '',
        tab: 'invalid',
        create: 'no',
      }),
    ).toEqual({});
  });
});

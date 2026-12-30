// @vitest-environment node
/**
 * `[Unit]` 任务管理器实时流状态隔离、双语本地化与只读摘要单测（`design/0101` · `spec/0003`）。
 */

import * as React from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type {
  CombinedRuntimeSnapshotDto,
  TaskManagerDataSource,
  TaskManagerStreamStatusDto,
} from '@shared/types/task-manager';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { mountHookHarness } from './helpers/settings-test-harness';
import {
  MOCK_TASK_MANAGER_DEVICES,
  makeTaskManagerCombinedSnapshot,
  makeTaskManagerDaemonSnapshot,
} from './helpers/task-manager-fixtures';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useState: ((...a: Parameters<typeof actual.useState>) =>
      hookBridge.current ? hookBridge.current.useState(...a) : actual.useState(...a)) as typeof actual.useState,
    useMemo: ((...a: Parameters<typeof actual.useMemo>) =>
      hookBridge.current ? hookBridge.current.useMemo(...a) : actual.useMemo(...a)) as typeof actual.useMemo,
    useCallback: ((...a: Parameters<typeof actual.useCallback>) =>
      hookBridge.current ? hookBridge.current.useCallback(...a) : actual.useCallback(...a)) as typeof actual.useCallback,
    useRef: ((...a: Parameters<typeof actual.useRef>) =>
      hookBridge.current ? hookBridge.current.useRef(...a) : actual.useRef(...a)) as typeof actual.useRef,
    useEffect: ((...a: Parameters<typeof actual.useEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useEffect(...a)) as typeof actual.useEffect,
    useLayoutEffect: ((...a: Parameters<typeof actual.useEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useLayoutEffect(...a)) as typeof actual.useLayoutEffect,
    useContext: ((...a: Parameters<typeof actual.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...a) : actual.useContext(...a)) as typeof actual.useContext,
  };
  return { ...wrapped, default: wrapped };
});

import { changeRendererLanguage, initRendererI18n, rendererI18n } from '@/i18n';
import {
  buildReadOnlySummaryText,
  formatDesktopProcessRole,
  formatLocalizedAccountLabel,
  formatLocalizedBucketScope,
  formatLocalizedDesktopProcessLabel,
  useTaskManagerStream,
  type TaskManagerStreamState,
} from '@/features/task-manager';

beforeAll(async () => {
  await initRendererI18n({ preference: 'zh-CN', syncDocumentTitle: false });
});

afterEach(() => {
  hookBridge.current = null;
});

describe('useTaskManagerStream（零假数据 · 实体隔离折线 · 重启清空 · 断连保静帧）', () => {
  it('首帧 cpuSampleReady=false 不压入假 0%，按实体独立记录折线，daemonEpoch 变更清空，暂停即退订', () => {
    const capture: {
      onSnap: ((s: CombinedRuntimeSnapshotDto) => void) | null;
      onStatus: ((st: TaskManagerStreamStatusDto) => void) | null;
    } = { onSnap: null, onStatus: null };
    const unsub = vi.fn();
    const dataSource: TaskManagerDataSource = {
      runtime: 'electron-window',
      listObservableDevices: vi.fn().mockResolvedValue(MOCK_TASK_MANAGER_DEVICES),
      getSnapshot: vi.fn().mockResolvedValue(makeTaskManagerCombinedSnapshot()),
      subscribe: vi.fn((_n, _i, s, st) => {
        capture.onSnap = s;
        capture.onStatus = st;
        return unsub;
      }),
      focusSession: vi.fn().mockResolvedValue(true),
    };

    let latest!: TaskManagerStreamState;
    const Harness: React.FC<Record<string, never>> = () => {
      latest = useTaskManagerStream({ dataSource, initialNodeId: 'local-1' });
      return null;
    };

    const mounted = mountHookHarness(hookBridge, Harness, {});

    expect(latest.heroHistory.cpu).toEqual([]);
    expect(latest.heroHistory.memBytes).toEqual([]);

    capture.onSnap?.(
      makeTaskManagerCombinedSnapshot({
        daemon: makeTaskManagerDaemonSnapshot({
          host: {
            os: 'darwin',
            arch: 'arm64',
            logicalCpuCores: 12,
            totalMemoryBytes: 36 * 1024 ** 3,
            verdorTotalCpuPercent: 0,
            verdorTotalRssBytes: 312 * 1024 ** 2,
            cpuSampleReady: false,
            memoryLimitBytes: 0,
            memoryMetricKind: 'phys_footprint',
            samplePartial: false,
          },
        }),
        combinedCpuPercent: 0,
        combinedCpuReady: false,
      }),
    );
    mounted.rerender();
    expect(latest.heroHistory.cpu).toEqual([]);
    expect(latest.heroHistory.memBytes.length).toBe(1);

    capture.onSnap?.(makeTaskManagerCombinedSnapshot());
    mounted.rerender();
    expect(latest.heroHistory.cpu).toEqual([20.9]);
    expect(latest.entityHistories.get('harness:acp-pool:agy:1')?.cpu).toEqual([11.2]);
    expect(latest.entityHistories.get('harness:dedicated:claude:4405')?.cpu).toEqual([4.0]);
    expect(latest.entityHistories.get('proc:4100:m-4100')?.cpu).toEqual([3.1]);

    // PID 4100 复用为新代际 m-4100-reused 且首帧未就绪：历史键彻底隔离，不串线也不压入假 0%
    capture.onSnap?.(
      makeTaskManagerCombinedSnapshot({
        daemon: makeTaskManagerDaemonSnapshot({
          processes: [
            {
              ...makeTaskManagerDaemonSnapshot().processes[0]!,
              startTimeMarker: 'm-4100-reused',
              cpuSampleReady: false,
              cpuPercent: 0,
            },
          ],
        }),
      }),
    );
    mounted.rerender();
    expect(latest.entityHistories.get('proc:4100:m-4100-reused')?.cpu).toEqual([]);
    expect(latest.entityHistories.get('proc:4100:m-4100')?.cpu).toEqual([3.1]);

    capture.onStatus?.({ state: 'disconnected', nodeId: 'local-1' });
    mounted.rerender();
    expect(latest.streamStatus.state).toBe('disconnected');
    expect(latest.snapshot?.daemon?.daemon.goroutinesTotal).toBe(142);

    capture.onSnap?.(
      makeTaskManagerCombinedSnapshot({
        daemon: makeTaskManagerDaemonSnapshot({
          daemon: { ...makeTaskManagerDaemonSnapshot().daemon, daemonEpoch: 'epoch-2' },
        }),
        combinedCpuPercent: 9.5,
      }),
    );
    mounted.rerender();
    expect(latest.heroHistory.cpu).toEqual([9.5]);

    latest.togglePaused();
    mounted.rerender();
    expect(unsub).toHaveBeenCalled();
    mounted.unmount();
  });
});

describe('任务管理器双语本地化与只读摘要（Carbon P0-4 / P1-6）', () => {
  it('在 zh-CN 与 en-US 下完整本地化账号、隔离桶与桌面进程角色，无中英串语且 threadCount<=0 显示 —', async () => {
    const tZh = (key: string, opts?: Record<string, unknown>) =>
      rendererI18n.t(key, { ns: 'diagnostics', lng: 'zh-CN', ...opts });
    expect(formatLocalizedAccountLabel('本机默认账号', tZh)).toBe('本机默认账号');
    expect(formatLocalizedAccountLabel('in_process', tZh)).toBe('内核内置');
    expect(formatLocalizedBucketScope('ws:VerdorDesktop · shared_pool · sandbox', tZh)).toBe(
      '工作区：VerdorDesktop · 共享复用池 · 沙盒',
    );
    expect(
      formatLocalizedDesktopProcessLabel(
        { pid: 10, role: 'renderer-workbench', label: 'Workbench', cpuPercent: 1, rssBytes: 1024, sandboxed: true },
        tZh,
      ),
    ).toBe('主工作台');
    expect(formatDesktopProcessRole('helper-notch', tZh)).toBe('灵动岛助手');

    await changeRendererLanguage('en-US', undefined, { syncDocumentTitle: false });
    const tEn = (key: string, opts?: Record<string, unknown>) =>
      rendererI18n.t(key, { ns: 'diagnostics', lng: 'en-US', ...opts });
    expect(formatLocalizedAccountLabel('本机默认账号', tEn)).toBe('Local Default');
    expect(formatLocalizedAccountLabel('内核内置', tEn)).toBe('Built-in');
    expect(formatLocalizedBucketScope('工作区:VerdorDesktop · 独立 MCP 令牌桶', tEn)).toBe(
      'Workspace: VerdorDesktop · Isolated Tool Bucket',
    );
    expect(formatLocalizedBucketScope('ephemeral_platform', tEn)).toBe('Platform assistant · Ephemeral');

    const summary = buildReadOnlySummaryText({
      header: 'Verdor Summary',
      deviceLabel: 'MacBook Pro',
      snapshot: makeTaskManagerCombinedSnapshot(),
      daemonProcess: {
        pid: 4100,
        pgid: 4100,
        ppid: 1,
        category: 'daemon',
        label: 'VerdorDaemon',
        providerId: 'verdor-daemon',
        relatedInstanceId: '',
        sessionIds: [],
        cpuPercent: 1.5,
        rssBytes: 64 * 1024 ** 2,
        openFds: 20,
        threadCount: 0,
        descendantProcessCount: 0,
        startedUnixMs: 1_735_551_400_000,
        stateLabel: 'running',
        cpuSampleReady: true,
        startTimeMarker: 'm-4100',
        metricsUnavailable: false,
      },
    });
    expect(summary).toContain('OpenFDs: 20 · Threads: —');

    // Bamboo (in_process) 摘要不含虚假 PID 0 / 0.0% / 0 B；Windows 摘要输出 OpenHandles 且省略 PGID
    const bambooSummary = buildReadOnlySummaryText({
      header: 'Verdor Summary',
      deviceLabel: 'Win PC',
      snapshot: makeTaskManagerCombinedSnapshot({
        daemon: makeTaskManagerDaemonSnapshot({
          host: { ...makeTaskManagerDaemonSnapshot().host, os: 'windows' },
        }),
      }),
      harness: makeTaskManagerDaemonSnapshot().harnesses[2],
    });
    expect(bambooSummary).not.toContain('PID/PGID:');
    expect(bambooSummary).not.toContain('0.0%');

    const winProcSummary = buildReadOnlySummaryText({
      header: 'Verdor Summary',
      deviceLabel: 'Win PC',
      snapshot: makeTaskManagerCombinedSnapshot({
        daemon: makeTaskManagerDaemonSnapshot({
          host: { ...makeTaskManagerDaemonSnapshot().host, os: 'windows' },
        }),
      }),
      daemonProcess: makeTaskManagerDaemonSnapshot().processes[0],
    });
    expect(winProcSummary).toContain('OpenHandles:');
    expect(winProcSummary).not.toContain('PGID');

    await changeRendererLanguage('zh-CN', undefined, { syncDocumentTitle: false });
  });
});

// @vitest-environment node
/**
 * `[Unit]` 任务管理器主进程边缘场景回归测试：重载流防泄漏（P1-3）、`ps` 退出码幽灵行防伪造（P1-4）与缓存命中窗口映射刷新（P2-3）。
 */

import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BrowserWindow, WebContents } from 'electron';
import { IPC_TASK_MANAGER } from '../../../src/shared/contracts/channels';

const electronMocks = vi.hoisted(() => {
  const invokeHandlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  const winBySender = new WeakMap<object, BrowserWindow>();
  const auxKindByWin = new WeakMap<object, 'plugin-panel' | 'plugin-overlay' | 'native-panel' | null>();
  const menuBuildFromTemplate = vi.fn((template: unknown) => ({ template }));
  const menuSetApplicationMenu = vi.fn();
  return { invokeHandlers, winBySender, auxKindByWin, menuBuildFromTemplate, menuSetApplicationMenu };
});

vi.mock('electron', () => ({
  app: { getAppMetrics: () => [], name: 'VerdorDesktop' },
  BrowserWindow: {
    fromWebContents: (wc: object) => electronMocks.winBySender.get(wc) ?? null,
    getAllWindows: () => [],
  },
  Menu: {
    buildFromTemplate: electronMocks.menuBuildFromTemplate,
    setApplicationMenu: electronMocks.menuSetApplicationMenu,
  },
  ipcMain: {
    handle: vi.fn((channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
      electronMocks.invokeHandlers.set(channel, handler);
    }),
    removeHandler: vi.fn((channel: string) => {
      electronMocks.invokeHandlers.delete(channel);
    }),
  },
}));

vi.mock('../../../src/main/app/auxiliary-window', () => ({
  getAuxiliaryWindowKind: (win: object | null) =>
    win ? (electronMocks.auxKindByWin.get(win) ?? null) : null,
  isAuxiliaryWindow: (win: object | null) =>
    Boolean(win && electronMocks.auxKindByWin.get(win)),
}));

import { comboToElectronAccelerator, setupApplicationMenu } from '../../../src/main/app/menu';
import type { WindowManager } from '../../../src/main/app/window-manager';
import type { ConnectionManager } from '../../../src/main/connection-manager';
import { registerTaskManagerIpc } from '../../../src/main/ipc/task-manager.ipc';
import {
  LocalClientMetricsCollector,
  resolveDesktopProcessRssBytes,
  type WindowProcessMapping,
} from '../../../src/main/monitor/client-metrics';
import { normalizeRuntimeMonitorSnapshot } from '../../../src/shared/types/task-manager';

function createNativeWindowMock(id: number) {
  const wcEmitter = new EventEmitter();
  const winEmitter = new EventEmitter();
  const wc = Object.assign(wcEmitter, {
    id,
    isDestroyed: () => false,
    send: vi.fn(),
  }) as unknown as WebContents & EventEmitter;
  const win = Object.assign(winEmitter, {
    isDestroyed: () => false,
    webContents: wc,
  }) as unknown as BrowserWindow & EventEmitter;
  electronMocks.winBySender.set(wc, win);
  electronMocks.auxKindByWin.set(win, 'native-panel');
  return { wc, win };
}

describe('任务管理器主进程边缘回归（P1-3 / P1-4 / P2-3）', () => {
  let disposeIpc: (() => void) | null = null;

  afterEach(() => {
    disposeIpc?.();
    disposeIpc = null;
    electronMocks.invokeHandlers.clear();
  });

  it('P1-3: 窗口 ⌘R 主帧重载或同一 sender 重复订阅时自动清理旧流，杜绝句柄泄漏', () => {
    const nativeWin = createNativeWindowMock(88);
    const cancels: Array<ReturnType<typeof vi.fn>> = [];

    const fakeConn = Object.assign(new EventEmitter(), {
      listDevices: () => [
        { deviceId: 'local-1', daemonId: 'local-1', alias: '本机', isLocal: true, status: 'connected' },
      ],
      getLocalNodeId: () => 'local-1',
      getFocusedNodeId: () => 'local-1',
      watchRuntimeMonitor: vi.fn(() => {
        const c = vi.fn();
        cancels.push(c);
        return c;
      }),
    }) as unknown as ConnectionManager;

    const reg = registerTaskManagerIpc({
      manager: fakeConn,
      windows: { getMainWindow: () => null, focusOrCreateMainWindow: vi.fn() } as unknown as WindowManager,
      clientMetrics: new LocalClientMetricsCollector({ getAppMetrics: () => [] }),
    });
    disposeIpc = reg.dispose;

    const subscribe = electronMocks.invokeHandlers.get(IPC_TASK_MANAGER.subscribe)!;
    subscribe({ sender: nativeWin.wc }, { subId: 'sub-1', nodeId: 'local-1', intervalMs: 1000 });
    expect(cancels).toHaveLength(1);
    expect(cancels[0]).not.toHaveBeenCalled();

    // 同 sender 使用新 subId 重新订阅时，旧流必须被先清理
    subscribe({ sender: nativeWin.wc }, { subId: 'sub-2', nodeId: 'local-1', intervalMs: 2000 });
    expect(cancels).toHaveLength(2);
    expect(cancels[0]).toHaveBeenCalledTimes(1);
    expect(cancels[1]).not.toHaveBeenCalled();

    // 模拟 ⌘R 触发主帧 did-start-navigation：当前订阅流被立即释放
    nativeWin.wc.emit('did-start-navigation', {}, 'file:///plugin-window.html', false, true);
    expect(cancels[1]).toHaveBeenCalledTimes(1);
  });

  it('P1-4: ps 以退出码 1 返回空输出（辅助进程均已退出）时不伪造 0% 幽灵行，权限错误才降级保留', async () => {
    let nowMs = 1_000;
    const collectorDead = new LocalClientMetricsCollector({
      platform: 'darwin',
      now: () => nowMs,
      getAppMetrics: () => [],
      getWindowMappings: () => [],
      getExternalHelpers: () => [{ pid: 9001, role: 'helper-notch', label: 'VerdorNotchHelper' }],
      execPs: async () => {
        const err = Object.assign(new Error('ps exited 1'), { code: 1, killed: false });
        throw err;
      },
    });
    const resDead = await collectorDead.collect();
    expect(resDead.processes).toEqual([]);

    const collectorPerm = new LocalClientMetricsCollector({
      platform: 'darwin',
      now: () => {
        nowMs += 1_000;
        return nowMs;
      },
      getAppMetrics: () => [],
      getWindowMappings: () => [],
      getExternalHelpers: () => [{ pid: 9002, role: 'helper-computer', label: 'VerdorComputerHelper' }],
      execPs: async () => {
        const err = Object.assign(new Error('EPERM'), { code: 'EPERM', killed: false });
        throw err;
      },
    });
    const resPerm = await collectorPerm.collect();
    expect(resPerm.processes).toEqual([
      expect.objectContaining({ pid: 9002, role: 'helper-computer', cpuPercent: 0, rssBytes: 0 }),
    ]);
  });

  it('P2-3: 节流缓存命中时不重调 getAppMetrics，但实时应用新打开窗口的角色映射', async () => {
    let nowMs = 5_000;
    let mappings: WindowProcessMapping[] = [];
    const getAppMetrics = vi.fn(() => [
      { pid: 3001, type: 'Tab', cpu: { percentCPUUsage: 4.5 }, memory: { workingSetSize: 10240 } },
    ]);

    const collector = new LocalClientMetricsCollector({
      minIntervalMs: 800,
      now: () => nowMs,
      getAppMetrics,
      getWindowMappings: () => mappings,
    });

    const first = await collector.collect();
    expect(getAppMetrics).toHaveBeenCalledTimes(1);
    expect(first.processes[0]?.role).toBe('other');

    // 200ms 后（节流窗口内）任务管理器窗口注册映射：不重复调 getAppMetrics，但角色立即更新
    nowMs += 200;
    mappings = [{ pid: 3001, auxiliaryKind: 'native-panel' }];
    const cached = await collector.collect();
    expect(getAppMetrics).toHaveBeenCalledTimes(1);
    expect(cached.processes[0]).toMatchObject({
      pid: 3001,
      role: 'renderer-task-manager',
      label: 'Task Manager',
      cpuPercent: 4.5,
    });
  });

  it('P2-1: 应用菜单镜像自定义 taskManagerShortcut（含 mod++）并在点击时触发 onOpenTaskManager', () => {
    expect(comboToElectronAccelerator('mod+shift+m')).toBe('CmdOrCtrl+Shift+M');
    expect(comboToElectronAccelerator('ctrl+alt+t')).toBe('Control+Alt+T');
    expect(comboToElectronAccelerator('mod++')).toBe('CmdOrCtrl+Plus');
    expect(comboToElectronAccelerator('mod+shift++')).toBe('CmdOrCtrl+Shift+Plus');
    expect(comboToElectronAccelerator('none')).toBeUndefined();

    const onOpenTaskManager = vi.fn();
    setupApplicationMenu({
      windowManager: { focusOrCreateMainWindow: vi.fn() } as unknown as WindowManager,
      onOpenTaskManager,
      taskManagerShortcut: 'mod+alt+k',
    });

    const template = electronMocks.menuBuildFromTemplate.mock.calls.at(-1)?.[0] as Array<{
      label?: string;
      submenu?: Array<{ label?: string; accelerator?: string; click?: () => void }>;
    }>;
    const windowMenu = template.find((m) => m.label === '窗口' || m.label === 'Window');
    const tmItem = windowMenu?.submenu?.find((i) => i.label === '任务管理器' || i.label === 'Task Manager');
    expect(tmItem).toBeDefined();
    expect(tmItem?.accelerator).toBe('CmdOrCtrl+Alt+K');
    tmItem?.click?.();
    expect(onOpenTaskManager).toHaveBeenCalledTimes(1);
  });

  it('三平台专项：workingSetSize===0 防误回退 privateBytes、本机原生采样叠加与 Linux /proc 差值 CPU', async () => {
    // 1. Windows workingSetSize 显式为 0 时不得回退返回正值 privateBytes
    expect(resolveDesktopProcessRssBytes({ workingSetSize: 0, privateBytes: 120_000 }, 'win32')).toBe(0);

    // 2. 本机 Daemon 原生采样成功时覆盖 Electron 内存并跳过辅助进程 ps 派生
    const execPs = vi.fn(async () => '701 5.0 1000\n');
    const collectorNative = new LocalClientMetricsCollector({
      platform: 'win32',
      logicalCpuCores: 24,
      now: () => 20_000,
      getAppMetrics: () => [
        { pid: 100, type: 'Browser', creationTime: 1000, cpu: { percentCPUUsage: 0 }, memory: { workingSetSize: 200_000, privateBytes: 150_000 } },
      ],
      getExternalHelpers: () => [{ pid: 701, role: 'helper-computer', label: 'verdor-computer-helper' }],
      execPs,
      sampleNativeProcesses: async () => ({
        sampledUnixMs: 20_000,
        logicalCpuCores: 24,
        samples: [
          { pid: 100, cpuPercent: 0.4, cpuSampleReady: true, memoryBytes: 88_000_000, memoryAvailable: true, memoryMetricKind: 'private_working_set', startTimeMarker: 'ft-100' },
          { pid: 701, cpuPercent: 0.2, cpuSampleReady: true, memoryBytes: 2_000_000, memoryAvailable: true, memoryMetricKind: 'private_working_set', startTimeMarker: 'ft-701' },
        ],
      }),
    });
    const nativeRes = await collectorNative.collect();
    expect(execPs).not.toHaveBeenCalled();
    expect(nativeRes.memoryMetricKind).toBe('private_working_set');
    expect(nativeRes.totalRssBytes).toBe(90_000_000);
    expect(nativeRes.processes.find((p) => p.pid === 701)).toMatchObject({
      cpuPercent: 0.2,
      rssBytes: 2_000_000,
      cpuSampleReady: true,
      memoryAvailable: true,
      startTimeMarker: 'ft-701',
    });

    // 3. Windows 原生采样不可用时，外部辅助进程诚实标记不可用（UI 显示 — 而非假 0%）
    const collectorWinFallback = new LocalClientMetricsCollector({
      platform: 'win32',
      now: () => 25_000,
      getAppMetrics: () => [],
      getExternalHelpers: () => [{ pid: 702, role: 'helper-computer', label: 'verdor-computer-helper' }],
      sampleNativeProcesses: async () => null,
    });
    const winFallbackRes = await collectorWinFallback.collect();
    expect(winFallbackRes.processes[0]).toMatchObject({
      pid: 702,
      cpuSampleReady: false,
      memoryAvailable: false,
    });

    // 4. Linux /proc/<pid>/stat 相邻帧差值 CPU（不派生 ps）
    let linuxNow = 10_000;
    let ticks = 100;
    const collectorLinux = new LocalClientMetricsCollector({
      platform: 'linux',
      logicalCpuCores: 4,
      now: () => linuxNow,
      getAppMetrics: () => [],
      getExternalHelpers: () => [{ pid: 801, role: 'helper-computer', label: 'verdor-computer-helper' }],
      readLinuxProcStat: async () =>
        `801 (helper) S 100 801 801 0 -1 0 0 0 0 0 ${ticks} 0 0 0 20 0 2 0 55555 0 1024`,
    });
    const l1 = await collectorLinux.collect();
    expect(l1.processes[0]).toMatchObject({ pid: 801, cpuSampleReady: false, rssBytes: 1024 * 4096 });
    linuxNow += 2_000;
    ticks = 180; // +80 ticks @ 100Hz = 0.8s / (2s * 4 cores) = 10.0%
    const l2 = await collectorLinux.collect();
    expect(l2.processes[0]).toMatchObject({ pid: 801, cpuSampleReady: true, cpuPercent: 10 });
  });

  it('IPC 有界最新帧背压与 streamGeneration 守卫：断连后在途慢帧绝不覆写 disconnected 状态', async () => {
    const nativeWin = createNativeWindowMock(99);
    const capture: {
      onSnap: ((s: ReturnType<typeof normalizeRuntimeMonitorSnapshot>) => void) | null;
      onErr: ((e: Error) => void) | null;
    } = { onSnap: null, onErr: null };
    let resolveSlowMetrics!: () => void;

    const slowCollector = new LocalClientMetricsCollector({
      getAppMetrics: () => [{ pid: 100, type: 'Browser', cpu: { percentCPUUsage: 1 }, memory: { workingSetSize: 1024 } }],
      sampleNativeProcesses: () =>
        new Promise((resolve) => {
          resolveSlowMetrics = () => resolve(null);
        }),
    });

    const fakeConn = Object.assign(new EventEmitter(), {
      listDevices: () => [
        { deviceId: 'local-1', daemonId: 'local-1', alias: '本机', isLocal: true, status: 'connected' },
      ],
      getLocalNodeId: () => 'local-1',
      getFocusedNodeId: () => 'local-1',
      watchRuntimeMonitor: vi.fn((_opts, onSnap, onErr) => {
        capture.onSnap = onSnap;
        capture.onErr = onErr;
        return () => {};
      }),
    }) as unknown as ConnectionManager;

    const reg = registerTaskManagerIpc({
      manager: fakeConn,
      windows: { getMainWindow: () => null, focusOrCreateMainWindow: vi.fn() } as unknown as WindowManager,
      clientMetrics: slowCollector,
    });
    disposeIpc = reg.dispose;

    const subscribe = electronMocks.invokeHandlers.get(IPC_TASK_MANAGER.subscribe)!;
    subscribe({ sender: nativeWin.wc }, { subId: 'sub-gen', nodeId: 'local-1', intervalMs: 1000 });
    capture.onSnap?.(normalizeRuntimeMonitorSnapshot({ sampledUnixMs: 1000, host: { cpuSampleReady: true } }));
    // 等待微任务让首帧进入在途慢采样（sampleNativeProcesses 挂起）
    await Promise.resolve();
    await Promise.resolve();
    expect(typeof resolveSlowMetrics).toBe('function');
    // 在首帧仍在等待慢采集期间触发断连
    capture.onErr?.(new Error('channel closed / disconnected'));
    resolveSlowMetrics();
    await new Promise((r) => setTimeout(r, 10));

    const statusCalls = (nativeWin.wc.send as ReturnType<typeof vi.fn>).mock.calls
      .filter(([ch]) => ch === IPC_TASK_MANAGER.status)
      .map(([, payload]) => (payload as { status: { state: string } }).status.state);
    expect(statusCalls.at(-1)).toBe('disconnected');
    expect((nativeWin.wc.send as ReturnType<typeof vi.fn>).mock.calls.some(([ch]) => ch === IPC_TASK_MANAGER.frame)).toBe(false);
  });
});

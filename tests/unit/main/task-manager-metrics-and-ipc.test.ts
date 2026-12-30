import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const electronMocks = vi.hoisted(() => {
  const invokeHandlers = new Map<string, (...args: unknown[]) => unknown>();
  const windowByWebContents = new Map<unknown, unknown>();
  const menuBuildFromTemplate = vi.fn((template: unknown[]) => ({ template }));
  const menuSetApplicationMenu = vi.fn();

  return {
    invokeHandlers,
    windowByWebContents,
    menuBuildFromTemplate,
    menuSetApplicationMenu,
  };
});

vi.mock('electron', () => ({
  app: { name: 'Verdor', getAppMetrics: vi.fn(() => []), quit: vi.fn() },
  BrowserWindow: {
    fromWebContents: vi.fn((wc: unknown) => electronMocks.windowByWebContents.get(wc) ?? null),
    getAllWindows: vi.fn(() => []),
  },
  ipcMain: {
    handle: vi.fn((ch: string, fn: (...args: unknown[]) => unknown) => {
      electronMocks.invokeHandlers.set(ch, fn);
    }),
    removeHandler: vi.fn((ch: string) => {
      electronMocks.invokeHandlers.delete(ch);
    }),
  },
  Menu: {
    buildFromTemplate: electronMocks.menuBuildFromTemplate,
    setApplicationMenu: electronMocks.menuSetApplicationMenu,
  },
}));

import type { BrowserWindow } from 'electron';
import { IPC_EVENTS, IPC_TASK_MANAGER } from '../../../src/shared/contracts/channels';
import { normalizeRuntimeMonitorSnapshot } from '../../../src/shared/types/task-manager';
import {
  markAuxiliaryWindow,
  type AuxiliaryWindowKind,
} from '../../../src/main/app/auxiliary-window';
import type { WindowManager } from '../../../src/main/app/window-manager';
import type { ConnectionManager } from '../../../src/main/connection-manager';
import {
  convertAppMetricsToDesktopProcesses,
  LocalClientMetricsCollector,
  parsePsOutput,
  resolveDesktopProcessRssBytes,
} from '../../../src/main/monitor/client-metrics';
import { registerTaskManagerIpc } from '../../../src/main/ipc/task-manager.ipc';
import type { PluginWindowManager } from '../../../src/main/plugin-window';

interface MockSenderWindow {
  win: BrowserWindow;
  wc: EventEmitter & {
    id: number;
    send: ReturnType<typeof vi.fn>;
    isDestroyed: ReturnType<typeof vi.fn>;
    isLoadingMainFrame: ReturnType<typeof vi.fn>;
  };
  destroy: () => void;
}

function createMockWindow(
  wcId: number,
  kind: AuxiliaryWindowKind | null,
  opts: { loading?: boolean } = {},
): MockSenderWindow {
  const winEmitter = new EventEmitter();
  const wcEmitter = new EventEmitter();
  let destroyed = false;

  const wc = Object.assign(wcEmitter, {
    id: wcId,
    send: vi.fn(),
    isDestroyed: vi.fn(() => destroyed),
    isLoadingMainFrame: vi.fn(() => Boolean(opts.loading)),
  });
  const win = Object.assign(winEmitter, {
    webContents: wc,
    isDestroyed: vi.fn(() => destroyed),
    isVisible: vi.fn(() => true),
    isMinimized: vi.fn(() => false),
    isFocused: vi.fn(() => true),
  }) as unknown as BrowserWindow;

  if (kind !== null) markAuxiliaryWindow(win, kind);
  electronMocks.windowByWebContents.set(wc, win);
  return {
    win,
    wc,
    destroy: () => {
      destroyed = true;
      winEmitter.emit('closed');
      wcEmitter.emit('destroyed');
    },
  };
}

describe('LocalClientMetricsCollector（workingSetSize*1024、800ms 节流、Tab 角色映射、ps 助手与 sidecar 去重）', () => {
  it('精确执行 workingSetSize(KiB)*1024 换算、Tab PID 角色映射、ps 补采与 sidecarDaemonPid 去重', async () => {
    const getAppMetrics = vi.fn(() => [
      { pid: 100, type: 'Browser', cpu: { percentCPUUsage: 2.34 }, memory: { workingSetSize: 102400 }, sandboxed: false },
      { pid: 101, type: 'GPU', cpu: { percentCPUUsage: 1.5 }, memory: { workingSetSize: 51200 }, sandboxed: false },
      { pid: 201, type: 'Tab', cpu: { percentCPUUsage: 4.1 }, memory: { workingSetSize: 81920 }, sandboxed: true },
      { pid: 202, type: 'Tab', cpu: { percentCPUUsage: 1.2 }, memory: { workingSetSize: 30720 }, sandboxed: true },
      { pid: 203, type: 'Tab', cpu: { percentCPUUsage: 0.8 }, memory: { workingSetSize: 20480 }, sandboxed: true },
      { pid: 204, type: 'Tab', cpu: { percentCPUUsage: 0.4 }, memory: { workingSetSize: 10240 }, sandboxed: true },
      { pid: 205, type: 'Tab', cpu: { percentCPUUsage: 0.1 }, memory: { workingSetSize: 4096 }, sandboxed: true },
      // sidecarDaemonPid 故意混入 appMetrics，验证绝不被重复计入桌面端
      { pid: 999, type: 'Utility', cpu: { percentCPUUsage: 15.0 }, memory: { workingSetSize: 200000 }, sandboxed: false },
    ]);
    const execPs = vi.fn(async () => '  701  2.4  12288\n  702  5.6  24576\n');

    let nowMs = 10_000;
    const collector = new LocalClientMetricsCollector({
      minIntervalMs: 800,
      now: () => nowMs,
      platform: 'darwin',
      logicalCpuCores: 4,
      getAppMetrics,
      getWindowMappings: () => [
        { pid: 201, auxiliaryKind: null },
        { pid: 202, auxiliaryKind: 'native-panel' },
        { pid: 203, auxiliaryKind: 'plugin-panel' },
      ],
      getBrowserViewPids: () => [204],
      getExternalHelpers: () => [
        { pid: 701, role: 'helper-notch', label: 'verdor-notch-helper' },
        { pid: 702, role: 'helper-computer', label: 'verdor-computer-helper' },
        // sidecar PID 也出现在外部列表中时仍被去重
        { pid: 999, role: 'helper-computer', label: 'dup-sidecar' },
      ],
      getSidecarDaemonPid: () => 999,
      execPs,
    });

    // 并发调用共享同一采样结果，不重复重置 Chromium CPU 计时窗
    const [r1, r2] = await Promise.all([collector.collect(), collector.collect()]);
    expect(r1).toEqual(r2);
    expect(getAppMetrics).toHaveBeenCalledTimes(1);
    expect(execPs).toHaveBeenCalledWith([701, 702]);

    const byPid = new Map(r1.processes.map((p) => [p.pid, p]));
    expect(byPid.has(999)).toBe(false);
    expect(byPid.get(100)).toMatchObject({ role: 'main', rssBytes: 102400 * 1024, cpuPercent: 2.3 });
    expect(byPid.get(101)).toMatchObject({ role: 'gpu', rssBytes: 51200 * 1024 });
    expect(byPid.get(201)).toMatchObject({ role: 'renderer-workbench', rssBytes: 81920 * 1024 });
    expect(byPid.get(202)).toMatchObject({ role: 'renderer-task-manager', rssBytes: 30720 * 1024 });
    expect(byPid.get(203)).toMatchObject({ role: 'renderer-plugin', rssBytes: 20480 * 1024 });
    expect(byPid.get(204)).toMatchObject({ role: 'browser-view', rssBytes: 10240 * 1024 });
    expect(byPid.get(205)).toMatchObject({ role: 'other', rssBytes: 4096 * 1024 });
    expect(byPid.get(701)).toMatchObject({ role: 'helper-notch', cpuPercent: 0.6, rssBytes: 12288 * 1024 });
    expect(byPid.get(702)).toMatchObject({ role: 'helper-computer', cpuPercent: 1.4, rssBytes: 24576 * 1024 });

    // 799ms 内再次采集直接命中节流缓存
    nowMs += 799;
    await collector.collect();
    expect(getAppMetrics).toHaveBeenCalledTimes(1);

    // 满 800ms 后触发新一轮真实采样
    nowMs += 1;
    await collector.collect();
    expect(getAppMetrics).toHaveBeenCalledTimes(2);
  });

  it('parsePsOutput 兼容逗号小数与异常行，且 convertAppMetricsToDesktopProcesses 对非法内存零值安全钳位', () => {
    const parsed = parsePsOutput('  412  3,7  1024\nbad line\n  500  0.0  2048\n');
    expect(parsed.get(412)).toEqual({ pid: 412, cpuPercent: 3.7, rssBytes: 1024 * 1024 });
    expect(parsed.get(500)).toEqual({ pid: 500, cpuPercent: 0, rssBytes: 2048 * 1024 });

    const procs = convertAppMetricsToDesktopProcesses({
      metrics: [{ pid: 88, type: 'Browser', cpu: { percentCPUUsage: -2 }, memory: { workingSetSize: -10 } }],
    });
    expect(procs[0]).toMatchObject({ pid: 88, cpuPercent: 0, rssBytes: 0 });

    // Windows 内存校准：min(workingSetSize, privateBytes) 消除多进程共享 DLL 虚高并防换出页虚报
    expect(resolveDesktopProcessRssBytes({ workingSetSize: 220_000, privateBytes: 120_000 }, 'win32')).toBe(
      120_000 * 1024,
    );
    expect(resolveDesktopProcessRssBytes({ workingSetSize: 30_000, privateBytes: 120_000 }, 'win32')).toBe(
      30_000 * 1024,
    );
    expect(resolveDesktopProcessRssBytes({ workingSetSize: 80_000 }, 'win32')).toBe(80_000 * 1024);
    expect(resolveDesktopProcessRssBytes({ workingSetSize: 220_000, privateBytes: 120_000 }, 'darwin')).toBe(
      220_000 * 1024,
    );
  });
});

describe('IPC_TASK_MANAGER 窗口身份硬守卫、本机/远端合并、旧版降级与冷重建 pendingNavigation', () => {
  let disposeIpc: (() => void) | null = null;

  beforeEach(() => {
    electronMocks.invokeHandlers.clear();
    electronMocks.windowByWebContents.clear();
    electronMocks.menuBuildFromTemplate.mockClear();
    electronMocks.menuSetApplicationMenu.mockClear();
  });

  afterEach(() => {
    disposeIpc?.();
    disposeIpc = null;
    vi.useRealTimers();
  });

  it('对全部 IPC_TASK_MANAGER.* 通道拒绝非 native-panel 发送方（主窗/插件窗/浮窗）返回 PERMISSION_DENIED', async () => {
    const collector = new LocalClientMetricsCollector({ getAppMetrics: () => [] });
    const fakeConn = Object.assign(new EventEmitter(), {
      listDevices: () => [],
      getState: () => ({ status: 'disconnected' }),
      getFocusedNodeId: () => 'local-node',
      getLocalNodeId: () => 'local-node',
      getBridge: () => ({ forNode: () => ({}) }),
    }) as unknown as ConnectionManager;
    const fakeWindows = {
      getMainWindow: () => null,
      focusOrCreateMainWindow: vi.fn(),
    } as unknown as WindowManager;

    const reg = registerTaskManagerIpc({ manager: fakeConn, windows: fakeWindows, clientMetrics: collector });
    disposeIpc = reg.dispose;

    const badSenders = [
      createMockWindow(10, null),
      createMockWindow(11, 'plugin-panel'),
      createMockWindow(12, 'plugin-overlay'),
      createMockWindow(13, 'computer'),
    ];
    const guardedChannels = [
      IPC_TASK_MANAGER.listDevices,
      IPC_TASK_MANAGER.switchTargetNode,
      IPC_TASK_MANAGER.getSnapshot,
      IPC_TASK_MANAGER.subscribe,
      IPC_TASK_MANAGER.unsubscribe,
      IPC_TASK_MANAGER.focusSession,
    ];

    for (const badSender of badSenders) {
      for (const ch of guardedChannels) {
        const handler = electronMocks.invokeHandlers.get(ch)!;
        await expect(Promise.resolve().then(() => handler({ sender: badSender.wc }, 'local-node'))).rejects.toThrow(
          /PERMISSION_DENIED/,
        );
      }
    }
  });

  it('本机快照合并桌面端指标、远端隐藏桌面端，且旧版 Daemon UNIMPLEMENTED 时本机仍推送桌面端帧', async () => {
    vi.useFakeTimers();
    const nativeWin = createMockWindow(20, 'native-panel');
    const collector = new LocalClientMetricsCollector({
      minIntervalMs: 800,
      now: () => Date.now(),
      getAppMetrics: () => [
        { pid: 100, type: 'Browser', cpu: { percentCPUUsage: 3.0 }, memory: { workingSetSize: 10240 } },
      ],
      getWindowMappings: () => [],
    });

    const sampleDaemonSnap = normalizeRuntimeMonitorSnapshot({
      sampledUnixMs: 1_700_000_000_000,
      host: { cpuSampleReady: true, verdorTotalCpuPercent: 12.5, verdorTotalRssBytes: 50_000_000 },
    });
    const unimplErr = Object.assign(new Error('[gRPC UNIMPLEMENTED] unknown method'), { grpcCode: 12 });

    const fakeConn = Object.assign(new EventEmitter(), {
      listDevices: () => [
        { deviceId: 'local-1', daemonId: 'local-1', alias: '本机', isLocal: true, status: 'connected', activeLinkKind: 'local_uds' },
        { deviceId: 'remote-1', daemonId: 'remote-1', alias: '构建机', isLocal: false, status: 'connected', activeLinkKind: 'lan' },
      ],
      getLocalNodeId: () => 'local-1',
      getFocusedNodeId: () => 'local-1',
      getRuntimeMonitorSnapshot: vi.fn(async (_opts: unknown, nodeId?: string) => {
        if (nodeId === 'remote-1') return sampleDaemonSnap;
        return sampleDaemonSnap;
      }),
      watchRuntimeMonitor: vi.fn((_opts: unknown, _onSnap: unknown, onError: (e: Error) => void) => {
        onError(unimplErr);
        return () => {};
      }),
    }) as unknown as ConnectionManager;

    const reg = registerTaskManagerIpc({
      manager: fakeConn,
      windows: { getMainWindow: () => null, focusOrCreateMainWindow: vi.fn() } as unknown as WindowManager,
      clientMetrics: collector,
    });
    disposeIpc = reg.dispose;

    const getSnapshot = electronMocks.invokeHandlers.get(IPC_TASK_MANAGER.getSnapshot)!;
    const localSnap = (await getSnapshot({ sender: nativeWin.wc }, 'local-1')) as Record<string, unknown>;
    expect(localSnap).toMatchObject({
      isLocalNode: true,
      combinedCpuPercent: 15.5,
      combinedRssBytes: 50_000_000 + 10240 * 1024,
    });
    expect(localSnap.desktopProcesses).toHaveLength(1);

    const remoteSnap = (await getSnapshot({ sender: nativeWin.wc }, 'remote-1')) as Record<string, unknown>;
    expect(remoteSnap).toMatchObject({
      isLocalNode: false,
      desktopProcesses: [],
      combinedCpuPercent: 12.5,
      combinedRssBytes: 50_000_000,
    });

    // 订阅本机遇到 UNIMPLEMENTED 时，发送 unimplemented 状态并持续推送桌面端降级帧
    const subscribe = electronMocks.invokeHandlers.get(IPC_TASK_MANAGER.subscribe)!;
    const unsubscribe = electronMocks.invokeHandlers.get(IPC_TASK_MANAGER.unsubscribe)!;
    subscribe({ sender: nativeWin.wc }, { subId: 'sub-1', nodeId: 'local-1', intervalMs: 1000 });
    await vi.advanceTimersByTimeAsync(10);

    expect(nativeWin.wc.send).toHaveBeenCalledWith(
      IPC_TASK_MANAGER.status,
      expect.objectContaining({ subId: 'sub-1', status: expect.objectContaining({ state: 'unimplemented', nodeId: 'local-1' }) }),
    );
    expect(nativeWin.wc.send).toHaveBeenCalledWith(
      IPC_TASK_MANAGER.frame,
      expect.objectContaining({ subId: 'sub-1', snapshot: expect.objectContaining({ isLocalNode: true, daemon: null, daemonUnimplemented: true }) }),
    );

    unsubscribe({ sender: nativeWin.wc }, { subId: 'sub-1' });
  });

  it('focusSession 冷重建严守渲染就绪回执：did-finish-load 不提前冲刷，待 notifyMainWindowRendererReady 后精准冲刷最新目标', () => {
    const nativeWin = createMockWindow(30, 'native-panel');
    let currentMain: MockSenderWindow | null = null;
    const createdMain = createMockWindow(31, null, { loading: true });

    const fakeWindows = {
      getMainWindow: vi.fn(() => currentMain?.win ?? null),
      focusOrCreateMainWindow: vi.fn(() => {
        currentMain = createdMain;
        return createdMain.win;
      }),
    } as unknown as WindowManager;

    const reg = registerTaskManagerIpc({
      manager: Object.assign(new EventEmitter(), { listDevices: () => [] }) as unknown as ConnectionManager,
      windows: fakeWindows,
      pluginWindows: {} as PluginWindowManager,
      clientMetrics: new LocalClientMetricsCollector({ getAppMetrics: () => [] }),
    });
    disposeIpc = reg.dispose;

    const focusSession = electronMocks.invokeHandlers.get(IPC_TASK_MANAGER.focusSession)!;

    // 连续两次点击发生在冷重建完成前：单槽仅保留最新目标，且未提前发送
    expect(focusSession({ sender: nativeWin.wc }, { nodeId: 'node-A', sessionId: 'sess-old' })).toBe(true);
    expect(focusSession({ sender: nativeWin.wc }, { nodeId: 'node-B', sessionId: 'sess-latest' })).toBe(true);
    expect(createdMain.wc.send).not.toHaveBeenCalled();

    // 仅 did-finish-load 时 React <NotificationsCoordinator /> 尚未挂载，严禁过早冲刷丢事件（Carbon P0-1）
    createdMain.wc.isLoadingMainFrame.mockReturnValue(false);
    createdMain.wc.emit('did-finish-load');
    expect(createdMain.wc.send).not.toHaveBeenCalled();

    // 收到渲染层上下文上报回执后一次性冲刷最新导航事件
    reg.notifyMainWindowRendererReady(createdMain.wc.id);
    expect(createdMain.wc.send).toHaveBeenCalledTimes(1);
    expect(createdMain.wc.send).toHaveBeenCalledWith(IPC_EVENTS.notificationsNavigate, {
      nodeId: 'node-B',
      sessionId: 'sess-latest',
    });

    // 主窗已就绪时直接立即投递；若触发主帧重载则重新进入待就绪缓冲
    expect(focusSession({ sender: nativeWin.wc }, { nodeId: 'node-A', sessionId: 'sess-direct' })).toBe(true);
    expect(createdMain.wc.send).toHaveBeenCalledTimes(2);
    createdMain.wc.emit('did-start-navigation', {}, 'file:///index.html', false, true);
    expect(focusSession({ sender: nativeWin.wc }, { nodeId: 'node-C', sessionId: 'sess-after-reload' })).toBe(true);
    expect(createdMain.wc.send).toHaveBeenCalledTimes(2);
    reg.notifyMainWindowRendererReady(createdMain.wc.id);
    expect(createdMain.wc.send).toHaveBeenLastCalledWith(IPC_EVENTS.notificationsNavigate, {
      nodeId: 'node-C',
      sessionId: 'sess-after-reload',
    });

    // 空 sessionId 拒绝导航
    expect(focusSession({ sender: nativeWin.wc }, { nodeId: 'node-A', sessionId: '   ' })).toBe(false);
  });
});

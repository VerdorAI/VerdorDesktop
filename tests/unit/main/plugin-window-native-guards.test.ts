import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const electronState = vi.hoisted(() => {
  const invokeHandlers = new Map<string, (...args: unknown[]) => unknown>();
  const allWindows: unknown[] = [];
  const popupSpy = vi.fn();
  const buildFromTemplateSpy = vi.fn((template: unknown[]) => ({ popup: popupSpy, template }));
  return { invokeHandlers, allWindows, popupSpy, buildFromTemplateSpy };
});

vi.mock('electron', () => ({
  BrowserWindow: Object.assign(vi.fn(), {
    getAllWindows: () => electronState.allWindows,
  }),
  Menu: { buildFromTemplate: electronState.buildFromTemplateSpy },
  ipcMain: {
    handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
      electronState.invokeHandlers.set(channel, handler);
    }),
    removeHandler: vi.fn((channel: string) => {
      electronState.invokeHandlers.delete(channel);
    }),
    on: vi.fn(),
    removeListener: vi.fn(),
  },
  nativeTheme: { shouldUseDarkColors: true },
  screen: {
    getAllDisplays: () => [{ id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 }],
    getPrimaryDisplay: () => ({ id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 }),
    getCursorScreenPoint: () => ({ x: 500, y: 500 }),
    on: vi.fn(),
    off: vi.fn(),
  },
}));

import type { BrowserWindow, BrowserWindowConstructorOptions } from 'electron';
import { IPC_PLUGIN_WINDOW } from '../../../src/shared/contracts/channels';
import { NATIVE_TASK_MANAGER_PLACEMENT_KEY } from '../../../src/shared/types/task-manager';
import {
  getAuxiliaryWindowKind,
  getFocusedAuxiliaryPanelWindow,
  isAuxiliaryPanelWindow,
  isAuxiliaryWindow,
  isPluginAuxiliaryWindow,
} from '../../../src/main/app/auxiliary-window';
import { resolveVerdorPaths } from '../../../src/main/daemon/paths';
import type { ConnectionManager } from '../../../src/main/connection-manager';
import {
  MAX_GLOBAL_PANEL_WINDOWS,
  NATIVE_TASK_MANAGER_DEFAULT_HEIGHT_PX,
  NATIVE_TASK_MANAGER_DEFAULT_WIDTH_PX,
  NATIVE_TASK_MANAGER_MIN_HEIGHT_PX,
  NATIVE_TASK_MANAGER_MIN_WIDTH_PX,
  PluginWindowManager,
  PluginWindowPlacementStore,
} from '../../../src/main/plugin-window';
import { DesktopStore } from '../../../src/main/storage/desktop-store';

class MockManagedWindow extends EventEmitter {
  public readonly options: BrowserWindowConstructorOptions;
  public readonly webContents: EventEmitter & {
    id: number;
    send: ReturnType<typeof vi.fn>;
    setWindowOpenHandler: ReturnType<typeof vi.fn>;
    isDestroyed: ReturnType<typeof vi.fn>;
  };
  public bounds: { x: number; y: number; width: number; height: number };
  public show = vi.fn();
  public showInactive = vi.fn();
  public focus = vi.fn();
  public hide = vi.fn();
  public restore = vi.fn();
  public setTitle = vi.fn();
  public setAlwaysOnTop = vi.fn();
  public setVisibleOnAllWorkspaces = vi.fn();
  public setContentProtection = vi.fn();
  public setIgnoreMouseEvents = vi.fn();
  public loadURL = vi.fn(async () => {});
  public loadFile = vi.fn(async () => {});
  public setPosition = vi.fn((x: number, y: number) => {
    this.bounds = { ...this.bounds, x, y };
  });
  public setContentSize = vi.fn((width: number, height: number) => {
    this.bounds = { ...this.bounds, width, height };
  });
  public setBounds = vi.fn((b: { x: number; y: number; width: number; height: number }) => {
    this.bounds = { ...b };
  });
  public getBounds = vi.fn(() => ({ ...this.bounds }));
  public isMinimized = vi.fn(() => false);
  public isVisible = vi.fn(() => true);
  public isFocused = vi.fn(() => false);
  private destroyed = false;
  public isDestroyed = vi.fn(() => this.destroyed);
  public destroy = vi.fn(() => {
    if (!this.destroyed) {
      this.destroyed = true;
      this.emit('closed');
    }
  });

  constructor(options: BrowserWindowConstructorOptions, wcId: number) {
    super();
    this.options = options;
    this.bounds = {
      x: options.x ?? 0,
      y: options.y ?? 0,
      width: options.width ?? 520,
      height: options.height ?? 640,
    };
    this.webContents = Object.assign(new EventEmitter(), {
      id: wcId,
      send: vi.fn(),
      setWindowOpenHandler: vi.fn(),
      isDestroyed: vi.fn(() => this.destroyed),
    });
  }
}

describe('PluginWindowManager 原生任务管理器六处隔离护栏、辅助窗口分类与白名单动作', () => {
  let tmpRoot: string;
  let store: DesktopStore;
  let nextWcId: number;
  let createdWins: MockManagedWindow[];
  let reportCalls: Array<{ nodeId: string; pluginId: string; windows: unknown[] }>;
  let fakeManager: ConnectionManager;

  beforeEach(() => {
    electronState.invokeHandlers.clear();
    electronState.allWindows.length = 0;
    electronState.popupSpy.mockClear();
    electronState.buildFromTemplateSpy.mockClear();
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-native-pwm-'));
    store = new DesktopStore(resolveVerdorPaths({ verdorRootDir: tmpRoot, isolated: true }));
    nextWcId = 500;
    createdWins = [];
    reportCalls = [];

    fakeManager = {
      getStore: () => store,
      getFocusedNodeId: () => 'node-A',
      getState: () => ({ handshake: { daemonId: 'daemon-A' } }),
      getDevicesState: () => ({ activeDeviceIds: ['node-A', 'node-B'] }),
      listDevices: () => [
        { deviceId: 'node-A', daemonId: 'daemon-A', alias: '本机', colorToken: 'cobalt', isLocal: true },
        { deviceId: 'node-B', daemonId: 'daemon-B', alias: 'Linux 构建机', colorToken: 'jade', isLocal: false },
      ],
      getBridge: () => ({
        forNode: (nodeId: string) => ({
          reportPluginWindowState: vi.fn(async (req: { pluginId: string; windows: unknown[] }) => {
            reportCalls.push({ nodeId, pluginId: req.pluginId, windows: req.windows });
            return { ok: true };
          }),
        }),
      }),
    } as unknown as ConnectionManager;
  });

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  function createManager(overrides: Partial<ConstructorParameters<typeof PluginWindowManager>[0]> = {}) {
    return new PluginWindowManager({
      connectionManager: fakeManager,
      store,
      registerIpc: true,
      placementDebounceMs: 0,
      devRendererUrl: 'http://127.0.0.1:5173',
      createBrowserWindow: (opts) => {
        const w = new MockManagedWindow(opts, nextWcId++);
        createdWins.push(w);
        electronState.allWindows.push(w);
        return w as unknown as BrowserWindow;
      },
      ...overrides,
    });
  }

  it('单实例 openNativePanel 复刻 panel 规格、使用 native::task-manager 原始键并精准区分辅助窗口分类', async () => {
    const placementStore = new PluginWindowPlacementStore(store, 0);
    placementStore.scheduleSavePlacementByRawKey(NATIVE_TASK_MANAGER_PLACEMENT_KEY, {
      displayId: '1',
      normX: 0.2,
      normY: 0.3,
      width: 1120,
      height: 760,
      alwaysOnTop: true,
    });
    placementStore.flushSync();
    expect(placementStore.getPlacementByRawKey(NATIVE_TASK_MANAGER_PLACEMENT_KEY)).toMatchObject({
      width: 1120,
      height: 760,
      alwaysOnTop: true,
    });

    const pwm = createManager();
    await pwm.openNativePanel('task-manager', { nodeId: 'node-A' });
    expect(createdWins).toHaveLength(1);
    const nativeWin = createdWins[0]!;

    expect(nativeWin.options.frame).toBe(false);
    expect(nativeWin.options.minWidth).toBe(NATIVE_TASK_MANAGER_MIN_WIDTH_PX);
    expect(nativeWin.options.minHeight).toBe(NATIVE_TASK_MANAGER_MIN_HEIGHT_PX);
    expect(nativeWin.options.width).toBe(1120);
    expect(nativeWin.options.height).toBe(760);
    expect(nativeWin.loadURL).toHaveBeenCalledWith(
      expect.stringContaining('kind=native&view=task-manager'),
    );

    const asWin = nativeWin as unknown as BrowserWindow;
    expect(getAuxiliaryWindowKind(asWin)).toBe('native-panel');
    expect(isAuxiliaryWindow(asWin)).toBe(true);
    expect(isAuxiliaryPanelWindow(asWin)).toBe(true);
    expect(isPluginAuxiliaryWindow(asWin)).toBe(false);

    nativeWin.isFocused.mockReturnValue(true);
    expect(getFocusedAuxiliaryPanelWindow()).toBe(asWin);

    // 再次唤出不新建窗口：恢复最小化、原地切换 targetNodeId 并刷新上下文
    nativeWin.webContents.emit('did-finish-load');
    nativeWin.isMinimized.mockReturnValue(true);
    await pwm.openNativePanel('task-manager', { nodeId: 'node-B' });
    expect(createdWins).toHaveLength(1);
    expect(nativeWin.restore).toHaveBeenCalledTimes(1);
    expect(pwm.getNativePanelTargetNode(asWin)).toBe('node-B');
    expect(nativeWin.webContents.send).toHaveBeenLastCalledWith(
      IPC_PLUGIN_WINDOW.context,
      expect.objectContaining({ windowKind: 'native', nativeViewId: 'task-manager', targetNodeId: 'node-B' }),
    );

    pwm.setNativePanelTargetNode(asWin, 'node-A');
    expect(pwm.getNativePanelTargetNode(asWin)).toBe('node-A');

    pwm.dispose();
  });

  it('无历史坐标时任务管理器默认尺寸为 1080x720，且全量落实 6 处 windowKind=native 隔离护栏', async () => {
    const pwm = createManager();
    await pwm.openNativePanel('task-manager', { nodeId: 'node-A' });
    const nativeWin = createdWins[0]!;
    expect(nativeWin.options.width).toBe(NATIVE_TASK_MANAGER_DEFAULT_WIDTH_PX);
    expect(nativeWin.options.height).toBe(NATIVE_TASK_MANAGER_DEFAULT_HEIGHT_PX);
    nativeWin.webContents.emit('did-finish-load');
    nativeWin.webContents.send.mockClear();

    // 护栏 3 & 4 & 6：listWindows / getTraySnapshot / reportWindowStateToDaemon 均不包含原生窗
    expect(pwm.listWindows().windows).toHaveLength(0);
    expect(pwm.getTraySnapshot().windows).toHaveLength(0);
    nativeWin.emit('focus');
    nativeWin.emit('blur');
    nativeWin.emit('resize');
    expect(reportCalls).toHaveLength(0);

    // 护栏 5：checkOpenQuota 跳过原生窗，5 个插件 panel 仍可全部正常打开
    for (let i = 0; i < MAX_GLOBAL_PANEL_WINDOWS; i += 1) {
      const res = pwm.openWindow({
        nodeId: 'node-A',
        pluginId: `plugin-${i}`,
        windowKey: 'panel',
        preset: 'panel',
        userInitiated: true,
      });
      expect(res.ok).toBe(true);
    }
    expect(pwm.listWindows().windows).toHaveLength(MAX_GLOBAL_PANEL_WINDOWS);
    expect(pwm.getTraySnapshot().windows).toHaveLength(MAX_GLOBAL_PANEL_WINDOWS);
    expect(reportCalls.every((c) => c.pluginId !== '' && !c.pluginId.startsWith('native::'))).toBe(true);

    // 护栏 1：handleNodeDisconnected('node-A') 销毁 node-A 全部插件窗，但原生任务管理器存活且收到上下文刷新
    pwm.handleNodeDisconnected('node-A');
    expect(pwm.listWindows().windows).toHaveLength(0);
    expect(nativeWin.isDestroyed()).toBe(false);
    expect(nativeWin.webContents.send).toHaveBeenCalledWith(
      IPC_PLUGIN_WINDOW.context,
      expect.objectContaining({ windowKind: 'native' }),
    );

    // 护栏 2：无参 closeWindow()（托盘「关闭全部扩展窗口」）仅关闭插件窗，绝不误杀原生任务管理器
    const openB = pwm.openWindow({
      nodeId: 'node-B',
      pluginId: 'plugin-b',
      windowKey: 'panel',
      preset: 'panel',
      userInitiated: true,
    });
    expect(openB.ok).toBe(true);
    const closed = pwm.closeWindow();
    expect(closed.closedCount).toBe(1);
    expect(pwm.listWindows().windows).toHaveLength(0);
    expect(nativeWin.isDestroyed()).toBe(false);

    pwm.dispose();
  });

  it('handleActionInvoke 对原生任务管理器严格限制为 4 项白名单动作与 3 项原生右键菜单', async () => {
    const focusMainWindow = vi.fn();
    const pwm = createManager({ focusMainWindow });
    await pwm.openNativePanel('task-manager', { nodeId: 'node-A' });
    const nativeWin = createdWins[0]!;
    nativeWin.webContents.emit('did-finish-load');

    const actionHandler = electronState.invokeHandlers.get(IPC_PLUGIN_WINDOW.action)!;
    const senderEvt = { sender: nativeWin.webContents };

    // 允许 1：togglePin
    const pinRes = (await actionHandler(senderEvt, { kind: 'togglePin' })) as { ok: boolean; alwaysOnTop: boolean };
    expect(pinRes).toEqual({ ok: true, alwaysOnTop: true });
    expect(reportCalls).toHaveLength(0);

    // 允许 2：focusMainWindow
    await actionHandler(senderEvt, { kind: 'focusMainWindow' });
    expect(focusMainWindow).toHaveBeenCalledTimes(1);

    // 允许 3：showContextMenu（严格 3 项：取消置顶/置顶、返回主窗口、关闭此窗口）
    await actionHandler(senderEvt, { kind: 'showContextMenu' });
    expect(electronState.buildFromTemplateSpy).toHaveBeenCalledTimes(1);
    const template = electronState.buildFromTemplateSpy.mock.calls[0]?.[0] as Array<{ label?: string }>;
    expect(template).toHaveLength(3);
    expect(template.map((i) => i.label)).toEqual(['取消置顶', '返回主窗口', '关闭此窗口']);
    expect(electronState.popupSpy).toHaveBeenCalledTimes(1);

    // 禁止全部插件动作
    for (const forbidden of ['dock', 'suppressAutoPopup', 'open', 'update', 'list', 'getView', 'invokeAction', 'queryData', 'uiNavigate', 'composeQuote']) {
      await expect(actionHandler(senderEvt, { kind: forbidden, payload: {} })).rejects.toThrow(
        /PERMISSION_DENIED/,
      );
    }

    // 允许 4：close（仅关闭自身窗口）
    const closeRes = (await actionHandler(senderEvt, { kind: 'close' })) as { ok: boolean; closedCount: number };
    expect(closeRes).toEqual({ ok: true, closedCount: 1 });
    expect(nativeWin.isDestroyed()).toBe(true);
    expect(reportCalls).toHaveLength(0);

    pwm.dispose();
  });
});

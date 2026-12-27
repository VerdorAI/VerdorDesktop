import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const electronState = vi.hoisted(() => {
  const { EventEmitter: EE } = require('node:events') as typeof import('node:events');
  const appEmitter = new EE();
  const windows: Array<{
    isDestroyed: ReturnType<typeof vi.fn>;
    isVisible: ReturnType<typeof vi.fn>;
    isMinimized: ReturnType<typeof vi.fn>;
    isFocused: ReturnType<typeof vi.fn>;
    destroy: ReturnType<typeof vi.fn>;
    on: ReturnType<typeof vi.fn>;
    emit: (event: string, ...args: unknown[]) => boolean;
    webContents: { isDestroyed: ReturnType<typeof vi.fn>; send: ReturnType<typeof vi.fn> };
  }> = [];

  const quitMock = vi.fn();
  const menuBuildFromTemplateMock = vi.fn((template: unknown[]) => ({ template }));
  const trayInstances: Array<{
    setToolTip: ReturnType<typeof vi.fn>;
    setContextMenu: ReturnType<typeof vi.fn>;
    on: ReturnType<typeof vi.fn>;
    isDestroyed: ReturnType<typeof vi.fn>;
    destroy: ReturnType<typeof vi.fn>;
  }> = [];

  class MockTray {
    public setToolTip = vi.fn();
    public setContextMenu = vi.fn();
    public on = vi.fn();
    public isDestroyed = vi.fn(() => false);
    public destroy = vi.fn();
    constructor(_image: unknown) {
      trayInstances.push(this);
    }
  }

  return { appEmitter, windows, quitMock, menuBuildFromTemplateMock, trayInstances, MockTray };
});

vi.mock('electron', () => ({
  app: Object.assign(electronState.appEmitter, {
    quit: electronState.quitMock,
    requestSingleInstanceLock: vi.fn(() => true),
  }),
  BrowserWindow: {
    getAllWindows: () => electronState.windows,
  },
  Menu: {
    buildFromTemplate: electronState.menuBuildFromTemplateMock,
  },
  Tray: electronState.MockTray,
  nativeImage: {
    createFromPath: vi.fn(() => ({
      isEmpty: () => false,
      setTemplateImage: vi.fn(),
    })),
  },
  ipcMain: {
    handle: vi.fn(),
    removeHandler: vi.fn(),
    on: vi.fn(),
    removeListener: vi.fn(),
  },
}));

import type { BrowserWindow } from 'electron';
import {
  getAuxiliaryWindowKind,
  getFocusedAuxiliaryPanelWindow,
  hasFocusedAuxiliaryPanelWindow,
  isAuxiliaryWindow,
  isPluginAuxiliaryWindow,
  markAuxiliaryWindow,
} from '../../../src/main/app/auxiliary-window';
import {
  registerAppLifecycle,
  resetAppQuittingForTest,
  resetPreparedForUpdateQuitForTest,
} from '../../../src/main/app/lifecycle';
import { QuitGuardController } from '../../../src/main/app/quit-guard';
import { TrayManager } from '../../../src/main/app/tray';
import {
  isAuxiliaryComputerWindow,
  markAuxiliaryComputerWindow,
} from '../../../src/main/computer/control-window';
import { broadcastToWindows } from '../../../src/main/ipc';
import type { ConnectionManager } from '../../../src/main/connection-manager';
import type { WindowManager } from '../../../src/main/app/window-manager';

function createMockWin(opts: { visible?: boolean; minimized?: boolean; focused?: boolean } = {}) {
  const emitter = new EventEmitter();
  let destroyed = false;
  const win = {
    isDestroyed: vi.fn(() => destroyed),
    isVisible: vi.fn(() => opts.visible ?? true),
    isMinimized: vi.fn(() => opts.minimized ?? false),
    isFocused: vi.fn(() => opts.focused ?? false),
    destroy: vi.fn(() => {
      destroyed = true;
    }),
    on: vi.fn((event: string, listener: (...args: unknown[]) => void) => {
      emitter.on(event, listener);
      return win;
    }),
    emit: (event: string, ...args: unknown[]) => emitter.emit(event, ...args),
    webContents: {
      isDestroyed: vi.fn(() => destroyed),
      send: vi.fn(),
    },
  };
  return win;
}

describe('auxiliary-window 注册表、broadcastToWindows 隔离、QuitGuard 与生命周期协同', () => {
  const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');

  beforeEach(() => {
    electronState.windows.length = 0;
    electronState.trayInstances.length = 0;
    electronState.quitMock.mockReset();
    electronState.menuBuildFromTemplateMock.mockClear();
    electronState.appEmitter.removeAllListeners();
    resetAppQuittingForTest();
    resetPreparedForUpdateQuitForTest();
  });

  afterEach(() => {
    if (originalPlatform) {
      Object.defineProperty(process, 'platform', originalPlatform);
    }
  });

  function stubPlatform(platform: NodeJS.Platform): void {
    Object.defineProperty(process, 'platform', { value: platform, configurable: true });
  }

  it('区分 4 类辅助窗口并保持 isAuxiliaryComputerWindow 薄转发零回归，broadcastToWindows 仅推主窗口', () => {
    const mainWin = createMockWin();
    const computerWin = createMockWin();
    const panelWin = createMockWin({ focused: true });
    const overlayWin = createMockWin();
    const popoverWin = createMockWin();

    markAuxiliaryComputerWindow(computerWin as unknown as BrowserWindow);
    markAuxiliaryWindow(panelWin as unknown as BrowserWindow, 'plugin-panel');
    markAuxiliaryWindow(overlayWin as unknown as BrowserWindow, 'plugin-overlay');
    markAuxiliaryWindow(popoverWin as unknown as BrowserWindow, 'plugin-popover');

    expect(isAuxiliaryWindow(mainWin as unknown as BrowserWindow)).toBe(false);
    expect(getAuxiliaryWindowKind(computerWin as unknown as BrowserWindow)).toBe('computer');
    expect(isAuxiliaryComputerWindow(computerWin as unknown as BrowserWindow)).toBe(true);
    expect(isAuxiliaryComputerWindow(panelWin as unknown as BrowserWindow)).toBe(false);
    expect(isPluginAuxiliaryWindow(panelWin as unknown as BrowserWindow)).toBe(true);
    expect(isPluginAuxiliaryWindow(overlayWin as unknown as BrowserWindow)).toBe(true);
    expect(isPluginAuxiliaryWindow(popoverWin as unknown as BrowserWindow)).toBe(true);
    expect(isPluginAuxiliaryWindow(computerWin as unknown as BrowserWindow)).toBe(false);

    electronState.windows.push(mainWin, computerWin, panelWin, overlayWin, popoverWin);
    broadcastToWindows('verdor:event:notice-frame', { ok: true });

    expect(mainWin.webContents.send).toHaveBeenCalledTimes(1);
    expect(computerWin.webContents.send).not.toHaveBeenCalled();
    expect(panelWin.webContents.send).not.toHaveBeenCalled();
    expect(overlayWin.webContents.send).not.toHaveBeenCalled();
    expect(popoverWin.webContents.send).not.toHaveBeenCalled();
  });

  it('主窗藏入托盘而副屏 plugin-panel 聚焦时，QuitGuard 拒绝单次 ⌘Q 秒退并向聚焦面板同步提示', () => {
    const mainHidden = createMockWin({ visible: false, focused: false });
    const focusedPanel = createMockWin({ visible: true, minimized: false, focused: true });
    markAuxiliaryWindow(focusedPanel as unknown as BrowserWindow, 'plugin-panel');
    electronState.windows.push(mainHidden, focusedPanel);

    expect(hasFocusedAuxiliaryPanelWindow()).toBe(true);
    expect(getFocusedAuxiliaryPanelWindow()).toBe(focusedPanel);

    const onConfirmQuit = vi.fn();
    const receivedStates: string[] = [];
    let currentMs = 1000;
    const guard = new QuitGuardController({
      platform: 'darwin',
      now: () => currentMs,
      hasVisibleWindow: () => mainHidden.isVisible() || hasFocusedAuxiliaryPanelWindow(),
      onStateChange: (state) => {
        receivedStates.push(state.phase);
        const panel = getFocusedAuxiliaryPanelWindow();
        panel?.webContents.send('verdor:plugin-window:quit-guard-state', state);
      },
      onConfirmQuit,
    });

    // 首次按下 ⌘Q：进入 holding，绝不秒退，并向聚焦 plugin-panel 推送提示
    guard.handleKeyDown(false);
    expect(onConfirmQuit).not.toHaveBeenCalled();
    expect(receivedStates).toEqual(['holding']);
    expect(focusedPanel.webContents.send).toHaveBeenCalledWith(
      'verdor:plugin-window:quit-guard-state',
      expect.objectContaining({ phase: 'holding' }),
    );

    // 松开后回落 armed，再次按下才确认退出
    guard.handleKeyUp();
    currentMs += 200;
    guard.handleKeyDown(false);
    expect(receivedStates).toEqual(['holding', 'armed', 'quitting']);
    guard.dispose();
  });

  it('macOS 关主窗驻留 Dock 时插件窗保持存活；非 darwin 无托盘关最后主窗或 before-quit 时精确销毁', () => {
    const disposePluginWindows = vi.fn();
    const shutdown = vi.fn(async () => {});
    const fakeConn = { shutdown } as unknown as ConnectionManager;
    const fakeWm = {
      getMainWindow: () => null,
      createMainWindow: vi.fn(),
      focusOrCreateMainWindow: vi.fn(),
      disposeBrowserSurfaces: vi.fn(),
    } as unknown as WindowManager;

    // 场景 A：macOS 关闭最后主窗 -> 插件独立窗口保持存活，仅清理电脑控制辅助窗
    stubPlatform('darwin');
    registerAppLifecycle({
      connectionManager: fakeConn,
      windowManager: fakeWm,
      disposePluginWindows,
    });
    const macMain = createMockWin();
    const macComp = createMockWin();
    const macPluginPanel = createMockWin();
    markAuxiliaryComputerWindow(macComp as unknown as BrowserWindow);
    markAuxiliaryWindow(macPluginPanel as unknown as BrowserWindow, 'plugin-panel');
    electronState.windows.push(macMain, macComp, macPluginPanel);
    electronState.appEmitter.emit('browser-window-created', {}, macMain);

    macMain.destroy();
    macMain.emit('closed');
    expect(macComp.destroy).toHaveBeenCalledTimes(1);
    expect(macPluginPanel.destroy).not.toHaveBeenCalled();
    expect(disposePluginWindows).not.toHaveBeenCalled();

    // 场景 B：Windows 无原生托盘关闭最后主窗 -> 落盘并销毁全部插件独立窗口
    electronState.appEmitter.removeAllListeners();
    electronState.windows.length = 0;
    stubPlatform('win32');
    const noTray = { hasNativeTray: () => false, dispose: vi.fn() } as unknown as TrayManager;
    registerAppLifecycle({
      connectionManager: fakeConn,
      windowManager: fakeWm,
      trayManager: noTray,
      disposePluginWindows,
    });
    const winMain = createMockWin();
    const winPluginOverlay = createMockWin();
    markAuxiliaryWindow(winPluginOverlay as unknown as BrowserWindow, 'plugin-overlay');
    electronState.windows.push(winMain, winPluginOverlay);
    electronState.appEmitter.emit('browser-window-created', {}, winMain);

    winMain.destroy();
    winMain.emit('closed');
    expect(disposePluginWindows).toHaveBeenCalledTimes(1);
    expect(winPluginOverlay.destroy).toHaveBeenCalledTimes(1);
  });

  it('TrayManager 渲染「隐藏/恢复全部悬浮扩展」与多机带设备别名的已开启扩展窗口子菜单', () => {
    const onToggleAll = vi.fn();
    const onFocus = vi.fn();
    const onClose = vi.fn();
    const onCloseAll = vi.fn();

    const tray = new TrayManager({
      iconPath: '/tmp/fake-tray.png',
      onToggleAllPluginOverlays: onToggleAll,
      onFocusPluginWindow: onFocus,
      onClosePluginWindow: onClose,
      onCloseAllPluginWindows: onCloseAll,
    });
    tray.init();
    tray.setPluginWindowsSnapshot({
      overlaysHidden: false,
      overlayCount: 1,
      multiDevice: true,
      windows: [
        {
          nodeId: 'node-studio',
          pluginId: 'verdor-pet',
          windowKey: 'wardrobe',
          preset: 'panel',
          title: '装扮面板',
          pluginDisplayName: '幽篁灵',
          deviceAlias: 'Mac Studio',
          visible: true,
        },
      ],
    });

    const lastTemplate = electronState.menuBuildFromTemplateMock.mock.calls.at(-1)?.[0] as Array<{
      label?: string;
      click?: () => void;
      submenu?: Array<{ label?: string; click?: () => void; submenu?: Array<{ label?: string; click?: () => void }> }>;
    }>;

    const hideItem = lastTemplate.find((item) => item.label === '隐藏全部悬浮扩展');
    expect(hideItem).toBeDefined();
    hideItem?.click?.();
    expect(onToggleAll).toHaveBeenCalledTimes(1);

    const windowsMenu = lastTemplate.find((item) => item.label === '已开启的扩展窗口（1）');
    expect(windowsMenu).toBeDefined();
    const entry = windowsMenu?.submenu?.[0];
    expect(entry?.label).toBe('装扮面板 · Mac Studio');
    entry?.submenu?.[0]?.click?.();
    expect(onFocus).toHaveBeenCalledWith(expect.objectContaining({ nodeId: 'node-studio', windowKey: 'wardrobe' }));
    entry?.submenu?.[1]?.click?.();
    expect(onClose).toHaveBeenCalledWith(expect.objectContaining({ nodeId: 'node-studio', windowKey: 'wardrobe' }));
  });
});

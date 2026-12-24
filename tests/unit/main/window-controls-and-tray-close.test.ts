import { afterEach, describe, expect, it, vi } from 'vitest';

const electronMock = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { EventEmitter } = require('node:events') as typeof import('node:events');

  class MockWebContents extends EventEmitter {
    public send = vi.fn();
    public setWindowOpenHandler = vi.fn();
    public isDestroyed = vi.fn(() => false);
  }

  class MockBrowserWindow extends EventEmitter {
    public readonly webContents = new MockWebContents();
    public readonly options: Record<string, unknown>;
    public hide = vi.fn();
    public minimize = vi.fn();
    public maximize = vi.fn();
    public unmaximize = vi.fn();
    public show = vi.fn();
    public focus = vi.fn();
    public restore = vi.fn();
    public close = vi.fn(() => {
      const evt = { preventDefault: vi.fn() };
      this.emit('close', evt);
      return evt;
    });
    public setMenuBarVisibility = vi.fn();
    public loadURL = vi.fn(async () => {});
    public loadFile = vi.fn(async () => {});
    public isDestroyed = vi.fn(() => false);
    public isMinimized = vi.fn(() => false);
    public isMaximized = vi.fn(() => false);
    public isVisible = vi.fn(() => true);
    public isFocused = vi.fn(() => true);
    public isFullScreen = vi.fn(() => false);
    public getBounds = vi.fn(() => ({ width: 1440, height: 920, x: 0, y: 0 }));
    public getNormalBounds = vi.fn(() => ({ width: 1440, height: 920, x: 0, y: 0 }));

    constructor(options: Record<string, unknown>) {
      super();
      this.options = options;
      createdOptions.push(options);
      mockWindows.push(this);
    }
  }

  const createdOptions: Array<Record<string, unknown>> = [];
  const mockWindows: Array<MockBrowserWindow> = [];

  return { MockBrowserWindow, createdOptions, mockWindows };
});

vi.mock('electron', () => ({
  app: { getAppPath: () => process.cwd() },
  BrowserWindow: electronMock.MockBrowserWindow,
  dialog: { showMessageBox: vi.fn() },
  nativeTheme: { shouldUseDarkColors: true },
  screen: {
    getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }],
  },
  shell: { openExternal: vi.fn() },
}));

import { IPC_EVENTS } from '../../../src/shared/contracts/channels';
import { WindowManager } from '../../../src/main/app/window-manager';
import type { DesktopStore } from '../../../src/main/storage/desktop-store';

function createStubStore(prefs: Record<string, unknown> = { theme: 'dark' }): DesktopStore {
  return {
    loadWindowBounds: () => null,
    saveWindowBounds: vi.fn(),
    loadPreferences: () => prefs,
  } as unknown as DesktopStore;
}

describe('WindowManager 跨平台无边框标题栏与关闭隐藏至托盘策略', () => {
  const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');

  afterEach(() => {
    electronMock.createdOptions.length = 0;
    electronMock.mockWindows.length = 0;
    if (originalPlatform) {
      Object.defineProperty(process, 'platform', originalPlatform);
    }
  });

  function stubPlatform(platform: NodeJS.Platform): void {
    Object.defineProperty(process, 'platform', {
      value: platform,
      configurable: true,
    });
  }

  it('Windows 使用 titleBarStyle: hidden，Linux 使用 frame: false，macOS 使用 hiddenInset', () => {
    stubPlatform('win32');
    new WindowManager({ store: createStubStore() }).createMainWindow();
    expect(electronMock.createdOptions.at(-1)?.frame).toBe(true);
    expect(electronMock.createdOptions.at(-1)?.titleBarStyle).toBe('hidden');
    expect(electronMock.createdOptions.at(-1)?.trafficLightPosition).toBeUndefined();

    stubPlatform('linux');
    new WindowManager({ store: createStubStore() }).createMainWindow();
    expect(electronMock.createdOptions.at(-1)?.frame).toBe(false);
    expect(electronMock.createdOptions.at(-1)?.titleBarStyle).toBeUndefined();

    stubPlatform('darwin');
    new WindowManager({ store: createStubStore() }).createMainWindow();
    expect(electronMock.createdOptions.at(-1)?.frame).toBe(true);
    expect(electronMock.createdOptions.at(-1)?.titleBarStyle).toBe('hiddenInset');
    expect(electronMock.createdOptions.at(-1)?.trafficLightPosition).toEqual({ x: 20, y: 19 });
  });

  it('首帧窗口底色按配色方案与浅深基调匹配，未知配色与读取失败回落月下竹影深色', () => {
    const backgroundFor = (prefs: Record<string, unknown>): unknown => {
      new WindowManager({ store: createStubStore(prefs) }).createMainWindow();
      return electronMock.createdOptions.at(-1)?.backgroundColor;
    };
    expect(backgroundFor({ theme: 'light' })).toBe('#f6f5f1');
    expect(backgroundFor({ theme: 'dark' })).toBe('#121419');
    expect(backgroundFor({ theme: 'light', colorPalette: 'qinqi' })).toBe('#f7f6f3');
    expect(backgroundFor({ theme: 'dark', colorPalette: 'qinqi' })).toBe('#141413');
    // 跟随系统：mock 的 nativeTheme 为深色
    expect(backgroundFor({ theme: 'system', colorPalette: 'qinqi' })).toBe('#141413');
    expect(backgroundFor({ theme: 'light', colorPalette: 'paper' })).toBe('#f6f5f1');

    const brokenStore = {
      ...createStubStore(),
      loadPreferences: () => {
        throw new Error('corrupted');
      },
    } as unknown as DesktopStore;
    new WindowManager({ store: brokenStore }).createMainWindow();
    expect(electronMock.createdOptions.at(-1)?.backgroundColor).toBe('#121419');
  });

  it('关闭窗口时按策略执行隐藏至托盘、无托盘降级最小化或显式退出放行，并同步最大化事件', () => {
    stubPlatform('win32');
    let behavior: 'hide' | 'minimize' | 'close' = 'hide';
    const wm = new WindowManager({
      store: createStubStore(),
      resolveCloseBehavior: () => behavior,
    });
    wm.createMainWindow();
    const win = electronMock.mockWindows.at(-1)!;

    // 1. 最大化与还原实时推送 IPC_EVENTS.windowMaximized
    win.emit('maximize');
    expect(win.webContents.send).toHaveBeenCalledWith(IPC_EVENTS.windowMaximized, {
      maximized: true,
    });
    win.emit('unmaximize');
    expect(win.webContents.send).toHaveBeenCalledWith(IPC_EVENTS.windowMaximized, {
      maximized: false,
    });

    // 2. 有系统托盘：拦截 close 并隐藏窗口至托盘
    const hideEvt = { preventDefault: vi.fn() };
    win.emit('close', hideEvt);
    expect(hideEvt.preventDefault).toHaveBeenCalledTimes(1);
    expect(win.hide).toHaveBeenCalledTimes(1);
    expect(win.minimize).not.toHaveBeenCalled();

    // 3. 无托盘兜底：拦截 close 并最小化至任务栏
    behavior = 'minimize';
    const minEvt = { preventDefault: vi.fn() };
    win.emit('close', minEvt);
    expect(minEvt.preventDefault).toHaveBeenCalledTimes(1);
    expect(win.minimize).toHaveBeenCalledTimes(1);

    // 4. 托盘右键「退出幽篁」进入退出阶段：放行 close 不拦截
    behavior = 'close';
    const closeEvt = { preventDefault: vi.fn() };
    win.emit('close', closeEvt);
    expect(closeEvt.preventDefault).not.toHaveBeenCalled();
  });
});

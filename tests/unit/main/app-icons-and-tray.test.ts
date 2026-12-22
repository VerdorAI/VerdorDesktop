import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockCreateFromPath,
  mockSetTemplateImage,
  mockBuildFromTemplate,
  mockBrowserWindowCtor,
  trayInstances,
} = vi.hoisted(() => {
  const instances: Array<{
    image: unknown;
    tooltip: string;
    menu: unknown;
    destroyed: boolean;
  }> = [];
  return {
    mockSetTemplateImage: vi.fn(),
    mockCreateFromPath: vi.fn((filePath: string) => ({
      filePath,
      isEmpty: () => false,
      setTemplateImage: mockSetTemplateImage,
    })),
    mockBuildFromTemplate: vi.fn((template: unknown[]) => ({ template })),
    mockBrowserWindowCtor: vi.fn(),
    trayInstances: instances,
  };
});

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  const nodePath = await import('node:path');

  class MockTray extends EventEmitter {
    public readonly image: unknown;
    public tooltip = '';
    public menu: unknown = null;
    public destroyed = false;

    constructor(image: unknown) {
      super();
      this.image = image;
      trayInstances.push({
        image,
        tooltip: '',
        menu: null,
        destroyed: false,
      });
    }

    public setToolTip(text: string): void {
      this.tooltip = text;
      const latest = trayInstances[trayInstances.length - 1];
      if (latest) latest.tooltip = text;
    }

    public setContextMenu(menu: unknown): void {
      this.menu = menu;
      const latest = trayInstances[trayInstances.length - 1];
      if (latest) latest.menu = menu;
    }

    public isDestroyed(): boolean {
      return this.destroyed;
    }

    public destroy(): void {
      this.destroyed = true;
      const latest = trayInstances[trayInstances.length - 1];
      if (latest) latest.destroyed = true;
    }
  }

  class MockBrowserWindow extends EventEmitter {
    public readonly webContents = Object.assign(new EventEmitter(), {
      send: vi.fn(),
    });
    public destroyed = false;
    public minimized = false;
    public visible = true;

    constructor(options: Record<string, unknown>) {
      super();
      mockBrowserWindowCtor(options);
    }

    public isDestroyed(): boolean {
      return this.destroyed;
    }

    public isMinimized(): boolean {
      return this.minimized;
    }

    public isVisible(): boolean {
      return this.visible;
    }

    public isMaximized(): boolean {
      return false;
    }

    public getBounds() {
      return { x: 0, y: 0, width: 1200, height: 800 };
    }

    public loadFile(): Promise<void> {
      return Promise.resolve();
    }

    public loadURL(): Promise<void> {
      return Promise.resolve();
    }

    public setMenuBarVisibility = vi.fn();
  }

  return {
    app: {
      getAppPath: () => nodePath.resolve(__dirname, '../../..'),
    },
    BrowserWindow: MockBrowserWindow,
    Menu: {
      buildFromTemplate: mockBuildFromTemplate,
    },
    nativeImage: {
      createFromPath: mockCreateFromPath,
    },
    screen: {
      getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }],
    },
    Tray: MockTray,
  };
});

import { resolveAppResourceIconPath } from '../../../src/main/app/resource-icons';
import { TrayManager } from '../../../src/main/app/tray';
import { WindowManager } from '../../../src/main/app/window-manager';
import type { DesktopStore } from '../../../src/main/storage/desktop-store';

describe('main/app icons, WindowManager & TrayManager', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    trayInstances.length = 0;
  });

  it('resolves all shipped resources/icons assets on disk', () => {
    for (const fileName of [
      'icon.icns',
      'icon.ico',
      'icon.png',
      'macos-dock.png',
      'trayTemplate.png',
      'trayTemplate@2x.png',
    ]) {
      const resolved = resolveAppResourceIconPath(fileName);
      expect(resolved).not.toBeNull();
      expect(resolved?.endsWith(path.join('resources', 'icons', fileName))).toBe(true);
    }
    expect(resolveAppResourceIconPath('does-not-exist.png')).toBeNull();
  });

  it('initializes native Tray, refreshes status menu/tooltip, and disposes cleanly', () => {
    const onActivateMainWindow = vi.fn();
    const onQuitRequested = vi.fn();
    const manager = new TrayManager({
      onActivateMainWindow,
      onQuitRequested,
    });

    manager.init();
    expect(manager.isInitialized()).toBe(true);
    expect(manager.hasNativeTray()).toBe(true);
    expect(trayInstances).toHaveLength(1);
    expect(trayInstances[0]?.tooltip).toContain('未连接节点');

    if (process.platform === 'darwin') {
      expect(mockSetTemplateImage).toHaveBeenCalledWith(true);
    }

    manager.setStatus('connected');
    expect(manager.getStatus()).toBe('connected');
    expect(trayInstances[0]?.tooltip).toContain('已连接 · 就绪');

    const latestCall = mockBuildFromTemplate.mock.calls.at(-1)?.[0] as Array<{
      label?: string;
      click?: () => void;
    }>;
    latestCall.find((item) => item.label === '显示主窗口')?.click?.();
    latestCall.find((item) => item.label === '退出幽篁')?.click?.();
    expect(onActivateMainWindow).toHaveBeenCalledTimes(1);
    expect(onQuitRequested).toHaveBeenCalledTimes(1);

    manager.dispose();
    expect(manager.isInitialized()).toBe(false);
    expect(manager.hasNativeTray()).toBe(false);
    expect(trayInstances[0]?.destroyed).toBe(true);
  });

  it('passes resolved icon.png to BrowserWindow options', () => {
    const fakeStore = {
      loadWindowBounds: () => null,
      saveWindowBounds: vi.fn(),
    } as unknown as DesktopStore;

    const wm = new WindowManager({ store: fakeStore });
    wm.createMainWindow();

    expect(mockBrowserWindowCtor).toHaveBeenCalledTimes(1);
    const ctorOptions = mockBrowserWindowCtor.mock.calls[0]?.[0] as {
      icon?: string;
      webPreferences?: { backgroundThrottling?: boolean; spellcheck?: boolean };
    };
    expect(ctorOptions.icon).toBeTruthy();
    expect(ctorOptions.icon?.endsWith(path.join('resources', 'icons', 'icon.png'))).toBe(true);
    expect(ctorOptions.webPreferences?.backgroundThrottling).toBe(false);
    expect(ctorOptions.webPreferences?.spellcheck).toBe(false);
  });

  it('emits window visibility events only on minimize/hide/restore/show and never on blur (BUG 0087 / BUG 0025)', () => {
    const fakeStore = {
      loadWindowBounds: () => null,
      saveWindowBounds: vi.fn(),
    } as unknown as DesktopStore;

    const wm = new WindowManager({ store: fakeStore });
    const win = wm.createMainWindow() as unknown as {
      minimized: boolean;
      visible: boolean;
      listenerCount: (ev: string) => number;
      emit: (ev: string) => boolean;
      webContents: { send: ReturnType<typeof vi.fn> };
    };

    // 允许用 blur 更新前台状态，但不得因此向渲染层报告窗口不可见。
    win.webContents.send.mockClear();
    win.emit('blur');
    expect(win.webContents.send.mock.calls.some(([channel]) => channel === 'verdor:event:window-visibility')).toBe(false);

    win.minimized = true;
    win.emit('minimize');
    expect(win.webContents.send).toHaveBeenLastCalledWith('verdor:event:window-visibility', {
      visible: false,
      reason: 'minimize',
    });

    win.minimized = false;
    win.visible = true;
    win.emit('restore');
    expect(win.webContents.send).toHaveBeenLastCalledWith('verdor:event:window-visibility', {
      visible: true,
      reason: 'restore',
    });

    win.visible = false;
    win.emit('hide');
    expect(win.webContents.send).toHaveBeenLastCalledWith('verdor:event:window-visibility', {
      visible: false,
      reason: 'hide',
    });

    win.visible = true;
    win.emit('show');
    expect(win.webContents.send).toHaveBeenLastCalledWith('verdor:event:window-visibility', {
      visible: true,
      reason: 'show',
    });
  });

  it('BUG 0094：Linux / Windows 默认自动隐藏窗口内原生菜单栏以消除双层栏与深色白条，macOS 保持原生顶栏', () => {
    const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    const fakeStore = {
      loadWindowBounds: () => null,
      saveWindowBounds: vi.fn(),
    } as unknown as DesktopStore;

    try {
      for (const platform of ['linux', 'win32'] as const) {
        Object.defineProperty(process, 'platform', { value: platform, configurable: true });
        mockBrowserWindowCtor.mockClear();
        const wm = new WindowManager({ store: fakeStore });
        const win = wm.createMainWindow() as unknown as {
          setMenuBarVisibility: ReturnType<typeof vi.fn>;
        };
        expect(mockBrowserWindowCtor).toHaveBeenCalledWith(
          expect.objectContaining({
            frame: platform !== 'linux',
            titleBarStyle: platform === 'linux' ? undefined : 'hidden',
            autoHideMenuBar: true,
          }),
        );
        expect(win.setMenuBarVisibility).toHaveBeenCalledWith(false);
      }

      Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
      mockBrowserWindowCtor.mockClear();
      const macWm = new WindowManager({ store: fakeStore });
      const macWin = macWm.createMainWindow() as unknown as {
        setMenuBarVisibility: ReturnType<typeof vi.fn>;
      };
      expect(mockBrowserWindowCtor).toHaveBeenCalledWith(
        expect.objectContaining({
          titleBarStyle: 'hiddenInset',
          autoHideMenuBar: false,
        }),
      );
      expect(macWin.setMenuBarVisibility).not.toHaveBeenCalled();
    } finally {
      if (originalPlatform) {
        Object.defineProperty(process, 'platform', originalPlatform);
      }
    }
  });
});

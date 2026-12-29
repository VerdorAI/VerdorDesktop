import type { BrowserWindow } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  createdWindows: [] as Array<{
    options: Record<string, unknown>;
    webContents: {
      destroyed: boolean;
      mainFrame: { id: number };
      executeJavaScript: ReturnType<typeof vi.fn>;
      send: ReturnType<typeof vi.fn>;
      isDestroyed: () => boolean;
    };
    loadedUrl: string;
    setParentWindow: ReturnType<typeof vi.fn>;
    setIgnoreMouseEvents: ReturnType<typeof vi.fn>;
    setAlwaysOnTop: ReturnType<typeof vi.fn>;
    setVisibleOnAllWorkspaces: ReturnType<typeof vi.fn>;
    setFocusable: ReturnType<typeof vi.fn>;
    focus: ReturnType<typeof vi.fn>;
    isDestroyed: () => boolean;
  }>,
  ipcHandlers: new Map<string, Set<(...args: unknown[]) => void>>(),
  trayTemplates: [] as Array<Array<{ label?: string; enabled?: boolean; click?: () => void }>>,
  trayTooltips: [] as string[],
}));

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');

  class MockWebContents extends EventEmitter {
    public destroyed = false;
    public mainFrame = { id: 1 };
    public readonly executeJavaScript = vi.fn(async () => undefined);
    public readonly send = vi.fn();
    public isDestroyed = () => this.destroyed;
  }

  class MockOverlayWindow extends EventEmitter {
    public readonly options: Record<string, unknown>;
    public readonly webContents = new MockWebContents();
    public bounds: { x: number; y: number; width: number; height: number };
    public visible = false;
    public destroyed = false;
    public focused = false;
    public parentWindow: unknown = null;
    public loadedUrl = '';
    public readonly setBounds = vi.fn((r: { x: number; y: number; width: number; height: number }) => { this.bounds = r; });
    public readonly setIgnoreMouseEvents = vi.fn();
    public readonly setAlwaysOnTop = vi.fn();
    public readonly setVisibleOnAllWorkspaces = vi.fn();
    public readonly setFocusable = vi.fn((next: boolean) => { this.options.focusable = next; });
    public readonly setParentWindow = vi.fn((p: unknown) => { this.parentWindow = p; });
    public readonly getParentWindow = vi.fn(() => this.parentWindow);
    public readonly showInactive = vi.fn(() => { this.visible = true; });
    public readonly show = vi.fn(() => { this.visible = true; });
    public readonly focus = vi.fn(() => { this.focused = true; });
    public readonly hide = vi.fn(() => { this.visible = false; });
    public readonly destroy = vi.fn(() => { this.destroyed = true; this.webContents.destroyed = true; });
    public loadURL = vi.fn(async (url: string) => { this.loadedUrl = url; });
    public isDestroyed = () => this.destroyed;
    public isVisible = () => this.visible;
    public isFocused = () => this.focused;

    constructor(options: Record<string, unknown>) {
      super();
      this.options = { ...options };
      this.parentWindow = options.parent ?? null;
      this.bounds = {
        x: Number(options.x ?? 0), y: Number(options.y ?? 0),
        width: Number(options.width ?? 100), height: Number(options.height ?? 100),
      };
      hoisted.createdWindows.push(this);
    }
  }

  class MockTray extends EventEmitter {
    public destroyed = false;
    public setToolTip = (text: string) => { hoisted.trayTooltips.push(text); };
    public setContextMenu = (menu: { template: Array<{ label?: string; enabled?: boolean; click?: () => void }> }) => {
      hoisted.trayTemplates.push(menu.template);
    };
    public isDestroyed = () => this.destroyed;
    public destroy = () => { this.destroyed = true; };
  }

  const BrowserWindowMock = Object.assign(MockOverlayWindow, {
    getAllWindows: () => hoisted.createdWindows.filter((w) => !w.isDestroyed()),
  });

  return {
    BrowserWindow: BrowserWindowMock,
    Tray: MockTray,
    Menu: { buildFromTemplate: (template: Array<{ label?: string; enabled?: boolean; click?: () => void }>) => ({ template }) },
    nativeImage: { createFromPath: () => ({ isEmpty: () => false, setTemplateImage: vi.fn() }) },
    ipcMain: {
      on: (channel: string, listener: (...args: unknown[]) => void) => {
        let set = hoisted.ipcHandlers.get(channel);
        if (!set) { set = new Set(); hoisted.ipcHandlers.set(channel, set); }
        set.add(listener);
      },
      removeListener: (channel: string, listener: (...args: unknown[]) => void) => {
        hoisted.ipcHandlers.get(channel)?.delete(listener);
      },
    },
    nativeTheme: { shouldUseDarkColors: false },
    screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }) },
  };
});

import { TrayManager } from '../../../src/main/app/tray';
import {
  ExternalWindowDofOverlayManager,
  isExternalWindowFullyExpanded,
  MIN_EXPANDED_EXTERNAL_WINDOW_HEIGHT,
  MIN_EXPANDED_EXTERNAL_WINDOW_WIDTH,
  NativeDofOverlayManager,
  OVERLAY_SHELL_HTML,
} from '../../../src/main/browser/dof-overlay-injector';
import {
  ComputerControlWindowManager,
  isAuxiliaryComputerWindow,
} from '../../../src/main/computer/control-window';
import { broadcastToWindows } from '../../../src/main/ipc';
import { IPC_COMPUTER_CONTROL } from '../../../src/shared/contracts/channels';

function createMockParentWindow() {
  const listeners = new Map<string, Set<() => void>>();
  return {
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false,
    getContentBounds: () => ({ x: 100, y: 80, width: 1200, height: 800 }),
    on: (ev: string, fn: () => void) => {
      let set = listeners.get(ev);
      if (!set) { set = new Set(); listeners.set(ev, set); }
      set.add(fn);
    },
    removeListener: (ev: string, fn: () => void) => { listeners.get(ev)?.delete(fn); },
  } as unknown as BrowserWindow;
}

const flushMicrotasks = async () => { await Promise.resolve(); await Promise.resolve(); };

afterEach(() => {
  hoisted.createdWindows.length = 0;
  hoisted.ipcHandlers.clear();
  hoisted.trayTemplates.length = 0;
  hoisted.trayTooltips.length = 0;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Shared DOF Overlay Core & Auxiliary Control Window', () => {
  it('accepts visible secondary display bounds with negative y', () => {
    const rect = { x: 3008, y: -198, width: 1080, height: 752 };
    expect(isExternalWindowFullyExpanded(rect)).toBe(true);
    expect(isExternalWindowFullyExpanded(rect, { minimized: true })).toBe(false);
  });
  it('BUG 0170: Linux never creates a browser overlay window even without a page', () => {
    vi.stubGlobal('process', Object.create(process, { platform: { value: 'linux' } }));
    const manager = new NativeDofOverlayManager();
    const parent = createMockParentWindow();
    const rect = { x: 0, y: 0, width: 800, height: 600 };
    for (const mode of ['agent_controlled', 'paused_by_human', 'paused_by_devtools', 'annotating'] as const) {
      manager.setMode('pane-0', parent, mode, rect, false);
      manager.syncBounds('pane-0', rect);
    }
    expect(hoisted.createdWindows).toHaveLength(0);
    manager.disposeAll();
  });
  it.each(['darwin', 'win32'])('reuses OVERLAY_SHELL_HTML and isolates Native vs External on %s', async (platform) => {
    vi.stubGlobal('process', Object.create(process, { platform: { value: platform } }));
    const nativeMgr = new NativeDofOverlayManager();
    const externalMgr = new ExternalWindowDofOverlayManager();
    const parent = createMockParentWindow();

    nativeMgr.setMode('pane-0', parent, 'agent_controlled', { x: 10, y: 20, width: 600, height: 400 }, false);
    externalMgr.setExternalMode('lease-1:2', 'agent_controlled', { x: 300, y: 120, width: 820, height: 540, cornerRadius: 12 }, false);
    await flushMicrotasks();

    expect(hoisted.createdWindows).toHaveLength(2);
    const [browserWin, externalWin] = hoisted.createdWindows;

    const expectedUrl = `data:text/html;charset=utf-8,${encodeURIComponent(OVERLAY_SHELL_HTML)}`;
    expect(browserWin.loadedUrl).toBe(expectedUrl);
    expect(externalWin.loadedUrl).toBe(expectedUrl);
    expect(OVERLAY_SHELL_HTML).toContain('window.__verdorSetCornerRadius');
    expect(OVERLAY_SHELL_HTML).toContain('--verdor-overlay-radius: 8px');
    expect(externalWin.webContents.executeJavaScript.mock.calls.some(([s]) => String(s).includes('__verdorSetCornerRadius(12)'))).toBe(true);
    // 默认与无内边框同心呼吸边（p-1 + rounded-lg）对齐使用 8px 圆角，且支持经 cornerRadiusPx 动态覆盖为 0px / 12px
    expect(browserWin.webContents.executeJavaScript.mock.calls.some(([s]) => String(s).includes('__verdorSetCornerRadius(8)'))).toBe(true);
    nativeMgr.syncBounds('pane-0', { x: 10, y: 20, width: 600, height: 400, insetPx: 0, cornerRadiusPx: 0 });
    expect(browserWin.webContents.executeJavaScript.mock.calls.some(([s]) => String(s).includes('__verdorSetCornerRadius(0)'))).toBe(true);
    nativeMgr.syncBounds('pane-0', { x: 10, y: 20, width: 390, height: 600, insetPx: 0, cornerRadiusPx: 8 });
    expect(browserWin.webContents.executeJavaScript.mock.calls.at(-1)?.[0]).toContain('__verdorSetCornerRadius(8)');

    expect(externalWin.options.parent).toBeUndefined();
    expect(externalWin.setParentWindow).not.toHaveBeenCalled();
    expect(externalWin.options.alwaysOnTop).toBe(true);
    expect(externalWin.options.focusable).toBe(false);
    expect(externalWin.options.skipTaskbar).toBe(true);
    expect(externalWin.options.hasShadow).toBe(false);
    expect(externalWin.options.transparent).toBe(true);
    expect(externalWin.setIgnoreMouseEvents).toHaveBeenCalledWith(true);
    expect(externalWin.setAlwaysOnTop).toHaveBeenCalledWith(true, 'screen-saver');

    expect(isAuxiliaryComputerWindow(browserWin as unknown as BrowserWindow)).toBe(true);
    expect(isAuxiliaryComputerWindow(externalWin as unknown as BrowserWindow)).toBe(true);
    broadcastToWindows('verdor:event:session-frame', { ping: 1 });
    expect(browserWin.webContents.send).not.toHaveBeenCalled();
    expect(externalWin.webContents.send).not.toHaveBeenCalled();

    const moveRes = externalMgr.moveVirtualCursor('lease-1:2', 200, 150);
    expect(moveRes.durationMs).toBeGreaterThan(0);
    externalMgr.pulseVirtualCursorClick('lease-1:2', 200, 150);
    externalMgr.triggerScanWave('lease-1:2');
    externalMgr.hideVirtualCursor('lease-1:2');
    expect(externalMgr.getVirtualCursorPosition('lease-1:2')).toBeNull();
    expect((externalWin.webContents as unknown as { debugger?: unknown }).debugger).toBeUndefined();

    nativeMgr.disposeAll();
    expect(browserWin.isDestroyed()).toBe(true);
    expect(externalWin.isDestroyed()).toBe(false);
    expect(externalMgr.isVisualPacingActive('lease-1:2')).toBe(true);

    externalMgr.disposeAll();
    expect(externalWin.isDestroyed()).toBe(true);
  });

  it('suppresses transparent external window creation when overlayPositioning is unsupported', async () => {
    const externalMgr = new ExternalWindowDofOverlayManager(false);
    externalMgr.setExternalMode('lease-x11:1', 'agent_controlled', { x: 0, y: 0, width: 700, height: 500 }, false);
    await flushMicrotasks();

    expect(hoisted.createdWindows).toHaveLength(0);
    expect(externalMgr.isVisualPacingActive('lease-x11:1')).toBe(false);

    externalMgr.setOverlayPositioningSupported(true);
    await flushMicrotasks();
    expect(hoisted.createdWindows).toHaveLength(1);
    const created = hoisted.createdWindows[0];
    expect(created.isDestroyed()).toBe(false);

    externalMgr.setOverlayPositioningSupported(false);
    expect(created.isDestroyed()).toBe(true);
    expect(externalMgr.isVisualPacingActive('lease-x11:1')).toBe(false);
    externalMgr.disposeAll();
  });

  it('enforces strict IPC sender validation, non-activating confirm overlay, and tray emergency controls', async () => {
    const onIntent = vi.fn();
    const onConfirmDecision = vi.fn();
    const onComputerTakeover = vi.fn();
    const onComputerStop = vi.fn();
    const ctrl = new ComputerControlWindowManager({ onIntent, onConfirmDecision });

    ctrl.updateState({
      visible: true, themePolarity: 'light', reducedMotion: false,
      state: 'active', appName: '备忘录', statusText: '正在操作备忘录',
      canTakeover: true, canHandback: false, canStop: true, pendingConfirm: null,
    });
    await flushMicrotasks();

    expect(hoisted.createdWindows).toHaveLength(1);
    const controlWin = hoisted.createdWindows[0];
    expect(isAuxiliaryComputerWindow(controlWin as unknown as BrowserWindow)).toBe(true);
    expect(controlWin.options.focusable).toBe(false);

    const intentHandlers = [...(hoisted.ipcHandlers.get(IPC_COMPUTER_CONTROL.intent) ?? [])];
    expect(intentHandlers).toHaveLength(1);
    const validEvent = { sender: controlWin.webContents, senderFrame: controlWin.webContents.mainFrame };
    intentHandlers[0]({ sender: { id: 'spoofed' }, senderFrame: controlWin.webContents.mainFrame }, { intent: 'stop' });
    intentHandlers[0]({ sender: controlWin.webContents, senderFrame: { id: 999 } }, { intent: 'stop' });
    expect(onIntent).not.toHaveBeenCalled();

    intentHandlers[0](validEvent, { intent: 'takeover' });
    expect(onIntent).toHaveBeenCalledWith('takeover');

    ctrl.updateState({
      visible: true, themePolarity: 'dark', reducedMotion: false,
      state: 'awaiting_confirmation', appName: '备忘录', statusText: '等待你的确认',
      canTakeover: false, canHandback: false, canStop: true,
      pendingConfirm: {
        confirmId: 'cfm-1', leaseId: 'lease-1', controlEpoch: 1,
        appName: '备忘录', controlLabel: '正文输入框', actionLabel: '写入文本',
        actionKind: 'set_value', proposedValue: '会议纪要已整理',
      },
    });
    // 确认卡片展示期间严格保持非激活态，绝不抢占用户当前应用的输入焦点。
    expect(controlWin.setFocusable).not.toHaveBeenCalledWith(true);
    expect(controlWin.focus).not.toHaveBeenCalled();

    const confirmHandlers = [...(hoisted.ipcHandlers.get(IPC_COMPUTER_CONTROL.confirmDecision) ?? [])];
    confirmHandlers[0](validEvent, { confirmId: 'cfm-1', decision: 'allow_always' });
    expect(onConfirmDecision).not.toHaveBeenCalled();
    confirmHandlers[0](validEvent, { confirmId: 'cfm-1', decision: 'allow_once' });
    expect(onConfirmDecision).toHaveBeenCalledWith('cfm-1', 'allow_once');

    ctrl.updateState({
      visible: true, themePolarity: 'dark', reducedMotion: false,
      state: 'active', appName: '备忘录', statusText: '正在操作备忘录',
      canTakeover: true, canHandback: false, canStop: true, pendingConfirm: null,
    });
    expect(controlWin.focus).not.toHaveBeenCalled();

    const tray = new TrayManager({ iconPath: '/tmp/tray.png', onComputerTakeover, onComputerStop });
    tray.init();
    tray.setComputerUseStatus({ active: true, appName: '备忘录', stateLabel: '正在操作', canTakeover: true });
    expect(hoisted.trayTooltips.at(-1)).toContain('备忘录');
    const menu = hoisted.trayTemplates.at(-1) ?? [];
    const takeoverItem = menu.find((item) => item.label === '暂停由你操作');
    const stopItem = menu.find((item) => item.label === '立即停止电脑控制');
    expect(takeoverItem?.enabled).toBe(true);
    takeoverItem?.click?.();
    stopItem?.click?.();
    expect(onComputerTakeover).toHaveBeenCalledTimes(1);
    expect(onComputerStop).toHaveBeenCalledTimes(1);

    tray.dispose();
    ctrl.destroy();
    expect(controlWin.isDestroyed()).toBe(true);
    expect(hoisted.ipcHandlers.get(IPC_COMPUTER_CONTROL.intent)?.size ?? 0).toBe(0);
  });

  it('enforces fully-expanded gate before overlay animation and resolves waitForExpandedReady only when expanded and loaded', async () => {
    expect(
      isExternalWindowFullyExpanded({
        x: 100,
        y: 100,
        width: MIN_EXPANDED_EXTERNAL_WINDOW_WIDTH - 1,
        height: 400,
      }),
    ).toBe(false);
    expect(
      isExternalWindowFullyExpanded(
        { x: 100, y: 100, width: 640, height: MIN_EXPANDED_EXTERNAL_WINDOW_HEIGHT },
        { visible: true, minimized: true, occluded: false },
      ),
    ).toBe(false);
    expect(
      isExternalWindowFullyExpanded(
        { x: 100, y: 100, width: 640, height: 480 },
        { visible: true, minimized: false, occluded: false },
      ),
    ).toBe(true);

    const externalMgr = new ExternalWindowDofOverlayManager();
    externalMgr.setExternalMode(
      'lease-small:1',
      'agent_controlled',
      { x: 50, y: 50, width: 80, height: 60 },
      false,
    );
    expect(await externalMgr.waitForExpandedReady('lease-small:1', 100)).toBe(false);

    externalMgr.setExternalMode(
      'lease-expanded:1',
      'agent_controlled',
      { x: 120, y: 90, width: 720, height: 500 },
      false,
    );
    const readyPromise = externalMgr.waitForExpandedReady('lease-expanded:1', 500);
    await flushMicrotasks();
    expect(await readyPromise).toBe(true);
    if (process.platform === 'darwin') {
      const overlayWin = hoisted.createdWindows.at(-1);
      expect(overlayWin?.setVisibleOnAllWorkspaces).toHaveBeenCalledWith(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true,
      });
    }
    externalMgr.disposeAll();
  });
});

import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  Menu: { buildFromTemplate: vi.fn((t) => ({ popup: vi.fn(), template: t })) },
  ipcMain: {
    handle: vi.fn(),
    removeHandler: vi.fn(),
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
import { resolveVerdorPaths } from '../../../src/main/daemon/paths';
import { DesktopStore } from '../../../src/main/storage/desktop-store';
import type { ConnectionManager } from '../../../src/main/connection-manager';
import {
  ALL_ZERO_HIT_BITMAP_FALLBACK_MS,
  AUTO_POPUP_COOLDOWN_MS,
  buildPluginWindowRuntimeKey,
  PluginWindowManager,
} from '../../../src/main/plugin-window';
import { getAuxiliaryWindowKind } from '../../../src/main/app/auxiliary-window';

class MockPluginWindow extends EventEmitter {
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
  public getContentSize = vi.fn(() => [this.bounds.width, this.bounds.height]);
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
    const wc = new EventEmitter();
    this.webContents = Object.assign(wc, {
      id: wcId,
      send: vi.fn(),
      setWindowOpenHandler: vi.fn(),
      isDestroyed: vi.fn(() => this.destroyed),
    });
  }
}

describe('PluginWindowManager 多设备隔离、配额、showInactive、穿透去重与 Wayland 降级', () => {
  let tmpRoot: string;
  let store: DesktopStore;
  let nextWcId: number;
  let createdWins: MockPluginWindow[];
  let reportCalls: Array<{ nodeId: string; pluginId: string; windows: unknown[] }>;
  let fakeManager: ConnectionManager;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-pwm-'));
    store = new DesktopStore(resolveVerdorPaths({ verdorRootDir: tmpRoot, isolated: true }));
    nextWcId = 100;
    createdWins = [];
    reportCalls = [];

    fakeManager = {
      getStore: () => store,
      getFocusedNodeId: () => 'node-A',
      getState: () => ({ handshake: { daemonId: 'daemon-A' } }),
      getDevicesState: () => ({ activeDeviceIds: ['node-A', 'node-B'] }),
      listDevices: () => [
        { deviceId: 'node-A', daemonId: 'daemon-A', alias: 'Mac Studio', colorToken: 'cobalt' },
        { deviceId: 'node-B', daemonId: 'daemon-B', alias: 'Linux Box', colorToken: 'jade' },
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
    vi.useRealTimers();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  function createManager(overrides: Partial<ConstructorParameters<typeof PluginWindowManager>[0]> = {}) {
    return new PluginWindowManager({
      connectionManager: fakeManager,
      store,
      registerIpc: false,
      placementDebounceMs: 0,
      createBrowserWindow: (opts) => {
        const w = new MockPluginWindow(opts, nextWcId++);
        createdWins.push(w);
        return w as unknown as BrowserWindow;
      },
      ...overrides,
    });
  }

  it('按 (nodeId, pluginId, windowKey) 多设备隔离、定向 forNode 回执、多机 overlay +28px 级联与单机断连清理', () => {
    const pwm = createManager({ platform: 'darwin', devRendererUrl: 'http://127.0.0.1:5173' });

    const resA = pwm.openWindow({
      nodeId: 'node-A',
      pluginId: 'verdor-pet',
      windowKey: 'mascot',
      preset: 'overlay',
      userInitiated: true,
    });
    const resB = pwm.openWindow({
      nodeId: 'node-B',
      pluginId: 'verdor-pet',
      windowKey: 'mascot',
      preset: 'overlay',
      userInitiated: true,
    });

    expect(resA.ok).toBe(true);
    expect(resB.ok).toBe(true);
    expect(createdWins).toHaveLength(2);
    expect(getAuxiliaryWindowKind(createdWins[0] as unknown as BrowserWindow)).toBe('plugin-overlay');
    expect(createdWins[0]!.options.focusable).toBe(false);
    expect(createdWins[0]!.options.backgroundColor).toBe('#00000000');
    expect(createdWins[0]!.options.type).toBe('panel');
    expect(createdWins[0]!.setAlwaysOnTop).toHaveBeenCalledWith(true, 'floating');
    expect(createdWins[0]!.loadURL).toHaveBeenCalledWith(
      expect.stringContaining('http://127.0.0.1:5173/plugin-window.html?'),
    );

    // 多机同名 overlay 首次同屏自动施加 28px 级联偏移防重叠
    expect(createdWins[0]!.bounds.x - createdWins[1]!.bounds.x).toBe(28);
    expect(createdWins[0]!.bounds.y - createdWins[1]!.bounds.y).toBe(28);

    // 定向回执分别打向 node-A 与 node-B
    expect(reportCalls.some((c) => c.nodeId === 'node-A' && c.pluginId === 'verdor-pet')).toBe(true);
    expect(reportCalls.some((c) => c.nodeId === 'node-B' && c.pluginId === 'verdor-pet')).toBe(true);

    // Computer Use 截屏自动对 overlay 开启 setContentProtection(true)
    pwm.setComputerUseActive(true);
    expect(createdWins[0]!.setContentProtection).toHaveBeenCalledWith(true);

    // 仅 node-A 断连：销毁 node-A 窗口，node-B 完好无损
    pwm.handleNodeDisconnected('node-A');
    expect(createdWins[0]!.isDestroyed()).toBe(true);
    expect(createdWins[1]!.isDestroyed()).toBe(false);
    expect(pwm.listWindows().windows).toHaveLength(1);
    expect(pwm.listWindows().windows[0]?.nodeId).toBe('node-B');

    pwm.dispose();
  });

  it('执行单插件配额（<=3 含 overlay<=1）、全局上限、非手势 showInactive/15s 冷却与自动弹窗抑制', () => {
    let nowMs = 10_000;
    const pwm = createManager({ now: () => nowMs });

    // 非手势开窗：走 showInactive 零抢焦点
    const auto1 = pwm.openWindow({
      nodeId: 'node-A',
      pluginId: 'ci-radar',
      windowKey: 'build-1',
      preset: 'panel',
      userInitiated: false,
    });
    expect(auto1.ok).toBe(true);
    expect(createdWins[0]!.showInactive).toHaveBeenCalledTimes(1);
    expect(createdWins[0]!.focus).not.toHaveBeenCalled();

    // 15s 内再次非手势开新窗被限流
    nowMs += 3_000;
    const rateLimited = pwm.openWindow({
      nodeId: 'node-A',
      pluginId: 'ci-radar',
      windowKey: 'build-2',
      preset: 'panel',
      userInitiated: false,
    });
    expect(rateLimited).toMatchObject({ ok: false, errorReason: 'PLUGIN_WINDOW_RATE_LIMITED' });

    // 一键抑制自动弹窗后直接返回 suppressed
    nowMs += AUTO_POPUP_COOLDOWN_MS + 100;
    pwm.setAutoPopupSuppressed({ nodeId: 'node-A', pluginId: 'ci-radar', suppressed: true });
    const suppressed = pwm.openWindow({
      nodeId: 'node-A',
      pluginId: 'ci-radar',
      windowKey: 'build-2',
      preset: 'panel',
      userInitiated: false,
    });
    expect(suppressed).toMatchObject({ ok: false, errorReason: 'PLUGIN_WINDOW_FORBIDDEN', suppressed: true });

    // 用户手势仍可打开至单插件 3 窗上限（含最多 1 个 overlay）
    expect(pwm.openWindow({ nodeId: 'node-A', pluginId: 'ci-radar', windowKey: 'badge', preset: 'overlay', userInitiated: true }).ok).toBe(true);
    expect(pwm.openWindow({ nodeId: 'node-A', pluginId: 'ci-radar', windowKey: 'badge-2', preset: 'overlay', userInitiated: true })).toMatchObject({
      ok: false,
      errorReason: 'PLUGIN_WINDOW_QUOTA_EXCEEDED',
    });
    expect(pwm.openWindow({ nodeId: 'node-A', pluginId: 'ci-radar', windowKey: 'panel-2', preset: 'panel', userInitiated: true }).ok).toBe(true);
    // 第 4 个窗口触发单插件上限 3
    expect(pwm.openWindow({ nodeId: 'node-A', pluginId: 'ci-radar', windowKey: 'panel-3', preset: 'panel', userInitiated: true })).toMatchObject({
      ok: false,
      errorReason: 'PLUGIN_WINDOW_QUOTA_EXCEEDED',
    });

    // ⌘W 仅关闭聚焦 panel 子窗
    const panelWin = createdWins[0]!;
    const evt = { preventDefault: vi.fn() };
    panelWin.webContents.emit('before-input-event', evt, {
      type: 'keyDown',
      key: 'w',
      code: 'KeyW',
      meta: process.platform === 'darwin',
      control: process.platform !== 'darwin',
      alt: false,
      shift: false,
    });
    expect(evt.preventDefault).toHaveBeenCalledTimes(1);
    expect(panelWin.isDestroyed()).toBe(true);
    pwm.dispose();
  });

  it('穿透翻转去重、全零 HitBitmap 5s 激活保底热区，且 Linux Wayland 自动关闭像素穿透', () => {
    vi.useFakeTimers();
    const pwm = createManager({ platform: 'darwin' });
    pwm.openWindow({ nodeId: 'node-A', pluginId: 'verdor-pet', windowKey: 'mascot', preset: 'overlay' });
    const win = createdWins[0]!;
    const key = buildPluginWindowRuntimeKey('node-A', 'verdor-pet', 'mascot');

    // 同态重复上报不重复调用底层 setIgnoreMouseEvents
    expect(pwm.applyOverlayHitTestResult(key, false)).toBe(true);
    expect(pwm.applyOverlayHitTestResult(key, false)).toBe(false);
    expect(pwm.applyOverlayHitTestResult(key, true)).toBe(true);
    expect(pwm.applyOverlayHitTestResult(key, false)).toBe(true);
    expect(win.setIgnoreMouseEvents).toHaveBeenCalledTimes(3);

    // 全零掩码持续 5s 后自动激活保底热区并退出永久穿透
    pwm.updateOverlayHitBitmap(key, { cols: 8, rows: 8, bitmaskBase64: Buffer.alloc(8, 0).toString('base64') });
    vi.advanceTimersByTime(ALL_ZERO_HIT_BITMAP_FALLBACK_MS + 10);
    expect(pwm.isAllZeroFallbackActive(key)).toBe(true);
    expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false, { forward: true });
    pwm.dispose();

    // Linux Wayland 会话自动降级：永不调用 setIgnoreMouseEvents
    const waylandPwm = createManager({
      platform: 'linux',
      env: { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' },
    });
    expect(waylandPwm.isWaylandDegraded()).toBe(true);
    waylandPwm.openWindow({ nodeId: 'node-A', pluginId: 'verdor-pet', windowKey: 'mascot', preset: 'overlay' });
    const waylandWin = createdWins.at(-1)!;
    expect(waylandPwm.applyOverlayHitTestResult(key, false)).toBe(false);
    expect(waylandWin.setIgnoreMouseEvents).not.toHaveBeenCalled();
    waylandPwm.dispose();
  });

  it('消费 NoticeFrame #37 pluginWindowCommand 与 pluginStateChanged 停用回收，支持 Right Side 拆合', () => {
    const dockedEvents: unknown[] = [];
    const pwm = createManager({ onDocked: (e) => dockedEvents.push(e) });

    pwm.handleNoticeFrame({
      nodeId: 'node-B',
      payload: 'pluginWindowCommand',
      pluginWindowCommand: {
        op: 'open',
        pluginId: 'ci-radar',
        windowKey: 'log-1',
        preset: 'panel',
        title: '构建日志',
        userInitiated: false,
      },
    });
    expect(pwm.listWindows({ nodeId: 'node-B' }).windows).toHaveLength(1);

    // 插件被停用时立即清理对应节点窗口
    pwm.handleNoticeFrame({
      nodeId: 'node-B',
      payload: 'pluginStateChanged',
      pluginStateChanged: { pluginId: 'ci-radar', enabled: false, trusted: true, state: 'DISABLED' },
    });
    expect(pwm.listWindows({ nodeId: 'node-B' }).windows).toHaveLength(0);

    // Right Side 拆出与一键收拢
    const popped = pwm.popOutPluginTab({
      nodeId: 'node-A',
      pluginId: 'verdor-github',
      pluginDisplayName: 'GitHub',
      windowKey: 'pr-251',
      viewId: 'pr:251',
    });
    expect(popped.ok).toBe(true);
    const docked = pwm.dockPluginWindow({ nodeId: 'node-A', pluginId: 'verdor-github', windowKey: 'pr-251' });
    expect(docked.ok).toBe(true);
    expect(dockedEvents).toHaveLength(1);
    expect(pwm.listWindows({ nodeId: 'node-A' }).windows).toHaveLength(0);
    pwm.dispose();
  });
});

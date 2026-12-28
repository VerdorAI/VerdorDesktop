import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BrowserWindow, WebContentsView } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { mockOverlayWindows } = vi.hoisted(() => ({
  mockOverlayWindows: [] as Array<{
    destroyed: boolean;
    visible: boolean;
    destroy: ReturnType<typeof vi.fn>;
    hide: ReturnType<typeof vi.fn>;
    showInactive: ReturnType<typeof vi.fn>;
    executeJavaScript: ReturnType<typeof vi.fn>;
  }>,
}));

vi.mock('electron', async () => {
  const { EventEmitter: MockEE } = await import('node:events');
  class MockBrowserWindow extends MockEE {
    destroyed = false;
    visible = false;
    readonly webContents = Object.assign(new MockEE(), {
      isDestroyed: () => this.destroyed,
      executeJavaScript: vi.fn(async () => undefined),
      send: vi.fn(),
    });
    constructor(_opts: Record<string, unknown> = {}) {
      super();
      const record = {
        destroyed: false,
        visible: false,
        destroy: this.destroy,
        hide: this.hide,
        showInactive: this.showInactive,
        executeJavaScript: this.webContents.executeJavaScript,
      };
      mockOverlayWindows.push(record);
    }
    setIgnoreMouseEvents = vi.fn();
    setBounds = vi.fn();
    setVisibleOnAllWorkspaces = vi.fn();
    setFocusable = vi.fn();
    setAlwaysOnTop = vi.fn();
    setParentWindow = vi.fn();
    getParentWindow = () => null;
    showInactive = vi.fn(() => {
      this.visible = true;
    });
    hide = vi.fn(() => {
      this.visible = false;
    });
    loadURL = vi.fn(async () => undefined);
    isVisible = () => this.visible;
    isDestroyed = () => this.destroyed;
    isFocused = () => false;
    destroy = vi.fn(() => {
      this.destroyed = true;
      this.visible = false;
    });
  }

  return {
    ipcMain: {
      on: vi.fn(),
      removeListener: vi.fn(),
    },
    nativeTheme: {
      shouldUseDarkColors: true,
    },
    screen: {
      getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }),
      getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1440, height: 900 } }],
    },
    shell: {},
    BaseWindow: undefined,
    WebContentsView: class {},
    BrowserWindow: MockBrowserWindow,
  };
});
vi.mock('electron-context-menu', () => ({ default: () => () => undefined }));

import {
  BrowserSurfaceManager,
  type BrowserSurfaceHost,
} from '../../../src/main/browser';
import { NativeDofOverlayManager } from '../../../src/main/browser/dof-overlay-injector';
import { ComputerControlWindowManager } from '../../../src/main/computer/control-window';
import { resolveVerdorPaths } from '../../../src/main/daemon/paths';
import { DesktopStore } from '../../../src/main/storage/desktop-store';
import {
  formatSessionBrowserSurfaceKey,
  type BrowserSurfaceDisposedEvent,
} from '../../../src/shared/types/browser';

class FakeContents extends EventEmitter {
  url = 'https://example.com';
  title = 'Example';
  destroyed = false;
  readonly capturePage = vi.fn(async () => ({
    isEmpty: () => false,
    toJPEG: () => Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    toDataURL: () => 'data:image/png;base64,AAAA',
  }));
  readonly getURL = () => this.url;
  readonly getTitle = () => this.title;
  readonly isLoading = () => false;
  readonly isDestroyed = () => this.destroyed;
  readonly navigationHistory = { canGoBack: () => false, canGoForward: () => false };
  readonly setBackgroundThrottling = vi.fn();
  readonly loadURL = vi.fn(async (next: string) => {
    this.url = next;
  });
  readonly executeJavaScript = vi.fn(async () => undefined);
  setWindowOpenHandler(): void {}
  close(): void {
    this.destroyed = true;
  }
}

function createFakeMainWindow() {
  const childViews: unknown[] = [];
  const ee = new EventEmitter();
  const state = { minimized: false };
  return Object.assign(ee, {
    setMinimized: (val: boolean) => {
      state.minimized = val;
    },
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => state.minimized,
    getContentBounds: () => ({ x: 100, y: 100, width: 1200, height: 800 }),
    contentView: {
      addChildView: (v: unknown) => childViews.push(v),
      removeChildView: (v: unknown) => {
        const idx = childViews.indexOf(v);
        if (idx >= 0) childViews.splice(idx, 1);
      },
    },
  }) as unknown as BrowserWindow & EventEmitter & { setMinimized: (val: boolean) => void };
}

describe('BUG 0198 / 0201: DesktopStore writeGen race guard & browser/overlay idle lifecycle', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    mockOverlayWindows.length = 0;
    for (const dir of tempDirs.splice(0, tempDirs.length)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function createTempStore(): { store: DesktopStore; dir: string } {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdor-store-writegen-'));
    tempDirs.push(dir);
    const paths = resolveVerdorPaths({ verdorRootDir: dir, isolated: true });
    return { store: new DesktopStore(paths), dir };
  }

  it('DesktopStore: loadPreferences returns shallow copy and writeGen blocks stale async rename from overwriting newer sync save', async () => {
    const { store } = createTempStore();
    const first = store.loadPreferences();
    first.sidebarWidth = 999;
    expect(store.loadPreferences().sidebarWidth).not.toBe(999);

    let releaseFirstAsyncWrite!: () => void;
    const asyncWriteStarted = new Promise<void>((resolveStarted) => {
      const origWriteFile = fs.promises.writeFile.bind(fs.promises);
      vi.spyOn(fs.promises, 'writeFile').mockImplementationOnce(async (...args) => {
        await origWriteFile(...(args as Parameters<typeof fs.promises.writeFile>));
        resolveStarted();
        await new Promise<void>((resolveGate) => {
          releaseFirstAsyncWrite = resolveGate;
        });
      });
    });

    // 1. 触发一轮异步写盘（sidebarWidth=260），在 writeFile 落完但 rename 前暂停。
    store.updatePreferencesAsync({ sidebarWidth: 260 }, 0);
    await asyncWriteStarted;

    // 2. 异步写盘在途期间发生较新的同步写盘（sidebarWidth=320）。
    store.updatePreferences({ sidebarWidth: 320 });

    // 3. 放行旧异步写盘完成：writeGen 不匹配必须放弃 rename 并清理临时文件，严禁反向覆写为 260。
    releaseFirstAsyncWrite();
    await store.waitForAsyncPreferencesWrite();

    const persisted = JSON.parse(
      fs.readFileSync(store.getPaths().desktopPreferencesFile, 'utf8'),
    ) as { sidebarWidth: number };
    expect(persisted.sidebarWidth).toBe(320);
    expect(store.loadPreferences().sidebarWidth).toBe(320);

    const remainingTemps = fs
      .readdirSync(store.getPaths().desktopDir)
      .filter((name) => name.startsWith('.verdor-tmp-'));
    expect(remainingTemps).toEqual([]);
  });

  it('DesktopStore: writeJsonAtomicallyAsync commits via sync fs.renameSync, self-heals deleted dir & flushes before quit', async () => {
    const { store } = createTempStore();
    store.loadPreferences();
    const renameSyncSpy = vi.spyOn(fs, 'renameSync');
    const asyncRenameSpy = vi.spyOn(fs.promises, 'rename');

    store.updatePreferencesAsync({ sidebarWidth: 276 }, 0);
    await store.waitForAsyncPreferencesWrite();
    expect(renameSyncSpy).toHaveBeenCalled();
    expect(asyncRenameSpy).not.toHaveBeenCalled();

    // 删除私有目录触发异步失败，随后再次异步写入应自动复位 privateDirsReady 并重建目录自愈。
    fs.rmSync(store.getPaths().desktopDir, { recursive: true, force: true });
    store.updatePreferencesAsync({ sidebarWidth: 280 }, 0);
    await store.waitForAsyncPreferencesWrite();
    store.updatePreferencesAsync({ sidebarWidth: 288 }, 0);
    await store.waitForAsyncPreferencesWrite();

    const persisted = JSON.parse(
      fs.readFileSync(store.getPaths().desktopPreferencesFile, 'utf8'),
    ) as { sidebarWidth: number };
    expect(persisted.sidebarWidth).toBe(288);

    // 防抖态下 flushPendingPreferencesSync 立即同步落盘。
    vi.useFakeTimers();
    store.updatePreferencesAsync({ sidebarWidth: 304 }, 150);
    store.flushPendingPreferencesSync();
    expect(
      (JSON.parse(fs.readFileSync(store.getPaths().desktopPreferencesFile, 'utf8')) as { sidebarWidth: number })
        .sidebarWidth,
    ).toBe(304);
  });

  it('BrowserSurfaceManager: deferHide only throttles after commitOccludedHidden, AI takeover unthrottles, and 10m idle eviction notifies & signals surfaceMissing', async () => {
    vi.useFakeTimers();
    const startMs = 1_700_000_000_000;
    vi.setSystemTime(startMs);

    const win = createFakeMainWindow();
    const contentsByView: FakeContents[] = [];
    const disposedEvents: BrowserSurfaceDisposedEvent[] = [];
    let busyKey: string | null = null;

    const host: BrowserSurfaceHost = {
      createView: () => {
        const contents = new FakeContents();
        contentsByView.push(contents);
        return {
          webContents: contents,
          setBounds: vi.fn(),
          setVisible: vi.fn(),
        } as unknown as WebContentsView;
      },
      openExternal: vi.fn(async () => undefined),
      installContextMenu: () => () => undefined,
    };

    const manager = new BrowserSurfaceManager(
      () => win,
      () => undefined,
      host,
      undefined,
      { isSurfaceBusy: (k) => k === busyKey },
      undefined,
      (event) => disposedEvents.push(event),
    );
    manager.setActiveSession('sess-1');

    const idleKey = formatSessionBrowserSurfaceKey('sess-1', 'pane-0', 'tab-1');
    const busyTabKey = formatSessionBrowserSurfaceKey('sess-1', 'pane-0', 'tab-2');
    const bounds = { x: 0, y: 0, width: 640, height: 480, insetPx: 0 };

    await manager.navigate(idleKey, 'https://example.com', bounds);
    await manager.navigate(busyTabKey, 'https://example.org', bounds);
    busyKey = busyTabKey;

    const idleContents = contentsByView[0]!;
    const busyContents = contentsByView[1]!;

    // 两阶段 deferHide：capturePage 期间严禁提前开启后台节流；仅在 commitOccludedHidden 后开启。
    const freezeRes = await manager.setOccluded(idleKey, true, { deferHide: true });
    expect(freezeRes.freezeToken).toBeTypeOf('number');
    expect(idleContents.setBackgroundThrottling).not.toHaveBeenCalledWith(true);

    manager.commitOccludedHidden(idleKey, freezeRes.freezeToken!);
    expect(idleContents.setBackgroundThrottling).toHaveBeenCalledWith(true);

    // 用户打开的手动标签切入 AI 接管（非 idle DOF 模式）时必须显式关闭后台节流。
    idleContents.setBackgroundThrottling.mockClear();
    manager.setSurfaceDofMode(idleKey, 'agent_controlled');
    expect(idleContents.setBackgroundThrottling).toHaveBeenCalledWith(false);
    manager.setSurfaceDofMode(idleKey, 'idle');

    // 切离会话刷新 lastActiveAt：隐藏满 9 分 59 秒不驱逐，满 10 分钟精确驱逐空闲表面且跳过忙碌 AI 表面。
    vi.setSystemTime(startMs + 120_000);
    manager.suspendSessionSurfaces('sess-1');
    expect(manager.evictIdleHiddenSurfaces(startMs + 120_000 + 9 * 60_000 + 59_000)).toBe(0);
    expect(manager.hasSurface(idleKey)).toBe(true);

    expect(manager.evictIdleHiddenSurfaces(startMs + 120_000 + 10 * 60_000)).toBe(1);
    expect(manager.hasSurface(idleKey)).toBe(false);
    expect(manager.hasSurface(busyTabKey)).toBe(true);
    expect(busyContents.destroyed).toBe(false);
    expect(disposedEvents).toEqual([{ paneKey: idleKey, reason: 'lru' }]);

    // 非活跃会话调用 revealSurface 必须返回 { rejectedInactiveSession: true } 供渲染层回滚隐藏态。
    manager.setActiveSession('sess-other');
    expect(await manager.revealSurface(busyTabKey, bounds)).toEqual({
      rejectedInactiveSession: true,
    });

    // 驱逐后再次 revealSurface 必须返回 { surfaceMissing: true } 提示渲染层重新加载防白屏（BUG 0163）。
    manager.setActiveSession('sess-1');
    const revealRes = await manager.revealSurface(idleKey, bounds);
    expect(revealRes).toEqual({ surfaceMissing: true });

    manager.disposeAll();
  });

  it('DofOverlay & ComputerControlWindow pause animation and destroy idle windows after grace period', async () => {
    vi.useFakeTimers();
    const win = createFakeMainWindow();
    const dof = new NativeDofOverlayManager();
    const key = formatSessionBrowserSurfaceKey('sess-1', 'pane-0', 'tab-1');
    const bounds = { x: 0, y: 0, width: 400, height: 300, insetPx: 0 };

    dof.setMode(key, win, 'agent_controlled', bounds, false);
    expect(mockOverlayWindows).toHaveLength(1);
    const dofWinRecord = mockOverlayWindows[0]!;
    // 模拟 overlay 窗口完成加载就绪后退回 idle：先暂停 WAAPI，15 秒后销毁窗口。
    const internalSlot = (dof as unknown as { core: { getSlot: (k: string) => { ready: boolean; lastAppliedMode: string | null } } }).core.getSlot(key);
    internalSlot.ready = true;
    internalSlot.lastAppliedMode = 'agent_controlled';

    // 主窗最小化必须经 syncSlot 暂停 WAAPI 呼吸动效，而非仅调用 window.hide()。
    win.setMinimized(true);
    win.emit('minimize');
    expect(dofWinRecord.executeJavaScript).toHaveBeenCalledWith(
      expect.stringContaining('__verdorPauseDof'),
    );
    win.setMinimized(false);
    internalSlot.lastAppliedMode = 'agent_controlled';
    dofWinRecord.executeJavaScript.mockClear();

    dof.setMode(key, win, 'idle', bounds, false);
    expect(dofWinRecord.executeJavaScript).toHaveBeenCalledWith(
      expect.stringContaining('__verdorPauseDof'),
    );
    expect(dofWinRecord.destroy).not.toHaveBeenCalled();

    vi.advanceTimersByTime(15_000);
    expect(dofWinRecord.destroy).toHaveBeenCalledTimes(1);
    dof.disposeAll();

    // ComputerControlWindowManager：隐藏 30s 后仅销毁窗口保留 IPC 监听与状态，再次显示能无缝重建。
    const controlMgr = new ComputerControlWindowManager();
    controlMgr.updateState({
      visible: true,
      themePolarity: 'dark',
      reducedMotion: false,
      state: 'active',
      appName: 'Notes',
      statusText: 'Running',
      canTakeover: true,
      canHandback: false,
      canStop: true,
      pendingConfirm: null,
    });
    expect(mockOverlayWindows).toHaveLength(2);
    const ctrlWin1 = mockOverlayWindows[1]!;

    controlMgr.updateState({
      ...controlMgr.getState(),
      visible: false,
    });
    expect(ctrlWin1.destroy).not.toHaveBeenCalled();

    vi.advanceTimersByTime(30_000);
    expect(ctrlWin1.destroy).toHaveBeenCalledTimes(1);

    controlMgr.updateState({
      ...controlMgr.getState(),
      visible: true,
    });
    expect(mockOverlayWindows).toHaveLength(3);
    controlMgr.destroy();
  });
});

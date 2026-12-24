import { EventEmitter } from 'node:events';
import type { BrowserWindow, WebContentsView, WindowOpenHandlerResponse } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import {
  BrowserSurfaceManager,
  computeInsetBrowserBounds,
  validateAllowedBrowserUrl,
  type BrowserSurfaceDisposeReason,
  type BrowserSurfaceHost,
  type OffscreenSurfaceHost,
} from '../../../src/main/browser';
import {
  formatSessionBrowserSurfaceKey,
  toSafeBrowserSessionKey,
  type BrowserNavigationState,
  type BrowserSurfaceKey,
  type BrowserViewportBounds,
} from '../../../src/shared/types/browser';

const overlayState = vi.hoisted(() => ({
  createdOverlays: [] as Array<{ destroyed: boolean; visible: boolean }>,
}));

vi.mock('electron', () => {
  class MockOverlayBrowserWindow {
    destroyed = false;
    visible = false;
    parent: unknown;
    readonly webContents = {
      isDestroyed: () => this.destroyed,
      executeJavaScript: vi.fn(async () => undefined),
    };
    constructor(opts: Record<string, unknown> = {}) {
      this.parent = opts.parent ?? null;
      overlayState.createdOverlays.push(this);
    }
    setIgnoreMouseEvents = vi.fn();
    setBounds = vi.fn();
    getParentWindow = () => this.parent;
    setParentWindow = vi.fn((p: unknown) => {
      this.parent = p;
    });
    showInactive = vi.fn(() => {
      this.visible = true;
    });
    hide = vi.fn(() => {
      this.visible = false;
    });
    loadURL = vi.fn(async () => undefined);
    isVisible = () => this.visible;
    isDestroyed = () => this.destroyed;
    destroy = vi.fn(() => {
      this.destroyed = true;
      this.visible = false;
    });
  }
  return {
    shell: {},
    WebContentsView: class {},
    BrowserWindow: MockOverlayBrowserWindow,
  };
});
vi.mock('electron-context-menu', () => ({ default: () => () => undefined }));

// ==============================
// Electron 宿主替身
// ==============================

const bounds = { x: 50, y: 70, width: 300, height: 200 };
const snapshotDataUrl = 'data:image/png;base64,cHJldmlldy1mcmFtZQ==';

class PreviewContents extends EventEmitter {
  url = 'about:blank';
  title = '预览文档';
  loading = false;
  destroyed = false;
  session?: { fetch: ReturnType<typeof vi.fn> };
  windowOpen?: (details: { url: string; disposition?: string }) => WindowOpenHandlerResponse;
  readonly capturePage = vi.fn(async () => ({
    isEmpty: () => false,
    toDataURL: () => snapshotDataUrl,
  }));
  readonly getURL = () => this.url;
  readonly getTitle = () => this.title;
  readonly isLoading = () => this.loading;
  readonly isDestroyed = () => this.destroyed;
  readonly navigationHistory = {
    canGoBack: () => true,
    canGoForward: () => false,
  };
  readonly setBackgroundThrottling = vi.fn();

  async loadURL(url: string): Promise<void> {
    this.loading = true;
    this.emit('did-start-loading');
    this.url = url;
    this.emit('did-navigate');
    this.loading = false;
    this.emit('did-stop-loading');
  }

  setWindowOpenHandler(handler: NonNullable<PreviewContents['windowOpen']>): void {
    this.windowOpen = handler;
  }

  close(): void {
    this.destroyed = true;
    this.removeAllListeners();
  }
}

class PreviewView {
  readonly webContents = new PreviewContents();
  bounds?: BrowserViewportBounds;
  visible = true;
  menuDisposed = false;

  setBounds(next: BrowserViewportBounds): void {
    this.bounds = next;
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
  }
}

function createHarness(options?: {
  allowCustomWebPrefs?: boolean;
  nullWindow?: boolean;
  isSurfaceBusy?: (key: BrowserSurfaceKey) => boolean;
  isSurfaceControlled?: (key: BrowserSurfaceKey) => boolean;
  onSurfaceDisposed?: (key: BrowserSurfaceKey, reason: BrowserSurfaceDisposeReason) => void;
  onOpenLinkInTab?: (event: { sourceSurfaceKey: BrowserSurfaceKey; url: string; activate: boolean }) => void;
}) {
  overlayState.createdOverlays.length = 0;
  const attached = new Set<PreviewView>();
  const offscreenAttached = new Set<PreviewView>();
  const offscreenHosts: Array<{ destroyed: boolean; ignoreMouse: boolean }> = [];
  const created: PreviewView[] = [];
  const states: BrowserNavigationState[] = [];
  const external: string[] = [];
  const win = {
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false,
    getContentBounds: () => ({ x: 0, y: 0, width: 1280, height: 800 }),
    on: vi.fn(),
    removeListener: vi.fn(),
    contentView: {
      addChildView: (view: PreviewView) => attached.add(view),
      removeChildView: (view: PreviewView) => attached.delete(view),
    },
  } as unknown as BrowserWindow;
  const createView: BrowserSurfaceHost['createView'] = vi.fn((viewOptions) => {
    if (!options?.allowCustomWebPrefs) {
      expect(viewOptions?.webPreferences).toEqual({
        partition: 'persist:verdor-preview',
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
      });
    }
    const view = new PreviewView();
    created.push(view);
    return view as unknown as WebContentsView;
  });
  const createOffscreenHost = vi.fn((): OffscreenSurfaceHost => {
    const rec = { destroyed: false, ignoreMouse: true };
    offscreenHosts.push(rec);
    return {
      isDestroyed: () => rec.destroyed,
      destroy: () => {
        rec.destroyed = true;
      },
      setIgnoreMouseEvents: (ignore: boolean) => {
        rec.ignoreMouse = ignore;
      },
      contentView: {
        addChildView: (view: WebContentsView) => offscreenAttached.add(view as unknown as PreviewView),
        removeChildView: (view: WebContentsView) =>
          offscreenAttached.delete(view as unknown as PreviewView),
      },
    };
  });
  const manager = new BrowserSurfaceManager(
    () => (options?.nullWindow ? null : win),
    (state) => states.push(state),
    {
      createView,
      openExternal: async (url) => { external.push(url); },
      installContextMenu: (menuOptions) => {
        const view = created.find((candidate) => candidate.webContents === menuOptions?.window as unknown);
        if (!view) throw new Error('菜单应绑定至预览 WebContents');
        return () => { view.menuDisposed = true; };
      },
      createOffscreenHost,
    },
    undefined,
    options?.isSurfaceBusy || options?.isSurfaceControlled || options?.onSurfaceDisposed
      ? {
          isSurfaceBusy: options.isSurfaceBusy,
          isSurfaceControlled: options.isSurfaceControlled,
          onSurfaceDisposed: options.onSurfaceDisposed,
        }
      : undefined,
    options?.onOpenLinkInTab,
  );
  return {
    manager,
    attached,
    offscreenAttached,
    offscreenHosts,
    createOffscreenHost,
    createView,
    created,
    states,
    external,
  };
}

// ==============================
// 浏览器导航安全与原生资源生命周期
// ==============================

describe('BrowserSurfaceManager', () => {
  it('仅允许 HTTP(S) 并阻止页面弹窗及非法重定向', async () => {
    for (const url of ['file:///tmp/secret', 'javascript:alert(1)', 'data:text/html,hi', 'electron://settings']) {
      expect(() => validateAllowedBrowserUrl(url)).toThrow(/不允许使用/);
    }
    expect(validateAllowedBrowserUrl(' http://localhost:5173 ')).toBe('http://localhost:5173/');
    expect(validateAllowedBrowserUrl('https://example.test/docs')).toBe('https://example.test/docs');

    const { manager, created, states, external } = createHarness();
    await expect(manager.navigate('pane-0', 'file:///tmp/secret', bounds)).rejects.toThrow(/file:/);
    expect(created).toHaveLength(0);
    await manager.navigate('pane-0', 'https://example.test/docs', bounds);
    const contents = created[0].webContents;

    expect(contents.windowOpen?.({ url: 'file:///tmp/secret' })).toEqual({ action: 'deny' });
    expect(contents.windowOpen?.({ url: 'https://docs.example.test' })).toEqual({ action: 'deny' });
    expect(external).toEqual(['https://docs.example.test/']);

    const preventDefault = vi.fn();
    contents.emit('will-redirect', { url: 'data:text/html,hi', isMainFrame: true, preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(states.at(-1)?.lastError).toMatch(/data:/);
  });

  it('应用 8px 内缩，截取末帧并在解除遮挡时恢复到最新边界', async () => {
    expect(computeInsetBrowserBounds({ x: 10, y: 20, width: 6, height: 10 })).toEqual({
      x: 18, y: 28, width: 1, height: 1,
    });
    const { manager, created } = createHarness();
    await manager.navigate('pane-0', 'https://example.test/docs', bounds);
    const view = created[0];
    expect(view.bounds).toEqual({ x: 58, y: 78, width: 284, height: 184 });

    const freeze = manager.setOccluded('pane-0', true);
    expect(view.visible).toBe(false);
    manager.syncBounds('pane-0', { x: 80, y: 90, width: 210, height: 180 });
    expect(view.bounds).toEqual({ x: 58, y: 78, width: 284, height: 184 });
    await expect(freeze).resolves.toEqual({ snapshotDataUrl });
    await expect(manager.setOccluded('pane-0', true)).resolves.toEqual({ snapshotDataUrl });
    expect(view.webContents.capturePage).toHaveBeenCalledOnce();

    await manager.setOccluded('pane-0', false);
    expect(view.visible).toBe(true);
    expect(view.bounds).toEqual({ x: 88, y: 98, width: 194, height: 164 });

    const outdated = manager.setOccluded('pane-0', true);
    await manager.setOccluded('pane-0', false);
    await expect(outdated).resolves.toEqual({});
    expect(view.visible).toBe(true);
  });

  it('广播导航、主帧错误及最近 20 条控制台告警和错误', async () => {
    const { manager, created, states } = createHarness();
    await manager.navigate('pane-1', 'https://example.test/docs', bounds);
    expect(states.at(-1)).toMatchObject({
      paneKey: 'pane-1', url: 'https://example.test/docs', title: '预览文档',
      isLoading: false, canGoBack: true,
    });
    expect(states.some((state) => state.isLoading)).toBe(true);

    const contents = created[0].webContents;
    contents.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', contents.url, true);
    for (let lineNumber = 1; lineNumber <= 23; lineNumber += 1) {
      contents.emit('console-message', {
        level: lineNumber === 23 ? 'error' : 'warning', lineNumber,
        message: `issue at ${lineNumber}`, sourceId: 'https://example.test/runtime.js',
      });
    }
    const last = states.at(-1);
    contents.emit('console-message', { level: 'info', message: '正常输出' });
    expect(states.at(-1)).toBe(last);
    expect(last?.lastError).toBe('ERR_NAME_NOT_RESOLVED');
    expect(last?.recentConsoleErrors.map((issue) => issue.line)).toEqual([
      4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23,
    ]);
    expect(last?.recentConsoleErrors.at(-1)).toMatchObject({
      level: 'error', message: 'issue at 23', sourceId: 'https://example.test/runtime.js',
    });
  });

  it('复用两个合法槽位并完整回收单个和全部窗口资源', async () => {
    const { manager, created, attached } = createHarness();
    await manager.navigate('pane-0', 'https://example.test/first', bounds);
    await manager.navigate('pane-0', 'https://example.test/next', bounds);
    await manager.navigate('pane-1', 'http://localhost:5173', bounds);
    await expect(manager.navigate('pane-2' as 'pane-0', 'https://example.test', bounds))
      .rejects.toThrow(/槽位/);
    expect(created).toHaveLength(2);

    manager.disposeView('pane-0');
    expect([...attached]).toEqual([created[1]]);
    expect(created[0].menuDisposed).toBe(true);
    expect(created[0].webContents.isDestroyed()).toBe(true);

    manager.disposeAll();
    manager.disposeAll();
    expect(attached.size).toBe(0);
    expect(created[1].menuDisposed).toBe(true);
    expect(created[1].webContents.isDestroyed()).toBe(true);
  });

  it('支持会话命名空间表面键、挂起受控表面至离屏宿主、拦截跨会话景深光幕并在切回时无损迁回', async ({ onTestFinished }) => {
    vi.stubGlobal('process', Object.create(process, { platform: { value: 'darwin' } }));
    onTestFinished(() => { vi.unstubAllGlobals(); });
    const busyKeys = new Set<BrowserSurfaceKey>();
    const disposedLog: Array<{ key: BrowserSurfaceKey; reason: BrowserSurfaceDisposeReason }> = [];
    const { manager, attached, offscreenAttached, offscreenHosts, created } = createHarness({
      allowCustomWebPrefs: true,
      isSurfaceBusy: (key) => busyKeys.has(key),
      onSurfaceDisposed: (key, reason) => disposedLog.push({ key, reason }),
    });

    const aiKey = formatSessionBrowserSurfaceKey('sess-alpha', 'pane-0', 'ai-1');
    const manualKey = formatSessionBrowserSurfaceKey('sess-alpha', 'pane-0', 'manual-1');
    const hashedKey = formatSessionBrowserSurfaceKey('sess/with spaces:123', 'pane-1', 'tab-x');
    expect(aiKey).toBe('s:sess-alpha::pane-0::ai-1');
    expect(hashedKey).toBe(`s:${toSafeBrowserSessionKey('sess/with spaces:123')}::pane-1::tab-x`);

    manager.setActiveSession('sess-alpha');
    const aiWc = manager.ensureIsolatedSurface(aiKey, 'sess-alpha', bounds);
    busyKeys.add(aiKey);
    await manager.navigate(manualKey, 'https://example.test/manual', bounds);
    await manager.navigate(hashedKey, 'https://example.test/hashed', bounds);
    expect(created).toHaveLength(3);

    // 前台活跃会话允许点亮景深光幕。
    manager.setSurfaceDofMode(aiKey, 'agent_controlled');
    await Promise.resolve();
    expect(manager.isSurfaceVisualPacingEnabled(aiKey)).toBe(true);
    expect(overlayState.createdOverlays.some((o) => !o.destroyed)).toBe(true);

    // 切离会话 A：受控表面迁入离屏宿主保活且不销毁，空闲手动表面仅在主窗内隐藏，景深光幕立即撤除。
    manager.suspendSessionSurfaces('sess-alpha');
    const aiView = created[0];
    const manualView = created[1];
    expect(aiView.webContents.isDestroyed()).toBe(false);
    expect(manualView.webContents.isDestroyed()).toBe(false);
    expect(manager.isSurfaceOccluded(aiKey)).toBe(true);
    expect(manager.isSurfaceInOffscreenHost(aiKey)).toBe(true);
    expect(attached.has(aiView)).toBe(false);
    expect(offscreenAttached.has(aiView)).toBe(true);
    expect(aiView.visible).toBe(true);
    expect(aiView.webContents.setBackgroundThrottling).toHaveBeenCalledWith(false);
    expect(manager.isSurfaceInOffscreenHost(manualKey)).toBe(false);
    expect(attached.has(manualView)).toBe(true);
    expect(manualView.visible).toBe(false);
    expect(manager.isSurfaceVisualPacingEnabled(aiKey)).toBe(false);
    expect(overlayState.createdOverlays.every((o) => o.destroyed)).toBe(true);

    // 切到会话 B 后，任何对会话 A 触发景深光幕或解除遮挡的企图均被彻底拦截。
    manager.setActiveSession('sess-beta');
    const overlayCountBefore = overlayState.createdOverlays.length;
    manager.setSurfaceDofMode(aiKey, 'agent_controlled');
    await manager.setOccluded(aiKey, false);
    expect(overlayState.createdOverlays.length).toBe(overlayCountBefore);
    expect(manager.isSurfaceVisualPacingEnabled(aiKey)).toBe(false);
    expect(manager.isSurfaceInOffscreenHost(aiKey)).toBe(true);
    expect(attached.has(aiView)).toBe(false);

    // 切回会话 A 并同步边界 + 解除遮挡：视图原位无损迁回主窗口并清理闲置离屏宿主。
    manager.setActiveSession('sess-alpha');
    manager.setSurfaceDofMode(aiKey, 'agent_controlled');
    manager.syncBounds(aiKey, { x: 120, y: 80, width: 640, height: 480, insetPx: 0 });
    await manager.setOccluded(aiKey, false);
    expect(manager.isSurfaceInOffscreenHost(aiKey)).toBe(false);
    expect(attached.has(aiView)).toBe(true);
    expect(offscreenAttached.size).toBe(0);
    expect(offscreenHosts[0]?.destroyed).toBe(true);
    expect(aiView.bounds).toEqual({ x: 120, y: 80, width: 640, height: 480 });
    expect(manager.getWebContents(aiKey)).toBe(aiWc);
    expect(manager.isSurfaceVisualPacingEnabled(aiKey)).toBe(true);

    // 删除会话批量回收归属该会话的全部表面，不影响他会话。
    manager.disposeSessionSurfaces('sess-alpha');
    expect(manager.hasSurface(aiKey)).toBe(false);
    expect(manager.hasSurface(manualKey)).toBe(false);
    expect(manager.hasSurface(hashedKey)).toBe(true);
    expect(disposedLog).toHaveLength(2);
    expect(disposedLog).toEqual(
      expect.arrayContaining([
        { key: aiKey, reason: 'session_disposed' },
        { key: manualKey, reason: 'session_disposed' },
      ]),
    );
    manager.disposeAll();
  });

  it('hiddenOffscreen 模式直接挂入离屏宿主且无需主窗口，分级 LRU 优先淘汰他会话空闲表面并保护全部受控表面', async () => {
    const offscreenOnly = createHarness({ allowCustomWebPrefs: true, nullWindow: true });
    const bgKey = formatSessionBrowserSurfaceKey('sess-bg', 'pane-0', 'ai-bg');
    offscreenOnly.manager.ensureIsolatedSurface(
      bgKey,
      'sess-bg',
      { x: 0, y: 0, width: 390, height: 844, insetPx: 0 },
      { hiddenOffscreen: true },
    );
    expect(offscreenOnly.attached.size).toBe(0);
    expect(offscreenOnly.offscreenAttached.size).toBe(1);
    expect(offscreenOnly.created[0]?.bounds).toEqual({ x: 0, y: 0, width: 390, height: 844 });
    expect(offscreenOnly.manager.isSurfaceOccluded(bgKey)).toBe(true);
    offscreenOnly.manager.disposeAll();
    expect(offscreenOnly.offscreenHosts[0]?.destroyed).toBe(true);

    // 分级 LRU：优先淘汰非当前活跃会话的空闲手动表面，16 槽全忙时抛出 SURFACE_CAPACITY_EXCEEDED。
    const busyKeys = new Set<BrowserSurfaceKey>();
    const lruEvents: Array<{ key: BrowserSurfaceKey; reason: BrowserSurfaceDisposeReason }> = [];
    const { manager } = createHarness({
      allowCustomWebPrefs: true,
      isSurfaceBusy: (key) => busyKeys.has(key),
      onSurfaceDisposed: (key, reason) => lruEvents.push({ key, reason }),
    });
    manager.setActiveSession('sess-active');

    // 先在当前会话创建 1 个已遮挡空闲手动表面（时间更早）+ 14 个受控繁忙表面。
    const activeIdleKey = formatSessionBrowserSurfaceKey('sess-active', 'pane-0', 'manual-old');
    await manager.navigate(activeIdleKey, 'https://example.test/active-old', bounds);
    await manager.setOccluded(activeIdleKey, true);
    for (let i = 1; i <= 14; i += 1) {
      const key = formatSessionBrowserSurfaceKey('sess-active', 'pane-0', `busy-${i}`);
      manager.ensureIsolatedSurface(key, 'sess-active', bounds);
      busyKeys.add(key);
    }
    // 再在后台会话创建 1 个较新的空闲手动表面（第 16 槽）。
    const otherIdleKey = formatSessionBrowserSurfaceKey('sess-other', 'pane-0', 'manual-newer');
    await manager.navigate(otherIdleKey, 'https://example.test/other', bounds);

    // 插入第 17 个表面：必须优先驱逐他会话空闲手动表面（而非本会话更早的遮挡表面）。
    const seventeenthBusy = formatSessionBrowserSurfaceKey('sess-active', 'pane-1', 'busy-15');
    manager.ensureIsolatedSurface(seventeenthBusy, 'sess-active', bounds);
    busyKeys.add(seventeenthBusy);
    expect(manager.hasSurface(otherIdleKey)).toBe(false);
    expect(manager.hasSurface(activeIdleKey)).toBe(true);
    expect(lruEvents).toEqual([{ key: otherIdleKey, reason: 'lru' }]);

    // 插入第 18 个表面：此时仅剩本会话遮挡空闲手动表面可驱逐。
    const eighteenthBusy = formatSessionBrowserSurfaceKey('sess-active', 'pane-1', 'busy-16');
    manager.ensureIsolatedSurface(eighteenthBusy, 'sess-active', bounds);
    busyKeys.add(eighteenthBusy);
    expect(manager.hasSurface(activeIdleKey)).toBe(false);
    expect(lruEvents.at(-1)).toEqual({ key: activeIdleKey, reason: 'lru' });

    // 16 槽全忙：拒绝驱逐任何受控表面并抛出 SURFACE_CAPACITY_EXCEEDED。
    const overflowKey = formatSessionBrowserSurfaceKey('sess-other', 'pane-0', 'ai-overflow');
    expect(() => manager.ensureIsolatedSurface(overflowKey, 'sess-other', bounds)).toThrow(
      /SURFACE_CAPACITY_EXCEEDED/,
    );
    expect(manager.hasSurface(seventeenthBusy)).toBe(true);
    expect(manager.hasSurface(eighteenthBusy)).toBe(true);
    manager.disposeAll();
  });

  it('BUG 0156 · 两阶段双缓冲冻结在落屏回执前保持原生视图可见、优先 JPEG 二进制、支持 180ms 超时兜底与单跳原子恢复', async () => {
    const { manager, created } = createHarness();
    await manager.navigate('pane-0', 'https://example.test/live', bounds);
    const view = created[0];

    const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02]);
    let resolveCapture!: (img: unknown) => void;
    view.webContents.capturePage.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCapture = resolve;
        }) as unknown as ReturnType<PreviewContents['capturePage']>,
    );

    // 1. deferHide: true 发起截帧时绝不提前 setVisible(false)
    const freezePromise = manager.setOccluded('pane-0', true, { deferHide: true });
    expect(view.visible).toBe(true);

    resolveCapture({
      isEmpty: () => false,
      toJPEG: vi.fn((quality: number) => {
        expect(quality).toBe(90);
        return jpegBytes;
      }),
      toDataURL: () => snapshotDataUrl,
    });
    const freezeResult = await freezePromise;
    expect(freezeResult.snapshotMimeType).toBe('image/jpeg');
    expect(freezeResult.snapshotBytes).toBeInstanceOf(Uint8Array);
    expect(Array.from(freezeResult.snapshotBytes ?? [])).toEqual(Array.from(jpegBytes));
    expect(typeof freezeResult.freezeToken).toBe('number');
    // 在渲染层回执落屏前原生视图仍保持可见（0 空白闪帧）
    expect(view.visible).toBe(true);

    // 过期/错误令牌不得误隐藏
    manager.commitOccludedHidden('pane-0', (freezeResult.freezeToken ?? 0) + 999);
    expect(view.visible).toBe(true);

    // 正确令牌回执后才正式隐藏原生视图
    manager.commitOccludedHidden('pane-0', freezeResult.freezeToken!);
    expect(view.visible).toBe(false);

    // 2. 单跳原子 revealSurface 同时同步新边界并恢复可见
    await manager.revealSurface('pane-0', { x: 120, y: 90, width: 420, height: 300, insetPx: 0 });
    expect(view.visible).toBe(true);
    expect(view.bounds).toEqual({ x: 120, y: 90, width: 420, height: 300 });

    // 3. 若渲染层异常未回执，180ms 兜底定时器自动隐藏原生视图防止永久盖住模态层
    vi.useFakeTimers();
    try {
      const fallbackFreeze = manager.setOccluded('pane-0', true, { deferHide: true });
      await fallbackFreeze;
      expect(view.visible).toBe(true);
      vi.advanceTimersByTime(179);
      expect(view.visible).toBe(true);
      vi.advanceTimersByTime(1);
      expect(view.visible).toBe(false);
    } finally {
      vi.useRealTimers();
    }

    manager.disposeAll();
  });

  it('BUG 0163: setActiveSession(null) 或切会话自动挂起非前台会话视图（手动隐藏、受控活跃迁入离屏宿主）', async () => {
    const busyKeys = new Set<BrowserSurfaceKey>();
    const { manager, offscreenAttached, created } = createHarness({
      allowCustomWebPrefs: true,
      isSurfaceBusy: (key) => busyKeys.has(key),
    });
    const bounds = { x: 100, y: 60, width: 640, height: 480, insetPx: 0 };
    const manualKey = formatSessionBrowserSurfaceKey('sess-s1', 'pane-0', 'm1');
    const aiKey = formatSessionBrowserSurfaceKey('sess-s1', 'pane-0', 'a1');

    manager.setActiveSession('sess-s1');
    await manager.navigate(manualKey, 'https://example.test/manual', bounds);
    manager.ensureIsolatedSurface(aiKey, 'sess-s1', bounds);
    busyKeys.add(aiKey);

    const manualView = created[0];
    const aiView = created[1];
    expect(manualView.visible).toBe(true);
    expect(aiView.visible).toBe(true);

    // 切离至欢迎态（null）：手动视图隐藏且未销毁，受控活跃视图迁入离屏宿主保活且不中断自动化。
    manager.setActiveSession(null);
    expect(manualView.webContents.isDestroyed()).toBe(false);
    expect(aiView.webContents.isDestroyed()).toBe(false);
    expect(manualView.visible).toBe(false);
    expect(manager.isSurfaceOccluded(manualKey)).toBe(true);
    expect(manager.isSurfaceInOffscreenHost(aiKey)).toBe(true);
    expect(offscreenAttached.has(aiView)).toBe(true);
    expect(aiView.visible).toBe(true);

    manager.disposeAll();
  });

  it('抓取页面 Favicon 转为安全 Data URL、复用 LRU 缓存、拒绝含脚本 SVG 并在跨源导航时清空', async () => {
    const { manager, created, states } = createHarness({ allowCustomWebPrefs: true });
    const surfaceKey = formatSessionBrowserSurfaceKey('sess-fav', 'pane-0', 'tab-1');
    manager.setActiveSession('sess-fav');
    await manager.navigate(surfaceKey, 'https://docs.example.test/start', bounds);

    const wc = created[0].webContents;
    const svgBytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg>');
    const evilSvgBytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const sessionFetch = vi.fn(async (url: string) => {
      if (url.includes('evil.svg')) {
        return new Response(evilSvgBytes, {
          status: 200,
          headers: { 'content-type': 'image/svg+xml' },
        });
      }
      return new Response(svgBytes, {
        status: 200,
        headers: { 'content-type': 'image/svg+xml' },
      });
    });
    wc.session = { fetch: sessionFetch };

    // 1. 抓取合法 SVG 图标并随导航快照广播
    wc.emit('page-favicon-updated', {}, ['https://docs.example.test/favicon.ico', 'https://docs.example.test/icon.svg']);
    await vi.waitFor(() => {
      expect(states.at(-1)?.faviconUrl).toMatch(/^data:image\/svg\+xml;base64,/);
    });
    const firstFavicon = states.at(-1)?.faviconUrl;
    expect(sessionFetch).toHaveBeenCalledTimes(1);
    expect(sessionFetch).toHaveBeenCalledWith(
      'https://docs.example.test/icon.svg',
      expect.objectContaining({ method: 'GET' }),
    );

    // 2. 同源站内导航保留已有 Favicon
    wc.url = 'https://docs.example.test/guide';
    wc.emit('did-navigate', {}, 'https://docs.example.test/guide');
    expect(states.at(-1)?.faviconUrl).toBe(firstFavicon);

    // 3. 跨源导航自动清空旧站 Favicon
    wc.url = 'https://other.example.test/';
    wc.emit('did-navigate', {}, 'https://other.example.test/');
    expect(states.at(-1)?.faviconUrl).toBeUndefined();

    // 4. 含 <script> 的 SVG 必须被拦截拒绝
    wc.emit('page-favicon-updated', {}, ['https://other.example.test/evil.svg']);
    await vi.waitFor(() => expect(sessionFetch).toHaveBeenCalledTimes(2));
    expect(states.at(-1)?.faviconUrl).toBeUndefined();

    // 5. 第二个标签页访问相同图标地址直接命中 LRU 缓存，不重复 fetch
    const surfaceKey2 = formatSessionBrowserSurfaceKey('sess-fav', 'pane-0', 'tab-2');
    manager.ensureUserSurface(surfaceKey2, 'sess-fav', bounds);
    const wc2 = created[1].webContents;
    wc2.url = 'https://docs.example.test/api';
    wc2.session = { fetch: sessionFetch };
    wc2.emit('page-favicon-updated', {}, ['https://docs.example.test/icon.svg']);
    await vi.waitFor(() => {
      expect(states.at(-1)?.paneKey).toBe(surfaceKey2);
      expect(states.at(-1)?.faviconUrl).toBe(firstFavicon);
    });
    expect(sessionFetch).toHaveBeenCalledTimes(2);

    // 6. listSurfaces 实时返回两个存活表面元数据
    const listed = manager.listSurfaces();
    expect(listed).toHaveLength(2);
    expect(listed.find((item) => item.paneKey === surfaceKey2)?.faviconUrl).toBe(firstFavicon);

    manager.disposeAll();
  });

  it('鼠标中键或新标签打开链接时优先在内置浏览器新建 Tab 而非唤起外部浏览器，受控态仍拒绝逃逸', async () => {
    let controlled = false;
    const openedInTab: Array<{ sourceSurfaceKey: BrowserSurfaceKey; url: string; activate: boolean }> = [];
    const { manager, created, external } = createHarness({
      allowCustomWebPrefs: true,
      isSurfaceControlled: () => controlled,
      onOpenLinkInTab: (ev) => openedInTab.push(ev),
    });
    const surfaceKey = formatSessionBrowserSurfaceKey('sess-mid', 'pane-0', 'tab-1');
    manager.setActiveSession('sess-mid');
    await manager.navigate(surfaceKey, 'https://github.com/verdor/app', bounds);
    const wc = created[0].webContents;

    // 1. 鼠标中键（background-tab）在内置浏览器后台新建 Tab，绝不调用 openExternal
    expect(
      wc.windowOpen?.({ url: 'https://github.com/verdor/app/issues/1', disposition: 'background-tab' }),
    ).toEqual({ action: 'deny' });
    expect(openedInTab).toEqual([
      {
        sourceSurfaceKey: surfaceKey,
        url: 'https://github.com/verdor/app/issues/1',
        activate: false,
      },
    ]);
    expect(external).toEqual([]);

    // 2. 前台新标签（foreground-tab）激活新建 Tab
    expect(
      wc.windowOpen?.({ url: 'https://github.com/verdor/app/pulls', disposition: 'foreground-tab' }),
    ).toEqual({ action: 'deny' });
    expect(openedInTab.at(-1)).toEqual({
      sourceSurfaceKey: surfaceKey,
      url: 'https://github.com/verdor/app/pulls',
      activate: true,
    });
    expect(external).toEqual([]);

    // 3. 智能体受控态禁止页面静默建新 Tab
    controlled = true;
    expect(
      wc.windowOpen?.({ url: 'https://evil.example.test', disposition: 'background-tab' }),
    ).toEqual({ action: 'deny' });
    expect(openedInTab).toHaveLength(2);
    expect(external).toEqual([]);

    manager.disposeAll();
  });
});

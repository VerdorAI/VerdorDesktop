import { EventEmitter } from 'node:events';
import type { BrowserWindow, WebContentsView, WindowOpenHandlerResponse } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import {
  BrowserSurfaceManager,
  type BrowserSurfaceDisposeReason,
  type BrowserSurfaceHost,
} from '../../../src/main/browser';
import { registerBrowserIpc } from '../../../src/main/ipc/browser.ipc';
import { IPC_INVOKE } from '../../../src/shared/contracts/channels';
import {
  formatSessionBrowserSurfaceKey,
  formatWelcomeBrowserSessionId,
  type BrowserNavigationState,
  type BrowserOpenLinkInTabEvent,
  type BrowserSurfaceDisposedEvent,
  type BrowserSurfaceKey,
  type BrowserViewportBounds,
} from '../../../src/shared/types/browser';

const ipcRegistry = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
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
    }
    setIgnoreMouseEvents = vi.fn();
    setBounds = vi.fn();
    getParentWindow = () => this.parent;
    setParentWindow = vi.fn((p: unknown) => { this.parent = p; });
    showInactive = vi.fn(() => { this.visible = true; });
    hide = vi.fn(() => { this.visible = false; });
    loadURL = vi.fn(async () => undefined);
    isVisible = () => this.visible;
    isDestroyed = () => this.destroyed;
    destroy = vi.fn(() => { this.destroyed = true; this.visible = false; });
  }
  return {
    shell: {},
    ipcMain: {
      handle: (ch: string, fn: (event: unknown, ...args: unknown[]) => unknown) => {
        ipcRegistry.handlers.set(ch, fn);
      },
    },
    WebContentsView: class {},
    BrowserWindow: MockOverlayBrowserWindow,
  };
});
vi.mock('electron-context-menu', () => ({ default: () => () => undefined }));

const BOUNDS: BrowserViewportBounds = { x: 40, y: 60, width: 640, height: 480 };

interface CapturedContextMenuOptions {
  readonly window?: unknown;
  readonly shouldShowMenu?: () => boolean;
  readonly menu?: (
    actions: Record<string, () => { label: string }>,
    params: { linkURL: string; x: number; y: number },
  ) => Array<{ click?: () => void }>;
}

class MockWebContents extends EventEmitter {
  url = 'about:blank';
  title = '初始页';
  loading = false;
  destroyed = false;
  loadUrlCalls = 0;
  session?: { fetch: ReturnType<typeof vi.fn> };
  windowOpen?: (details: { url: string; disposition?: string }) => WindowOpenHandlerResponse;
  readonly openDevTools = vi.fn();
  readonly inspectElement = vi.fn();
  readonly setBackgroundThrottling = vi.fn();
  readonly capturePage = vi.fn(async () => ({
    isEmpty: () => false,
    toDataURL: () => 'data:image/png;base64,Zm9v',
  }));
  readonly getURL = () => this.url;
  readonly getTitle = () => this.title;
  readonly isLoading = () => this.loading;
  readonly isDestroyed = () => this.destroyed;
  readonly navigationHistory = { canGoBack: () => false, canGoForward: () => false };

  async loadURL(url: string): Promise<void> {
    this.loadUrlCalls += 1;
    this.loading = true;
    this.emit('did-start-loading');
    this.url = url;
    this.emit('did-navigate', {}, url);
    this.loading = false;
    this.emit('did-stop-loading');
  }
  setWindowOpenHandler(handler: NonNullable<MockWebContents['windowOpen']>): void {
    this.windowOpen = handler;
  }
  close(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit('destroyed');
    this.removeAllListeners();
  }
}

class MockView {
  readonly webContents = new MockWebContents();
  bounds?: BrowserViewportBounds;
  visible = true;
  menuDisposed = false;
  setBounds(next: BrowserViewportBounds): void { this.bounds = next; }
  setVisible(visible: boolean): void { this.visible = visible; }
}

function createRebindHarness(options?: { controlledKeys?: Set<BrowserSurfaceKey> }) {
  const attached = new Set<MockView>();
  const created: MockView[] = [];
  const states: BrowserNavigationState[] = [];
  const openLinks: BrowserOpenLinkInTabEvent[] = [];
  const disposedEvents: BrowserSurfaceDisposedEvent[] = [];
  const hookDisposed: Array<{ key: BrowserSurfaceKey; reason: BrowserSurfaceDisposeReason }> = [];
  const controlledWindowOpens: Array<{ key: BrowserSurfaceKey; url: string }> = [];
  const menuOptionsByContents = new Map<MockWebContents, CapturedContextMenuOptions>();

  const win = {
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false,
    getContentBounds: () => ({ x: 0, y: 0, width: 1280, height: 800 }),
    on: vi.fn(),
    removeListener: vi.fn(),
    contentView: {
      addChildView: (view: MockView) => attached.add(view),
      removeChildView: (view: MockView) => attached.delete(view),
    },
  } as unknown as BrowserWindow;

  const host: BrowserSurfaceHost = {
    createView: vi.fn(() => {
      const view = new MockView();
      created.push(view);
      return view as unknown as WebContentsView;
    }),
    openExternal: vi.fn(async () => undefined),
    installContextMenu: (opts) => {
      const cast = opts as unknown as CapturedContextMenuOptions;
      const view = created.find((v) => v.webContents === cast.window);
      if (view) menuOptionsByContents.set(view.webContents, cast);
      return () => { if (view) view.menuDisposed = true; };
    },
  };

  const manager = new BrowserSurfaceManager(
    () => win,
    (state) => states.push(state),
    host,
    undefined,
    {
      isSurfaceControlled: (key) => Boolean(options?.controlledKeys?.has(key)),
      onControlledWindowOpen: (key, url) => controlledWindowOpens.push({ key, url }),
      onSurfaceDisposed: (key, reason) => hookDisposed.push({ key, reason }),
    },
    (event) => openLinks.push(event),
    (event) => disposedEvents.push(event),
  );

  return {
    manager,
    attached,
    created,
    states,
    openLinks,
    disposedEvents,
    hookDisposed,
    controlledWindowOpens,
    menuOptionsByContents,
  };
}

describe('BrowserSurfaceManager.rebindSessionSurfaces 全闭包动态解耦', () => {
  it('原地重绑欢迎桶至新会话零重载，所有事件/Favicon/菜单/新标签/销毁闭包均使用新 surface.key', async () => {
    const controlledKeys = new Set<BrowserSurfaceKey>();
    const h = createRebindHarness({ controlledKeys });
    const welcomeBucket = formatWelcomeBrowserSessionId('node-local');
    const oldKey = formatSessionBrowserSurfaceKey(welcomeBucket, 'pane-0', 'tab-1');
    const newSessionId = 'sess-handoff-01';
    const newKey = formatSessionBrowserSurfaceKey(newSessionId, 'pane-0', 'tab-1');

    h.manager.setActiveSession(welcomeBucket);
    await h.manager.navigate(oldKey, 'https://example.test/welcome', BOUNDS);
    const contents = h.created[0].webContents;
    expect(contents.loadUrlCalls).toBe(1);

    let resolveFaviconFetch!: (res: unknown) => void;
    contents.session = {
      fetch: vi.fn(() => new Promise((resolve) => { resolveFaviconFetch = resolve; })),
    };
    contents.emit('page-favicon-updated', {}, ['https://example.test/icon.svg']);

    expect(h.manager.rebindSessionSurfaces(welcomeBucket, newSessionId)).toEqual({ reboundCount: 1 });
    expect(contents.loadUrlCalls).toBe(1);
    expect(contents.isDestroyed()).toBe(false);
    expect(h.manager.hasSurface(oldKey)).toBe(false);
    expect(h.manager.hasSurface(newKey)).toBe(true);
    expect(h.manager.getActiveSessionId()).toBe(newSessionId);

    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    resolveFaviconFetch({
      ok: true,
      headers: { get: () => 'image/svg+xml' },
      arrayBuffer: async () => svg.buffer.slice(svg.byteOffset, svg.byteOffset + svg.byteLength),
    });
    await vi.waitFor(() => {
      expect(h.states.some((s) => s.paneKey === newKey && Boolean(s.faviconUrl))).toBe(true);
    });

    contents.url = 'https://example.test/after';
    contents.title = '接力后页面';
    contents.emit('did-navigate', {}, 'https://example.test/after');
    contents.emit('page-title-updated');
    contents.emit('console-message', { level: 'error', message: 'boom', sourceId: 'app.js', lineNumber: 7 });
    expect(h.states.at(-1)).toMatchObject({ paneKey: newKey, url: 'https://example.test/after', title: '接力后页面' });

    contents.windowOpen?.({ url: 'https://example.test/sub', disposition: 'background-tab' });
    expect(h.openLinks.at(-1)).toEqual({ sourceSurfaceKey: newKey, url: 'https://example.test/sub', activate: false });

    const menuOpts = h.menuOptionsByContents.get(contents)!;
    expect(menuOpts.shouldShowMenu?.()).toBe(true);
    controlledKeys.add(newKey);
    expect(menuOpts.shouldShowMenu?.()).toBe(false);
    const preventDefault = vi.fn();
    contents.emit('context-menu', { preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();

    contents.windowOpen?.({ url: 'https://example.test/ctrl', disposition: 'foreground-tab' });
    expect(h.controlledWindowOpens.at(-1)).toEqual({ key: newKey, url: 'https://example.test/ctrl' });

    const mk = (label: string) => () => ({ label });
    const items = menuOpts.menu?.(
      { cut: mk('cut'), copy: mk('copy'), paste: mk('paste'), selectAll: mk('all'), copyLink: mk('link'), inspect: mk('inspect') },
      { linkURL: '', x: 10, y: 20 },
    ) ?? [];
    items.at(-1)?.click?.();
    expect(contents.openDevTools).toHaveBeenCalledOnce();
    expect(contents.inspectElement).toHaveBeenCalledWith(10, 20);

    await h.manager.setOccluded(newKey, true);
    expect(h.manager.isSurfaceOccluded(newKey)).toBe(true);
    await h.manager.setOccluded(newKey, false);
    expect(h.manager.isSurfaceOccluded(newKey)).toBe(false);

    contents.close();
    expect(h.manager.hasSurface(newKey)).toBe(false);
    expect(h.disposedEvents.at(-1)?.paneKey).toBe(newKey);
    expect(h.hookDisposed.at(-1)?.key).toBe(newKey);
  });

  it('安全销毁冲突目标表面、跳过已销毁 webContents、清理待冻结定时器并过滤非法参数', async () => {
    const h = createRebindHarness();
    const welcomeBucket = formatWelcomeBrowserSessionId('node-local');
    const targetSession = 'sess-target';
    const oldLiveKey = formatSessionBrowserSurfaceKey(welcomeBucket, 'pane-0', 'tab-1');
    const oldDeadKey = formatSessionBrowserSurfaceKey(welcomeBucket, 'pane-0', 'tab-dead');
    const conflictNewKey = formatSessionBrowserSurfaceKey(targetSession, 'pane-0', 'tab-1');

    h.manager.setActiveSession(welcomeBucket);
    await h.manager.navigate(oldLiveKey, 'https://example.test/from-welcome', BOUNDS);
    await h.manager.navigate(oldDeadKey, 'https://example.test/dead', BOUNDS);
    await h.manager.navigate(conflictNewKey, 'https://example.test/conflict', BOUNDS);

    const [liveView, deadView, conflictView] = h.created;
    const freezePromise = h.manager.setOccluded(oldLiveKey, true, { deferHide: true });
    deadView.webContents.destroyed = true;

    const result = h.manager.rebindSessionSurfaces(welcomeBucket, targetSession);
    await freezePromise;

    expect(result).toEqual({ reboundCount: 1 });
    expect(conflictView.webContents.isDestroyed()).toBe(true);
    expect(h.attached.has(conflictView)).toBe(false);
    expect(h.manager.hasSurface(oldDeadKey)).toBe(false);
    expect(h.manager.getWebContents(conflictNewKey)).toBe(liveView.webContents);
    expect(h.manager.isSurfaceOccluded(conflictNewKey)).toBe(true);
    expect(liveView.visible).toBe(false);

    expect(h.manager.rebindSessionSurfaces('', targetSession)).toEqual({ reboundCount: 0 });
    expect(h.manager.rebindSessionSurfaces(targetSession, '')).toEqual({ reboundCount: 0 });
    expect(h.manager.rebindSessionSurfaces(targetSession, targetSession)).toEqual({ reboundCount: 0 });
  });
});

describe('registerBrowserIpc 欢迎桶隔离与重绑通道', () => {
  it('欢迎桶透传给 manager.setActiveSession，同时严格隔离 automation 与 connections', async () => {
    ipcRegistry.handlers.clear();
    const mainFrame = {};
    const sender = { mainFrame };
    const windows = {
      getMainWindow: () => ({ webContents: sender }),
      getOverlayPortalManager: () => ({ syncBounds: vi.fn(), hide: vi.fn() }),
      getBrowserPillPortalManager: () => ({ syncBounds: vi.fn(), hide: vi.fn() }),
    };
    const manager = {
      setActiveSession: vi.fn(),
      rebindSessionSurfaces: vi.fn(() => ({ reboundCount: 2 })),
      disposeSessionSurfaces: vi.fn(),
    };
    const automation = {
      setActiveSession: vi.fn(),
      syncSessionTabs: vi.fn(),
      revokeSession: vi.fn(),
    };
    const connections = { reportActiveBrowserSession: vi.fn() };

    const channels = registerBrowserIpc(
      manager as never,
      windows as never,
      automation as never,
      connections as never,
    );
    expect(channels).toContain(IPC_INVOKE.browserRebindSessionSurfaces);

    const fakeEvent = { sender, senderFrame: mainFrame };
    const welcomeId = formatWelcomeBrowserSessionId('node-1');

    await ipcRegistry.handlers.get(IPC_INVOKE.browserSetActiveSession)?.(fakeEvent, welcomeId);
    expect(manager.setActiveSession).toHaveBeenLastCalledWith(welcomeId);
    expect(automation.setActiveSession).toHaveBeenLastCalledWith(null);
    expect(connections.reportActiveBrowserSession).toHaveBeenLastCalledWith('');

    await ipcRegistry.handlers.get(IPC_INVOKE.browserReportActiveSession)?.(fakeEvent, welcomeId);
    expect(manager.setActiveSession).toHaveBeenLastCalledWith(welcomeId);
    expect(automation.setActiveSession).toHaveBeenLastCalledWith(null);
    expect(connections.reportActiveBrowserSession).toHaveBeenLastCalledWith('');

    await ipcRegistry.handlers.get(IPC_INVOKE.browserSetActiveSession)?.(fakeEvent, 'sess-real');
    expect(manager.setActiveSession).toHaveBeenLastCalledWith('sess-real');
    expect(automation.setActiveSession).toHaveBeenLastCalledWith('sess-real');
    expect(connections.reportActiveBrowserSession).toHaveBeenLastCalledWith('sess-real');

    await ipcRegistry.handlers.get(IPC_INVOKE.browserSyncSessionTabs)?.(fakeEvent, welcomeId, []);
    expect(automation.syncSessionTabs).not.toHaveBeenCalled();
    await ipcRegistry.handlers.get(IPC_INVOKE.browserSyncSessionTabs)?.(fakeEvent, 'sess-real', []);
    expect(automation.syncSessionTabs).toHaveBeenCalledWith('sess-real', []);

    expect(
      await ipcRegistry.handlers.get(IPC_INVOKE.browserRebindSessionSurfaces)?.(fakeEvent, welcomeId, 'sess-real'),
    ).toEqual({ reboundCount: 2 });
    expect(manager.rebindSessionSurfaces).toHaveBeenCalledWith(welcomeId, 'sess-real');
    expect(
      await ipcRegistry.handlers.get(IPC_INVOKE.browserRebindSessionSurfaces)?.(fakeEvent, 123, 'sess-real'),
    ).toEqual({ reboundCount: 0 });
  });
});

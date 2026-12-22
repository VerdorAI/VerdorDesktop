import { EventEmitter } from 'node:events';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrowserAutomationController } from '../../../src/main/browser/automation-controller';
import { BrowserSurfaceManager } from '../../../src/main/browser/browser-surface-manager';
import { runElementAnnotationPicker } from '../../../src/main/browser/annotation-injector';
import { captureWithoutEmbeddedDof } from '../../../src/main/browser/dof-overlay-injector';
import { compileAXTreeNodes } from '../../../src/main/browser/ax-snapshot';

vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  BaseWindow: class {
    contentView = { addChildView: vi.fn(), removeChildView: vi.fn() };
    isDestroyed = () => false;
    destroy = vi.fn();
  },
  session: { fromPartition: vi.fn() },
  shell: {},
}));
vi.mock('electron-context-menu', () => ({ default: vi.fn() }));
afterEach(() => { vi.unstubAllGlobals(); });

interface FakeElement {
  id?: string;
  tagName: string;
  attributes: Record<string, string>;
  style: Record<string, string> & { setProperty: ReturnType<typeof vi.fn> };
  textContent: string;
  isConnected: boolean;
  inert: boolean;
  nodeType: number;
  classList: { add: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn>; has: (name: string) => boolean };
  children: FakeElement[];
  appendChild: ReturnType<typeof vi.fn>;
  setAttribute: ReturnType<typeof vi.fn>;
  attachShadow: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
  closest: (selector: string) => unknown;
  getAnimations: () => Array<{ cancel: () => void }>;
  animate: ReturnType<typeof vi.fn>;
  getContext: ReturnType<typeof vi.fn>;
}

// 执行真实注入脚本并封禁 innerHTML，严格复现 Chromium Trusted Types 策略。
function setup() {
  vi.stubGlobal('process', Object.create(process, { platform: { value: 'linux' } }));
  const events = new EventEmitter();
  const windowObj: Record<string, unknown> = {
    innerWidth: 800, innerHeight: 600, devicePixelRatio: 1,
    addEventListener: events.on.bind(events), removeEventListener: events.off.bind(events),
  };
  const nodesById = new Map<string, FakeElement>();
  const shadowChildren: FakeElement[] = [];
  const shadow = {
    adoptedStyleSheets: [] as unknown[],
    getElementById: (id: string) => nodesById.get(id) ?? null,
    appendChild: vi.fn((child: FakeElement) => { shadowChildren.push(child); return child; }),
    getAnimations: () => [],
  };
  Object.defineProperty(shadow, 'innerHTML', {
    get: () => '',
    set: () => { throw new TypeError("This document requires 'TrustedHTML' assignment."); },
  });

  let mountedHost: FakeElement | null = null;
  const makeNode = (tagName = 'div'): FakeElement => {
    const classes = new Set<string>();
    const styleProps: Record<string, string> = {};
    const style = Object.assign(styleProps, { setProperty: vi.fn((k: string, v: string) => { styleProps[k] = v; }) });
    const el: FakeElement = {
      tagName, attributes: {}, style, textContent: '', isConnected: false, inert: false, nodeType: 1,
      classList: { add: vi.fn((c: string) => classes.add(c)), remove: vi.fn((c: string) => classes.delete(c)), has: (c: string) => classes.has(c) },
      children: [],
      appendChild: vi.fn((child: FakeElement) => { el.children.push(child); return child; }),
      setAttribute: vi.fn((name: string, value: string) => {
        el.attributes[name] = value;
        if (name === 'id') { el.id = value; nodesById.set(value, el); }
      }),
      attachShadow: vi.fn(() => shadow),
      remove: vi.fn(() => { el.isConnected = false; }),
      closest: (s: string) => (el.attributes['data-verdor-internal-overlay'] && s.includes('data-verdor-internal-overlay') ? el : null),
      getAnimations: () => [],
      animate: vi.fn(() => ({ cancel: vi.fn() })),
      getContext: vi.fn(() => null),
    };
    return el;
  };

  const documentObj = {
    contentType: 'text/html',
    querySelector: () => null,
    elementFromPoint: () => mountedHost,
    documentElement: {
      appendChild: vi.fn((child: FakeElement) => {
        child.isConnected = true;
        if (child.attributes['data-verdor-internal-overlay'] === 'dof') mountedHost = child;
        return child;
      }),
    },
    createElement: vi.fn((tag: string) => makeNode(tag)),
    createElementNS: vi.fn((_ns: string, tag: string) => makeNode(tag)),
  };

  const replaceSync = vi.fn();
  const rafQueue: Array<() => void> = [];
  const context = {
    document: documentObj, window: windowObj, location: { protocol: 'https:' }, performance, Promise,
    CSSStyleSheet: class { replaceSync = replaceSync; },
    requestAnimationFrame: vi.fn((cb: (ts?: number) => void) => {
      rafQueue.push(() => cb(performance.now()));
      if (cb.length === 0) queueMicrotask(() => cb());
      return rafQueue.length;
    }),
    cancelAnimationFrame: vi.fn(), setTimeout: vi.fn(() => 42), clearTimeout: vi.fn(),
  };

  const execute = vi.fn(async (_world: number, [{ code }]: Array<{ code: string }>) => runInNewContext(code, context));
  const contents = Object.assign(new EventEmitter(), {
    getURL: vi.fn(() => 'https://example.test'), getTitle: () => '', isLoading: () => false,
    navigationHistory: { canGoBack: () => false, canGoForward: () => false },
    executeJavaScriptInIsolatedWorld: execute, isDestroyed: () => false,
    close: vi.fn(), setWindowOpenHandler: vi.fn(), setBackgroundThrottling: vi.fn(),
  });
  const parent = { isDestroyed: () => false, contentView: { addChildView: vi.fn(), removeChildView: vi.fn() } };
  const view = { webContents: contents, setVisible: vi.fn(), setBounds: vi.fn() };
  const manager = new BrowserSurfaceManager(() => parent as unknown as Electron.BrowserWindow, vi.fn(), {
    createView: () => view as unknown as Electron.WebContentsView,
    installContextMenu: () => () => {},
    openExternal: vi.fn(),
  });
  manager.setActiveSession('session');
  manager.ensureIsolatedSurface('pane-0', 'session', { x: 0, y: 0, width: 800, height: 600 });
  return { manager, events, contents, execute, getHost: () => mountedHost!, shadowChildren, context, nodesById, replaceSync };
}

const flush = async () => {
  await new Promise<void>((r) => setImmediate(r));
  await new Promise<void>((r) => setImmediate(r));
};

describe('BUG 0170 · Linux browser embedded overlay', () => {
  it('零 innerHTML 免疫 Trusted Types，完整复用光幕/动效并在切出受控态时隐藏光标', async () => {
    const { manager, getHost, context, nodesById, events, contents } = setup();
    manager.setSurfaceDofMode('pane-0', 'agent_controlled');
    manager.showTakeoverHint('pane-0', '再点一次接管控制');
    await flush();

    const host = getHost();
    expect(manager.isSurfaceVisualPacingEnabled('pane-0')).toBe(true);
    expect(host.attachShadow).toHaveBeenCalledWith({ mode: 'closed' });
    expect(host.setAttribute).toHaveBeenCalledWith('data-verdor-internal-overlay', 'dof');
    expect(host.setAttribute).toHaveBeenCalledWith('aria-hidden', 'true');
    expect(host.inert).toBe(true);
    expect(host.style.cssText).toContain('pointer-events:none!important');
    expect(nodesById.get('rim')).toBeDefined();
    expect(nodesById.get('cursor-shape')).toBeDefined();
    expect(nodesById.get('takeover-hint-text')?.textContent).toBe('再点一次接管控制');
    expect(context.window).not.toHaveProperty('__verdorMoveCursor');

    manager.moveVirtualCursor('pane-0', 50, 80);
    manager.pulseVirtualCursorClick('pane-0', 50, 80);
    manager.triggerScreenshotWave('pane-0');
    await flush();
    expect(nodesById.get('ai-cursor')?.style.opacity).toBe('0.90');
    expect(nodesById.get('scan-wave-canvas')?.getContext).toHaveBeenCalledWith('2d');

    const rims = new Set([nodesById.get('rim')?.style.boxShadow]);
    for (const mode of ['paused_by_human', 'paused_by_devtools', 'annotating'] as const) {
      manager.setSurfaceDofMode('pane-0', mode);
      await flush();
      rims.add(nodesById.get('rim')?.style.boxShadow);
      expect(nodesById.get('ai-cursor')?.style.opacity).toBe('0');
    }
    expect(rims.size).toBe(4);
    expect(host.attachShadow).toHaveBeenCalledTimes(1);

    // SSR 水合移除宿主节点后，后续脚本自动重挂至 documentElement
    manager.setSurfaceDofMode('pane-0', 'agent_controlled');
    await flush();
    host.isConnected = false;
    manager.moveVirtualCursor('pane-0', 120, 90);
    await flush();
    expect(host.isConnected).toBe(true);

    manager.setSurfaceDofMode('pane-0', 'idle');
    await flush();
    expect(host.isConnected).toBe(false);
    expect(context.clearTimeout).toHaveBeenCalledWith(42);
    expect(events.listenerCount('pagehide')).toBe(0);
    expect(contents.listenerCount('dom-ready')).toBe(0);
  });

  it('SPA 路由与遮挡冻结快照保持光幕隔离，支持切会话离屏迁移恢复与销毁清理', async () => {
    const { manager, contents, context, events, getHost, nodesById, execute } = setup();
    manager.setSurfaceDofMode('pane-0', 'agent_controlled');
    await flush();

    contents.emit('did-navigate-in-page');
    expect(manager.isSurfaceVisualPacingEnabled('pane-0')).toBe(true);
    await flush();
    expect(getHost().isConnected).toBe(true);

    manager.setSurfaceDofMode('pane-0', 'paused_by_devtools');
    await flush();
    const rim = nodesById.get('rim')?.style.boxShadow;
    for (const event of ['did-finish-load', 'did-navigate', 'dom-ready']) {
      events.emit('pagehide');
      contents.emit(event);
      await flush();
      expect(getHost().isConnected).toBe(true);
      expect(nodesById.get('rim')?.style.boxShadow).toBe(rim);
    }

    const rafBeforeOcclude = context.requestAnimationFrame.mock.calls.length;
    const capturedState: Array<{ connected: boolean; rafAdvanced: boolean }> = [];
    Object.assign(contents, {
      capturePage: async () => {
        capturedState.push({
          connected: getHost().isConnected,
          rafAdvanced: context.requestAnimationFrame.mock.calls.length > rafBeforeOcclude,
        });
        return { isEmpty: () => true };
      },
    });
    await manager.setOccluded('pane-0', true);
    await flush();
    expect(capturedState[0]).toEqual({ connected: false, rafAdvanced: true });
    expect(getHost().isConnected).toBe(false);

    await manager.setOccluded('pane-0', false);
    await flush();
    expect(getHost().isConnected).toBe(true);

    manager.setActiveSession('other-session');
    await flush();
    expect(getHost().isConnected).toBe(false);
    manager.setActiveSession('session');
    await manager.revealSurface('pane-0', { x: 0, y: 0, width: 800, height: 600 });
    manager.setSurfaceDofMode('pane-0', 'agent_controlled');
    await flush();
    expect(getHost().isConnected).toBe(true);

    manager.disposeAll();
    await flush();
    expect(getHost().isConnected).toBe(false);
    execute.mockClear();
    contents.emit('dom-ready');
    expect(execute).not.toHaveBeenCalled();
  });

  it('并发截图经引用计数保护且失败必恢复，CSSStyleSheet 失败时回退至 style.textContent', async () => {
    const { manager, contents, getHost, shadowChildren, replaceSync } = setup();
    replaceSync.mockImplementationOnce(() => { throw new Error('adoptedStyleSheets unavailable'); });
    manager.setSurfaceDofMode('pane-0', 'agent_controlled');
    await flush();
    expect(getHost().isConnected).toBe(true);
    expect(shadowChildren.some((el) => el.tagName === 'style' && el.textContent.includes('#rim'))).toBe(true);

    let releaseFirst!: () => void;
    let releaseSecond!: () => void;
    const p1 = captureWithoutEmbeddedDof(contents as unknown as Electron.WebContents, () => new Promise<string>((r) => { releaseFirst = () => r('one'); }));
    const p2 = captureWithoutEmbeddedDof(contents as unknown as Electron.WebContents, () => new Promise<string>((_, rej) => { releaseSecond = () => rej(new Error('second failed')); }));
    await flush();
    expect(getHost().style.opacity).toBe('0');

    releaseFirst();
    await expect(p1).resolves.toBe('one');
    await flush();
    expect(getHost().style.opacity).toBe('0');

    releaseSecond();
    await expect(p2).rejects.toThrow('second failed');
    await flush();
    expect(getHost().style.opacity).toBe('1');
    manager.disposeAll();
  });

  it('跳过特殊协议与 PDF，元素标注、wait 契约与 AX 仅剪枝 inert 而不误伤 aria-hidden 焦点控件', async () => {
    const { manager, contents, context, events, getHost, execute } = setup();
    for (const url of ['about:blank', 'devtools://test', 'chrome-error://chromewebdata/']) {
      contents.getURL.mockReturnValue(url);
      manager.setSurfaceDofMode('pane-0', 'agent_controlled');
      contents.emit('dom-ready');
    }
    expect(execute).not.toHaveBeenCalled();
    contents.getURL.mockReturnValue('https://example.test');
    context.document.contentType = 'application/pdf';
    contents.emit('dom-ready');
    await flush();
    expect(manager.isSurfaceVisualPacingEnabled('pane-0')).toBe(false);

    context.document.contentType = 'text/html';
    manager.setSurfaceDofMode('pane-0', 'agent_controlled');
    await flush();
    const pick = runElementAnnotationPicker(contents as unknown as Electron.WebContents, 'pane-0', 'tab');
    events.emit('mousemove', { clientX: 1, clientY: 2 });
    events.emit('click', { target: getHost(), preventDefault: vi.fn(), stopPropagation: vi.fn() });
    await expect(pick).resolves.toBeNull();

    const ax = compileAXTreeNodes(
      [
        { nodeId: 'root', ignored: true, childIds: ['overlay', 'legacy-modal', 'button'] },
        { nodeId: 'overlay', ignored: true, ignoredReasons: [{ name: 'inertElement' }], childIds: ['hint'] },
        { nodeId: 'hint', role: { value: 'button' }, backendDOMNodeId: 1, name: { value: '接管控制' } },
        { nodeId: 'legacy-modal', ignored: true, ignoredReasons: [{ name: 'ariaHiddenElement' }], childIds: ['focused-ok'] },
        { nodeId: 'focused-ok', ignored: false, role: { value: 'button' }, backendDOMNodeId: 2, name: { value: '确认弹窗' } },
        { nodeId: 'button', role: { value: 'button' }, backendDOMNodeId: 3, name: { value: '网页' } },
      ],
      { snapshotEpoch: 1, interactiveOnly: false },
    );
    expect(ax.text).not.toContain('接管控制');
    expect(ax.text).toContain('确认弹窗');
    expect(ax.text).toContain('网页');

    const docForWait = {
      querySelectorAll: () => [{ closest: (s: string) => s.includes('data-verdor-internal-overlay') }],
      body: { closest: () => null, innerText: undefined as string | undefined },
    };
    let debuggerAttached = false;
    const fakeWc = Object.assign(new EventEmitter(), {
      id: 1, getURL: () => 'http://localhost:3000/test', getTitle: () => 'Test',
      isDestroyed: () => false, isDevToolsOpened: () => false, isLoading: () => false,
      reload: vi.fn(), loadURL: vi.fn(async () => {}),
      navigationHistory: { canGoBack: () => false, canGoForward: () => false, goBack: vi.fn(), goForward: vi.fn() },
      debugger: Object.assign(new EventEmitter(), {
        isAttached: () => debuggerAttached,
        attach: vi.fn(() => { debuggerAttached = true; }),
        detach: vi.fn(() => { debuggerAttached = false; }),
        sendCommand: vi.fn(async (method: string, params?: { expression?: string }) =>
          method === 'Runtime.evaluate' && params?.expression
            ? { result: { value: runInNewContext(params.expression, { document: docForWait }) } }
            : {}),
      }),
    });
    const controller = new BrowserAutomationController({
      surfaces: {
        setHooks: vi.fn(), ensureIsolatedSurface: () => fakeWc, getWebContents: () => fakeWc,
        setSurfaceDofMode: vi.fn(), getSurfaceBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
        disposeView: vi.fn(), showTakeoverHint: vi.fn(),
      } as never,
      onControlStateChanged: vi.fn(),
      onTabMaterializeRequest: (ev) => {
        queueMicrotask(() => controller.ackTabMaterialized(ev.requestId, ev.surfaceKey, { x: 0, y: 0, width: 800, height: 600, insetPx: 0 }));
      },
      onElementAnnotated: vi.fn(),
    });
    const openRes = await controller.executeCommand({
      requestId: 'open', sessionId: 'sess-1', tabId: '', action: 'open',
      payloadJson: JSON.stringify({ url: 'http://localhost:3000/test' }), expectedControlEpoch: 0, timeoutMs: 1000,
    });
    expect(openRes).toMatchObject({ ok: true });
    const tabId = (JSON.parse(openRes.resultJson || '{}') as { tab_id?: string }).tab_id ?? '';
    const onlyOverlayMatch = await controller.executeCommand({
      requestId: 'wait-sel', sessionId: 'sess-1', tabId, action: 'wait',
      payloadJson: JSON.stringify({ selector: 'div', ms: 60 }), expectedControlEpoch: 0, timeoutMs: 1000,
    });
    expect(onlyOverlayMatch).toMatchObject({ ok: false, errorCode: 'TIMEOUT' });

    docForWait.body.innerText = '页面就绪';
    const matchedText = await controller.executeCommand({
      requestId: 'wait-txt', sessionId: 'sess-1', tabId, action: 'wait',
      payloadJson: JSON.stringify({ text: '页面就绪', ms: 200 }), expectedControlEpoch: 0, timeoutMs: 1000,
    });
    expect(matchedText.ok).toBe(true);
    controller.revokeAll();
    manager.disposeAll();
  });

  it('Linux 下缺少 executeJavaScriptInIsolatedWorld 时直通截帧并保持两阶段同步触发', async () => {
    vi.stubGlobal('process', Object.create(process, { platform: { value: 'linux' } }));
    let captureInvokedSync = false;
    const minimalContents = Object.assign(new EventEmitter(), {
      getURL: () => 'https://example.test/minimal', getTitle: () => 'Minimal',
      isLoading: () => false, isDestroyed: () => false,
      navigationHistory: { canGoBack: () => false, canGoForward: () => false },
      close: vi.fn(), setWindowOpenHandler: vi.fn(), setBackgroundThrottling: vi.fn(),
      capturePage: vi.fn(() => {
        captureInvokedSync = true;
        return Promise.resolve({ isEmpty: () => false, toDataURL: () => 'data:image/png;base64,b2s=' });
      }),
    });
    await expect(captureWithoutEmbeddedDof(minimalContents as unknown as Electron.WebContents, async () => 'ok')).resolves.toBe('ok');

    const parent = { isDestroyed: () => false, contentView: { addChildView: vi.fn(), removeChildView: vi.fn() } };
    const view = { webContents: minimalContents, setVisible: vi.fn(), setBounds: vi.fn() };
    const manager = new BrowserSurfaceManager(() => parent as unknown as Electron.BrowserWindow, vi.fn(), {
      createView: () => view as unknown as Electron.WebContentsView,
      installContextMenu: () => () => {},
      openExternal: vi.fn(),
    });
    manager.setActiveSession('s');
    manager.ensureIsolatedSurface('pane-0', 's', { x: 0, y: 0, width: 300, height: 200 });
    const freezePromise = manager.setOccluded('pane-0', true, { deferHide: true });
    expect(captureInvokedSync).toBe(true);
    await expect(freezePromise).resolves.toMatchObject({ snapshotDataUrl: 'data:image/png;base64,b2s=' });
    manager.disposeAll();
  });
});

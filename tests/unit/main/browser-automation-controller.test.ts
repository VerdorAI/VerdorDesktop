import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  session: { fromPartition: vi.fn() },
  shell: { openExternal: vi.fn() },
  WebContentsView: class {},
  nativeImage: {
    createFromBuffer: (buf: Buffer) => {
      const wrap = (w: number, h: number) => ({
        isEmpty: () => buf.byteLength === 0,
        getSize: () => ({ width: w, height: h }),
        resize: ({ width, height }: { width: number; height: number }) => wrap(width, height),
        toJPEG: () => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]),
        toPNG: () => Buffer.alloc(64),
      });
      return wrap(1600, 1200);
    },
  },
}));
vi.mock('electron-context-menu', () => ({
  default: vi.fn(() => vi.fn()),
}));

import {
  BrowserAutomationController,
  type BrowserSurfaceManager,
} from '../../../src/main/browser';
import type {
  BrowserControlStateEvent,
  BrowserSurfaceKey,
  BrowserTabMaterializeEvent,
} from '../../../src/shared/types/browser';

function createMockWebContents(initialUrl = 'http://localhost:3000') {
  const emitter = new EventEmitter();
  const debuggerEmitter = new EventEmitter();
  let attached = false;
  let devtoolsOpen = false;
  let currentUrl = initialUrl;

  const sendCommand = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === 'Accessibility.getFullAXTree') {
      return {
        nodes: [
          { nodeId: '1', role: { value: 'RootWebArea' }, childIds: ['2'] },
          { nodeId: '2', role: { value: 'button' }, name: { value: 'Go' }, backendDOMNodeId: 42 },
        ],
      };
    }
    if (method === 'DOM.getBoxModel') {
      return { model: { content: [10, 10, 30, 10, 30, 30, 10, 30] } };
    }
    if (method === 'Page.captureScreenshot') {
      return { data: Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64') };
    }
    if (method === 'Input.dispatchMouseEvent' && params?.type === 'mousePressed') {
      // 模拟 Electron 45.5.0 实测行为：CDP 鼠标事件回显至 before-mouse-event。
      emitter.emit('before-mouse-event', {}, { type: 'mouseDown', button: params.button });
    }
    return {};
  });

  const wc = Object.assign(emitter, {
    isDestroyed: () => false,
    isDevToolsOpened: () => devtoolsOpen,
    getURL: () => currentUrl,
    getTitle: () => 'Mock App',
    loadURL: vi.fn(async (u: string) => {
      currentUrl = u;
    }),
    reload: vi.fn(),
    navigationHistory: { canGoBack: () => false, canGoForward: () => false, goBack: vi.fn(), goForward: vi.fn() },
    debugger: Object.assign(debuggerEmitter, {
      attach: vi.fn(() => {
        attached = true;
      }),
      detach: vi.fn(() => {
        attached = false;
      }),
      isAttached: () => attached,
      sendCommand,
    }),
    setDevToolsOpen: (v: boolean) => {
      devtoolsOpen = v;
    },
  });

  return wc;
}

describe('BrowserAutomationController', () => {
  function setup() {
    const wcMap = new Map<BrowserSurfaceKey, ReturnType<typeof createMockWebContents>>();
    const stateEvents: BrowserControlStateEvent[] = [];
    const materializeEvents: BrowserTabMaterializeEvent[] = [];

    const surfaces = {
      setHooks: vi.fn(),
      getWebContents: (k: BrowserSurfaceKey) => wcMap.get(k) ?? null,
      getSurfaceBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
      ensureIsolatedSurface: (k: BrowserSurfaceKey) => {
        const wc = createMockWebContents();
        wcMap.set(k, wc);
        return wc;
      },
      disposeView: vi.fn((k: BrowserSurfaceKey) => {
        wcMap.delete(k);
      }),
    } as unknown as BrowserSurfaceManager;

    const controller = new BrowserAutomationController({
      surfaces,
      onControlStateChanged: (ev) => stateEvents.push(ev),
      onTabMaterializeRequest: (ev) => {
        materializeEvents.push(ev);
        queueMicrotask(() => {
          controller.ackTabMaterialized(ev.requestId, ev.surfaceKey, {
            x: 0,
            y: 0,
            width: 800,
            height: 600,
            insetPx: 0,
          });
        });
      },
      onElementAnnotated: vi.fn(),
    });

    return { controller, wcMap, stateEvents, materializeEvents };
  }

  it('materializes AI tab, supports Daemon schema actions/params, ignores synthetic echo, and pauses on human input', async () => {
    const { controller, wcMap, stateEvents } = setup();

    const openRes = await controller.executeCommand({
      requestId: 'r1',
      sessionId: 'sess-1',
      tabId: '',
      action: 'open',
      payloadJson: JSON.stringify({ url: 'http://localhost:3000/dashboard' }),
      timeoutMs: 5000,
      expectedControlEpoch: 0,
    });
    expect(openRes.ok).toBe(true);
    const opened = JSON.parse(openRes.resultJson!);
    const surfaceKey = opened.surface_key as BrowserSurfaceKey;
    const wc = wcMap.get(surfaceKey)!;

    // 省略 tab_id 时自动回退到本会话唯一受控标签。
    const snapRes = await controller.executeCommand({
      requestId: 'r2',
      sessionId: 'sess-1',
      tabId: '',
      action: 'snapshot',
      payloadJson: '{}',
      timeoutMs: 5000,
      expectedControlEpoch: opened.control_epoch,
    });
    expect(snapRes.ok).toBe(true);

    // 验证 Daemon 契约参数名对齐（click / fill(value,clear_first,submit) / press / scroll(direction,amount_px) / navigate(action:reload) / console(level:all)）。
    const clickRes = await controller.executeCommand({
      requestId: 'r3',
      sessionId: 'sess-1',
      tabId: opened.tab_id,
      action: 'click',
      payloadJson: JSON.stringify({ ref: 'e1@1' }),
      timeoutMs: 5000,
      expectedControlEpoch: opened.control_epoch,
    });
    expect(clickRes.ok).toBe(true);

    const fillRes = await controller.executeCommand({
      requestId: 'r3b',
      sessionId: 'sess-1',
      tabId: opened.tab_id,
      action: 'fill',
      payloadJson: JSON.stringify({ ref: 'e1@1', value: 'hello', clear_first: true, submit: true }),
      timeoutMs: 5000,
      expectedControlEpoch: opened.control_epoch,
    });
    expect(fillRes.ok).toBe(true);
    expect(JSON.parse(fillRes.resultJson!).submitted).toBe(true);

    const pressRes = await controller.executeCommand({
      requestId: 'r3c',
      sessionId: 'sess-1',
      tabId: opened.tab_id,
      action: 'press',
      payloadJson: JSON.stringify({ key: 'Escape' }),
      timeoutMs: 5000,
      expectedControlEpoch: opened.control_epoch,
    });
    expect(pressRes.ok).toBe(true);

    const scrollRes = await controller.executeCommand({
      requestId: 'r3d',
      sessionId: 'sess-1',
      tabId: opened.tab_id,
      action: 'scroll',
      payloadJson: JSON.stringify({ direction: 'down', amount_px: 200 }),
      timeoutMs: 5000,
      expectedControlEpoch: opened.control_epoch,
    });
    expect(scrollRes.ok).toBe(true);
    expect(JSON.parse(scrollRes.resultJson!).delta_y).toBe(200);

    const navReload = await controller.executeCommand({
      requestId: 'r3e',
      sessionId: 'sess-1',
      tabId: opened.tab_id,
      action: 'navigate',
      payloadJson: JSON.stringify({ action: 'reload' }),
      timeoutMs: 5000,
      expectedControlEpoch: opened.control_epoch,
    });
    expect(navReload.ok).toBe(true);

    const consoleAll = await controller.executeCommand({
      requestId: 'r3f',
      sessionId: 'sess-1',
      tabId: opened.tab_id,
      action: 'console',
      payloadJson: JSON.stringify({ level: 'all' }),
      timeoutMs: 5000,
      expectedControlEpoch: opened.control_epoch,
    });
    expect(consoleAll.ok).toBe(true);

    // 未授权外域导航守卫必须拦截非白名单主机。
    expect(controller.isControlledNavigationAllowed(surfaceKey, 'http://localhost:3000/ok')).toBe(true);
    expect(controller.isControlledNavigationAllowed(surfaceKey, 'https://evil.example.com/phish')).toBe(false);

    expect(controller.isSurfaceControlled(surfaceKey)).toBe(true);

    // 真实人工鼠标按下必须立即无缝接管并提升 controlEpoch。
    wc.emit('before-mouse-event', {}, { type: 'mouseDown', button: 'left' });
    expect(controller.isSurfaceControlled(surfaceKey)).toBe(false);
    expect(stateEvents.at(-1)?.controlState).toBe('paused_by_human');

    // 暂停态下后续指令立即被 PAUSED_BY_HUMAN 拒绝。
    const blocked = await controller.executeCommand({
      requestId: 'r4',
      sessionId: 'sess-1',
      tabId: opened.tab_id,
      action: 'screenshot',
      payloadJson: '{}',
      timeoutMs: 5000,
      expectedControlEpoch: 0,
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.errorCode).toBe('PAUSED_BY_HUMAN');
  });

  it('transitions to DEVTOOLS_ATTACHED, parses cdp_command params_json, and releases handed-off tabs without closing', async () => {
    const { controller, wcMap, stateEvents } = setup();
    const key: BrowserSurfaceKey = 'pane-0::manual-1';
    const wc = createMockWebContents('http://localhost:5173');
    wcMap.set(key, wc);

    // 本机用户主动移交标签页。
    const handed = await controller.setTabControlState(key, 'handoff', 'sess-2');
    expect(handed.controlState).toBe('agent_controlled');

    // 桌面端二次白名单校验必须拦截危险 CDP 方法；合法白名单 + params_json 放行。
    const denied = await controller.executeCommand({
      requestId: 'r-cdp',
      sessionId: 'sess-2',
      tabId: 'manual-1',
      action: 'cdp_command',
      payloadJson: JSON.stringify({ method: 'Network.getAllCookies' }),
      timeoutMs: 5000,
      expectedControlEpoch: handed.controlEpoch,
    });
    expect(denied.ok).toBe(false);
    expect(denied.errorCode).toBe('PERMISSION_DENIED');

    const allowedCdp = await controller.executeCommand({
      requestId: 'r-cdp-ok',
      sessionId: 'sess-2',
      tabId: 'manual-1',
      action: 'cdp_command',
      payloadJson: JSON.stringify({ method: 'Page.getLayoutMetrics', params_json: '{}' }),
      timeoutMs: 5000,
      expectedControlEpoch: handed.controlEpoch,
    });
    expect(allowedCdp.ok).toBe(true);

    // 模拟用户打开 DevTools 触发 debugger detach，后续指令返回 DEVTOOLS_ATTACHED。
    wc.setDevToolsOpen(true);
    wc.debugger.emit('detach', {}, 'replaced_with_devtools');
    expect(stateEvents.at(-1)?.controlState).toBe('paused_by_devtools');

    const blockedDevTools = await controller.executeCommand({
      requestId: 'r-dt',
      sessionId: 'sess-2',
      tabId: 'manual-1',
      action: 'snapshot',
      payloadJson: '{}',
      timeoutMs: 5000,
      expectedControlEpoch: 0,
    });
    expect(blockedDevTools.ok).toBe(false);
    expect(blockedDevTools.errorCode).toBe('DEVTOOLS_ATTACHED');

    // 关闭 DevTools 后仍保持暂停，直至用户显式恢复。
    wc.setDevToolsOpen(false);
    wc.emit('devtools-closed');
    expect(stateEvents.at(-1)?.controlState).toBe('paused_by_devtools');
    expect(stateEvents.at(-1)?.devtoolsOpened).toBe(false);

    const resumed = await controller.setTabControlState(key, 'resume', 'sess-2');
    expect(resumed.controlState).toBe('agent_controlled');

    // P0-2：close_tab 对用户移交的标签页仅解除绑定，绝不关闭/销毁页面！
    const closedHandedOff = await controller.executeCommand({
      requestId: 'r-close',
      sessionId: 'sess-2',
      tabId: 'manual-1',
      action: 'close_tab',
      payloadJson: '{}',
      timeoutMs: 5000,
      expectedControlEpoch: resumed.controlEpoch,
    });
    expect(closedHandedOff.ok).toBe(true);
    expect(JSON.parse(closedHandedOff.resultJson!)).toMatchObject({ closed: false, released: true });
    expect(wcMap.has(key)).toBe(true);
  });

  it('glides virtual cursor before clicking, streams fill typing char-by-char, and triggers screenshot wave', async () => {
    const wcMap = new Map<BrowserSurfaceKey, ReturnType<typeof createMockWebContents>>();
    const events: string[] = [];
    const key: BrowserSurfaceKey = 'pane-0::visual-1';
    const wc = createMockWebContents('http://localhost:5173');
    wcMap.set(key, wc);
    const surfaces = {
      setHooks: vi.fn(),
      setSurfaceDofMode: vi.fn(),
      getWebContents: (k: BrowserSurfaceKey) => wcMap.get(k) ?? null,
      getSurfaceBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
      isSurfaceVisualPacingEnabled: () => true,
      moveVirtualCursor: vi.fn((_k: BrowserSurfaceKey, x: number, y: number) => {
        events.push(`move:${x},${y}`);
        return { fromX: 0, fromY: 0, durationMs: 80 };
      }),
      pulseVirtualCursorClick: vi.fn((_k: BrowserSurfaceKey, x: number, y: number) => {
        events.push(`ripple:${x},${y}`);
      }),
      triggerScreenshotWave: vi.fn(() => events.push('wave')),
      disposeView: vi.fn(),
    } as unknown as BrowserSurfaceManager;
    const controller = new BrowserAutomationController({
      surfaces,
      onControlStateChanged: vi.fn(),
      onTabMaterializeRequest: vi.fn(),
      onElementAnnotated: vi.fn(),
    });
    const handed = await controller.setTabControlState(key, 'handoff', 'sess-v');
    const run = (requestId: string, action: string, payload: Record<string, unknown> = {}) =>
      controller.executeCommand({
        requestId,
        sessionId: 'sess-v',
        tabId: 'visual-1',
        action,
        payloadJson: JSON.stringify(payload),
        timeoutMs: 5000,
        expectedControlEpoch: handed.controlEpoch,
      });

    await run('v-snap', 'snapshot');
    const clickStart = Date.now();
    expect((await run('v-click', 'click', { ref: 'e1@1' })).ok).toBe(true);
    expect(Date.now() - clickStart).toBeGreaterThanOrEqual(70);
    expect(events.slice(0, 3)).toEqual(['wave', 'move:20,20', 'ripple:20,20']);

    wc.debugger.sendCommand.mockClear();
    expect((await run('v-fill', 'fill', { ref: 'e1@1', value: 'Hi!', clear_first: true })).ok).toBe(true);
    const insertedChunks = wc.debugger.sendCommand.mock.calls
      .filter(([method]) => method === 'Input.insertText')
      .map(([, params]) => (params as { text?: string })?.text);
    expect(insertedChunks).toEqual(['H', 'i', '!']);

    const shotRes = await run('v-shot', 'screenshot', { max_dimension: 800 });
    expect(shotRes.ok).toBe(true);
    const shotMeta = JSON.parse(shotRes.resultJson!);
    expect(shotMeta).toMatchObject({
      mime_type: 'image/jpeg',
      image_width: 800,
      image_height: 600,
      viewport_width: 800,
      viewport_height: 600,
      coord_scale_x: 1,
      coord_scale_y: 1,
    });
    expect(events).toContain('wave');

    // 验证比例指向点击（ratio_x/ratio_y 与压缩截图 image_x/image_y 坐标回映）。
    const ratioClick = await run('v-ratio-click', 'click', { ratio_x: 0.5, ratio_y: 0.25 });
    expect(ratioClick.ok).toBe(true);
    expect(JSON.parse(ratioClick.resultJson!)).toMatchObject({ clicked: 'proportional_point', x: 400, y: 150 });
    const imgClick = await run('v-img-click', 'click', { image_x: 200, image_y: 300 });
    expect(imgClick.ok).toBe(true);
    expect(JSON.parse(imgClick.resultJson!)).toMatchObject({ clicked: 'proportional_point', x: 200, y: 300 });
  });
});

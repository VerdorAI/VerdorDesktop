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

    const showTakeoverHint = vi.fn();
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
      showTakeoverHint,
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

    return { controller, wcMap, stateEvents, materializeEvents, showTakeoverHint };
  }

  it('materializes AI tab, supports Daemon schema actions/params, ignores synthetic echo, and strictly blocks human clicks/scroll/keys until explicit pause', async () => {
    const { controller, wcMap, stateEvents, showTakeoverHint } = setup();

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

    // 切窗快捷键（Cmd+Tab）放行且不拦截，但所有落入网页的人工点击、释放、滚轮、移动与页面快捷键（如 Cmd+V）一律 100% preventDefault 屏蔽，绝不穿透或误触发接管。
    const cmdTabEvent = { preventDefault: vi.fn() };
    wc.emit('before-input-event', cmdTabEvent, { type: 'keyDown', key: 'Meta', meta: true });
    wc.emit('before-input-event', cmdTabEvent, { type: 'keyDown', key: 'Tab', meta: true });
    expect(cmdTabEvent.preventDefault).not.toHaveBeenCalled();
    expect(controller.isSurfaceControlled(surfaceKey)).toBe(true);

    const click1Event = { preventDefault: vi.fn() };
    const mouseUpEvent = { preventDefault: vi.fn() };
    const wheelEvent = { preventDefault: vi.fn() };
    const click2Event = { preventDefault: vi.fn() };
    const pasteKeyEvent = { preventDefault: vi.fn() };

    wc.emit('before-mouse-event', click1Event, { type: 'mouseDown', button: 'left', x: 120, y: 80 });
    wc.emit('before-mouse-event', mouseUpEvent, { type: 'mouseUp', button: 'left', x: 120, y: 80 });
    wc.emit('before-mouse-event', wheelEvent, { type: 'mouseWheel', button: 'none', x: 120, y: 80 });
    wc.emit('before-mouse-event', click2Event, { type: 'mouseDown', button: 'left', x: 120, y: 80, clickCount: 2 });
    wc.emit('before-input-event', pasteKeyEvent, { type: 'keyDown', key: 'v', meta: true });

    expect(click1Event.preventDefault).toHaveBeenCalledTimes(1);
    expect(mouseUpEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(wheelEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(click2Event.preventDefault).toHaveBeenCalledTimes(1);
    expect(pasteKeyEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(showTakeoverHint).toHaveBeenCalledTimes(1);
    expect(controller.isSurfaceControlled(surfaceKey)).toBe(true);

    // 用户显式点击底部胶囊「暂停接管」后，控制权才切换至 paused_by_human 并放行人工输入。
    await controller.setTabControlState(surfaceKey, 'pause', 'sess-1');
    expect(controller.isSurfaceControlled(surfaceKey)).toBe(false);
    expect(stateEvents.at(-1)?.controlState).toBe('paused_by_human');
    const afterPauseClick = { preventDefault: vi.fn() };
    wc.emit('before-mouse-event', afterPauseClick, { type: 'mouseDown', button: 'left', x: 60, y: 60 });
    expect(afterPauseClick.preventDefault).not.toHaveBeenCalled();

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

  it('materializes background session tabs silently offscreen without waiting for ack and skips visual pacing', async () => {
    const wcMap = new Map<BrowserSurfaceKey, ReturnType<typeof createMockWebContents>>();
    const occluded = new Set<BrowserSurfaceKey>();
    const materializeEvents: BrowserTabMaterializeEvent[] = [];
    const ensureIsolatedSurface = vi.fn(
      (
        k: BrowserSurfaceKey,
        _sid: string,
        _bounds?: unknown,
        opts?: { hiddenOffscreen?: boolean },
      ) => {
        const wc = createMockWebContents('http://localhost:3000');
        wcMap.set(k, wc);
        if (opts?.hiddenOffscreen) occluded.add(k);
        return wc;
      },
    );
    const moveVirtualCursor = vi.fn(() => ({ fromX: 0, fromY: 0, durationMs: 300 }));
    const pulseVirtualCursorClick = vi.fn();
    const triggerScreenshotWave = vi.fn();
    const setSurfaceDofMode = vi.fn();
    let mainVisible = true;

    const surfaces = {
      setHooks: vi.fn(),
      setSurfaceDofMode,
      isSurfaceOccluded: (k: BrowserSurfaceKey) => occluded.has(k),
      isSurfaceVisualPacingEnabled: () => true,
      moveVirtualCursor,
      pulseVirtualCursorClick,
      triggerScreenshotWave,
      getWebContents: (k: BrowserSurfaceKey) => wcMap.get(k) ?? null,
      getSurfaceBounds: () => ({ x: 0, y: 0, width: 390, height: 844 }),
      ensureIsolatedSurface,
      disposeView: vi.fn((k: BrowserSurfaceKey) => {
        wcMap.delete(k);
        occluded.delete(k);
      }),
    } as unknown as BrowserSurfaceManager;

    // 刻意不回执 ackTabMaterialized：若误走前台轨道必然超时挂起。
    const controller = new BrowserAutomationController({
      surfaces,
      isMainWindowVisible: () => mainVisible,
      onControlStateChanged: vi.fn(),
      onTabMaterializeRequest: (ev) => materializeEvents.push(ev),
      onElementAnnotated: vi.fn(),
    });
    controller.setActiveSession('sess-foreground');

    const openMobile = await controller.executeCommand({
      requestId: 'bg-open-1',
      sessionId: 'sess-bg',
      tabId: '',
      action: 'open',
      payloadJson: JSON.stringify({ url: 'http://localhost:3000/mobile', viewport: 'mobile_390' }),
      timeoutMs: 3000,
      expectedControlEpoch: 0,
    });
    expect(openMobile.ok).toBe(true);
    const opened = JSON.parse(openMobile.resultJson!);
    expect(opened.surface_key).toMatch(/^s:sess-bg::pane-0::ai-/);
    expect(materializeEvents).toHaveLength(1);
    expect(materializeEvents[0]).toMatchObject({
      sessionId: 'sess-bg',
      surfaceKey: opened.surface_key,
      viewport: 'mobile_390',
      background: true,
    });
    expect(ensureIsolatedSurface).toHaveBeenCalledWith(
      opened.surface_key,
      'sess-bg',
      { x: 0, y: 0, width: 390, height: 844, insetPx: 0 },
      { hiddenOffscreen: true },
    );
    expect(controller.isSurfaceVisualPacingEnabled(opened.surface_key)).toBe(false);
    expect(setSurfaceDofMode).toHaveBeenCalledWith(opened.surface_key, 'idle');

    // 后台会话连续执行 snapshot / click / fill / screenshot：零观赏延迟、零海浪/虚拟鼠标穿透、整串直插输入。
    const wc = wcMap.get(opened.surface_key)!;
    const runBg = (requestId: string, action: string, payload: Record<string, unknown> = {}) =>
      controller.executeCommand({
        requestId,
        sessionId: 'sess-bg',
        tabId: opened.tab_id,
        action,
        payloadJson: JSON.stringify(payload),
        timeoutMs: 3000,
        expectedControlEpoch: opened.control_epoch,
      });
    expect((await runBg('bg-snap', 'snapshot')).ok).toBe(true);
    expect((await runBg('bg-click', 'click', { ref: 'e1@1' })).ok).toBe(true);
    wc.debugger.sendCommand.mockClear();
    expect((await runBg('bg-fill', 'fill', { ref: 'e1@1', value: 'FastInput' })).ok).toBe(true);
    expect((await runBg('bg-shot', 'screenshot')).ok).toBe(true);

    expect(triggerScreenshotWave).not.toHaveBeenCalled();
    expect(moveVirtualCursor).not.toHaveBeenCalled();
    expect(pulseVirtualCursorClick).not.toHaveBeenCalled();
    const inserted = wc.debugger.sendCommand.mock.calls
      .filter(([method]) => method === 'Input.insertText')
      .map(([, params]) => (params as { text?: string })?.text);
    expect(inserted).toEqual(['FastInput']);

    // 当主窗口隐藏时，即便活跃会话也自动走后台静默离屏轨道（默认 1280×800）。
    mainVisible = false;
    const hiddenFgOpen = await controller.executeCommand({
      requestId: 'bg-open-2',
      sessionId: 'sess-foreground',
      tabId: '',
      action: 'open',
      payloadJson: JSON.stringify({ url: 'http://localhost:3000/fg' }),
      timeoutMs: 3000,
      expectedControlEpoch: 0,
    });
    expect(hiddenFgOpen.ok).toBe(true);
    expect(ensureIsolatedSurface).toHaveBeenLastCalledWith(
      JSON.parse(hiddenFgOpen.resultJson!).surface_key,
      'sess-foreground',
      { x: 0, y: 0, width: 1280, height: 800, insetPx: 0 },
      { hiddenOffscreen: true },
    );
    expect(materializeEvents.at(-1)?.background).toBe(true);
  });

  it('isolates concurrent multi-session tabs with identical tabIds and revokes only the target session', async () => {
    const wcMap = new Map<BrowserSurfaceKey, ReturnType<typeof createMockWebContents>>();
    const disposeView = vi.fn((k: BrowserSurfaceKey) => {
      wcMap.delete(k);
    });
    const surfaces = {
      setHooks: vi.fn(),
      setSurfaceDofMode: vi.fn(),
      isSurfaceOccluded: () => true,
      getWebContents: (k: BrowserSurfaceKey) => wcMap.get(k) ?? null,
      getSurfaceBounds: () => ({ x: 0, y: 0, width: 1280, height: 800 }),
      ensureIsolatedSurface: (k: BrowserSurfaceKey) => {
        const wc = createMockWebContents('http://localhost:3000');
        wcMap.set(k, wc);
        return wc;
      },
      disposeView,
    } as unknown as BrowserSurfaceManager;

    const controller = new BrowserAutomationController({
      surfaces,
      onControlStateChanged: vi.fn(),
      onTabMaterializeRequest: vi.fn(),
      onElementAnnotated: vi.fn(),
    });
    controller.setActiveSession('sess-other');

    // 会话 A 和会话 B 同时打开 AI 隔离标签，并各自移交相同 tabId ('shared-tab') 的手动标签。
    const openA = await controller.executeCommand({
      requestId: 'm-a',
      sessionId: 'sess-a',
      tabId: '',
      action: 'open',
      payloadJson: JSON.stringify({ url: 'http://localhost:3000/a' }),
      timeoutMs: 3000,
      expectedControlEpoch: 0,
    });
    const openB = await controller.executeCommand({
      requestId: 'm-b',
      sessionId: 'sess-b',
      tabId: '',
      action: 'open',
      payloadJson: JSON.stringify({ url: 'http://localhost:3000/b' }),
      timeoutMs: 3000,
      expectedControlEpoch: 0,
    });
    const aiA = JSON.parse(openA.resultJson!);
    const aiB = JSON.parse(openB.resultJson!);

    const manualA: BrowserSurfaceKey = 's:sess-a::pane-0::shared-tab';
    const manualB: BrowserSurfaceKey = 's:sess-b::pane-0::shared-tab';
    wcMap.set(manualA, createMockWebContents('http://localhost:4001'));
    wcMap.set(manualB, createMockWebContents('http://localhost:4002'));
    const handA = await controller.setTabControlState(manualA, 'handoff', 'sess-a');
    const handB = await controller.setTabControlState(manualB, 'handoff', 'sess-b');
    expect(handA.controlState).toBe('agent_controlled');
    expect(handB.controlState).toBe('agent_controlled');

    // 精准撤销 sess-a：仅释放 sess-a 的手动租约并销毁 sess-a 的 AI 隔离视图，sess-b 全部受控标签零影响！
    controller.revokeSession('sess-a', 'session_deleted');
    expect(disposeView).toHaveBeenCalledWith(aiA.surface_key);
    expect(disposeView).not.toHaveBeenCalledWith(manualA);
    expect(disposeView).not.toHaveBeenCalledWith(aiB.surface_key);
    expect(controller.isSurfaceControlled(aiA.surface_key)).toBe(false);
    expect(controller.isSurfaceControlled(manualA)).toBe(false);
    expect(controller.isSurfaceControlled(aiB.surface_key)).toBe(true);
    expect(controller.isSurfaceControlled(manualB)).toBe(true);

    // sess-b 的两个标签（AI 标签与同名 shared-tab）仍可正常执行指令。
    const snapB = await controller.executeCommand({
      requestId: 'm-b-snap',
      sessionId: 'sess-b',
      tabId: aiB.tab_id,
      action: 'snapshot',
      payloadJson: '{}',
      timeoutMs: 3000,
      expectedControlEpoch: aiB.control_epoch,
    });
    const snapManualB = await controller.executeCommand({
      requestId: 'm-b-manual-snap',
      sessionId: 'sess-b',
      tabId: 'shared-tab',
      action: 'snapshot',
      payloadJson: '{}',
      timeoutMs: 3000,
      expectedControlEpoch: handB.controlEpoch,
    });
    expect(snapB.ok).toBe(true);
    expect(snapManualB.ok).toBe(true);
  });

  it('supports open(control=false) preview-only mode, gray agent_standby lock on turn end, and close_tab(keep_open=true) release without closing', async () => {
    const wcMap = new Map<BrowserSurfaceKey, ReturnType<typeof createMockWebContents>>();
    const stateEvents: BrowserControlStateEvent[] = [];
    const materializeEvents: BrowserTabMaterializeEvent[] = [];
    const setSurfaceDofMode = vi.fn();
    const hideVirtualCursor = vi.fn();
    const navigate = vi.fn(async (k: BrowserSurfaceKey, u: string) => {
      const wc = createMockWebContents(u);
      wcMap.set(k, wc);
    });
    const disposeView = vi.fn((k: BrowserSurfaceKey) => {
      wcMap.delete(k);
    });

    const surfaces = {
      setHooks: vi.fn(),
      setSurfaceDofMode,
      hideVirtualCursor,
      navigate,
      getWebContents: (k: BrowserSurfaceKey) => wcMap.get(k) ?? null,
      getSurfaceBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
      ensureIsolatedSurface: (k: BrowserSurfaceKey) => {
        const wc = createMockWebContents();
        wcMap.set(k, wc);
        return wc;
      },
      disposeView,
      showTakeoverHint: vi.fn(),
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

    // 1. open(control: false) 仅打开普通预览标签页，不挂载 debugger、不启用受控锁定。
    const previewRes = await controller.executeCommand({
      requestId: 'open-preview',
      sessionId: 'sess-p',
      tabId: '',
      action: 'open',
      payloadJson: JSON.stringify({ url: 'http://localhost:5173/preview', control: false }),
      timeoutMs: 5000,
      expectedControlEpoch: 0,
    });
    expect(previewRes.ok).toBe(true);
    const previewOpened = JSON.parse(previewRes.resultJson!);
    expect(previewOpened.controlled).toBe(false);
    expect(materializeEvents[0]?.controlled).toBe(false);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(controller.isSurfaceControlled(previewOpened.surface_key)).toBe(false);
    expect(wcMap.get(previewOpened.surface_key)?.debugger.isAttached()).toBe(false);

    // 2. 默认 open(control: true) 启动即受控；收到 Daemon standby 指令后切为灰色 agent_standby，且依旧硬屏蔽人工点击与键盘输入。
    const ctrlRes = await controller.executeCommand({
      requestId: 'open-ctrl',
      sessionId: 'sess-p',
      tabId: '',
      action: 'open',
      payloadJson: JSON.stringify({ url: 'http://localhost:5173/app' }),
      timeoutMs: 5000,
      expectedControlEpoch: 0,
    });
    expect(ctrlRes.ok).toBe(true);
    const ctrlOpened = JSON.parse(ctrlRes.resultJson!);
    const ctrlSurface = ctrlOpened.surface_key as BrowserSurfaceKey;
    const ctrlWc = wcMap.get(ctrlSurface)!;

    await controller.handleDaemonDirective('sess-p', ctrlOpened.tab_id, 'standby');
    expect(stateEvents.at(-1)?.controlState).toBe('agent_standby');
    expect(hideVirtualCursor).toHaveBeenCalledWith(ctrlSurface);
    expect(setSurfaceDofMode).toHaveBeenLastCalledWith(ctrlSurface, 'agent_standby');
    expect(controller.isSurfaceControlled(ctrlSurface)).toBe(true);

    const standbyClick = { preventDefault: vi.fn() };
    const standbyKey = { preventDefault: vi.fn() };
    ctrlWc.emit('before-mouse-event', standbyClick, { type: 'mouseDown', button: 'left', x: 50, y: 50 });
    ctrlWc.emit('before-input-event', standbyKey, { type: 'keyDown', key: 'a' });
    expect(standbyClick.preventDefault).toHaveBeenCalledTimes(1);
    expect(standbyKey.preventDefault).toHaveBeenCalledTimes(1);

    // 3. 新回合再次执行 snapshot：自动从灰色 agent_standby 重新点亮回绿色 agent_controlled。
    const wakeSnap = await controller.executeCommand({
      requestId: 'wake-snap',
      sessionId: 'sess-p',
      tabId: '',
      action: 'snapshot',
      payloadJson: '{}',
      timeoutMs: 5000,
      expectedControlEpoch: ctrlOpened.control_epoch,
    });
    expect(wakeSnap.ok).toBe(true);
    expect(stateEvents.at(-1)?.controlState).toBe('agent_controlled');
    expect(setSurfaceDofMode).toHaveBeenLastCalledWith(ctrlSurface, 'agent_controlled');

    // 4. close_tab(keep_open: true) 仅取消 AI 控制权，保留视图不销毁。
    const releaseOnly = await controller.executeCommand({
      requestId: 'release-keep',
      sessionId: 'sess-p',
      tabId: ctrlOpened.tab_id,
      action: 'close_tab',
      payloadJson: JSON.stringify({ keep_open: true }),
      timeoutMs: 5000,
      expectedControlEpoch: ctrlOpened.control_epoch,
    });
    expect(releaseOnly.ok).toBe(true);
    expect(JSON.parse(releaseOnly.resultJson!)).toMatchObject({ closed: false, released: true });
    expect(disposeView).not.toHaveBeenCalledWith(ctrlSurface);
    expect(controller.isSurfaceControlled(ctrlSurface)).toBe(false);
  });

  it('lists all open session tabs and auto-attaches idle or hydratedLazy user tabs without manual handoff while preserving pause guard', async () => {
    const wcMap = new Map<BrowserSurfaceKey, ReturnType<typeof createMockWebContents>>();
    const stateEvents: BrowserControlStateEvent[] = [];
    const materializeEvents: BrowserTabMaterializeEvent[] = [];
    const onTabListChanged = vi.fn();
    const disposeView = vi.fn((k: BrowserSurfaceKey) => {
      wcMap.delete(k);
    });
    const ensureUserSurface = vi.fn((k: BrowserSurfaceKey) => {
      const existing = wcMap.get(k);
      if (existing) return existing;
      const wc = createMockWebContents('');
      wcMap.set(k, wc);
      return wc;
    });

    const surfaces = {
      setHooks: vi.fn(),
      getWebContents: (k: BrowserSurfaceKey) => wcMap.get(k) ?? null,
      getSurfaceBounds: () => ({ x: 0, y: 0, width: 1024, height: 720 }),
      listSurfaces: () =>
        Array.from(wcMap.entries()).map(([paneKey, wc]) => ({
          paneKey,
          url: wc.getURL(),
          title: wc.getTitle(),
          ownerSessionSafeKey: null,
        })),
      ensureIsolatedSurface: (k: BrowserSurfaceKey) => {
        const wc = createMockWebContents();
        wcMap.set(k, wc);
        return wc;
      },
      ensureUserSurface,
      ensureSurfaceRenderableOffscreen: vi.fn(),
      disposeView,
      setSurfaceDofMode: vi.fn(),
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
            width: 1024,
            height: 720,
            insetPx: 0,
          });
        });
      },
      onElementAnnotated: vi.fn(),
      onTabListChanged,
    });
    controller.setActiveSession('sess-auto');

    const liveKey = 's:sess-auto::pane-0::tab-1' as BrowserSurfaceKey;
    const lazyKey = 's:sess-auto::pane-0::tab-2' as BrowserSurfaceKey;
    const otherSessionKey = 's:sess-other::pane-0::tab-1' as BrowserSurfaceKey;
    wcMap.set(liveKey, createMockWebContents('http://localhost:5173/orders'));

    controller.syncSessionTabs('sess-auto', [
      {
        tabId: 'tab-1',
        surfaceKey: liveKey,
        paneKey: 'pane-0',
        url: 'http://localhost:5173/orders',
        title: '订单页',
        preset: 'fill',
        active: true,
        hydratedLazy: false,
      },
      {
        tabId: 'tab-2',
        surfaceKey: lazyKey,
        paneKey: 'pane-0',
        url: 'http://localhost:5173/settings',
        title: '设置页',
        preset: 'fill',
        active: false,
        hydratedLazy: true,
      },
    ]);
    controller.syncSessionTabs('sess-other', [
      {
        tabId: 'tab-1',
        surfaceKey: otherSessionKey,
        paneKey: 'pane-0',
        url: 'http://localhost:3000/other',
        title: '其他会话页',
        preset: 'fill',
        active: true,
      },
    ]);
    expect(onTabListChanged).toHaveBeenCalledTimes(2);
    expect(controller.listReportedStates().some((item) => item.tabId === 'tab-2' && item.controlState === 'idle')).toBe(true);

    // 1. list_tabs 仅返回当前会话的两个已打开标签（零跨会话串味）
    const listRes = await controller.executeCommand({
      requestId: 'list-1',
      sessionId: 'sess-auto',
      tabId: '',
      action: 'list_tabs',
      payloadJson: '{}',
      timeoutMs: 5000,
      expectedControlEpoch: 0,
    });
    expect(listRes.ok).toBe(true);
    const listedTabs = JSON.parse(listRes.resultJson!).tabs as Array<Record<string, unknown>>;
    expect(listedTabs).toHaveLength(2);
    expect(listedTabs[0]).toMatchObject({
      tab_id: 'tab-1',
      url: 'http://localhost:5173/orders',
      control_state: 'idle',
      active: true,
      hydrated_lazy: false,
    });
    expect(listedTabs[1]).toMatchObject({
      tab_id: 'tab-2',
      url: 'http://localhost:5173/settings',
      control_state: 'idle',
      hydrated_lazy: true,
    });

    // 2. 直接对 idle 的已加载用户标签 tab-1 发起 snapshot（无需人工 handoff）
    const snapLive = await controller.executeCommand({
      requestId: 'snap-live',
      sessionId: 'sess-auto',
      tabId: 'tab-1',
      action: 'snapshot',
      payloadJson: '{}',
      timeoutMs: 5000,
      expectedControlEpoch: 0,
    });
    expect(snapLive.ok).toBe(true);
    expect(controller.isSurfaceControlled(liveKey)).toBe(true);
    expect(stateEvents.at(-1)).toMatchObject({
      tabId: 'tab-1',
      handedOffFromUser: true,
      controlState: 'agent_controlled',
    });
    expect(materializeEvents.some((ev) => ev.tabId === 'tab-1' && ev.preserveExistingUrl === true)).toBe(true);

    // 3. 用户点击暂停后，仍严格遵循 PAUSED_BY_HUMAN，不会静默重新接管
    await controller.setTabControlState(liveKey, 'pause', 'sess-auto');
    const blockedAfterPause = await controller.executeCommand({
      requestId: 'snap-blocked',
      sessionId: 'sess-auto',
      tabId: 'tab-1',
      action: 'snapshot',
      payloadJson: '{}',
      timeoutMs: 5000,
      expectedControlEpoch: 0,
    });
    expect(blockedAfterPause.ok).toBe(false);
    expect(blockedAfterPause.errorCode).toBe('PAUSED_BY_HUMAN');

    // 4. 直接对 hydratedLazy 用户标签 tab-2 发起 snapshot：自动按用户分区拉起表面、加载 URL 并附着控制
    const snapLazy = await controller.executeCommand({
      requestId: 'snap-lazy',
      sessionId: 'sess-auto',
      tabId: 'tab-2',
      action: 'snapshot',
      payloadJson: '{}',
      timeoutMs: 5000,
      expectedControlEpoch: 0,
    });
    expect(snapLazy.ok).toBe(true);
    expect(ensureUserSurface).toHaveBeenCalledWith(
      lazyKey,
      'sess-auto',
      expect.objectContaining({ width: 1024, height: 720 }),
      { hiddenOffscreen: false },
    );
    expect(wcMap.get(lazyKey)?.getURL()).toBe('http://localhost:5173/settings');

    // 5. close_tab 仅释放控制权，绝不销毁用户的 tab-2 页面
    const closeUserTab = await controller.executeCommand({
      requestId: 'close-user-tab',
      sessionId: 'sess-auto',
      tabId: 'tab-2',
      action: 'close_tab',
      payloadJson: '{}',
      timeoutMs: 5000,
      expectedControlEpoch: 0,
    });
    expect(closeUserTab.ok).toBe(true);
    expect(JSON.parse(closeUserTab.resultJson!)).toMatchObject({ closed: false, released: true });
    expect(disposeView).not.toHaveBeenCalledWith(lazyKey);
  });
});

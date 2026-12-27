import { EventEmitter } from 'node:events';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  session: { fromPartition: vi.fn() },
  shell: { openExternal: vi.fn() },
  WebContentsView: class {},
  nativeImage: {
    createFromBuffer: () => ({
      isEmpty: () => false,
      getSize: () => ({ width: 800, height: 600 }),
      resize: function () {
        return this;
      },
      toJPEG: () => Buffer.from([0xff, 0xd8, 0xff]),
      toPNG: () => Buffer.alloc(16),
    }),
  },
}));
vi.mock('electron-context-menu', () => ({
  default: vi.fn(() => vi.fn()),
}));

import {
  BrowserAutomationController,
  type BrowserSurfaceManager,
  type BrowserSurfaceManagerHooks,
  type IncomingBrowserCommand,
} from '../../../src/main/browser';
import type {
  BrowserControlStateEvent,
  BrowserSurfaceKey,
} from '../../../src/shared/types/browser';

let reqSeq = 1;
function makeCmd(
  action: string,
  payload: Record<string, unknown>,
  sessionId = 's1',
  tabId = '',
  timeoutMs = 5000,
): IncomingBrowserCommand {
  return {
    requestId: `req_${reqSeq++}`,
    sessionId,
    tabId,
    action,
    payloadJson: JSON.stringify(payload),
    timeoutMs,
    expectedControlEpoch: 0,
  };
}

function createRichMockWebContents(initialUrl = 'https://example.com') {
  const emitter = new EventEmitter();
  const debuggerEmitter = new EventEmitter();
  let attached = false;
  let currentUrl = initialUrl;
  let scrollTop = 0;

  const sendCommand = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === 'Accessibility.getFullAXTree') {
      return {
        nodes: [
          { nodeId: '1', role: { value: 'RootWebArea' }, childIds: ['2', '3'] },
          { nodeId: '2', role: { value: 'button' }, name: { value: 'Open' }, backendDOMNodeId: 10 },
          { nodeId: '3', role: { value: 'generic' }, name: { value: 'Feed' }, backendDOMNodeId: 20 },
        ],
      };
    }
    if (method === 'DOM.getBoxModel') {
      return { model: { content: [20, 40, 120, 40, 120, 80, 20, 80] } };
    }
    if (method === 'DOM.resolveNode') {
      return { object: { objectId: `obj_${String(params?.backendNodeId ?? 1)}` } };
    }
    if (method === 'Runtime.evaluate') {
      const expr = String(params?.expression ?? '');
      if (expr.includes('getBoundingClientRect')) {
        return { result: { value: { x: 150, y: 220 } } };
      }
      if (expr.includes('jumpTo')) {
        scrollTop = expr.includes('"bottom"') ? 900 : scrollTop + 300;
        return { result: { value: { moved: true, movedY: 300, sx: 0, sy: scrollTop, maxX: 0, maxY: 900 } } };
      }
      if (expr.includes('isScrollable')) {
        return { result: { value: { sx: 0, sy: scrollTop, maxX: 0, maxY: 900 } } };
      }
      return { result: { objectId: 'obj_eval_1', type: 'object' } };
    }
    if (method === 'Runtime.callFunctionOn') {
      const decl = String(params?.functionDeclaration ?? '');
      if (decl.includes('SELECT')) {
        return { result: { value: { ok: true, selected_values: ['pro'], selected_labels: ['Pro Plan'] } } };
      }
      return { result: { objectId: 'obj_file_input' } };
    }
    return {};
  });

  return Object.assign(emitter, {
    isDestroyed: () => false,
    isDevToolsOpened: () => false,
    getURL: () => currentUrl,
    setURL: (u: string) => {
      currentUrl = u;
    },
    getTitle: () => 'Rich Page',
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
  });
}

describe('BrowserAutomationController v2 (YOLO, human actions, scroll & temp release)', () => {
  function setup() {
    const wcMap = new Map<BrowserSurfaceKey, ReturnType<typeof createRichMockWebContents>>();
    const stateEvents: BrowserControlStateEvent[] = [];
    let hooks: BrowserSurfaceManagerHooks = {};

    const surfaces = {
      setHooks: vi.fn((h: BrowserSurfaceManagerHooks) => {
        hooks = h;
      }),
      getWebContents: (k: BrowserSurfaceKey) => wcMap.get(k) ?? null,
      getSurfaceBounds: () => ({ x: 0, y: 0, width: 1000, height: 700 }),
      isSurfaceVisualPacingEnabled: () => false,
      pulseVirtualCursorScroll: vi.fn(),
      ensureIsolatedSurface: (k: BrowserSurfaceKey) => {
        const wc = createRichMockWebContents();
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
        if (ev.background) return;
        queueMicrotask(() => {
          controller.ackTabMaterialized(ev.requestId, ev.surfaceKey, {
            x: 0,
            y: 0,
            width: 1000,
            height: 700,
            insetPx: 0,
          });
        });
      },
      onElementAnnotated: vi.fn(),
    });

    return { controller, wcMap, stateEvents, getHooks: () => hooks };
  }

  it('allows all cross-domain navigations in YOLO mode and permits 302 redirects / subdomains in standard mode', async () => {
    const { controller, wcMap, getHooks } = setup();

    const stdOpen = await controller.executeCommand(
      makeCmd('open', { url: 'https://baidu.com', _approved_host: 'baidu.com', _yolo_mode: false }, 's-std'),
    );
    expect(stdOpen.ok).toBe(true);
    const stdKey = JSON.parse(stdOpen.resultJson!).surface_key as BrowserSurfaceKey;
    expect(controller.isControlledNavigationAllowed(stdKey, 'https://www.baidu.com/s')).toBe(true);
    expect(
      controller.isControlledNavigationAllowed(stdKey, 'https://sso.other-auth.com/login', { isRedirect: false }),
    ).toBe(false);
    expect(
      controller.isControlledNavigationAllowed(stdKey, 'https://sso.other-auth.com/login', { isRedirect: true }),
    ).toBe(true);

    const yoloOpen = await controller.executeCommand(
      makeCmd('open', { url: 'https://github.com', _yolo_mode: true }, 's-yolo'),
    );
    expect(yoloOpen.ok).toBe(true);
    const yoloMeta = JSON.parse(yoloOpen.resultJson!);
    const yoloKey = yoloMeta.surface_key as BrowserSurfaceKey;
    expect(controller.isControlledNavigationAllowed(yoloKey, 'https://accounts.google.com/o/oauth2')).toBe(true);

    // 点击触发 target="_blank" 时，click 返回结果同步携带 opened_tab。
    const wc = wcMap.get(yoloKey)!;
    wc.debugger.sendCommand.mockImplementationOnce(async (method: string, params?: Record<string, unknown>) => {
      if (method === 'Input.dispatchMouseEvent' && params?.type === 'mouseReleased') {
        getHooks().onControlledWindowOpen?.(yoloKey, 'https://docs.verdor.dev/guide', 'foreground-tab');
      }
      return {};
    });
    // 让 mouseMoved / mousePressed 正常通过，mouseReleased 触发新标签。
    wc.debugger.sendCommand.mockImplementation(async (method: string, params?: Record<string, unknown>) => {
      if (method === 'Input.dispatchMouseEvent' && params?.type === 'mouseReleased') {
        getHooks().onControlledWindowOpen?.(yoloKey, 'https://docs.verdor.dev/guide', 'foreground-tab');
      }
      return {};
    });
    const clickRes = await controller.executeCommand(
      makeCmd('click', { ratio_x: 0.5, ratio_y: 0.5, _yolo_mode: true }, 's-yolo', yoloMeta.tab_id),
    );
    expect(clickRes.ok).toBe(true);
    expect(JSON.parse(clickRes.resultJson!).opened_tab?.url).toBe('https://docs.verdor.dev/guide');
  });

  it('supports enhanced scroll, hover, drag, select, upload_file and JS dialog handling', async () => {
    const { controller, wcMap } = setup();
    const openRes = await controller.executeCommand(
      makeCmd('open', { url: 'https://example.com', _yolo_mode: true }),
    );
    const { tab_id: tabId, surface_key: surfaceKey } = JSON.parse(openRes.resultJson!);
    const wc = wcMap.get(surfaceKey)!;

    const scrollRes = await controller.executeCommand(
      makeCmd('scroll', { direction: 'down', amount_px: 300, ratio_x: 0.4, ratio_y: 0.6 }, 's1', tabId),
    );
    expect(scrollRes.ok).toBe(true);
    expect(JSON.parse(scrollRes.resultJson!)).toMatchObject({ actually_moved: true, scroll_y: 300 });

    const hoverRes = await controller.executeCommand(
      makeCmd('hover', { selector: '.menu-trigger', hold_ms: 10 }, 's1', tabId),
    );
    expect(hoverRes.ok).toBe(true);

    const dragRes = await controller.executeCommand(
      makeCmd('drag', { from_ratio_x: 0.2, from_ratio_y: 0.5, to_ratio_x: 0.8, to_ratio_y: 0.5, steps: 5 }, 's1', tabId),
    );
    expect(dragRes.ok).toBe(true);

    const selRes = await controller.executeCommand(
      makeCmd('select', { selector: '#plan', value: 'pro' }, 's1', tabId),
    );
    expect(selRes.ok).toBe(true);
    expect(JSON.parse(selRes.resultJson!).selected_values).toEqual(['pro']);

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'verdor-upload-'));
    const realFile = path.join(tmpDir, 'sample.txt');
    const symFile = path.join(tmpDir, 'link.txt');
    await fs.writeFile(realFile, 'hello');
    await fs.symlink(realFile, symFile);
    try {
      const upOk = await controller.executeCommand(
        makeCmd('upload_file', { selector: 'input[type="file"]', paths: [realFile] }, 's1', tabId),
      );
      expect(upOk.ok).toBe(true);
      expect(JSON.parse(upOk.resultJson!).file_names).toEqual(['sample.txt']);

      const upSym = await controller.executeCommand(
        makeCmd('upload_file', { selector: 'input[type="file"]', paths: [symFile] }, 's1', tabId),
      );
      expect(upSym.ok).toBe(false);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }

    wc.debugger.emit('message', {}, 'Page.javascriptDialogOpening', {
      type: 'confirm',
      message: 'Delete item?',
    });
    const blockedClick = await controller.executeCommand(
      makeCmd('click', { ratio_x: 0.5, ratio_y: 0.5 }, 's1', tabId),
    );
    expect(blockedClick.ok).toBe(false);
    expect(blockedClick.errorCode).toBe('DIALOG_OPEN');

    const dlgRes = await controller.executeCommand(
      makeCmd('handle_dialog', { accept: true }, 's1', tabId),
    );
    expect(dlgRes.ok).toBe(true);
    expect(JSON.parse(dlgRes.resultJson!).accepted).toBe(true);
  });

  it('handles temporary_release in-turn resume, post-turn completion signal, and next-turn auto-reclaim', async () => {
    const { controller, wcMap, stateEvents } = setup();
    const openRes = await controller.executeCommand(
      makeCmd('open', { url: 'https://login.example.com', _yolo_mode: true }, 's-tr'),
    );
    const { tab_id: tabId, surface_key: surfaceKey } = JSON.parse(openRes.resultJson!);
    const wc = wcMap.get(surfaceKey)!;

    const waitPromise = controller.executeCommand(
      makeCmd('temporary_release', { reason: '请完成账号登录' }, 's-tr', tabId, 0),
    );
    await new Promise((r) => setTimeout(r, 15));
    expect(stateEvents.at(-1)?.pauseReason).toBe('temp_release:请完成账号登录');

    wc.setURL('https://app.example.com/home');
    await controller.setTabControlState(surfaceKey, 'resume', 's-tr');
    const resumed = await waitPromise;
    expect(resumed.ok).toBe(true);
    expect(JSON.parse(resumed.resultJson!).url).toBe('https://app.example.com/home');

    const cancelledCmd = makeCmd('temporary_release', { reason: '请输入短信验证码' }, 's-tr', tabId, 0);
    const cancelledPromise = controller.executeCommand(cancelledCmd);
    await new Promise((r) => setTimeout(r, 15));
    controller.cancelCommand(cancelledCmd.requestId, 'caller_cancelled');
    const cancelledOut = await cancelledPromise;
    expect(cancelledOut.ok).toBe(false);

    // 用户若未点击恢复而直接在下一轮发消息调用浏览器动作，也会自动接管回 agent_controlled
    const autoReclaimSnap = await controller.executeCommand(
      makeCmd('snapshot', {}, 's-tr', tabId),
    );
    expect(autoReclaimSnap.ok).toBe(true);

    // 再次验证对话结束后点击「完成并继续」上报 temp_release_completed 信号
    const cmd3 = makeCmd('temporary_release', { reason: '请完成二次验证' }, 's-tr', tabId, 0);
    const p3 = controller.executeCommand(cmd3);
    await new Promise((r) => setTimeout(r, 15));
    controller.cancelCommand(cmd3.requestId, 'turn_ended');
    await p3;
    await controller.setTabControlState(surfaceKey, 'resume', 's-tr');
    expect(
      stateEvents.some((e) => e.pauseReason === 'temp_release_completed:请完成二次验证'),
    ).toBe(true);
  });
});

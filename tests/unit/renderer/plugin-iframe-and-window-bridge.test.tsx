// @vitest-environment node
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computePluginOriginHash,
  type PluginWindowBootstrapPayload,
  type PluginWindowPreloadApi,
} from '@shared/types/index';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useState: ((...a: Parameters<typeof actual.useState>) =>
      hookBridge.current ? hookBridge.current.useState(...a) : actual.useState(...a)) as typeof actual.useState,
    useMemo: ((...a: Parameters<typeof actual.useMemo>) =>
      hookBridge.current ? hookBridge.current.useMemo(...a) : actual.useMemo(...a)) as typeof actual.useMemo,
    useCallback: ((...a: Parameters<typeof actual.useCallback>) =>
      hookBridge.current ? hookBridge.current.useCallback(...a) : actual.useCallback(...a)) as typeof actual.useCallback,
    useRef: ((...a: Parameters<typeof actual.useRef>) =>
      hookBridge.current ? hookBridge.current.useRef(...a) : actual.useRef(...a)) as typeof actual.useRef,
    useEffect: ((...a: Parameters<typeof actual.useEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useEffect(...a)) as typeof actual.useEffect,
    useLayoutEffect: ((...a: Parameters<typeof actual.useEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useLayoutEffect(...a)) as typeof actual.useLayoutEffect,
    useContext: ((...a: Parameters<typeof actual.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...a) : actual.useContext(...a)) as typeof actual.useContext,
  };
  return { ...wrapped, default: wrapped };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (s: unknown) => unknown) =>
      selector ? selector(store.getState()) : store.getState();
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import {
  PLUGIN_IFRAME_CHANNEL,
  PluginIframeHost,
  isAllowedPluginIframeMessageOrigin,
  resolvePluginIframeSandbox,
} from '@/features/plugins/PluginIframeHost';
import {
  PLUGIN_WINDOW_BRIDGE_CHANNEL,
  createPluginWindowIframeMessageHandler,
} from '@/plugin-window-host/windowBridge';
import {
  resetVerdorClientForTests,
  setSimulatedRuntimeOverride,
  setVerdorClientForTests,
} from '@/platform/runtime';
import { usePluginStore } from '@/stores/plugin.store';

function installMiniWindowBus() {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const fakeWindow = {
    location: { origin: 'https://app.verdor.dev' },
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener: (type: string, fn: (event: unknown) => void) => {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener: (type: string, fn: (event: unknown) => void) => {
      listeners.get(type)?.delete(fn);
    },
    dispatch: (type: string, event: unknown) => {
      for (const fn of listeners.get(type) ?? []) {
        fn(event);
      }
    },
  };
  (globalThis as unknown as { window?: unknown }).window = fakeWindow;
  return fakeWindow;
}

function createBridgeBootstrap(): PluginWindowBootstrapPayload {
  const hash = computePluginOriginHash('daemon-1', 'demo-plugin');
  return {
    windowId: 'node-1::demo-plugin::inspector',
    role: 'window',
    nodeId: 'node-1',
    daemonId: 'daemon-1',
    pluginId: 'demo-plugin',
    pluginDisplayName: 'Demo Inspector',
    pluginIcon: 'puzzle',
    windowKey: 'inspector',
    preset: 'panel',
    uiMode: 'html',
    chromeMode: 'standard',
    title: 'Inspector',
    viewId: 'main',
    entry: './ui/index.html',
    iframeUrl: `verdor-plugin://${hash}/index.html`,
    expectedOrigin: `verdor-plugin://${hash}`,
    workspaceRoot: '/repo',
    sessionId: 'sess-1',
    deviceAlias: 'Mac Studio',
    deviceColorToken: 'lapis',
    connectedDeviceCount: 2,
    palette: 'qinqi',
    theme: 'light',
    motionMode: 'full',
    reducedMotion: false,
    powerState: 'ac',
    focused: true,
    alwaysOnTop: false,
    resizable: true,
    allowDockToRightSide: true,
    autoOpenedNotice: false,
    autoPopupSuppressed: false,
    locale: 'zh-CN',
    capabilities: { independentOsWindow: true, pixelClickThrough: true, pointerVectorGranted: true },
  };
}

describe('Dual-runtime PluginIframeHost sandbox & WindowHostBridge allowlist', () => {
  beforeEach(() => {
    usePluginStore.getState().reset();
    installMiniWindowBus();
  });

  afterEach(() => {
    setSimulatedRuntimeOverride(null);
    resetVerdorClientForTests();
    delete (globalThis as unknown as { window?: unknown }).window;
  });

  it('enforces Electron 26-hex allow-same-origin vs Web SPA strict allow-scripts without allow-same-origin', () => {
    const hash = computePluginOriginHash('daemon-1', 'demo-plugin');
    const registeredUrl = `verdor-plugin://${hash}/index.html`;

    expect(resolvePluginIframeSandbox('electron', registeredUrl)).toBe(
      'allow-scripts allow-same-origin',
    );
    expect(resolvePluginIframeSandbox('electron', 'verdor-plugin://demo-plugin/index.html')).toBe(
      'allow-scripts',
    );
    expect(resolvePluginIframeSandbox('web', registeredUrl)).toBe('allow-scripts');
    expect(resolvePluginIframeSandbox('web', 'https://app.verdor.dev/plugins/demo/ui/index.html')).toBe(
      'allow-scripts',
    );

    expect(
      isAllowedPluginIframeMessageOrigin({
        runtime: 'electron',
        sandbox: 'allow-scripts allow-same-origin',
        eventOrigin: `verdor-plugin://${hash}`,
        expectedOrigin: `verdor-plugin://${hash}`,
      }),
    ).toBe(true);
    expect(
      isAllowedPluginIframeMessageOrigin({
        runtime: 'electron',
        sandbox: 'allow-scripts allow-same-origin',
        eventOrigin: 'null',
        expectedOrigin: `verdor-plugin://${hash}`,
      }),
    ).toBe(false);
    expect(
      isAllowedPluginIframeMessageOrigin({
        runtime: 'electron',
        sandbox: 'allow-scripts allow-same-origin',
        eventOrigin: `verdor-plugin://${computePluginOriginHash('daemon-1', 'evil-plugin')}`,
        expectedOrigin: `verdor-plugin://${hash}`,
      }),
    ).toBe(false);
    expect(
      isAllowedPluginIframeMessageOrigin({
        runtime: 'web',
        sandbox: 'allow-scripts',
        eventOrigin: 'null',
        expectedOrigin: 'https://app.verdor.dev',
      }),
    ).toBe(true);
  });

  it('renders Electron vs Web sandbox attributes and routes whitelisted WindowHostBridge messages', async () => {
    const bus = installMiniWindowBus();
    const openSpy = vi.fn().mockResolvedValue({ ok: true });
    const listSpy = vi.fn().mockResolvedValue({ windows: [], overlaysHidden: false });
    const hash = computePluginOriginHash('daemon-1', 'demo-plugin');

    setSimulatedRuntimeOverride('electron');
    setVerdorClientForTests({
      buildPluginAssetUrl: vi.fn().mockResolvedValue({
        url: `verdor-plugin://${hash}/index.html`,
        expectedOrigin: `verdor-plugin://${hash}`,
        originHash: hash,
      }),
      openPluginWindow: openSpy,
      listPluginWindows: listSpy,
    } as never);

    const harness = mountHookHarness(hookBridge, PluginIframeHost, {
      pluginId: 'demo-plugin',
      daemonId: 'daemon-1',
      slot: 'compact',
    });
    const iframeEl = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'plugin-iframe-host',
    )!;
    expect(iframeEl.props.sandbox).toBe('allow-scripts allow-same-origin');

    const fakeIframeWin = { postMessage: vi.fn() } as unknown as Window;
    const iframeRefObj = iframeEl.props.ref as { current: unknown } | undefined;
    if (iframeRefObj) {
      iframeRefObj.current = { contentWindow: fakeIframeWin };
    }

    // 跨插件伪造源消息必须被拦截
    bus.dispatch('message', {
      origin: `verdor-plugin://${computePluginOriginHash('daemon-1', 'other-plugin')}`,
      source: fakeIframeWin,
      data: { channel: PLUGIN_IFRAME_CHANNEL, id: 'spoof', type: 'window:open', payload: { windowKey: 'x' } },
    });
    expect(openSpy).not.toHaveBeenCalled();

    // 非白名单消息拦截并回复 UNSUPPORTED_MESSAGE_TYPE
    bus.dispatch('message', {
      origin: `verdor-plugin://${hash}`,
      source: fakeIframeWin,
      data: { channel: PLUGIN_IFRAME_CHANNEL, id: 'bad-1', type: 'host:approveAll', payload: {} },
    });
    expect(fakeIframeWin.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: PLUGIN_IFRAME_CHANNEL,
        id: 'bad-1',
        type: 'host:response',
        payload: { ok: false, error: 'UNSUPPORTED_MESSAGE_TYPE' },
      }),
      `verdor-plugin://${hash}`,
    );

    // 合法同源 window:open 透传
    bus.dispatch('message', {
      origin: `verdor-plugin://${hash}`,
      source: fakeIframeWin,
      data: {
        channel: PLUGIN_IFRAME_CHANNEL,
        id: 'open-1',
        type: 'window:open',
        payload: { windowKey: 'wardrobe', preset: 'panel', title: 'Wardrobe' },
      },
    });
    await Promise.resolve();
    expect(openSpy).toHaveBeenCalledWith(
      expect.objectContaining({ pluginId: 'demo-plugin', windowKey: 'wardrobe', preset: 'panel' }),
    );
    harness.unmount();

    // 纯 Web 运行时锁死 sandbox="allow-scripts"
    setSimulatedRuntimeOverride('web');
    const webHarness = mountHookHarness(hookBridge, PluginIframeHost, {
      pluginId: 'demo-plugin',
      daemonId: 'daemon-1',
      slot: 'compact',
    });
    const webIframe = findElement(
      webHarness.getTree(),
      (el) => el.props['data-slot'] === 'plugin-iframe-host',
    )!;
    expect(webIframe.props.sandbox).toBe('allow-scripts');
    webHarness.unmount();
  });

  it('validates WindowHostBridge origin & allowlist in standalone window shell handler', () => {
    const api = {
      beginDrag: vi.fn(),
      endDrag: vi.fn(),
      subscribePointerVector: vi.fn().mockResolvedValue({ granted: true }),
      requestComposeQuote: vi.fn().mockResolvedValue(undefined),
    } as unknown as PluginWindowPreloadApi;
    const bootstrap = createBridgeBootstrap();
    const fakeIframeWin = { postMessage: vi.fn() } as unknown as Window;
    const handler = createPluginWindowIframeMessageHandler({
      getIframeWindow: () => fakeIframeWin,
      expectedOrigin: bootstrap.expectedOrigin,
      bootstrap,
      api,
    });

    handler({
      origin: 'https://evil.example',
      source: fakeIframeWin,
      data: { channel: PLUGIN_WINDOW_BRIDGE_CHANNEL, type: 'window:beginDrag' },
    } as unknown as MessageEvent);
    expect(api.beginDrag).not.toHaveBeenCalled();

    handler({
      origin: bootstrap.expectedOrigin,
      source: fakeIframeWin,
      data: { channel: PLUGIN_WINDOW_BRIDGE_CHANNEL, id: 'r1', type: 'ready' },
    } as unknown as MessageEvent);
    expect(fakeIframeWin.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: PLUGIN_WINDOW_BRIDGE_CHANNEL,
        type: 'host:windowContext',
        payload: expect.objectContaining({ pluginId: 'demo-plugin', windowKey: 'inspector', palette: 'qinqi' }),
      }),
      bootstrap.expectedOrigin,
    );

    handler({
      origin: bootstrap.expectedOrigin,
      source: fakeIframeWin,
      data: { channel: PLUGIN_WINDOW_BRIDGE_CHANNEL, type: 'window:beginDrag', payload: { pointerId: 3 } },
    } as unknown as MessageEvent);
    expect(api.beginDrag).toHaveBeenCalledWith({ pointerId: 3 });

    handler({
      origin: bootstrap.expectedOrigin,
      source: fakeIframeWin,
      data: {
        channel: PLUGIN_WINDOW_BRIDGE_CHANNEL,
        id: 'pv-1',
        type: 'window:subscribePointerVector',
        payload: { enabled: true },
      },
    } as unknown as MessageEvent);
    expect(api.subscribePointerVector).toHaveBeenCalledWith(true);
  });
});

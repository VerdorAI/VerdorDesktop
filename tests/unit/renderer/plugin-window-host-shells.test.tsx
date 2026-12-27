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

import { OverlayWindowShell } from '@/plugin-window-host/OverlayWindowShell';
import { PanelWindowShell } from '@/plugin-window-host/PanelWindowShell';
import { PopoverWindowShell } from '@/plugin-window-host/PopoverWindowShell';

function createStubPreloadApi(): PluginWindowPreloadApi {
  return {
    notifyReady: vi.fn().mockResolvedValue(null),
    onContext: vi.fn(() => () => {}),
    onDragState: vi.fn(() => () => {}),
    onPointerVector: vi.fn(() => () => {}),
    onMenuAction: vi.fn(() => () => {}),
    onQuitGuardState: vi.fn(() => () => {}),
    onPopoverDocument: vi.fn(() => () => {}),
    openWindow: vi.fn().mockResolvedValue({ ok: true }),
    updateWindow: vi.fn().mockResolvedValue({ ok: true }),
    closeWindow: vi.fn().mockResolvedValue({ ok: true, closedCount: 1 }),
    listWindows: vi.fn().mockResolvedValue([]),
    dockToRightSide: vi.fn().mockResolvedValue({ ok: true, pluginId: 'demo', windowKey: 'main' }),
    togglePin: vi.fn().mockResolvedValue({ ok: true, alwaysOnTop: true }),
    suppressAutoPopup: vi.fn().mockResolvedValue({
      ok: true,
      suppressed: true,
      suppressedAutoPopupPlugins: ['d1::demo'],
    }),
    focusMainWindow: vi.fn().mockResolvedValue(undefined),
    beginDrag: vi.fn(),
    endDrag: vi.fn(),
    setHitTestResult: vi.fn(),
    setInteractiveRegions: vi.fn().mockResolvedValue(undefined),
    setHitBitmap: vi.fn().mockResolvedValue(undefined),
    openPopover: vi.fn().mockResolvedValue({ ok: true }),
    closePopover: vi.fn().mockResolvedValue(undefined),
    setContextMenuItems: vi.fn().mockResolvedValue(undefined),
    showContextMenu: vi.fn().mockResolvedValue(undefined),
    subscribePointerVector: vi.fn().mockResolvedValue({ granted: true }),
    getPluginView: vi.fn().mockResolvedValue({ notModified: false, layoutUnchanged: false, patches: [] }),
    invokePluginAction: vi.fn().mockResolvedValue({ ok: true }),
    queryPluginData: vi.fn().mockResolvedValue({ notModified: false, etag: '', payloadJson: '', staleAfterMs: 0 }),
    requestUiNavigate: vi.fn().mockResolvedValue(undefined),
    requestComposeQuote: vi.fn().mockResolvedValue(undefined),
  };
}

function makeBootstrap(overrides: Partial<PluginWindowBootstrapPayload> = {}): PluginWindowBootstrapPayload {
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
    autoOpenedNotice: true,
    autoPopupSuppressed: false,
    locale: 'zh-CN',
    capabilities: { independentOsWindow: true, pixelClickThrough: true, pointerVectorGranted: true },
    ...overrides,
  };
}

describe('Standalone plugin-window.html host shells (panel / overlay / popover)', () => {
  beforeEach(() => {
    (globalThis as unknown as { window?: unknown }).window = {
      innerWidth: 800,
      innerHeight: 600,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
  });

  afterEach(() => {
    delete (globalThis as unknown as { window?: unknown }).window;
  });

  it('renders PanelWindowShell standard/frameless chrome, multi-device badge, auto-open suppress & QuitGuard', async () => {
    const api = createStubPreloadApi();
    const harness = mountHookHarness(hookBridge, PanelWindowShell, {
      bootstrap: makeBootstrap(),
      api,
      dragState: null,
      pointerVector: null,
      lastMenuAction: null,
      quitGuardState: {
        phase: 'armed',
        platform: 'darwin',
        sequence: 1,
        startedAt: Date.now(),
        expiresAt: Date.now() + 1200,
        holdDurationMs: 700,
        doubleTapWindowMs: 1200,
        holdProgress: 0,
        confirmReason: null,
      },
    });

    expect(
      findElement(harness.getTree(), (el) => el.props['data-slot'] === 'plugin-panel-identity-badge'),
    ).not.toBeNull();
    expect(
      findElement(harness.getTree(), (el) => el.props['data-slot'] === 'plugin-panel-device-badge'),
    ).not.toBeNull();
    expect(
      findElement(harness.getTree(), (el) => el.props['data-slot'] === 'plugin-panel-quit-guard-banner'),
    ).not.toBeNull();

    const suppressBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'plugin-panel-suppress-auto-btn',
    )!;
    await (suppressBtn.props.onClick as () => Promise<void>)();
    expect(api.suppressAutoPopup).toHaveBeenCalledTimes(1);

    const dockBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'plugin-panel-dock-btn',
    )!;
    (dockBtn.props.onClick as () => void)();
    expect(api.dockToRightSide).toHaveBeenCalledTimes(1);

    harness.rerender({
      bootstrap: makeBootstrap({ chromeMode: 'frameless' }),
      api,
      dragState: null,
      pointerVector: null,
      lastMenuAction: null,
      quitGuardState: null,
    });
    expect(
      findElement(harness.getTree(), (el) => el.props['data-slot'] === 'plugin-panel-frameless-capsule'),
    ).not.toBeNull();
    harness.unmount();
  });

  it('renders OverlayWindowShell Wayland capsule fallback and blocks forged approvals in PopoverWindowShell', () => {
    const api = createStubPreloadApi();
    const overlayHarness = mountHookHarness(hookBridge, OverlayWindowShell, {
      bootstrap: makeBootstrap({
        preset: 'overlay',
        uiMode: 'declarative',
        capabilities: {
          independentOsWindow: true,
          pixelClickThrough: false,
          pointerVectorGranted: false,
        },
      }),
      api,
      dragState: null,
      pointerVector: null,
      lastMenuAction: null,
    });
    const overlayEl = findElement(
      overlayHarness.getTree(),
      (el) => el.props['data-slot'] === 'plugin-overlay-window-shell',
    )!;
    expect(overlayEl.props['data-click-through']).toBe('capsule');
    expect(api.setHitTestResult).toHaveBeenCalledWith(true);

    (overlayEl.props.onContextMenu as (e: { preventDefault: () => void; clientX: number; clientY: number }) => void)({
      preventDefault: vi.fn(),
      clientX: 40,
      clientY: 50,
    });
    expect(api.showContextMenu).toHaveBeenCalledWith({ x: 40, y: 50 });
    overlayHarness.unmount();

    const popHarness = mountHookHarness(hookBridge, PopoverWindowShell, {
      api,
      payload: {
        nodeId: 'node-1',
        pluginId: 'demo-plugin',
        pluginDisplayName: 'Demo',
        windowKey: 'mascot',
        workspaceRoot: '/repo',
        sessionId: 'sess-1',
        placement: 'top',
        palette: 'qinqi',
        theme: 'light',
        motionMode: 'full',
        reducedMotion: false,
        locale: 'zh-CN',
        document: {
          viewId: 'popover',
          layoutHash: 'p1',
          dataRev: 1,
          title: 'Quick Card',
          subtitle: '',
          stateJson: '{}',
          root: {
            id: 'spoof-approve',
            kind: 'button',
            label: 'Fake Approve',
            actionId: 'fake',
            actionKind: 'resolve_approval',
            actionPayloadJson: '{}',
            children: [],
          },
          footerActions: [],
        },
      },
    });
    const rendererEl = findElement(
      popHarness.getTree(),
      (el) => typeof el.props.onAction === 'function',
    )!;
    (rendererEl.props.onAction as (a: { actionId: string; actionKind: string; payloadJson: string }) => void)({
      actionId: 'fake',
      actionKind: 'resolve_approval',
      payloadJson: '{}',
    });
    expect(api.invokePluginAction).not.toHaveBeenCalled();
    popHarness.unmount();
  });
});

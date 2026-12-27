// @vitest-environment node
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizePluginInfo, type PluginInfoDto } from '@shared/types/index';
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

import { buildCommandPaletteActionGroups } from '@/components/common/commandPaletteItems';
import {
  PluginFloatingPanelLayer,
  applyFloatingPanelResize,
  clampFloatingPanelRect,
  computeEdgeSnappedOverlayPosition,
} from '@/features/plugins/PluginFloatingPanelLayer';
import { RightSideCardHeader } from '@/features/right-side/RightSideCardHeader';
import {
  resetVerdorClientForTests,
  setSimulatedRuntimeOverride,
  setVerdorClientForTests,
} from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useUiStore } from '@/stores/ui.store';

function findAllElements(
  node: React.ReactNode,
  predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
  out: Array<React.ReactElement<Record<string, unknown>>> = [],
): Array<React.ReactElement<Record<string, unknown>>> {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) findAllElements(child, predicate, out);
    return out;
  }
  const el = node as React.ReactElement<Record<string, unknown>>;
  if (predicate(el)) out.push(el);
  findAllElements(el.props?.children as React.ReactNode, predicate, out);
  return out;
}

function makeWindowCapablePlugin(overrides: Partial<PluginInfoDto> = {}): PluginInfoDto {
  return normalizePluginInfo({
    pluginId: 'demo-panel-plugin',
    displayName: 'Demo Panel',
    description: 'Supports independent panel and overlay',
    version: '1.0.0',
    source: 'global',
    runtimeKind: 'wasm',
    state: 'ready',
    trusted: true,
    enabled: true,
    manifestHash: 'abc123',
    workspaceRoot: '/repo',
    abilitiesProvides: ['ui.right_side@v1', 'ui.sdui@v1', 'ui.window@v1'],
    abilitiesUses: ['host.window@v1'],
    permissions: ['window:manage', 'window:pointer_vector'],
    grantedPermissions: ['window:manage'],
    rightSide: {
      register: true,
      title: 'Demo Panel',
      icon: 'puzzle',
      uiMode: 'declarative',
      sheetEnabled: true,
      sheetPolicy: 'sheet-on-select',
    },
    windows: [
      {
        windowKey: 'inspector',
        preset: 'panel',
        title: 'Demo Inspector',
        icon: 'puzzle',
        allowPopOutFromTab: true,
        uiMode: 'declarative',
        viewId: 'main',
        defaultWidth: 480,
        defaultHeight: 420,
        resizable: true,
      },
      {
        windowKey: 'badge-overlay',
        preset: 'overlay',
        title: 'Demo Badge',
        icon: 'puzzle',
        uiMode: 'declarative',
        viewId: 'overlay',
        defaultWidth: 120,
        defaultHeight: 120,
        alwaysOnTop: true,
        transparent: true,
        clickThrough: 'dynamic_hit_test',
        snapToEdge: true,
      },
    ],
    ...overrides,
  });
}

describe('Right Side pop-out/dock state machine, Web floating layer & Command Palette governance', () => {
  beforeEach(() => {
    usePluginStore.getState().reset();
    useConnectionStore.setState({
      focusedNodeId: 'node-1',
      activeNodeId: 'node-1',
      devices: [],
      devicesById: {},
    });
    setSimulatedRuntimeOverride('web');
    setVerdorClientForTests({
      reportPluginWindowState: vi.fn().mockResolvedValue({ ok: true }),
      toggleAllPluginOverlays: vi.fn(async (req?: { hidden?: boolean }) => ({
        overlaysHidden:
          typeof req?.hidden === 'boolean'
            ? req.hidden
            : !usePluginStore.getState().pluginOverlaysHidden,
        affectedCount: 1,
      })),
      setPluginAutoPopupSuppressed: vi.fn(
        async (req: { pluginId: string; daemonId?: string; suppressed: boolean }) => ({
          ok: true,
          suppressed: req.suppressed,
          suppressedAutoPopupPlugins: req.suppressed
            ? [`${req.daemonId ?? 'local'}::${req.pluginId}`]
            : [],
        }),
      ),
    } as never);
  });

  afterEach(() => {
    setSimulatedRuntimeOverride(null);
    resetVerdorClientForTests();
  });

  it('pops out Right Side plugin tab to independent panel and docks it back seamlessly', async () => {
    const plugin = makeWindowCapablePlugin();
    usePluginStore.setState({ plugins: [plugin] });
    const ui = useUiStore.getState();
    ui.registerRightSidePluginSlot({
      pluginId: plugin.pluginId,
      register: true,
      title: 'Demo Panel',
      description: plugin.description,
      icon: 'puzzle',
      sheet: { enabled: true, policy: 'sheet-on-select', defaultWidthRatio: 0.75 },
      chromeMode: 'default',
      keepAlive: false,
      registeredViews: [],
      supportsBoardTracking: false,
    });
    ui.openPluginInPane(0, `plugin:${plugin.pluginId}`);

    const slot = useUiStore.getState().rightSidePluginSlots[`plugin:${plugin.pluginId}`]!;
    const pane = useUiStore.getState().panes[0];

    const harness = mountHookHarness(hookBridge, RightSideCardHeader, {
      paneIdx: 0,
      pane,
      effectiveActiveTab: slot.tabId,
      registeredPluginSlots: [slot],
      activePluginSlot: slot,
      isMobileViewport: false,
      isMobileFullscreenSheet: false,
      headerTitleRef: { current: null },
    });

    const popOutBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'right-plugin-pop-out-btn',
    );
    expect(popOutBtn).not.toBeNull();

    await (popOutBtn!.props.onClick as () => Promise<void>)();
    await Promise.resolve();

    expect(usePluginStore.getState().webFloatingWindows).toHaveLength(1);
    expect(usePluginStore.getState().webFloatingWindows[0]?.windowKey).toBe('inspector');
    expect(useUiStore.getState().panes[0].openPluginTabs).not.toContain(slot.tabId);
    harness.unmount();

    // 收拢回右侧栏：关闭浮动窗并重新激活右侧栏页签
    await usePluginStore.getState().dockPluginWindow({
      nodeId: 'node-1',
      pluginId: plugin.pluginId,
      windowKey: 'inspector',
    });
    expect(usePluginStore.getState().webFloatingWindows).toHaveLength(0);
    expect(useUiStore.getState().panes[0].activePluginTabId).toBe(slot.tabId);
    expect(useUiStore.getState().rightOpen).toBe(true);
  });

  it('clamps floating panel resize across all 8 directions and snaps overlay near viewport edges', () => {
    const vp = { width: 1200, height: 800 };

    const clampedMin = clampFloatingPanelRect({ x: 100, y: 100, width: 120, height: 80 }, vp, 'panel');
    expect(clampedMin.width).toBe(280);
    expect(clampedMin.height).toBe(240);

    const clampedMax = clampFloatingPanelRect({ x: 0, y: 0, width: 2000, height: 2000 }, vp, 'panel');
    expect(clampedMax.width).toBe(Math.round(1200 * 0.85));
    expect(clampedMax.height).toBe(Math.round(800 * 0.85));

    const resizedNw = applyFloatingPanelResize(
      { x: 300, y: 200, width: 400, height: 300 },
      'nw',
      -50,
      -40,
      vp,
    );
    expect(resizedNw).toEqual({ x: 250, y: 160, width: 450, height: 340 });

    const resizedSe = applyFloatingPanelResize(
      { x: 300, y: 200, width: 320, height: 260 },
      'se',
      -200,
      -200,
      vp,
    );
    expect(resizedSe.width).toBe(280);
    expect(resizedSe.height).toBe(240);

    const snapLeft = computeEdgeSnappedOverlayPosition({ x: 20, y: 300, width: 120, height: 120 }, vp);
    expect(snapLeft.dockedEdge).toBe('left');
    expect(snapLeft.x).toBe(12);

    const snapRight = computeEdgeSnappedOverlayPosition({ x: 1060, y: 300, width: 120, height: 120 }, vp);
    expect(snapRight.dockedEdge).toBe('right');
    expect(snapRight.x).toBe(1200 - 120 - 12);

    const freeMiddle = computeEdgeSnappedOverlayPosition({ x: 500, y: 300, width: 120, height: 120 }, vp);
    expect(freeMiddle.dockedEdge).toBeNull();
  });

  it('enforces Web floating quotas, auto-popup suppression, zOrder focus, overlay hide/restore & CommandPalette items', async () => {
    const plugin = makeWindowCapablePlugin();
    usePluginStore.setState({ plugins: [plugin] });

    await usePluginStore.getState().setPluginAutoPopupSuppressed({
      nodeId: 'node-1',
      daemonId: 'node-1',
      pluginId: plugin.pluginId,
      suppressed: true,
    });
    const suppressedRes = await usePluginStore.getState().openPluginWindow({
      nodeId: 'node-1',
      pluginId: plugin.pluginId,
      windowKey: 'auto-1',
      preset: 'panel',
      userInitiated: false,
    });
    expect(suppressedRes.ok).toBe(false);
    expect(suppressedRes.suppressed).toBe(true);

    const r1 = await usePluginStore.getState().openPluginWindow({
      nodeId: 'node-1',
      pluginId: plugin.pluginId,
      windowKey: 'panel-1',
      preset: 'panel',
      title: 'Panel One',
      userInitiated: true,
    });
    const r2 = await usePluginStore.getState().openPluginWindow({
      nodeId: 'node-1',
      pluginId: plugin.pluginId,
      windowKey: 'panel-2',
      preset: 'panel',
      title: 'Panel Two',
      userInitiated: true,
    });
    const r3 = await usePluginStore.getState().openPluginWindow({
      nodeId: 'node-1',
      pluginId: plugin.pluginId,
      windowKey: 'badge-overlay',
      preset: 'overlay',
      title: 'Overlay One',
      userInitiated: true,
    });
    const r4 = await usePluginStore.getState().openPluginWindow({
      nodeId: 'node-1',
      pluginId: plugin.pluginId,
      windowKey: 'panel-4',
      preset: 'panel',
      userInitiated: true,
    });
    expect(r1.ok && r2.ok && r3.ok).toBe(true);
    expect(r4.ok).toBe(false);
    expect(r4.errorReason).toBe('PLUGIN_WINDOW_QUOTA_EXCEEDED');

    const harness = mountHookHarness(hookBridge, PluginFloatingPanelLayer, { forceEnable: true });
    expect(
      findAllElements(harness.getTree(), (el) => el.props['data-slot'] === 'web-floating-panel'),
    ).toHaveLength(2);
    expect(
      findAllElements(harness.getTree(), (el) => el.props['data-slot'] === 'web-floating-overlay'),
    ).toHaveLength(1);

    const firstPanel = findElement(
      harness.getTree(),
      (el) => el.props['data-window-key'] === 'panel-1',
    )!;
    const initialZ = Number(firstPanel.props['data-z-order']);
    (firstPanel.props.onPointerDown as () => void)();
    harness.rerender({ forceEnable: true });
    const raisedZ = Number(
      findElement(harness.getTree(), (el) => el.props['data-window-key'] === 'panel-1')!.props[
        'data-z-order'
      ],
    );
    expect(raisedZ).toBeGreaterThan(initialZ);

    await usePluginStore.getState().toggleAllPluginOverlays(true);
    harness.rerender({ forceEnable: true });
    expect(
      findAllElements(harness.getTree(), (el) => el.props['data-slot'] === 'web-floating-overlay'),
    ).toHaveLength(0);
    expect(
      findAllElements(harness.getTree(), (el) => el.props['data-slot'] === 'web-floating-panel'),
    ).toHaveLength(2);
    harness.unmount();

    const groups = buildCommandPaletteActionGroups({
      effectiveNodeId: 'node-1',
      activeNodeId: 'node-1',
      nodes: [],
      resolvedTheme: 'light',
      sidebarOpen: true,
      rightOpen: false,
      rightSplit: false,
      boardPlacement: 'embedded',
      setBoardPlacement: vi.fn(),
      motionMode: 'full',
      resolvedMotionMode: 'full',
      shortcutSidebar: '⌘\\',
      shortcutRight: '⌘.',
      runAndClose: (fn) => fn(),
      openModuleInPane: vi.fn(),
      setRightOpen: vi.fn(),
      toggleRightSplit: vi.fn(),
      toggleRight: vi.fn(),
      setTheme: vi.fn(),
      toggleSidebar: vi.fn(),
      setMotionMode: vi.fn(),
      pushToast: vi.fn(),
      openDiagnosticsModal: vi.fn(),
      navigateTo: vi.fn(),
      openPluginWindows: usePluginStore.getState().openPluginWindows,
      pluginOverlaysHidden: true,
      onToggleAllPluginOverlays: vi.fn(),
      onFocusPluginWindow: vi.fn(),
      onClosePluginWindow: vi.fn(),
      onCloseAllPluginWindows: vi.fn(),
    });
    expect(groups.pluginWindowItems.some((i) => i.key === 'plugin-overlays-toggle')).toBe(true);
    expect(groups.pluginWindowItems.some((i) => i.key === 'plugin-windows-close-all')).toBe(true);
  });
});

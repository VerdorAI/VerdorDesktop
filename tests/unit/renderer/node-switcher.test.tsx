/**
 * `[Test]` 侧栏多设备视角切换器（`NodeSwitcher`）与 `ActivityBar` 视角路由单元测试（`design/0082` · Stage 3B.1）。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
const routerState = vi.hoisted(() => ({
  pathname: '/nodes/all/projects',
  navigate: vi.fn(async () => {}),
}));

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
    useLayoutEffect: ((...a: Parameters<typeof actual.useLayoutEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useLayoutEffect(...a)) as typeof actual.useLayoutEffect,
    useContext: ((...a: Parameters<typeof actual.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...a) : actual.useContext(...a)) as typeof actual.useContext,
  };
  return { ...wrapped, default: wrapped };
});

vi.mock('@tanstack/react-router', async () => {
  const actual = await vi.importActual<typeof import('@tanstack/react-router')>(
    '@tanstack/react-router',
  );
  return {
    ...actual,
    useNavigate: () => routerState.navigate,
    useLocation: (opts?: { select?: (loc: { pathname: string; searchStr: string }) => unknown }) => {
      const loc = { pathname: routerState.pathname, searchStr: '' };
      return opts?.select ? opts.select(loc) : loc;
    },
  };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (innerInitializer: unknown) => createLive(innerInitializer as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return selector ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import type { DeviceRecord } from '@shared/types/index';
import { ActivityBar } from '@/features/sidebar/ActivityBar';
import { NodeSwitcher } from '@/features/sidebar/NodeSwitcher';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { mountHookHarness } from './helpers/settings-test-harness';

function findInTree(
  node: React.ReactNode,
  predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
): React.ReactElement<Record<string, unknown>> | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findInTree(child, predicate);
      if (hit) return hit;
    }
    return null;
  }
  const el = node as React.ReactElement<Record<string, unknown>>;
  if (predicate(el)) return el;
  if (el.props?.render && typeof el.props.render === 'object') {
    const inRender = findInTree(el.props.render as React.ReactNode, predicate);
    if (inRender) return inRender;
  }
  return findInTree(el.props?.children as React.ReactNode, predicate);
}

function makeDevice(overrides: Partial<DeviceRecord> & { deviceId: string }): DeviceRecord {
  return {
    daemonId: overrides.deviceId,
    alias: overrides.alias ?? overrides.deviceId,
    hostname: overrides.hostname ?? overrides.deviceId,
    colorToken: overrides.colorToken ?? 'bamboo',
    autoConnect: false,
    routePolicy: 'inherit',
    allowBrowserCookieSync: false,
    isLocal: overrides.isLocal ?? false,
    isLocalTransport: overrides.isLocalTransport ?? overrides.isLocal ?? false,
    status: overrides.status ?? 'connected',
    mode: overrides.isLocal ? 'persistent' : 'remote',
    activeLinkKind: overrides.activeLinkKind ?? (overrides.isLocal ? 'local_uds' : 'lan'),
    transportLabel: overrides.transportLabel ?? (overrides.isLocal ? '本机' : '局域网直连'),
    endpointAddress: overrides.endpointAddress ?? `tcp://${overrides.deviceId}`,
    handshake: null,
    harnesses: [],
    error: null,
    connectedAtUnixMs: Date.now(),
    lastSeenUnixMs: null,
    hubUrls: [],
    onlineInHub: false,
    directEndpoints: [],
    directAuthReady: false,
    latencyMs: overrides.latencyMs ?? 12,
    reconnecting: overrides.reconnecting ?? false,
    reconnectAttempt: 0,
    ...overrides,
  };
}

function seedDevices(
  devices: DeviceRecord[],
  opts?: {
    viewScope?: 'all' | string;
    localDeviceId?: string | null;
    connectDevice?: ReturnType<typeof vi.fn>;
    disconnectDevice?: ReturnType<typeof vi.fn>;
  },
) {
  const devicesById: Record<string, DeviceRecord> = {};
  for (const d of devices) devicesById[d.deviceId] = d;
  const firstConnected = devices.find((d) => d.status === 'connected') ?? devices[0];
  useConnectionStore.setState({
    devices,
    devicesById,
    viewScope: opts?.viewScope ?? 'all',
    localDeviceId: opts?.localDeviceId ?? devices.find((d) => d.isLocal)?.deviceId ?? null,
    focusedNodeId: firstConnected?.deviceId ?? null,
    activeNodeId: firstConnected?.deviceId ?? null,
    connection: {
      ...useConnectionStore.getState().connection,
      status: firstConnected?.status ?? 'disconnected',
      mode: firstConnected?.mode ?? null,
      isLocalTransport: firstConnected?.isLocalTransport ?? false,
      endpointAddress: firstConnected?.endpointAddress ?? '',
    },
    ...(opts?.connectDevice ? { connectDevice: opts.connectDevice as never } : {}),
    ...(opts?.disconnectDevice ? { disconnectDevice: opts.disconnectDevice as never } : {}),
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  routerState.navigate.mockReset();
  routerState.pathname = '/nodes/all/projects';
  useConnectionStore.getState().reset();
  useUiStore.getState().reset();
});

describe('Stage 3B.1 · NodeSwitcher 多设备视角切换器', () => {
  it('仅单台本机设备在线时保持极简外观，不展示全部设备计数与堆叠双点', () => {
    const local = makeDevice({
      deviceId: 'dev-local',
      alias: 'MacBook Studio',
      hostname: 'macbook-studio.local',
      colorToken: 'bamboo',
      isLocal: true,
      activeLinkKind: 'local_uds',
    });
    seedDevices([local], { viewScope: 'dev-local' });

    const harness = mountHookHarness(hookBridge, NodeSwitcher, {});
    const tree = harness.getTree();
    const triggerHost = findInTree(
      tree,
      (el) =>
        Boolean(
          el.props.render &&
            typeof el.props.render === 'object' &&
            (el.props.render as React.ReactElement<Record<string, unknown>>).props?.['data-slot'] ===
              'node-switcher-trigger',
        ),
    );
    expect(triggerHost).not.toBeNull();
    expect(findInTree(triggerHost, (el) => el.props['data-slot'] === 'node-switcher-stacked-dots')).toBeNull();
    expect(findInTree(triggerHost, (el) => el.props['data-slot'] === 'node-switcher-subtitle')).toBeNull();

    const triggerHtml = renderToStaticMarkup(
      React.createElement(React.Fragment, null, triggerHost!.props.children as React.ReactNode),
    );
    expect(triggerHtml).toContain('MacBook Studio');
    expect(triggerHtml).not.toContain('全部设备');
    harness.unmount();
  });

  it('多设备且 viewScope=all 时展示堆叠语义色点与在线台数，弹窗支持单机聚焦并行连接、独立连断与设置直达', () => {
    const connectSpy = vi.fn(async () => true);
    const disconnectSpy = vi.fn(async () => {});
    const openSettingsSpy = vi.fn();
    useUiStore.setState({ openSettingsModal: openSettingsSpy as never });

    const local = makeDevice({
      deviceId: 'dev-local',
      alias: '本机工作站',
      colorToken: 'bamboo',
      isLocal: true,
      status: 'connected',
      activeLinkKind: 'local_uds',
    });
    const studio = makeDevice({
      deviceId: 'dev-studio',
      alias: 'Mac Studio',
      colorToken: 'lapis',
      isLocal: false,
      status: 'connected',
      activeLinkKind: 'lan',
    });
    const linux = makeDevice({
      deviceId: 'dev-linux',
      alias: 'GPU 节点',
      colorToken: 'amber',
      isLocal: false,
      status: 'disconnected',
      activeLinkKind: 'hub_zk_relay',
    });

    seedDevices([local, studio, linux], {
      viewScope: 'all',
      connectDevice: connectSpy,
      disconnectDevice: disconnectSpy,
    });

    const harness = mountHookHarness(hookBridge, NodeSwitcher, {});
    const tree = harness.getTree();

    const triggerHost = findInTree(
      tree,
      (el) =>
        Boolean(
          el.props.render &&
            typeof el.props.render === 'object' &&
            (el.props.render as React.ReactElement<Record<string, unknown>>).props?.['data-slot'] ===
              'node-switcher-trigger',
        ),
    );
    expect(triggerHost).not.toBeNull();
    expect(findInTree(triggerHost, (el) => el.props['data-slot'] === 'node-switcher-stacked-dots')).not.toBeNull();
    const triggerHtml = renderToStaticMarkup(
      React.createElement(React.Fragment, null, triggerHost!.props.children as React.ReactNode),
    );
    expect(triggerHtml).toContain('全部设备');
    expect(triggerHtml).toContain('2 台在线');
    expect(triggerHtml).toContain('var(--device-tone-');

    const menu = findInTree(tree, (el) => el.props['data-slot'] === 'node-switcher-device-scope-menu');
    expect(menu).not.toBeNull();
    const menuHtml = renderToStaticMarkup(menu as React.ReactElement);
    expect(menuHtml).toContain('本机');
    expect(menuHtml).toContain('局域网直连');
    expect(menuHtml).not.toContain('local_uds');
    expect(menuHtml).not.toContain('hub_zk_relay');

    // 点击离线设备左侧：切视角并并行触发 connectDevice，绝不断开其他在线设备
    const focusLinuxBtn = findInTree(
      menu,
      (el) => el.props['data-slot'] === 'node-switcher-focus-dev-linux',
    );
    expect(focusLinuxBtn).not.toBeNull();
    (focusLinuxBtn!.props.onClick as () => void)();
    expect(useConnectionStore.getState().viewScope).toBe('dev-linux');
    expect(connectSpy).toHaveBeenCalledWith('dev-linux');
    expect(disconnectSpy).not.toHaveBeenCalled();

    // 点击顶部「全部设备」切回聚合视角（同样不断开任何设备）
    const allScopeBtn = findInTree(
      menu,
      (el) => el.props['data-slot'] === 'node-switcher-scope-all',
    );
    (allScopeBtn!.props.onClick as () => void)();
    expect(useConnectionStore.getState().viewScope).toBe('all');
    expect(disconnectSpy).not.toHaveBeenCalled();

    // 点击已连设备右侧独立断开按钮 -> 仅调用 disconnectDevice('dev-studio')
    const toggleStudioBtn = findInTree(
      menu,
      (el) => el.props['data-slot'] === 'node-switcher-toggle-dev-studio',
    );
    expect(toggleStudioBtn).not.toBeNull();
    (toggleStudioBtn!.props.onClick as (e: { stopPropagation: () => void }) => void)({
      stopPropagation: () => {},
    });
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
    expect(disconnectSpy).toHaveBeenCalledWith('dev-studio');

    // 点击底部管理设备按钮 -> 打开设置「设备与连接」
    const manageBtn = findInTree(
      menu,
      (el) => el.props['data-slot'] === 'node-switcher-manage-devices',
    );
    expect(manageBtn).not.toBeNull();
    (manageBtn!.props.onClick as () => void)();
    expect(openSettingsSpy).toHaveBeenCalledWith('devices');
    harness.unmount();
  });
});

describe('Stage 3B.1 · ActivityBar 按 viewScope 路由且市场永不落到 all', () => {
  it('viewScope=all 时工作台路由走 /nodes/all/*，而市场强制落到具体在线设备', () => {
    const local = makeDevice({
      deviceId: 'dev-local',
      alias: '本机',
      isLocal: true,
      status: 'connected',
    });
    const remote = makeDevice({
      deviceId: 'dev-remote',
      alias: '远端',
      isLocal: false,
      status: 'connected',
    });
    seedDevices([local, remote], { viewScope: 'all', localDeviceId: 'dev-local' });

    const harness = mountHookHarness(hookBridge, ActivityBar, { settings: false });
    const tree = harness.getTree();

    const projectsBtn = findInTree(tree, (el) => el.props['data-slot'] === 'activity-projects');
    const artifactsBtn = findInTree(tree, (el) => el.props['data-slot'] === 'activity-artifacts');
    const marketBtn = findInTree(tree, (el) => el.props['data-slot'] === 'activity-market');

    (projectsBtn!.props.onClick as () => void)();
    expect(routerState.navigate).toHaveBeenLastCalledWith({
      to: '/nodes/$nodeId/projects',
      params: { nodeId: 'all' },
    });

    (artifactsBtn!.props.onClick as () => void)();
    expect(routerState.navigate).toHaveBeenLastCalledWith({
      to: '/nodes/$nodeId/artifacts',
      params: { nodeId: 'all' },
    });

    (marketBtn!.props.onClick as () => void)();
    expect(routerState.navigate).toHaveBeenLastCalledWith({
      to: '/nodes/$nodeId/market',
      params: { nodeId: 'dev-local' },
    });

    // 切到单机视角后，聚合页面跟随该设备 ID
    useConnectionStore.setState({ viewScope: 'dev-remote' });
    const singleTree = harness.rerender();
    const usageBtn = findInTree(singleTree, (el) => el.props['data-slot'] === 'activity-usage');
    (usageBtn!.props.onClick as () => void)();
    expect(routerState.navigate).toHaveBeenLastCalledWith({
      to: '/nodes/$nodeId/usage',
      params: { nodeId: 'dev-remote' },
    });
    harness.unmount();
  });
});

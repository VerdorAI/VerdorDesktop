import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';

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
    useContext: ((...a: Parameters<typeof actual.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...a) : actual.useContext(...a)) as typeof actual.useContext,
  };
  return { ...wrapped, default: wrapped };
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

vi.mock('@/components/ui/popover', () => ({
  Popover: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('div', { 'data-mock-popover': 'true' }, children),
  PopoverTrigger: ({ children, ...rest }: Record<string, unknown>) =>
    React.createElement('button', rest, children as React.ReactNode),
  PopoverContent: ({
    children,
    sideOffset: _sideOffset,
    align: _align,
    ...rest
  }: Record<string, unknown>) => React.createElement('div', rest, children as React.ReactNode),
}));

import type { VerdorClient } from '@shared/contracts/desktop-api';
import type { DeviceRecord } from '@shared/types/index';
import { ContextualDeviceScopePill } from '@/components/common/ContextualDeviceScopePill';
import { ContextualDeviceScopePill as SettingsContextualDeviceScopePill } from '@/features/settings/components/ContextualDeviceScopePill';
import { useSettingsTargetNodeStore } from '@/features/settings/settingsTargetNode';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

function makeDevice(overrides: Partial<DeviceRecord> & { deviceId: string }): DeviceRecord {
  return {
    deviceId: overrides.deviceId,
    daemonId: overrides.daemonId ?? overrides.deviceId,
    isLocal: overrides.isLocal ?? false,
    hostname: overrides.hostname ?? overrides.deviceId,
    alias: overrides.alias ?? '',
    colorToken: overrides.colorToken ?? (overrides.isLocal ? 'bamboo' : 'lapis'),
    autoConnect: overrides.autoConnect ?? false,
    routePolicy: overrides.routePolicy ?? 'inherit',
    allowBrowserCookieSync: overrides.allowBrowserCookieSync ?? false,
    status: overrides.status ?? 'connected',
    mode: overrides.mode ?? (overrides.isLocal ? 'persistent' : 'remote'),
    isLocalTransport: overrides.isLocalTransport ?? Boolean(overrides.isLocal),
    activeLinkKind: overrides.activeLinkKind ?? (overrides.isLocal ? 'local_uds' : 'lan'),
    transportLabel: overrides.transportLabel ?? (overrides.isLocal ? '本机' : '局域网直连'),
    endpointAddress: overrides.endpointAddress ?? '',
    latencyMs: overrides.latencyMs ?? (overrides.isLocal ? null : 4),
    reconnecting: overrides.reconnecting ?? false,
    reconnectAttempt: overrides.reconnectAttempt ?? 0,
    error: overrides.error ?? null,
    connectedAtUnixMs: overrides.connectedAtUnixMs ?? Date.now(),
    lastSeenUnixMs: overrides.lastSeenUnixMs ?? Date.now(),
    hubUrls: overrides.hubUrls ?? [],
    onlineInHub: overrides.onlineInHub ?? false,
    directEndpoints: overrides.directEndpoints ?? [],
    directAuthReady: overrides.directAuthReady ?? true,
    handshake: overrides.handshake ?? null,
    harnesses: overrides.harnesses ?? [],
  };
}

function seedTwoConnectedDevices() {
  const localDev = makeDevice({
    deviceId: 'dev-local',
    isLocal: true,
    hostname: 'MacBook-Pro',
    alias: '我的主力机',
    colorToken: 'bamboo',
    activeLinkKind: 'local_uds',
  });
  const remoteDev = makeDevice({
    deviceId: 'dev-remote',
    isLocal: false,
    hostname: 'gpu-box',
    alias: '算力工作站',
    colorToken: 'vermilion',
    activeLinkKind: 'lan',
    latencyMs: 4,
  });
  const offlineDev = makeDevice({
    deviceId: 'dev-offline',
    isLocal: false,
    hostname: 'backup-node',
    status: 'disconnected',
    mode: null,
    activeLinkKind: 'disconnected',
  });
  useConnectionStore.getState().applyDevicesSnapshot({
    devices: [localDev, remoteDev, offlineDev],
    routingPolicy: { lanFirst: true, remoteOrder: 'tailscale_first', autoPromote: true },
    localDeviceId: 'dev-local',
    activeDeviceIds: ['dev-local', 'dev-remote'],
    maxSoftConcurrent: 6,
    maxHardConcurrent: 12,
  });
  return { localDev, remoteDev, offlineDev };
}

afterEach(() => {
  hookBridge.current = null;
  vi.restoreAllMocks();
  resetVerdorClientForTests();
  useConnectionStore.getState().reset();
  useSettingsTargetNodeStore.getState().reset();
  useUiStore.getState().reset();
});

describe('ContextualDeviceScopePill 双模式（scope / target）契约', () => {
  it('mode="scope" 展示「全部设备」叠色点与已连设备，点击双向同步 viewScope 且不断开任何设备', () => {
    const disconnectSpy = vi.fn(async () => {});
    const updatePreferencesSpy = vi.fn(async () => ({}));
    setVerdorClientForTests({
      updatePreferences: updatePreferencesSpy,
      devices: {
        disconnectDevice: disconnectSpy,
      },
    } as unknown as VerdorClient);

    seedTwoConnectedDevices();
    useConnectionStore.setState({ viewScope: 'all' });

    const onScopeChange = vi.fn();
    const harness = mountHookHarness(hookBridge, ContextualDeviceScopePill, {
      mode: 'scope',
      onScopeChange,
    });

    const html = renderToStaticMarkup(harness.getTree() as React.ReactElement);
    expect(html).toContain('data-slot="device-scope-option-all"');
    expect(html).toContain('data-slot="device-scope-stacked-dots"');
    expect(html).toContain('全部设备');
    expect(html).toContain('2 台在线');
    expect(html).toContain('data-slot="device-scope-option-dev-local"');
    expect(html).toContain('data-slot="device-scope-option-dev-remote"');
    expect(html).not.toContain('data-slot="device-scope-option-dev-offline"');
    expect(html).toContain('var(--device-tone-bamboo)');
    expect(html).toContain('var(--device-tone-vermilion)');
    expect(html).toContain('局域网直连');
    expect(html).not.toContain('local_uds');
    expect(html).not.toContain('hub_zk_relay');

    // 点击远端设备聚焦单设备视角，不触发断连
    const remoteBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'device-scope-option-dev-remote',
    );
    expect(remoteBtn).not.toBeNull();
    (remoteBtn!.props.onClick as () => void)();
    expect(useConnectionStore.getState().viewScope).toBe('dev-remote');
    expect(onScopeChange).toHaveBeenCalledWith('dev-remote');
    expect(disconnectSpy).not.toHaveBeenCalled();

    // 点回「全部设备」恢复混排视角
    harness.rerender();
    const allBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'device-scope-option-all',
    );
    expect(allBtn).not.toBeNull();
    (allBtn!.props.onClick as () => void)();
    expect(useConnectionStore.getState().viewScope).toBe('all');
    expect(onScopeChange).toHaveBeenCalledWith('all');
    expect(disconnectSpy).not.toHaveBeenCalled();

    harness.unmount();
  });

  it('mode="target" 隐藏「全部设备」，仅列出单台已连设备且切换不干扰多活池与 viewScope', () => {
    const disconnectSpy = vi.fn(async () => {});
    const connectSpy = vi.fn(async () => {});
    setVerdorClientForTests({
      connect: connectSpy,
      disconnect: disconnectSpy,
      devices: {
        disconnectDevice: disconnectSpy,
        connectDevice: connectSpy,
      },
    } as unknown as VerdorClient);

    seedTwoConnectedDevices();
    useConnectionStore.setState({ viewScope: 'all' });

    const onChange = vi.fn();
    const harness = mountHookHarness(hookBridge, ContextualDeviceScopePill, {
      mode: 'target',
      value: 'dev-local',
      onChange,
    });

    const html = renderToStaticMarkup(harness.getTree() as React.ReactElement);
    expect(html).not.toContain('data-slot="device-scope-option-all"');
    expect(html).not.toContain('全部设备');
    expect(html).toContain('data-slot="device-target-option-dev-local"');
    expect(html).toContain('data-slot="device-target-option-dev-remote"');
    expect(html).not.toContain('data-slot="device-target-option-dev-offline"');

    const remoteBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'device-target-option-dev-remote',
    );
    expect(remoteBtn).not.toBeNull();
    (remoteBtn!.props.onClick as () => void)();

    expect(onChange).toHaveBeenCalledWith('dev-remote');
    expect(useConnectionStore.getState().viewScope).toBe('all');
    expect(useConnectionStore.getState().activeDeviceIds).toEqual(['dev-local', 'dev-remote']);
    expect(disconnectSpy).not.toHaveBeenCalled();
    expect(connectSpy).not.toHaveBeenCalled();

    harness.unmount();
  });

  it('设置包装 SettingsContextualDeviceScopePill 切换目标仅更新 settingsTargetNodeStore', () => {
    seedTwoConnectedDevices();
    useConnectionStore.setState({ viewScope: 'all' });

    const harness = mountHookHarness(hookBridge, SettingsContextualDeviceScopePill, {});
    const innerPill = findElement(
      harness.getTree(),
      (el) => el.type === ContextualDeviceScopePill,
    );
    expect(innerPill).not.toBeNull();
    expect(innerPill!.props.mode).toBe('target');
    expect(innerPill!.props.value).toBe('dev-local');

    (innerPill!.props.onChange as (id: string) => void)('dev-remote');
    expect(useSettingsTargetNodeStore.getState().selectedNodeId).toBe('dev-remote');
    expect(useConnectionStore.getState().viewScope).toBe('all');

    harness.unmount();
  });
});

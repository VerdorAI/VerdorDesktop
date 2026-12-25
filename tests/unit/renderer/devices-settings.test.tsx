import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
const routerState = vi.hoisted(() => ({ navigate: vi.fn(async () => {}) }));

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

vi.mock('@tanstack/react-router', async () => {
  const actual = await vi.importActual<typeof import('@tanstack/react-router')>('@tanstack/react-router');
  return { ...actual, useNavigate: () => routerState.navigate };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (inner: unknown) => createLive(inner as never);
    }
    const store = actual.create(initializer as never);
    const useLive = (sel?: (s: unknown) => unknown) => (sel ? sel(store.getState()) : store.getState());
    return Object.assign(useLive, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

vi.mock('@/components/ui/popover', () => ({
  Popover: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('div', { 'data-mock-popover': 'true' }, children),
  PopoverTrigger: ({ children, ...rest }: Record<string, unknown>) =>
    React.createElement('button', rest, children as React.ReactNode),
  PopoverContent: ({ children, sideOffset: _s, align: _a, ...rest }: Record<string, unknown>) =>
    React.createElement('div', rest, children as React.ReactNode),
}));

import type { VerdorClient } from '@shared/contracts/desktop-api';
import type {
  DeviceRecord,
  DeviceUserMetadata,
  DirectCredentialSummaryDto,
  GetConfigSummaryResponse__Output,
  RoutingPolicy,
} from '@shared/types/index';
import { DiagnosticsView } from '@/features/harness-config/DiagnosticsView';
import { DeviceCardItem } from '@/features/settings/sections/DeviceCardItem';
import { DevicesConnectionSection } from '@/features/settings/sections/DevicesConnectionSection';
import { GlobalInstructionsSection } from '@/features/settings/sections/GlobalInstructionsSection';
import { useSettingsTargetNodeStore } from '@/features/settings/settingsTargetNode';
import {
  resetVerdorClientForTests,
  setSimulatedRuntimeOverride,
  setVerdorClientForTests,
} from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const flush = () => new Promise((r) => setTimeout(r, 0));

function makeDevice(overrides: Partial<DeviceRecord> & { deviceId: string }): DeviceRecord {
  const isLocal = overrides.isLocal ?? false;
  return {
    deviceId: overrides.deviceId,
    daemonId: overrides.daemonId ?? overrides.deviceId,
    isLocal,
    hostname: overrides.hostname ?? overrides.deviceId,
    alias: overrides.alias ?? '',
    colorToken: overrides.colorToken ?? (isLocal ? 'bamboo' : 'lapis'),
    autoConnect: overrides.autoConnect ?? false,
    routePolicy: overrides.routePolicy ?? 'inherit',
    allowBrowserCookieSync: overrides.allowBrowserCookieSync ?? false,
    status: overrides.status ?? 'connected',
    mode: overrides.mode ?? (isLocal ? 'persistent' : 'remote'),
    isLocalTransport: overrides.isLocalTransport ?? isLocal,
    activeLinkKind: overrides.activeLinkKind ?? (isLocal ? 'local_uds' : 'tailscale'),
    transportLabel: overrides.transportLabel ?? (isLocal ? '本机' : 'Tailscale 直连'),
    endpointAddress: overrides.endpointAddress ?? (isLocal ? '/tmp/d.sock' : '100.64.0.9:51234'),
    latencyMs: overrides.latencyMs ?? (isLocal ? null : 18),
    reconnecting: false,
    reconnectAttempt: 0,
    error: null,
    connectedAtUnixMs: Date.now(),
    lastSeenUnixMs: Date.now(),
    hubUrls: ['https://hub.example.com'],
    onlineInHub: true,
    directEndpoints: overrides.directEndpoints ?? [
      { kind: 'lan', addr: '192.168.1.20:51234' },
      { kind: 'tailscale', addr: '100.64.0.9:51234' },
    ],
    directCertSha256: overrides.directCertSha256 ?? 'a1b2c3d4e5f67890a1b2c3d4e5f67890',
    directAuthReady: true,
    localNetworkPermissionDenied: overrides.localNetworkPermissionDenied ?? false,
    handshake: null,
    harnesses: [],
    lastRouteSwitchAtUnixMs: null,
    lastRouteSwitchReason: 'promoted_to_lan',
  };
}

function createDevicesMock(initialDevices: DeviceRecord[]) {
  let policy: RoutingPolicy = { lanFirst: true, remoteOrder: 'tailscale_first', autoPromote: true };
  let devices = [...initialDevices];
  const creds: DirectCredentialSummaryDto[] = [
    { credentialId: 'cred-1', clientId: 'cli-mac', deviceName: 'MacBook Air', clientKind: 'desktop', tokenPrefix: 'vdir_abc123', createdUnixMs: 1_700_000_000_000, lastUsedUnixMs: 1_700_000_100_000, expiresUnixMs: 1_702_592_000_000 },
  ];
  const setRoutingPolicy = vi.fn(async (p: Partial<RoutingPolicy>) => ((policy = { ...policy, ...p }), policy));
  const updateDeviceMeta = vi.fn(async (id: string, p: Partial<DeviceUserMetadata>) => {
    devices = devices.map((d) => (d.deviceId === id ? { ...d, ...p } : d));
    return devices.find((d) => d.deviceId === id)!;
  });
  const connectDevice = vi.fn(async (id: string) => devices.find((d) => d.deviceId === id)!);
  const disconnectDevice = vi.fn(async (id: string) => {
    devices = devices.map((d) => (d.deviceId === id ? { ...d, status: 'disconnected' as const } : d));
  });
  const probeDeviceRoutes = vi.fn(async (id: string) => ({
    deviceId: id,
    promoted: true,
    activeLinkKind: 'lan' as const,
    endpointAddress: '192.168.1.20:51234',
    latencyMs: 3,
    candidates: [],
  }));
  const listDirectCredentials = vi.fn(async () => creds);
  const revokeDirectCredential = vi.fn(async () => true);
  const generateDirectPairLink = vi.fn(async () => ({
    pairUri: 'verdor://direct/pair?id=dev-remote&fp=a1b2c3d4&addr=192.168.1.20:51234#vpair_secret',
    expiresUnixMs: Date.now() + 600_000,
    certSha256: 'a1b2c3d4',
    directEndpoints: [{ kind: 'lan' as const, addr: '192.168.1.20:51234' }],
  }));
  const consumeDirectPairLink = vi.fn(async () =>
    makeDevice({ deviceId: 'dev-paired', hostname: 'studio-lan', alias: '局域网主机' }),
  );
  const getDevicesState = vi.fn(async () => ({
    devices,
    routingPolicy: policy,
    localDeviceId: devices.find((d) => d.isLocal)?.deviceId ?? null,
    activeDeviceIds: devices.filter((d) => d.status === 'connected').map((d) => d.deviceId),
    maxSoftConcurrent: 6,
    maxHardConcurrent: 12,
  }));
  const updateSettingsByNode = vi.fn(async (_id: string, patch: Record<string, unknown>) => ({
    directAdvertiseEndpointsToHub: patch.directAdvertiseEndpointsToHub ?? true,
    directAllowPublicWan: patch.directAllowPublicWan ?? false,
  }));
  const getConfigSummaryByNode = vi.fn(async (nodeId: string) => ({
    directAdvertiseEndpointsToHub: true,
    directAllowPublicWan: false,
    globalInstruction: {
      source: 'INSTRUCTION_SOURCE_AGENTS',
      path: `/srv/${nodeId}/AGENTS.md`,
      sha256: 'deadbeef12345678',
      byteSize: '1024',
    },
  })) as unknown as (nodeId: string) => Promise<GetConfigSummaryResponse__Output>;
  const getDiagnosticsByNode = vi.fn(async (nodeId: string) => ({
    daemonDir: `/var/${nodeId}`, socketPath: '', databasePath: `/var/${nodeId}/verdor.db`,
    databaseOk: true, instructionSource: 'INSTRUCTION_SOURCE_NONE', instructionPath: '', instructionError: '', checks: [],
  }));
  const makeScoped = (nodeId: string) =>
    ({
      getConfigSummary: () => getConfigSummaryByNode(nodeId),
      updateSettings: (patch: Record<string, unknown>) => updateSettingsByNode(nodeId, patch),
      getDiagnostics: () => getDiagnosticsByNode(nodeId),
      getIdentity: vi.fn(async () => ({ daemonId: nodeId, hostHash: 'h1', hostname: nodeId, staticPublicKeyHex: '', staticPublicKeyFingerprint: '', directCertSha256: 'a1b2c3d4' })),
      openPath: vi.fn(async () => {}),
    }) as unknown as VerdorClient;

  setVerdorClientForTests({
    listProfiles: vi.fn(async () => []),
    forNode: vi.fn((nodeId: string) => makeScoped(nodeId)),
    getConfigSummary: () => getConfigSummaryByNode('default'),
    getDiagnostics: () => getDiagnosticsByNode('default'),
    getIdentity: vi.fn(async () => null),
    devices: {
      getDevicesState,
      listDevices: vi.fn(async () => devices),
      connectDevice,
      disconnectDevice,
      updateDeviceMeta,
      setRoutingPolicy,
      probeDeviceRoutes,
      listDirectCredentials,
      revokeDirectCredential,
      generateDirectPairLink,
      consumeDirectPairLink,
      onDevicesStateChanged: vi.fn(() => () => {}),
    },
  } as unknown as VerdorClient);

  useConnectionStore.getState().applyDevicesSnapshot({
    devices,
    routingPolicy: policy,
    localDeviceId: devices.find((d) => d.isLocal)?.deviceId ?? null,
    activeDeviceIds: devices.filter((d) => d.status === 'connected').map((d) => d.deviceId),
    maxSoftConcurrent: 6,
    maxHardConcurrent: 12,
  });

  return {
    setRoutingPolicy,
    updateDeviceMeta,
    connectDevice,
    disconnectDevice,
    probeDeviceRoutes,
    listDirectCredentials,
    revokeDirectCredential,
    generateDirectPairLink,
    consumeDirectPairLink,
    updateSettingsByNode,
    getConfigSummaryByNode,
    getDiagnosticsByNode,
  };
}

afterEach(() => {
  hookBridge.current = null;
  vi.restoreAllMocks();
  resetVerdorClientForTests();
  setSimulatedRuntimeOverride(null);
  useConnectionStore.getState().reset();
  useSettingsTargetNodeStore.getState().reset();
  useUiStore.getState().reset();
});

describe('设置 →「设备与连接」与目标设备路由（Stage 3C）', () => {
  it('渲染连接路由策略卡并提交 lanFirst / remoteOrder / autoPromote 与配对链接导入', async () => {
    const mocks = createDevicesMock([
      makeDevice({ deviceId: 'dev-local', isLocal: true, hostname: 'MacBook' }),
      makeDevice({ deviceId: 'dev-remote', isLocal: false, hostname: 'linux-gpu' }),
    ]);
    const harness = mountHookHarness(hookBridge, DevicesConnectionSection, {});

    const lanSwitch = findElement(harness.getTree(), (el) => el.props.dataSlot === 'settings-routing-lan-first-switch');
    (lanSwitch!.props.onCheckedChange as (v: boolean) => void)(false);
    await flush();
    expect(mocks.setRoutingPolicy).toHaveBeenCalledWith({ lanFirst: false });

    const remoteOrder = findElement(harness.rerender(), (el) => el.props.ariaLabel === '远程连接偏好');
    (remoteOrder!.props.onChange as (v: 'relay_first') => void)('relay_first');
    await flush();
    expect(mocks.setRoutingPolicy).toHaveBeenCalledWith({ remoteOrder: 'relay_first' });

    const autoPromote = findElement(harness.rerender(), (el) => el.props.dataSlot === 'settings-routing-auto-promote-switch');
    (autoPromote!.props.onCheckedChange as (v: boolean) => void)(false);
    await flush();
    expect(mocks.setRoutingPolicy).toHaveBeenCalledWith({ autoPromote: false });

    const pairUri = 'verdor://direct/pair?id=dev-p&fp=abc&addr=192.168.1.9:51234#vpair_123';
    const pairInput = findElement(harness.rerender(), (el) => el.props['data-slot'] === 'settings-paste-pair-link-input');
    (pairInput!.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: pairUri } });
    const pairSubmit = findElement(harness.rerender(), (el) => el.props['data-slot'] === 'settings-paste-pair-link-submit');
    (pairSubmit!.props.onClick as () => void)();
    await flush();
    expect(mocks.consumeDirectPairLink).toHaveBeenCalledWith(pairUri);
    harness.unmount();
  });

  it('DeviceCardItem 支持 8 色板、行内改别名、独立连断、策略覆写、远端 Cookie 默认关及 L3 诊断操作', async () => {
    const remote = makeDevice({
      deviceId: 'dev-remote',
      isLocal: false,
      hostname: 'linux-gpu',
      alias: '研发机',
      colorToken: 'lapis',
      allowBrowserCookieSync: false,
      localNetworkPermissionDenied: true,
    });
    const mocks = createDevicesMock([
      makeDevice({ deviceId: 'dev-local', isLocal: true, hostname: 'MacBook' }),
      remote,
    ]);
    const harness = mountHookHarness(hookBridge, DeviceCardItem, { device: remote, defaultExpanded: true });

    // 8 档色板 + 行内改别名
    const swatch = findElement(harness.getTree(), (el) => el.props['data-slot'] === 'device-color-swatch-dev-remote-vermilion');
    (swatch!.props.onClick as () => void)();
    await flush();
    expect(mocks.updateDeviceMeta).toHaveBeenCalledWith('dev-remote', { colorToken: 'vermilion' });

    const aliasIn = findElement(harness.rerender(), (el) => el.props['data-slot'] === 'device-alias-input-dev-remote');
    (aliasIn!.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: '实验室主机' } });
    const aliasBlur = findElement(harness.rerender(), (el) => el.props['data-slot'] === 'device-alias-input-dev-remote');
    (aliasBlur!.props.onBlur as () => void)();
    await flush();
    expect(mocks.updateDeviceMeta).toHaveBeenCalledWith('dev-remote', { alias: '实验室主机' });

    // 单设备策略覆写 + 远端 Cookie 授权（默认关）+ 测速优化
    const routeSel = findElement(harness.rerender(), (el) => el.props.dataSlot === 'device-route-policy-dev-remote');
    (routeSel!.props.onValueChange as (v: string) => void)('relay_only');
    await flush();
    expect(mocks.updateDeviceMeta).toHaveBeenCalledWith('dev-remote', { routePolicy: 'relay_only' });

    const cookieSw = findElement(harness.rerender(), (el) => el.props.dataSlot === 'device-cookie-sync-dev-remote');
    expect(cookieSw!.props.checked).toBe(false);
    (cookieSw!.props.onCheckedChange as (v: boolean) => void)(true);
    await flush();
    expect(mocks.updateDeviceMeta).toHaveBeenCalledWith('dev-remote', { allowBrowserCookieSync: true });

    const probeBtn = findElement(harness.rerender(), (el) => el.props['data-slot'] === 'device-probe-route-btn-dev-remote');
    (probeBtn!.props.onClick as () => void)();
    await flush();
    expect(mocks.probeDeviceRoutes).toHaveBeenCalledWith('dev-remote');

    // L3 诊断区：macOS 提示、宿主设置开关、生成配对链接、吊销凭据与独立断开
    const diagToggle = findElement(harness.rerender(), (el) => el.props['data-slot'] === 'device-l3-diagnostics-toggle-dev-remote');
    (diagToggle!.props.onClick as () => void)();
    harness.rerender();
    await flush();
    const diagHtml = renderToStaticMarkup(harness.rerender() as React.ReactElement);
    expect(diagHtml).toContain('data-slot="device-local-net-hint-dev-remote"');
    expect(diagHtml).toContain('192.168.1.20:51234');
    expect(mocks.listDirectCredentials).toHaveBeenCalledWith('dev-remote');

    const advSw = findElement(harness.getTree(), (el) => el.props.dataSlot === 'device-advertise-hub-dev-remote');
    (advSw!.props.onCheckedChange as (v: boolean) => void)(false);
    await flush();
    expect(mocks.updateSettingsByNode).toHaveBeenCalledWith('dev-remote', { directAdvertiseEndpointsToHub: false });

    const genBtn = findElement(harness.rerender(), (el) => el.props['data-slot'] === 'device-generate-pair-link-btn-dev-remote');
    (genBtn!.props.onClick as () => void)();
    await flush();
    expect(mocks.generateDirectPairLink).toHaveBeenCalledWith('dev-remote');
    expect(renderToStaticMarkup(harness.rerender() as React.ReactElement)).toContain('data-slot="device-pair-link-uri-dev-remote"');

    const revokeBtn = findElement(harness.getTree(), (el) => el.props['data-slot'] === 'device-revoke-cred-btn-cred-1');
    (revokeBtn!.props.onClick as () => void)();
    await flush();
    expect(mocks.revokeDirectCredential).toHaveBeenCalledWith('dev-remote', 'cred-1');

    const toggleBtn = findElement(harness.rerender(), (el) => el.props['data-slot'] === 'device-connect-toggle-dev-remote');
    (toggleBtn!.props.onClick as () => void)();
    await flush();
    expect(mocks.disconnectDevice).toHaveBeenCalledWith('dev-remote');
    harness.unmount();
  });

  it('切换设置对象至远端节点时，GlobalInstructions 与 DiagnosticsView 均定向走 client.forNode 且禁用本机打开', async () => {
    setSimulatedRuntimeOverride('electron');
    const mocks = createDevicesMock([
      makeDevice({ deviceId: 'dev-local', isLocal: true, isLocalTransport: true }),
      makeDevice({ deviceId: 'dev-remote', isLocal: false, isLocalTransport: false }),
    ]);
    useConnectionStore.getState().setFocusedNodeId('dev-local');
    useSettingsTargetNodeStore.getState().setSelectedNodeId('dev-remote');

    const instr = mountHookHarness(hookBridge, GlobalInstructionsSection, {});
    await flush();
    const html = renderToStaticMarkup(instr.rerender() as React.ReactElement);
    expect(mocks.getConfigSummaryByNode).toHaveBeenCalledWith('dev-remote');
    expect(html).toContain('/srv/dev-remote/AGENTS.md');
    expect(html).not.toContain('在系统编辑器打开');
    expect(html).toContain('复制路径');
    instr.unmount();

    const diag = mountHookHarness(hookBridge, DiagnosticsView, { targetNodeId: 'dev-remote' });
    await flush();
    expect(mocks.getDiagnosticsByNode).toHaveBeenCalledWith('dev-remote');
    diag.unmount();
  });
});

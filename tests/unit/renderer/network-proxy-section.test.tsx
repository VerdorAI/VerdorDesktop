import * as React from 'react';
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
    useLayoutEffect: ((...a: Parameters<typeof actual.useLayoutEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useLayoutEffect(...a)) as typeof actual.useLayoutEffect,
    useContext: ((...a: Parameters<typeof actual.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...a) : actual.useContext(...a)) as typeof actual.useContext,
  };
  return { ...wrapped, default: wrapped };
});

vi.mock('@tanstack/react-router', async () => {
  const actual = await vi.importActual<typeof import('@tanstack/react-router')>('@tanstack/react-router');
  return { ...actual, useLocation: () => ({ pathname: '/connect', search: {} }), useNavigate: () => vi.fn(async () => {}), useRouter: () => null };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (s: unknown) => unknown) => (selector ? selector(store.getState()) : store.getState());
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  DEFAULT_DESKTOP_NETWORK_PROXY_PREFERENCES,
  OFFLINE_LOCAL_NODE_SENTINEL,
  buildProxyEndpointKey,
  type DeviceRecord,
  type GetConfigSummaryResponse__Output,
  type LocalNetworkProxyStateDto,
  type NetworkProxySettingsSummaryDto,
  type TestNetworkProxyResponseDto,
} from '@shared/types/index';
import {
  NetworkProxySection,
  SettingsModal,
  SettingsNav,
  SettingsSegmentedControl,
  useSettingsTargetNodeStore,
} from '@/features/settings';
import { resetVerdorClientForTests, setSimulatedRuntimeOverride, setVerdorClientForTests } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { createDeferred, findElement, mountHookHarness } from './helpers/settings-test-harness';

function makeLocalState(
  overrides: Partial<LocalNetworkProxyStateDto['config']> = {},
  extra: Partial<Omit<LocalNetworkProxyStateDto, 'config'>> = {},
): LocalNetworkProxyStateDto {
  const config = { ...DEFAULT_DESKTOP_NETWORK_PROXY_PREFERENCES, ...overrides };
  return {
    config,
    authConfigured: extra.authConfigured ?? false,
    credentialEndpointKey: extra.credentialEndpointKey ?? buildProxyEndpointKey(config),
    detectedSystem: extra.detectedSystem ?? {
      source: 'macos_scutil', active: true, http: { protocol: 'http', host: '127.0.0.1', port: 7890 },
      https: null, socks5: null, bypassEntries: [], pacDetected: false, pacUrlRedacted: '', detectedAtUnixMs: '100',
    },
    generation: extra.generation ?? 1,
  };
}

function makeDevice(id: string, alias: string, isLocal: boolean): DeviceRecord {
  return {
    deviceId: id, alias, hostname: alias, isLocal, colorToken: isLocal ? 'bamboo' : 'vermilion',
    status: 'connected', reconnecting: false, activeLinkKind: isLocal ? 'local_uds' : 'lan',
    isLocalTransport: isLocal, endpointAddress: isLocal ? 'unix:///tmp/verdor.sock' : `https://${id}.local:443`,
    latencyMs: isLocal ? 0 : 18, harnesses: [], handshake: null, capabilities: [], lastError: null, sortOrder: isLocal ? 0 : 1,
  } as unknown as DeviceRecord;
}

function makeDaemonSummary(
  proxy: Partial<NetworkProxySettingsSummaryDto>,
  allowRemoteUpdate = true,
): GetConfigSummaryResponse__Output {
  return {
    allowRemoteUpdate,
    networkProxy: {
      mode: 'system', usePerProtocol: false, unified: null, http: null, https: null, socks5: null,
      authConfigured: false, username: '', bypassPrivateRanges: true, bypassList: [],
      applyToHarnesses: true, applyToTerminal: true, localBridgeActive: false,
      generation: '1', detectedSystem: null, updatedAtUnixMs: '100', ...proxy,
    },
  } as unknown as GetConfigSummaryResponse__Output;
}

const bySlot = (tree: React.ReactNode, slot: string) =>
  findElement(tree, (el) => el.props['data-slot'] === slot);

const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };

afterEach(() => {
  hookBridge.current = null;
  setSimulatedRuntimeOverride(null);
  resetVerdorClientForTests();
  useConnectionStore.getState().reset();
  useSettingsTargetNodeStore.getState().reset();
  useUiStore.getState().reset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Stage 3 · NetworkProxySection & 冷启动代理设置', () => {
  it('1. 离线本机 Electron 模式展示离线横幅，经 client.proxy 保存并测速且不调用 forNode("__local__")', async () => {
    setSimulatedRuntimeOverride('electron');
    const forNodeSpy = vi.fn();
    const initialLocal = makeLocalState({ mode: 'system' });
    const updatedLocal = makeLocalState({ mode: 'manual', unified: { protocol: 'http', host: '127.0.0.1', port: 7890 } });
    const updateLocalConfig = vi.fn(async () => updatedLocal);
    const testLocal = vi.fn(async (): Promise<TestNetworkProxyResponseDto> => ({
      ok: true, latencyMs: 42, httpStatus: 200, effectiveMode: 'manual',
      resolvedRoute: 'http://127.0.0.1:7890', errorReason: '', message: '', detail: '',
    }));

    setVerdorClientForTests({
      forNode: forNodeSpy,
      proxy: {
        getLocalConfig: vi.fn(async () => initialLocal),
        updateLocalConfig,
        detectLocalSystem: vi.fn(async () => initialLocal.detectedSystem),
        testLocal,
        onLocalStateChanged: vi.fn(() => () => {}),
      },
    } as unknown as VerdorClient);

    useSettingsTargetNodeStore.getState().setSelectedNodeId(OFFLINE_LOCAL_NODE_SENTINEL);
    const harness = mountHookHarness(hookBridge, NetworkProxySection, {});
    await flush();
    harness.rerender();

    expect(bySlot(harness.getTree(), 'proxy-offline-local-banner')).not.toBeNull();
    expect(forNodeSpy).not.toHaveBeenCalled();

    (findElement(harness.getTree(), (el) => el.type === SettingsSegmentedControl)!.props.onChange as (v: string) => void)('manual');
    harness.rerender();

    (bySlot(harness.getTree(), 'proxy-unified-host-input')!.props.onChange as (e: unknown) => void)({ currentTarget: { value: '127.0.0.1' } });
    (bySlot(harness.getTree(), 'proxy-unified-port-input')!.props.onChange as (e: unknown) => void)({ currentTarget: { value: '7890' } });
    harness.rerender();

    (bySlot(harness.getTree(), 'proxy-test-btn')!.props.onClick as () => void)();
    await flush();
    harness.rerender();
    expect(testLocal).toHaveBeenCalledTimes(1);
    expect(bySlot(harness.getTree(), 'proxy-test-feedback')?.props['data-status']).toBe('ok');

    const saveBtn = bySlot(harness.getTree(), 'proxy-save-btn');
    expect(saveBtn?.props.disabled).toBe(false);
    (saveBtn!.props.onClick as () => void)();
    await flush();
    expect(updateLocalConfig).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'manual', unified: { protocol: 'http', host: '127.0.0.1', port: 7890 } }),
    );
    expect(forNodeSpy).not.toHaveBeenCalled();
    harness.unmount();
  });

  it('2. 远端只读模式（allowRemoteUpdate=false）展示只读横幅并禁用所有写控件与测试按钮', async () => {
    setSimulatedRuntimeOverride('electron');
    const remoteDev = makeDevice('dev-remote', 'build-box', false);
    const localUpdateSpy = vi.fn();
    const remoteSummary = makeDaemonSummary({ mode: 'system' }, false);

    useConnectionStore.setState({
      devices: [remoteDev],
      devicesById: { 'dev-remote': remoteDev },
      configSummaryByNode: { 'dev-remote': remoteSummary },
    });
    useSettingsTargetNodeStore.getState().setSelectedNodeId('dev-remote');

    setVerdorClientForTests({
      forNode: () => ({ getConfigSummary: vi.fn(async () => remoteSummary), updateSettings: vi.fn(), testNetworkProxy: vi.fn() }),
      proxy: { getLocalConfig: vi.fn(), updateLocalConfig: localUpdateSpy, detectLocalSystem: vi.fn(), testLocal: vi.fn(), onLocalStateChanged: vi.fn(() => () => {}) },
    } as unknown as VerdorClient);

    const harness = mountHookHarness(hookBridge, NetworkProxySection, {});
    await flush();
    harness.rerender();

    expect(bySlot(harness.getTree(), 'proxy-remote-banner')).not.toBeNull();
    expect(bySlot(harness.getTree(), 'proxy-remote-readonly-banner')).not.toBeNull();
    expect(findElement(harness.getTree(), (el) => el.type === SettingsSegmentedControl)?.props.disabled).toBe(true);
    expect(bySlot(harness.getTree(), 'proxy-test-btn')?.props.disabled).toBe(true);
    expect(bySlot(harness.getTree(), 'proxy-scope-browser-switch')).toBeNull();
    expect(localUpdateSpy).not.toHaveBeenCalled();
    harness.unmount();
  });

  it('3. 粘贴 http://alice:secret@127.0.0.1:7890 自动拆解协议、主机、端口与凭据字段', async () => {
    setSimulatedRuntimeOverride('electron');
    const initialLocal = makeLocalState({ mode: 'manual' });
    setVerdorClientForTests({
      proxy: {
        getLocalConfig: vi.fn(async () => initialLocal),
        updateLocalConfig: vi.fn(async () => initialLocal),
        detectLocalSystem: vi.fn(async () => initialLocal.detectedSystem),
        testLocal: vi.fn(),
        onLocalStateChanged: vi.fn(() => () => {}),
      },
    } as unknown as VerdorClient);
    useSettingsTargetNodeStore.getState().setSelectedNodeId(OFFLINE_LOCAL_NODE_SENTINEL);

    const harness = mountHookHarness(hookBridge, NetworkProxySection, {});
    await flush();
    harness.rerender();

    const preventDefault = vi.fn();
    (bySlot(harness.getTree(), 'proxy-unified-host-input')!.props.onPaste as (e: unknown) => void)({
      clipboardData: { getData: () => 'http://alice:secret@127.0.0.1:7890' },
      preventDefault,
    });
    harness.rerender();

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(bySlot(harness.getTree(), 'proxy-unified-host-input')?.props.value).toBe('127.0.0.1');
    expect(bySlot(harness.getTree(), 'proxy-unified-port-input')?.props.value).toBe('7890');
    expect(bySlot(harness.getTree(), 'proxy-auth-username-input')?.props.value).toBe('alice');
    expect(bySlot(harness.getTree(), 'proxy-auth-password-input')?.props.value).toBe('secret');
    expect(useUiStore.getState().toasts.length).toBeGreaterThan(0);
    harness.unmount();
  });

  it('4. 已保存凭据修改端点时阻断保存并提示重输密码，重输或清除凭据后解锁保存', async () => {
    setSimulatedRuntimeOverride('electron');
    const savedState = makeLocalState(
      { mode: 'manual', unified: { protocol: 'http', host: '127.0.0.1', port: 7890 }, username: 'alice' },
      { authConfigured: true },
    );
    setVerdorClientForTests({
      proxy: {
        getLocalConfig: vi.fn(async () => savedState),
        updateLocalConfig: vi.fn(async () => savedState),
        detectLocalSystem: vi.fn(async () => savedState.detectedSystem),
        testLocal: vi.fn(),
        onLocalStateChanged: vi.fn(() => () => {}),
      },
    } as unknown as VerdorClient);
    useSettingsTargetNodeStore.getState().setSelectedNodeId(OFFLINE_LOCAL_NODE_SENTINEL);

    const harness = mountHookHarness(hookBridge, NetworkProxySection, {});
    await flush();
    harness.rerender();

    (bySlot(harness.getTree(), 'proxy-unified-host-input')!.props.onChange as (e: unknown) => void)({ currentTarget: { value: '10.0.0.8' } });
    harness.rerender();

    expect(bySlot(harness.getTree(), 'proxy-auth-reenter-warning')).not.toBeNull();
    expect(bySlot(harness.getTree(), 'proxy-save-btn')?.props.disabled).toBe(true);

    (bySlot(harness.getTree(), 'proxy-auth-password-input')!.props.onChange as (e: unknown) => void)({ currentTarget: { value: 'new-pass' } });
    harness.rerender();
    expect(bySlot(harness.getTree(), 'proxy-save-btn')?.props.disabled).toBe(false);

    (bySlot(harness.getTree(), 'proxy-auth-password-input')!.props.onChange as (e: unknown) => void)({ currentTarget: { value: '' } });
    harness.rerender();
    expect(bySlot(harness.getTree(), 'proxy-save-btn')?.props.disabled).toBe(true);

    (bySlot(harness.getTree(), 'proxy-auth-clear-btn')!.props.onClick as () => void)();
    harness.rerender();
    expect(bySlot(harness.getTree(), 'proxy-save-btn')?.props.disabled).toBe(false);
    harness.unmount();
  });

  it('5. 连通性测试失败展示折叠技术详情，且切换设备时守卫丢弃旧节点延迟响应', async () => {
    setSimulatedRuntimeOverride('electron');
    const devA = makeDevice('dev-a', 'node-a', false);
    const devB = makeDevice('dev-b', 'node-b', false);
    const summaryA = makeDaemonSummary({ mode: 'system' }, true);
    const summaryB = makeDaemonSummary({ mode: 'direct' }, true);
    const deferredTestA = createDeferred<TestNetworkProxyResponseDto>();

    useConnectionStore.setState({
      devices: [devA, devB],
      devicesById: { 'dev-a': devA, 'dev-b': devB },
      configSummaryByNode: { 'dev-a': summaryA, 'dev-b': summaryB },
    });
    useSettingsTargetNodeStore.getState().setSelectedNodeId('dev-a');

    setVerdorClientForTests({
      forNode: (nodeId: string) => ({
        getConfigSummary: vi.fn(async () => (nodeId === 'dev-a' ? summaryA : summaryB)),
        updateSettings: vi.fn(),
        testNetworkProxy: vi.fn(() =>
          nodeId === 'dev-a'
            ? deferredTestA.promise
            : Promise.resolve({
                ok: false, latencyMs: 0, httpStatus: 407, effectiveMode: 'manual',
                resolvedRoute: 'http://10.0.0.1:8080', errorReason: 'PROXY_AUTH_FAILED',
                message: 'Proxy auth required', detail: '407 Proxy Authentication Required',
              }),
        ),
      }),
    } as unknown as VerdorClient);

    const harness = mountHookHarness(hookBridge, NetworkProxySection, {});
    await flush();
    harness.rerender();

    (bySlot(harness.getTree(), 'proxy-test-btn')!.props.onClick as () => void)();
    harness.rerender();
    useSettingsTargetNodeStore.getState().setSelectedNodeId('dev-b');
    harness.rerender();
    await flush();
    harness.rerender();

    deferredTestA.resolve({
      ok: true, latencyMs: 12, httpStatus: 200, effectiveMode: 'system',
      resolvedRoute: 'http://stale-a:7890', errorReason: '', message: '', detail: '',
    });
    await flush();
    harness.rerender();
    expect(bySlot(harness.getTree(), 'proxy-test-feedback')).toBeNull();

    (bySlot(harness.getTree(), 'proxy-test-btn')!.props.onClick as () => void)();
    await flush();
    harness.rerender();
    expect(bySlot(harness.getTree(), 'proxy-test-feedback')?.props['data-status']).toBe('error');
    expect(bySlot(harness.getTree(), 'proxy-test-technical-details')?.type).toBe('details');
    harness.unmount();
  });

  it('6. 冷启动未挂载 WorkbenchShell 时 SettingsModal 独立打开 proxy 分区并呈现关闭按钮', () => {
    setSimulatedRuntimeOverride('electron');
    useUiStore.getState().openSettingsModal('proxy');

    const modal = mountHookHarness(hookBridge, SettingsModal, {});
    try {
      expect(bySlot(modal.getTree(), 'settings-modal-close')).not.toBeNull();
      expect(findElement(modal.getTree(), (el) => el.type === NetworkProxySection)).not.toBeNull();
      expect(findElement(modal.getTree(), (el) => el.type === SettingsNav)?.props.activeSection).toBe('proxy');
    } finally {
      modal.unmount();
    }
  });
});

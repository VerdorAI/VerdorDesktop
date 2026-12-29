import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
const routerState = vi.hoisted(() => ({ pathname: '/connect' }));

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
  return {
    ...actual,
    Outlet: () => React.createElement('div', { 'data-slot': 'router-outlet' }),
    useLocation: (opts?: { select?: (loc: { pathname: string }) => unknown }) => {
      const loc = { pathname: routerState.pathname, search: {} };
      return opts?.select ? opts.select(loc) : loc;
    },
    useNavigate: () => vi.fn(async () => {}),
    useRouter: () => null,
  };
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
  type LocalNetworkProxyStateDto,
} from '@shared/types/index';
import { AppRootLayout } from '@/app/App';
import { ToastViewport } from '@/components/common/ToastViewport';
import { DaemonBootstrapBanner } from '@/features/connection/DaemonBootstrapBanner';
import { DiagnosticsModal } from '@/features/harness-config';
import {
  buildTerminalEffectiveProxySignature,
  RightSideTerminalTab,
} from '@/features/right-side/RightSideTerminalTab';
import { XtermViewport, type XtermViewportProps } from '@/features/terminal/XtermViewport';
import {
  ExportLogsDialog,
  NetworkProxySection,
  openLocalProxySettings,
  SettingsModal,
  SettingsSegmentedControl,
  useSettingsTargetNodeStore,
} from '@/features/settings';
import { resetVerdorClientForTests, setSimulatedRuntimeOverride, setVerdorClientForTests } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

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
      source: 'none', active: false, http: null, https: null, socks5: null,
      bypassEntries: [], pacDetected: false, pacUrlRedacted: '', detectedAtUnixMs: '100',
    },
    generation: extra.generation ?? 1,
  };
}

function makeDevice(id: string, isLocal: boolean): DeviceRecord {
  return {
    deviceId: id, alias: id, hostname: id, isLocal, colorToken: isLocal ? 'bamboo' : 'vermilion',
    status: 'connected', reconnecting: false, activeLinkKind: isLocal ? 'local_uds' : 'lan',
    isLocalTransport: isLocal, endpointAddress: isLocal ? 'unix:///tmp/v.sock' : `https://${id}.local:443`,
    latencyMs: 0, harnesses: [], handshake: null, capabilities: [], error: null, sortOrder: isLocal ? 0 : 1,
  } as unknown as DeviceRecord;
}

const bySlot = (tree: React.ReactNode, slot: string) =>
  findElement(tree, (el) => el.props['data-slot'] === slot);
const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };

afterEach(() => {
  hookBridge.current = null;
  routerState.pathname = '/connect';
  setSimulatedRuntimeOverride(null);
  resetVerdorClientForTests();
  useConnectionStore.getState().reset();
  useSettingsTargetNodeStore.getState().reset();
  useTerminalStore.getState().reset();
  useUiStore.getState().reset();
  vi.restoreAllMocks();
});

describe('Carbon audit remediation · renderer proxy, AppRootLayout & terminal signature', () => {
  it('[P1-3] openLocalProxySettings & DaemonBootstrapBanner lock local scope even when remote device is selected', () => {
    setSimulatedRuntimeOverride('electron');
    const localDev = makeDevice('dev-local', true);
    const remoteDev = makeDevice('dev-remote', false);
    useConnectionStore.setState({
      devices: [localDev, remoteDev],
      devicesById: { 'dev-local': localDev, 'dev-remote': remoteDev },
    });
    useSettingsTargetNodeStore.getState().setSelectedNodeId('dev-remote');

    const banner = mountHookHarness(hookBridge, DaemonBootstrapBanner, {
      bootstrap: { status: 'error', progressPercent: 0, targetVersion: '0.2.3', binaryPath: '', error: 'network timeout' },
      onRetryDownload: vi.fn(),
      onSelectLocalBinary: vi.fn(),
    });
    (bySlot(banner.getTree(), 'daemon-bootstrap-proxy-btn')!.props.onClick as () => void)();
    expect(useSettingsTargetNodeStore.getState().selectedNodeId).toBe('dev-local');
    expect(useUiStore.getState().settingsModalOpen).toBe(true);
    expect(useUiStore.getState().settingsActiveSection).toBe('proxy');
    banner.unmount();

    // 当仅连有远端设备（无活跃本机设备）时应锁定离线本机哨兵 __local__，且已在设置内时同步切至 proxy
    useConnectionStore.setState({ devices: [remoteDev], devicesById: { 'dev-remote': remoteDev } });
    useSettingsTargetNodeStore.getState().setSelectedNodeId('dev-remote');
    useUiStore.getState().openSettingsModal('about');
    openLocalProxySettings();
    expect(useSettingsTargetNodeStore.getState().selectedNodeId).toBe(OFFLINE_LOCAL_NODE_SENTINEL);
    expect(useUiStore.getState().settingsActiveSection).toBe('proxy');
  });

  it('[P1-4] AppRootLayout keeps single SettingsModal mount across /connect -> /nodes/dev-1 and excludes /overlay/*', () => {
    routerState.pathname = '/connect';
    const root = mountHookHarness(hookBridge, AppRootLayout, {});
    const connectModal = findElement(root.getTree(), (el) => el.type === SettingsModal);
    expect(connectModal).not.toBeNull();
    expect(connectModal?.props.activityBar).toBeUndefined();
    expect(findElement(root.getTree(), (el) => el.type === DiagnosticsModal)).not.toBeNull();
    expect(findElement(root.getTree(), (el) => el.type === ExportLogsDialog)).not.toBeNull();
    expect(findElement(root.getTree(), (el) => el.type === ToastViewport)).not.toBeNull();

    // 切换至 /nodes/dev-1：SettingsModal 仍在同一树槽位，仅原地注入 activityBar，绝不卸载重挂
    routerState.pathname = '/nodes/dev-1';
    root.rerender({});
    const workbenchModal = findElement(root.getTree(), (el) => el.type === SettingsModal);
    expect(workbenchModal).not.toBeNull();
    expect(workbenchModal?.props.activityBar).toBeDefined();

    // /overlay/pet 透明浮窗路由下严禁挂载全局弹窗与 ToastViewport
    routerState.pathname = '/overlay/pet';
    root.rerender({});
    expect(findElement(root.getTree(), (el) => el.type === SettingsModal)).toBeNull();
    expect(findElement(root.getTree(), (el) => el.type === DiagnosticsModal)).toBeNull();
    expect(findElement(root.getTree(), (el) => el.type === ToastViewport)).toBeNull();
    root.unmount();
  });

  it('[P1-5 & P2-2] preserves per-protocol https:// without dirtying/downgrading, strips pasted secrets, validates host/port, and disables test in disconnected Web SPA', async () => {
    setSimulatedRuntimeOverride('electron');
    const savedState = makeLocalState({
      mode: 'manual',
      usePerProtocol: true,
      http: { protocol: 'http', host: 'http-proxy.corp', port: 8080 },
      https: { protocol: 'https', host: 'tls-proxy.corp', port: 8443 },
      socks5: null,
    });
    const updateLocalConfig = vi.fn(async () => savedState);
    setVerdorClientForTests({
      proxy: {
        getLocalConfig: vi.fn(async () => savedState),
        updateLocalConfig,
        detectLocalSystem: vi.fn(async () => savedState.detectedSystem),
        testLocal: vi.fn(),
        onLocalStateChanged: vi.fn(() => () => {}),
      },
    } as unknown as VerdorClient);
    useSettingsTargetNodeStore.getState().setSelectedNodeId(OFFLINE_LOCAL_NODE_SENTINEL);

    const harness = mountHookHarness(hookBridge, NetworkProxySection, {});
    await flush();
    harness.rerender();

    // 已保存的 https:// 分协议代理打开时不脏，且保存按钮处于禁用态
    expect(bySlot(harness.getTree(), 'proxy-save-btn')?.props.disabled).toBe(true);

    // 在分协议 HTTPS 输入框粘贴带凭据的 https:// 链接：拆解主机/端口、保留 https 协议、清理内嵌密码并弹出警告提示
    const preventDefault = vi.fn();
    (bySlot(harness.getTree(), 'proxy-https-host-input')!.props.onPaste as (e: unknown) => void)({
      clipboardData: { getData: () => 'https://alice:top-secret@secure.corp:9443' },
      preventDefault,
    });
    harness.rerender();
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(bySlot(harness.getTree(), 'proxy-https-host-input')?.props.value).toBe('secure.corp');
    expect(bySlot(harness.getTree(), 'proxy-https-port-input')?.props.value).toBe('9443');
    expect(bySlot(harness.getTree(), 'proxy-auth-password-input')).toBeNull();
    expect(useUiStore.getState().toasts.at(-1)?.level).toBe('warning');

    // 点击保存，验证传出的 https 端点协议严格保持 'https' 而非降级 'http'
    (bySlot(harness.getTree(), 'proxy-save-btn')!.props.onClick as () => void)();
    await flush();
    expect(updateLocalConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        https: { protocol: 'https', host: 'secure.corp', port: 9443 },
      }),
    );

    // 端口越界与非法主机展示行内校验提示
    (bySlot(harness.getTree(), 'proxy-https-port-input')!.props.onChange as (e: unknown) => void)({
      currentTarget: { value: '70000' },
    });
    harness.rerender();
    expect(bySlot(harness.getTree(), 'proxy-manual-validation-error')).not.toBeNull();
    expect(bySlot(harness.getTree(), 'proxy-save-btn')?.props.disabled).toBe(true);

    (bySlot(harness.getTree(), 'proxy-https-host-input')!.props.onChange as (e: unknown) => void)({
      currentTarget: { value: 'bad host/path' },
    });
    (bySlot(harness.getTree(), 'proxy-https-port-input')!.props.onChange as (e: unknown) => void)({
      currentTarget: { value: '8443' },
    });
    harness.rerender();
    expect(bySlot(harness.getTree(), 'proxy-manual-validation-error')).not.toBeNull();
    harness.unmount();

    // 纯 Web SPA 断连态：system / direct 面板测试连接按钮同样禁用
    setSimulatedRuntimeOverride('web');
    useConnectionStore.getState().reset();
    useSettingsTargetNodeStore.getState().reset();
    setVerdorClientForTests({} as unknown as VerdorClient);

    const webHarness = mountHookHarness(hookBridge, NetworkProxySection, {});
    await flush();
    webHarness.rerender();
    expect(bySlot(webHarness.getTree(), 'proxy-test-btn')?.props.disabled).toBe(true);
    expect(findElement(webHarness.getTree(), (el) => el.type === SettingsSegmentedControl)?.props.disabled).toBe(true);
    webHarness.unmount();

    // zh-CN proxy-mode keywords 替换敏感词为中性词
    const zhSettings = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'src/shared/i18n/locales/zh-CN/settings.json'), 'utf8'),
    ) as { searchIndex: { items: { 'proxy-mode': { keywords: string } } } };
    expect(zhSettings.searchIndex.items['proxy-mode'].keywords).not.toContain('翻墙');
    expect(zhSettings.searchIndex.items['proxy-mode'].keywords).toContain('企业代理 转发 隧道');
  });

  it('[P2-3] RightSideTerminalTab compares terminal-effective proxy signature and ignores applyToBrowser / applyToHarnesses', async () => {
    const base = {
      mode: 'manual' as const,
      usePerProtocol: false,
      unified: { protocol: 'http' as const, host: '127.0.0.1', port: 7890 },
      http: null,
      https: null,
      socks5: null,
      authConfigured: false,
      username: '',
      bypassPrivateRanges: true,
      bypassList: ['corp.local'],
      applyToTerminal: true,
    };
    expect(buildTerminalEffectiveProxySignature(base)).toBe(
      buildTerminalEffectiveProxySignature({ ...base }),
    );
    expect(buildTerminalEffectiveProxySignature(base)).not.toBe(
      buildTerminalEffectiveProxySignature({ ...base, applyToTerminal: false }),
    );

    // 挂载 RightSideTerminalTab：初始化基线后，仅切 applyToBrowser 或 applyToHarnesses 绝不误弹重开提示
    const localListenerRef: { current: ((s: LocalNetworkProxyStateDto) => void) | null } = {
      current: null,
    };
    const localInitial = makeLocalState({ ...base, applyToHarnesses: true, applyToBrowser: true }, { generation: 1 });
    setSimulatedRuntimeOverride('electron');
    setVerdorClientForTests({
      proxy: {
        getLocalConfig: vi.fn(async () => localInitial),
        onLocalStateChanged: vi.fn((cb: (s: LocalNetworkProxyStateDto) => void) => {
          localListenerRef.current = cb;
          return () => {};
        }),
      },
    } as unknown as VerdorClient);

    const localDev = makeDevice('dev-local', true);
    useConnectionStore.setState({
      devices: [localDev],
      devicesById: { 'dev-local': localDev },
      focusedNodeId: 'dev-local',
      activeNodeId: 'dev-local',
      connection: { status: 'connected', isLocalTransport: true } as never,
      configSummaryByNode: {
        'dev-local': {
          networkProxy: { ...base, applyToHarnesses: true, localBridgeActive: false, generation: '1', detectedSystem: null, updatedAtUnixMs: '1' },
        } as never,
      },
    });
    useTerminalStore.setState({
      tasks: [{
        taskId: 'pty-1', title: 'bash', command: 'bash', status: 'TASK_STATUS_RUNNING',
        workspaceRoot: '',
        category: 'TASK_CATEGORY_USER_PTY', logFormat: 'TASK_LOG_FORMAT_ANSI_STREAM',
      } as never],
      activeTaskId: 'pty-1',
    });

    const tab = mountHookHarness(hookBridge, RightSideTerminalTab, { paneIdx: 0, visible: true });
    await flush();
    tab.rerender({ paneIdx: 0, visible: true });

    // 1. 仅切换 applyToBrowser（generation 递增）与 applyToHarnesses：不弹窗
    localListenerRef.current?.(makeLocalState({ ...base, applyToBrowser: false }, { generation: 2 }));
    useConnectionStore.setState((prev) => ({
      ...prev,
      configSummaryByNode: {
        'dev-local': {
          networkProxy: { ...base, applyToHarnesses: false, localBridgeActive: false, generation: '2', detectedSystem: null, updatedAtUnixMs: '2' },
        } as never,
      },
    }));
    tab.rerender({ paneIdx: 0, visible: true });
    tab.rerender({ paneIdx: 0, visible: true });
    expect(bySlot(tab.getTree(), 'terminal-proxy-stale-notice')).toBeNull();
    const xtermBefore = findElement(tab.getTree(), (el) => el.type === XtermViewport);
    expect(xtermBefore?.props.proxyStale).toBe(false);

    // 2. 实际变更影响终端的代理端口：经 XtermViewport 单一 5 级底部胶囊仲裁展示温和重开提示（无外层重复胶囊）
    useConnectionStore.setState((prev) => ({
      ...prev,
      configSummaryByNode: {
        'dev-local': {
          networkProxy: {
            ...base, unified: { protocol: 'http', host: '127.0.0.1', port: 9999 },
            applyToHarnesses: false, localBridgeActive: false, generation: '3', detectedSystem: null, updatedAtUnixMs: '3',
          },
        } as never,
      },
    }));
    tab.rerender({ paneIdx: 0, visible: true });
    tab.rerender({ paneIdx: 0, visible: true });
    expect(bySlot(tab.getTree(), 'terminal-proxy-stale-notice')).toBeNull();
    const xtermAfter = findElement(tab.getTree(), (el) => el.type === XtermViewport);
    expect(xtermAfter?.props.proxyStale).toBe(true);
    const savedBridge = hookBridge.current;
    hookBridge.current = null;
    try {
      const xtermProps = xtermAfter!.props as unknown as XtermViewportProps;
      // 未持有视口时由更高优先级的认领胶囊独占底部，绝不叠出双层胶囊（Q-04）
      const unownedHtml = renderToStaticMarkup(React.createElement(XtermViewport, { ...xtermProps, visible: true }));
      expect(unownedHtml).toContain('data-slot="terminal-viewport-claim-pill"');
      expect(unownedHtml).not.toContain('data-slot="terminal-proxy-stale-notice"');

      // 当前客户端持有视口后，由 XtermViewport 第 5 级单一仲裁呈现代理变更提醒
      useConnectionStore.setState((prev) => ({ ...prev, connection: { ...prev.connection, clientId: 'client-local-1' } }));
      useTerminalStore.setState((prev) => ({ ...prev, viewportOwners: { ...prev.viewportOwners, 'pty-1': 'client-local-1' } }));
      const ownedHtml = renderToStaticMarkup(React.createElement(XtermViewport, { ...xtermProps, visible: true }));
      expect(ownedHtml).toContain('data-slot="terminal-proxy-stale-notice"');
    } finally {
      hookBridge.current = savedBridge;
    }
    tab.unmount();
  });
});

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
    useLayoutEffect: ((...a: Parameters<typeof actual.useLayoutEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useLayoutEffect(...a)) as typeof actual.useLayoutEffect,
    useContext: ((...a: Parameters<typeof actual.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...a) : actual.useContext(...a)) as typeof actual.useContext,
  };
  return { ...wrapped, default: wrapped };
});

// Node 渲染环境下直读最新 Zustand 状态快照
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

import type { VerdorClient } from '@shared/contracts/desktop-api';
import type { GetConfigSummaryResponse__Output } from '@shared/types/index';
import { AppearanceSection } from '@/features/settings/sections/AppearanceSection';
import { RightSideBrowserTab } from '@/features/right-side/RightSideBrowserTab';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform';
import { useBrowserStore } from '@/stores/browser.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

function makeSummary(
  overrides: Partial<GetConfigSummaryResponse__Output> = {},
): GetConfigSummaryResponse__Output {
  return {
    defaultProvider: '',
    defaultModel: '',
    defaultThinkingLevel: 'medium',
    directListenAddr: '',
    directEnabled: false,
    directCertSha256: '',
    directAuthConfigured: false,
    hubEndpoint: '',
    hubAuthConfigured: false,
    socketPath: '',
    providers: [],
    harnesses: [],
    globalInstruction: null,
    bambooCapabilities: null,
    updateChannel: 'stable',
    allowRemoteUpdate: false,
    maxRollbackCheckpoints: 20,
    allowBrowserInternalCookies: overrides.allowBrowserInternalCookies ?? false,
    browserPersistenceMode: overrides.browserPersistenceMode ?? 'isolated',
    browserExecutablePath: overrides.browserExecutablePath ?? '',
    browserRuntime:
      overrides.browserRuntime !== undefined
        ? overrides.browserRuntime
        : {
            available: true,
            source: 'system',
            browserName: 'Google Chrome',
            executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            managedRevision: '',
            errorMessage: '',
          },
  };
}

async function flushMicrotasks(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

afterEach(() => {
  hookBridge.current = null;
  resetVerdorClientForTests();
  useUiStore.getState().reset();
  useBrowserStore.getState().reset();
  useConnectionStore.getState().reset();
  vi.restoreAllMocks();
});

describe('统一内置浏览器内核与 Cookie 授权设置', () => {
  it('AppearanceSection 默认关闭内部 Cookie 复用，切换开关调用 updateSettings，且随公网预览总开关联动禁用', async () => {
    const updateSettings = vi.fn(async (req: { allowBrowserInternalCookies?: boolean }) =>
      makeSummary({ allowBrowserInternalCookies: Boolean(req.allowBrowserInternalCookies) }),
    );
    const mockClient = {
      getConfigSummary: vi.fn(async () => makeSummary()),
      updateSettings,
      getBrowserRuntimeStatus: vi.fn(async () => ({
        available: true,
        source: 'system',
        browserName: 'Google Chrome',
        executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        managedRevision: '',
        persistenceMode: 'isolated',
        allowInternalCookies: false,
        errorMessage: '',
      })),
      onBrowserInstallProgress: vi.fn(() => () => {}),
    } as unknown as VerdorClient;

    setVerdorClientForTests(mockClient);
    useConnectionStore.setState({
      activeNodeId: 'local-daemon',
      connection: {
        ...useConnectionStore.getState().connection,
        status: 'connected',
        mode: 'persistent',
      },
    });
    useUiStore.setState({ webPreviewEnabled: true });

    const harness = mountHookHarness(hookBridge, AppearanceSection, {});
    await flushMicrotasks();
    harness.rerender();

    const html = renderToStaticMarkup(harness.getTree() as React.ReactElement);
    expect(html).toContain('允许使用内置浏览器 Cookie');
    expect(html).toContain('内置浏览器内核');
    expect(html).toContain('Google Chrome');

    const cookieSwitch = findElement(
      harness.getTree(),
      (el) => el.props.dataSlot === 'settings-browser-internal-cookies-switch',
    );
    expect(cookieSwitch).not.toBeNull();
    expect(cookieSwitch!.props.checked).toBe(false);
    expect(cookieSwitch!.props.disabled).toBe(false);

    // 切换开启后应调用 ConfigService.updateSettings 并更新开关状态
    (cookieSwitch!.props.onCheckedChange as (checked: boolean) => void)(true);
    await flushMicrotasks();
    harness.rerender();

    expect(updateSettings).toHaveBeenCalledWith({ allowBrowserInternalCookies: true });
    const updatedSwitch = findElement(
      harness.getTree(),
      (el) => el.props.dataSlot === 'settings-browser-internal-cookies-switch',
    );
    expect(updatedSwitch?.props.checked).toBe(true);

    // 关闭「公网链接自动预览」总开关后，内部 Cookie 开关应联动禁用
    useUiStore.setState({ webPreviewEnabled: false });
    harness.rerender();
    const disabledSwitch = findElement(
      harness.getTree(),
      (el) => el.props.dataSlot === 'settings-browser-internal-cookies-switch',
    );
    expect(disabledSwitch?.props.disabled).toBe(true);

    harness.unmount();
  });

  it('RightSideBrowserTab 在宿主机缺失兼容内核时展示三段式引导卡且绝不自动静默下载', async () => {
    const installManagedBrowserRuntime = vi.fn();
    const mockClient = {
      getBrowserRuntimeStatus: vi.fn(async () => ({
        available: false,
        source: 'missing',
        browserName: '',
        executablePath: '',
        managedRevision: '',
        persistenceMode: 'isolated',
        allowInternalCookies: false,
        errorMessage: '',
      })),
      installManagedBrowserRuntime,
      onBrowserFrame: vi.fn(() => () => {}),
      onBrowserInstallProgress: vi.fn(() => () => {}),
    } as unknown as VerdorClient;

    setVerdorClientForTests(mockClient);
    useConnectionStore.setState({
      activeNodeId: 'linux-vps',
      connection: {
        ...useConnectionStore.getState().connection,
        status: 'connected',
        mode: 'remote',
      },
    });
    useUiStore.setState({
      rightOpen: true,
      panes: [
        { ...useUiStore.getState().panes[0], activeTab: 'browser', sheetOpen: true },
        useUiStore.getState().panes[1],
      ],
    });
    useBrowserStore.getState().createTab('pane-0', 'https://example.com', { openSheet: true });

    const harness = mountHookHarness(hookBridge, RightSideBrowserTab, { paneIdx: 0, visible: true });
    await flushMicrotasks();
    harness.rerender();

    const html = renderToStaticMarkup(harness.getTree() as React.ReactElement);
    expect(html).toContain('data-slot="right-browser-missing-runtime"');
    expect(html).toContain('未检测到兼容的浏览器内核');
    expect(html).toContain('一键下载内置浏览器内核');
    expect(html).toContain('手动指定浏览器路径');
    expect(installManagedBrowserRuntime).not.toHaveBeenCalled();

    harness.unmount();
  });
});

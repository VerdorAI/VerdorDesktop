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
import { BrowserSection } from '@/features/settings/sections/BrowserSection';
import { ConversationsPrivacySection } from '@/features/settings/sections/ConversationsPrivacySection';
import { RightSideBrowserTab } from '@/features/right-side/RightSideBrowserTab';
import { resetVerdorClientForTests, setSimulatedRuntimeOverride, setVerdorClientForTests } from '@/platform';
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
    locale: '',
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
    bambooAssistanceSupported: false,
    supportedPlatformCapabilities: [],
    bambooCapabilities: null,
    updateChannel: 'stable',
    allowRemoteUpdate: false,
    mergeSteering: overrides.mergeSteering ?? false,
    mergeFollowUp: overrides.mergeFollowUp ?? false,
    archiveSupported: false,
    archivePreviewSupported: false,
    archiveSnapshotRetentionDays: 30,
    autoArchiveIdleDays: 0,
    archivedWorktreeMaxCount: 0,
    archivedWorktreeTtlDays: 0,
    maxRollbackCheckpoints: 20,
    allowBrowserInternalCookies: overrides.allowBrowserInternalCookies ?? false,
    browserUseAllowedDomains: overrides.browserUseAllowedDomains ?? null,
    computerUseAllowedApps: overrides.computerUseAllowedApps ?? null,
    customAcpProviders: overrides.customAcpProviders ?? [],
  };
}

async function flushMicrotasks(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

afterEach(() => {
  hookBridge.current = null;
  setSimulatedRuntimeOverride(null);
  resetVerdorClientForTests();
  useUiStore.getState().reset();
  useBrowserStore.getState().reset();
  useConnectionStore.getState().reset();
  vi.restoreAllMocks();
});

describe('对话交互设置精简（BUG 0138）', () => {
  it('仅保留运行中发送方式（插入发送 / 排队发送），不渲染消息队列合并与实时投递实验开关', async () => {
    const stored = makeSummary();
    const getConfigSummary = vi.fn(async () => stored);
    const updateSettings = vi.fn(async () => stored);
    const updatePreferences = vi.fn(async () => ({}));
    setVerdorClientForTests({
      getConfigSummary,
      updateSettings,
      updatePreferences,
    } as unknown as VerdorClient);
    useConnectionStore.setState({
      connection: { ...useConnectionStore.getState().connection, status: 'connected' },
    });
    const harness = mountHookHarness(hookBridge, ConversationsPrivacySection, {});
    await flushMicrotasks();
    harness.rerender();

    // 确认已彻底移除「插队消息」「排队消息」逐条/合并与「实时投递（实验性）」开关
    expect(findElement(harness.getTree(), (el) => el.props.ariaLabel === '插队消息')).toBeNull();
    expect(findElement(harness.getTree(), (el) => el.props.ariaLabel === '排队消息')).toBeNull();
    expect(
      findElement(harness.getTree(), (el) => el.props.dataSlot === 'settings-realtime-delivery-switch'),
    ).toBeNull();

    // 确认保留唯一选择「运行中发送方式」且可切换插入发送 / 排队发送
    const sendModeControl = findElement(
      harness.getTree(),
      (el) => el.props.ariaLabel === '运行中发送方式',
    );
    expect(sendModeControl).not.toBeNull();
    expect(sendModeControl!.props.options).toEqual([
      expect.objectContaining({ value: 'steer', label: '插入发送' }),
      expect.objectContaining({ value: 'follow_up', label: '排队发送' }),
    ]);
    (sendModeControl!.props.onChange as (mode: 'steer' | 'follow_up') => void)('steer');
    harness.rerender();
    expect(useUiStore.getState().runningSendMode).toBe('steer');
    expect(updatePreferences).toHaveBeenCalledWith({ runningSendMode: 'steer' });
    harness.unmount();
  });
});

describe('内置浏览器共享 Cookie 可开关设置与原生视图', () => {
  it('原生浏览器权限独立保存，信任主机去重并拒绝网址', async () => {
    setSimulatedRuntimeOverride('electron');
    const summary = { ...makeSummary(), browserUseEnabled: true, enableFullCdpAccess: false };
    const updateSettings = vi.fn(async (request: { browserUseAllowedDomains?: string[] }) => ({
      ...summary,
      ...request,
      browserUseAllowedDomains: { hosts: request.browserUseAllowedDomains ?? [] },
    }));
    setVerdorClientForTests({
      getConfigSummary: async () => summary,
      updateSettings,
    } as unknown as VerdorClient);
    useConnectionStore.setState({
      activeNodeId: 'local-daemon',
      connection: { ...useConnectionStore.getState().connection, status: 'connected' },
    });
    const harness = mountHookHarness(hookBridge, BrowserSection, {});
    await flushMicrotasks();
    harness.rerender();
    const find = (label: string) => findElement(harness.getTree(), (el) =>
      el.props['aria-label'] === label || el.props.ariaLabel === label,
    );
    (find('编辑受信任的主机')!.props.onClick as () => void)();
    harness.rerender();
    const submit = (value: string) => {
      (find('主机列表')!.props.onChange as (e: { target: { value: string } }) => void)({ target: { value } });
      harness.rerender();
      const form = findElement(harness.getTree(), (el) => el.type === 'form');
      (form!.props.onSubmit as (e: { preventDefault: () => void }) => void)({ preventDefault: vi.fn() });
    };
    submit('https://example.com/path');
    expect(updateSettings).not.toHaveBeenCalled();
    submit('localhost，::1, localhost');
    await flushMicrotasks();
    harness.rerender();
    expect(updateSettings).toHaveBeenCalledWith({ browserUseAllowedDomains: ['localhost', '::1'] });
    expect(find('主机列表')).toBeNull();
    (find('高级调试')!.props.onCheckedChange as (next: boolean) => void)(true);
    await flushMicrotasks();
    harness.rerender();
    expect(updateSettings).toHaveBeenCalledWith({ enableFullCdpAccess: true });
    (find('允许智能体控制内置浏览器')!.props.onCheckedChange as (next: boolean) => void)(false);
    await flushMicrotasks();
    harness.rerender();
    expect(updateSettings).toHaveBeenCalledWith({ browserUseEnabled: false });
    expect(find('高级调试')).toBeNull();
    harness.unmount();
  });

  it('BrowserSection 默认关闭内部 Cookie 复用，切换开关调用 updateSettings，关闭公网预览时渐进收起子行并联动微演示', async () => {
    const updateSettings = vi.fn(async (req: { allowBrowserInternalCookies?: boolean }) =>
      makeSummary({ allowBrowserInternalCookies: Boolean(req.allowBrowserInternalCookies) }),
    );
    const mockClient = {
      getConfigSummary: vi.fn(async () => makeSummary()),
      updateSettings,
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

    const harness = mountHookHarness(hookBridge, BrowserSection, {});
    await flushMicrotasks();
    harness.rerender();

    const html = renderToStaticMarkup(harness.getTree() as React.ReactElement);
    expect(html).toContain('允许使用内置浏览器 Cookie');
    expect(html).toContain('data-slot="link-preview-demo-rich"');
    expect(html).not.toContain('内置浏览器内核');

    const cookieSwitch = findElement(
      harness.getTree(),
      (el) => el.props.dataSlot === 'settings-browser-internal-cookies-switch',
    );
    expect(cookieSwitch).not.toBeNull();
    expect(cookieSwitch!.props.checked).toBe(false);
    expect(cookieSwitch!.props.disabled).toBe(false);

    // 切换开启后应调用 ConfigService.updateSettings 并更新开关状态与微演示同域徽标
    (cookieSwitch!.props.onCheckedChange as (checked: boolean) => void)(true);
    await flushMicrotasks();
    harness.rerender();

    expect(updateSettings).toHaveBeenCalledWith({ allowBrowserInternalCookies: true });
    const updatedSwitch = findElement(
      harness.getTree(),
      (el) => el.props.dataSlot === 'settings-browser-internal-cookies-switch',
    );
    expect(updatedSwitch?.props.checked).toBe(true);
    expect(renderToStaticMarkup(harness.getTree() as React.ReactElement)).toContain(
      'data-slot="link-preview-demo-cookie-badge"',
    );

    // 切回关闭
    (updatedSwitch!.props.onCheckedChange as (checked: boolean) => void)(false);
    await flushMicrotasks();
    harness.rerender();
    expect(updateSettings).toHaveBeenCalledWith({ allowBrowserInternalCookies: false });

    // 关闭「公网链接自动预览」总开关后，渐进披露子行自动收起且微演示切换为轻量模式
    useUiStore.setState({ webPreviewEnabled: false });
    harness.rerender();
    const collapsedHtml = renderToStaticMarkup(harness.getTree() as React.ReactElement);
    expect(collapsedHtml).toContain('data-slot="link-preview-demo-minimal"');
    expect(collapsedHtml).not.toContain('data-slot="settings-browser-internal-cookies-switch"');

    // 若通过搜索深链直接定位 Cookie 子行，即使父开关关闭也展开并禁用开关以给出明确引导
    harness.rerender({ focusRowId: 'settings-row-browser-internal-cookies' });
    const disabledSwitch = findElement(
      harness.getTree(),
      (el) => el.props.dataSlot === 'settings-browser-internal-cookies-switch',
    );
    expect(disabledSwitch?.props.disabled).toBe(true);

    harness.unmount();
  });

  it('RightSideBrowserTab 在 Electron 下直接使用原生 WebContentsView，不含远程截屏或内核下载卡片', async () => {
    const mockClient = {
      browser: {
        navigate: vi.fn(async () => {}),
        goBack: vi.fn(async () => {}),
        goForward: vi.fn(async () => {}),
        reload: vi.fn(async () => {}),
        openDevTools: vi.fn(async () => {}),
        syncBounds: vi.fn(async () => {}),
        setOccluded: vi.fn(async () => ({})),
        disposeView: vi.fn(async () => {}),
        onNavigationState: vi.fn(() => () => {}),
        exportLegacyCookies: vi.fn(async () => []),
        onCookiesChanged: vi.fn(() => () => {}),
      },
    } as unknown as VerdorClient;

    setSimulatedRuntimeOverride('electron');
    setVerdorClientForTests(mockClient);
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
    expect(html).toContain('data-slot="right-side-browser-tab"');
    expect(html).not.toContain('right-browser-daemon-viewport');
    expect(html).not.toContain('right-browser-missing-runtime');

    harness.unmount();
  });
});

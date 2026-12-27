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
  return {
    ...actual,
    useNavigate: () => routerState.navigate,
    useRouter: () => ({ state: { location: { pathname: '/' } }, navigate: routerState.navigate }),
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

import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  normalizeConfigSummaryResponse,
  type GetConfigSummaryResponse__Output,
  type MarketplaceSettingsSummaryDto,
  type PluginInfoDto,
} from '@shared/types/index';
import { PluginTrustCard } from '@/features/plugins';
import {
  DevicesConnectionSection,
  GlobalInstructionsSection,
  MarketplaceSection,
  SettingsNav,
  ShortcutsAboutSection,
} from '@/features/settings';
import { NodeSwitcher, SidebarPanel } from '@/features/sidebar';
import {
  resetVerdorClientForTests,
  setSimulatedRuntimeOverride,
  setVerdorClientForTests,
} from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useUiStore } from '@/stores/ui.store';
import { createDeferred, findElement, mountHookHarness } from './helpers/settings-test-harness';

function makePlugin(overrides: Partial<PluginInfoDto> & { pluginId: string }): PluginInfoDto {
  return {
    displayName: overrides.pluginId, version: '1.2.0', description: '扩展能力插件',
    source: 'workspace', workspaceRoot: '/work/demo', runtimeKind: 'wasm',
    state: 'ready', trusted: true, enabled: true, manifestHash: 'abc123def456',
    lastError: '', abilitiesProvides: [], abilitiesUses: [], permissions: ['workspace:read'],
    grantedPermissions: [], grantRevision: 1, pendingSensitivePermissions: [],
    requiresPermissionReview: false, slashCommands: [], supportsMention: false,
    supportsCommitMessage: false, tools: [], links: [],
    ...overrides,
  };
}

function makeMarketplaceSummary(
  overrides: Partial<MarketplaceSettingsSummaryDto> = {},
): MarketplaceSettingsSummaryDto {
  return {
    pluginsEnabled: true, autoUseGlobal: true, discoveryTrustMode: 'safe_auto',
    autoDiscoverWorkspace: true, builtinMarketEnabled: true, autoLocalMarkets: true,
    localMarketProviders: { claudeCode: true, codex: true }, autoCheckUpdates: true,
    agentsEcosystem: { enabled: true, skills: true, plugins: true, mcp: false },
    claudeEcosystem: { enabled: true, skills: true, plugins: true, mcp: true },
    codexEcosystem: { enabled: true, skills: true, plugins: true, mcp: true },
    customDiscoveryDirs: [],
    liveMetrics: {
      activePlugins: 3, activeMcps: 2, activeSkills: 5, activeMarkets: 2,
      pendingApprovals: 0, suppressedDuplicates: 1, lastScannedUnixMs: 1700000000000,
    },
    ...overrides,
  };
}

function makeConfigSummary(
  instructionPath: string,
  marketplace: MarketplaceSettingsSummaryDto | null = makeMarketplaceSummary(),
): GetConfigSummaryResponse__Output {
  return normalizeConfigSummaryResponse({
    defaultProvider: 'google',
    defaultModel: 'gemini-4',
    defaultThinkingLevel: 'auto',
    globalInstruction: instructionPath
      ? {
          source: 'INSTRUCTION_SOURCE_AGENTS',
          path: instructionPath,
          sha256: 'deadbeef1234567890',
          byteSize: '2048',
        }
      : null,
    marketplace,
  });
}

afterEach(() => {
  hookBridge.current = null;
  vi.restoreAllMocks();
  setSimulatedRuntimeOverride(null);
  resetVerdorClientForTests();
  useUiStore.getState().reset();
  usePluginStore.getState().reset();
  useConnectionStore.getState().reset();
  routerState.navigate.mockReset();
});

describe('Settings 入口收口与各设置域面板行为', () => {
  it('SidebarPanel 保留「新对话」与底部设备胶囊/设置按钮直达设置分组', () => {
    useConnectionStore.setState({ activeNodeId: 'node-main' });
    const html = renderToStaticMarkup(React.createElement(SidebarPanel));
    expect(html).toContain('新对话');
    expect(html).not.toContain('节点与连接');
    expect(html).toContain('data-slot="node-switcher-trigger"');

    const sidebarHarness = mountHookHarness(hookBridge, SidebarPanel, {});
    const settingsBtn = findElement(
      sidebarHarness.getTree(),
      (el) => el.props['aria-label'] === '偏好与系统设置',
    );
    (settingsBtn!.props.onClick as () => void)();
    expect(useUiStore.getState().settingsModalOpen).toBe(true);
    expect(useUiStore.getState().settingsActiveSection).toBe('appearance');

    useUiStore.getState().closeSettingsModal();
    const nodeSwitcherEl = findElement(sidebarHarness.getTree(), (el) => el.type === NodeSwitcher);
    const switcherHarness = mountHookHarness(hookBridge, NodeSwitcher, {
      onOpenNodes: nodeSwitcherEl!.props.onOpenNodes as () => void,
    });
    const manageNodesBtn = findElement(
      switcherHarness.getTree(),
      (el) => el.type === 'button' && renderToStaticMarkup(el).includes('管理设备与连接…'),
    );
    (manageNodesBtn!.props.onClick as () => void)();
    expect(useUiStore.getState().settingsModalOpen).toBe(true);
    expect(useUiStore.getState().settingsActiveSection).toBe('devices');
    switcherHarness.unmount();
    sidebarHarness.unmount();
  });

  it('SettingsNav 应用市场徽章遵守零噪音/已关/待审三态，并与 PluginTrustCard 默认拒绝信任流联动', async () => {
    const untrustedPlugin = makePlugin({
      pluginId: 'ws-plugin-1',
      displayName: '随仓代码检查器',
      trusted: false,
      enabled: false,
      state: 'untrusted',
      permissions: ['workspace:read', 'shell:exec'],
    });
    const setPluginTrust = vi.fn(async (params: { pluginId: string; trusted: boolean; enabled: boolean }) => ({
      ...untrustedPlugin,
      trusted: params.trusted,
      enabled: params.enabled,
      state: 'ready' as const,
    }));
    setVerdorClientForTests({
      listPlugins: vi.fn(async () => ({ plugins: [untrustedPlugin], pluginsEnabled: true })),
      setPluginTrust,
    } as unknown as VerdorClient);

    const navProps = {
      activeSection: 'marketplace' as const,
      onSelectSection: vi.fn(),
      searchQuery: '',
      onSearchQueryChange: vi.fn(),
    };

    const steadySummary = makeConfigSummary('', makeMarketplaceSummary());
    useConnectionStore.setState({
      activeNodeId: 'node-1',
      configSummary: steadySummary,
      configSummaryNodeId: 'node-1',
      configSummaryByNode: { 'node-1': steadySummary },
    });
    usePluginStore.setState({ plugins: [], pluginsEnabled: true });
    const steadyHtml = renderToStaticMarkup(React.createElement(SettingsNav, navProps));
    expect(steadyHtml).toContain('data-slot="settings-nav-item-marketplace"');
    expect(steadyHtml).not.toContain('data-slot="settings-nav-marketplace-disabled-badge"');
    expect(steadyHtml).not.toContain('data-slot="settings-nav-marketplace-pending-badge"');

    const disabledSummary = makeConfigSummary('', makeMarketplaceSummary({ pluginsEnabled: false }));
    useConnectionStore.setState({ configSummary: disabledSummary, configSummaryByNode: { 'node-1': disabledSummary } });
    const disabledHtml = renderToStaticMarkup(React.createElement(SettingsNav, navProps));
    expect(disabledHtml).toContain('data-slot="settings-nav-marketplace-disabled-badge"');
    expect(disabledHtml).toContain('已关');

    useConnectionStore.setState({ configSummary: steadySummary, configSummaryByNode: { 'node-1': steadySummary } });
    usePluginStore.setState({ plugins: [untrustedPlugin], pluginsEnabled: true });
    const pendingHtml = renderToStaticMarkup(React.createElement(SettingsNav, navProps));
    expect(pendingHtml).toContain('data-slot="settings-nav-marketplace-pending-badge"');
    expect(pendingHtml).toContain('待审 1');

    const trustCardHarness = mountHookHarness(hookBridge, PluginTrustCard, { plugin: untrustedPlugin });
    const approveBtn = findElement(
      trustCardHarness.getTree(),
      (el) => el.props['data-plugin-approve-btn'] === 'ws-plugin-1',
    );
    (approveBtn!.props.onClick as () => void)();
    await new Promise((r) => setTimeout(r, 0));
    expect(setPluginTrust).toHaveBeenCalledWith({
      pluginId: 'ws-plugin-1',
      workspaceRoot: '/work/demo',
      manifestHash: 'abc123def456',
      trusted: true,
      enabled: true,
      enabledOverrideOp: 'set_explicit',
      grantedPermissions: [],
    });
    trustCardHarness.unmount();
  });

  it('MarketplaceSection 支持四段式局部补丁、总开关折叠、自定义目录黑名单校验与旧版降级', async () => {
    let current = makeMarketplaceSummary();
    const updateSettings = vi.fn(async (req: { marketplace?: Record<string, unknown> }) => {
      current = {
        ...current,
        ...(req.marketplace?.pluginsEnabled !== undefined ? { pluginsEnabled: Boolean(req.marketplace.pluginsEnabled) } : {}),
        ...(req.marketplace?.autoUseGlobal !== undefined ? { autoUseGlobal: Boolean(req.marketplace.autoUseGlobal) } : {}),
        ...(Array.isArray(req.marketplace?.customDiscoveryDirs)
          ? { customDiscoveryDirs: req.marketplace.customDiscoveryDirs as string[] }
          : {}),
      };
      return makeConfigSummary('', current);
    });
    const rescanMarketplaceCapabilities = vi.fn(async () => ({
      liveMetrics: { ...current.liveMetrics, activeSkills: 8 },
      warnings: [],
    }));
    setVerdorClientForTests({
      getConfigSummary: vi.fn(async () => makeConfigSummary('', current)),
      updateSettings,
      listMarketSources: vi.fn(async () => ({ sources: [] })),
      rescanMarketplaceCapabilities,
      listPlugins: vi.fn(async () => ({ plugins: [], pluginsEnabled: true })),
    } as unknown as VerdorClient);

    useConnectionStore.setState({
      activeNodeId: 'node-mkt',
      configSummary: makeConfigSummary('', current),
      configSummaryNodeId: 'node-mkt',
      configSummaryByNode: { 'node-mkt': makeConfigSummary('', current) },
    });

    const harness = mountHookHarness(hookBridge, MarketplaceSection, {});
    await new Promise((r) => setTimeout(r, 0));
    const enabledHtml = renderToStaticMarkup(harness.rerender() as React.ReactElement);
    expect(enabledHtml).toContain('data-slot="settings-marketplace-live-summary"');
    expect(enabledHtml).toContain('data-slot="settings-marketplace-sources-section"');
    expect(enabledHtml).toContain('data-slot="settings-marketplace-ecosystems-section"');
    expect(enabledHtml).toContain('data-slot="settings-marketplace-bridge-card"');

    // 1. 局部补丁不覆写其他字段
    const autoUseSwitch = findElement(
      harness.getTree(),
      (el) => el.props.dataSlot === 'settings-marketplace-auto-use-global-switch',
    );
    await (autoUseSwitch!.props.onCheckedChange as (next: boolean) => Promise<void>)(false);
    expect(updateSettings).toHaveBeenCalledWith({ marketplace: { autoUseGlobal: false } });

    // 2. 自定义目录前端黑名单拒绝 ~/.ssh，合法路径提交局部更新
    const addDirBtn = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'settings-marketplace-custom-dirs-add-btn',
    );
    (addDirBtn!.props.onClick as () => void)();
    harness.rerender();
    const submitPath = async (value: string) => {
      const input = findElement(harness.getTree(), (el) => el.props['data-slot'] === 'settings-marketplace-custom-dir-input');
      (input!.props.onChange as (e: { target: { value: string } }) => void)({ target: { value } });
      harness.rerender();
      const form = findElement(harness.getTree(), (el) => el.props['data-slot'] === 'settings-marketplace-custom-dir-form');
      (form!.props.onSubmit as (e: { preventDefault: () => void }) => void)({ preventDefault: () => {} });
      await new Promise((r) => setTimeout(r, 0));
    };
    await submitPath('~/.ssh');
    expect(renderToStaticMarkup(harness.rerender() as React.ReactElement)).toContain('data-slot="settings-marketplace-custom-dir-error"');
    await submitPath('~/team-skills');
    expect(updateSettings).toHaveBeenCalledWith({ marketplace: { customDiscoveryDirs: ['~/team-skills'] } });

    // 3. 关闭总开关折叠章节 2-4 并展示停用横幅 + 立即重扫
    const masterSwitch = findElement(
      harness.getTree(),
      (el) => el.props.dataSlot === 'settings-marketplace-plugins-enabled-switch',
    );
    await (masterSwitch!.props.onCheckedChange as (next: boolean) => Promise<void>)(false);
    const pausedHtml = renderToStaticMarkup(harness.rerender() as React.ReactElement);
    expect(pausedHtml).toContain('data-slot="settings-marketplace-disabled-banner"');
    expect(pausedHtml).not.toContain('data-slot="settings-marketplace-sources-section"');

    const rescanBtn = findElement(harness.getTree(), (el) => el.props['data-slot'] === 'settings-marketplace-rescan-btn');
    await (rescanBtn!.props.onClick as () => Promise<void>)();
    expect(rescanMarketplaceCapabilities).toHaveBeenCalledWith({ workspaceRoot: '', refreshRemoteMarkets: true });
    harness.unmount();

    // 4. 旧版 Daemon（marketplace === null）展示升级降级提示
    const unsupportedSummary = makeConfigSummary('', null);
    useConnectionStore.setState({ configSummary: unsupportedSummary, configSummaryByNode: { 'node-mkt': unsupportedSummary } });
    const unsupportedHtml = renderToStaticMarkup(React.createElement(MarketplaceSection, {}));
    expect(unsupportedHtml).toContain('data-slot="settings-marketplace-unsupported"');
    expect(unsupportedHtml).not.toContain('data-slot="settings-marketplace-plugins-enabled-switch"');
  });

  it('GlobalInstructionsSection 聚焦全局指令且移除底部临时市场桥接卡，切节点代次守卫丢弃迟到回包', async () => {
    const nodeADeferred = createDeferred<GetConfigSummaryResponse__Output>();
    const nodeBDeferred = createDeferred<GetConfigSummaryResponse__Output>();
    let summaryCallCount = 0;
    setVerdorClientForTests({
      getConfigSummary: vi.fn(() => (++summaryCallCount === 1 ? nodeADeferred.promise : nodeBDeferred.promise)),
    } as unknown as VerdorClient);

    useConnectionStore.setState({ activeNodeId: 'node-a' });
    const harness = mountHookHarness(hookBridge, GlobalInstructionsSection, {});
    useConnectionStore.setState({ activeNodeId: 'node-b' });
    harness.rerender();

    nodeBDeferred.resolve(makeConfigSummary('/srv/node-b/AGENTS.md'));
    await new Promise((r) => setTimeout(r, 0));
    nodeADeferred.resolve(makeConfigSummary('/srv/node-a/STALE.md'));
    await new Promise((r) => setTimeout(r, 0));

    const html = renderToStaticMarkup(harness.rerender() as React.ReactElement);
    expect(html).toContain('/srv/node-b/AGENTS.md');
    expect(html).toContain('2.0 KB');
    expect(html).not.toContain('/srv/node-a/STALE.md');
    expect(html).not.toContain('data-slot="settings-instructions-market-bridge"');
    harness.unmount();
  });

  it('关于页按运行时裁剪本机运行方式，设备页聚焦电脑列表与协议裁剪', () => {
    setVerdorClientForTests({
      listRemoteNodeProfiles: vi.fn(async () => []),
      loadProfiles: vi.fn(async () => []),
    } as unknown as VerdorClient);
    setSimulatedRuntimeOverride('electron');
    useConnectionStore.setState((prev) => ({
      ...prev,
      connection: { ...prev.connection, status: 'connected', mode: 'ephemeral' },
    }));
    useUiStore.setState({ localLaunchMode: 'ephemeral' });

    const aboutHarness = mountHookHarness(hookBridge, ShortcutsAboutSection, {});
    const launchModeControl = findElement(aboutHarness.getTree(), (el) => el.props.ariaLabel === '本机服务运行方式');
    (launchModeControl!.props.onChange as (v: 'persistent') => void)('persistent');
    const afterSwitchHtml = renderToStaticMarkup(aboutHarness.rerender() as React.ReactElement);
    expect(afterSwitchHtml).toContain('data-slot="settings-launch-mode"');
    expect(afterSwitchHtml).toContain('data-slot="settings-switch-runtime-btn"');
    aboutHarness.unmount();

    expect(renderToStaticMarkup(React.createElement(DevicesConnectionSection, {}))).toContain('已连接 1 台 · 共 1 台电脑');
    setSimulatedRuntimeOverride('web');
    expect(renderToStaticMarkup(React.createElement(ShortcutsAboutSection, {}))).not.toContain('data-slot="settings-launch-mode"');
    const webHarness = mountHookHarness(hookBridge, DevicesConnectionSection, { focusRowId: 'settings-row-add-device' });
    const webHtml = renderToStaticMarkup(webHarness.rerender() as React.ReactElement);
    expect(webHtml).toContain('data-slot="remote-tab-connect_https"');
    expect(webHtml).not.toContain('data-slot="remote-tab-ssh_tunnel"');
    webHarness.unmount();
  });
});

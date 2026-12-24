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
  const actual = await vi.importActual<typeof import('@tanstack/react-router')>(
    '@tanstack/react-router',
  );
  return {
    ...actual,
    useNavigate: () => routerState.navigate,
    useRouter: () => ({
      state: { location: { pathname: '/' } },
      navigate: routerState.navigate,
    }),
  };
});

// Node SSR 渲染环境下直读最新 Zustand 状态快照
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
import type { GetConfigSummaryResponse__Output, PluginInfoDto } from '@shared/types/index';
import { PluginTrustCard } from '@/features/plugins';
import {
  DevicesConnectionSection,
  ExtensionsSection,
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
    pluginId: overrides.pluginId,
    displayName: overrides.displayName ?? overrides.pluginId,
    version: overrides.version ?? '1.2.0',
    description: overrides.description ?? '扩展能力插件',
    source: overrides.source ?? 'workspace',
    workspaceRoot: overrides.workspaceRoot ?? '/work/demo',
    runtimeKind: overrides.runtimeKind ?? 'wasm',
    state: overrides.state ?? 'ready',
    trusted: overrides.trusted ?? true,
    enabled: overrides.enabled ?? true,
    manifestHash: overrides.manifestHash ?? 'abc123def456',
    lastError: overrides.lastError ?? '',
    abilitiesProvides: [],
    abilitiesUses: [],
    permissions: overrides.permissions ?? ['workspace:read'],
    grantedPermissions: overrides.grantedPermissions ?? [],
    grantRevision: overrides.grantRevision ?? 1,
    pendingSensitivePermissions: overrides.pendingSensitivePermissions ?? [],
    requiresPermissionReview: overrides.requiresPermissionReview ?? false,
    slashCommands: overrides.slashCommands ?? [],
    supportsMention: overrides.supportsMention ?? false,
    supportsCommitMessage: overrides.supportsCommitMessage ?? false,
    tools: [],
    links: [],
  };
}

function makeConfigSummary(instructionPath: string): GetConfigSummaryResponse__Output {
  return {
    defaultProvider: 'google',
    defaultModel: 'gemini-4',
    defaultThinkingLevel: 'auto',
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
    globalInstruction: {
      source: 'INSTRUCTION_SOURCE_AGENTS',
      path: instructionPath,
      sha256: 'deadbeef1234567890',
      byteSize: '2048',
    },
    bambooAssistanceSupported: false,
    supportedPlatformCapabilities: [],
    bambooCapabilities: null,
    updateChannel: '',
    allowRemoteUpdate: false,
    mergeSteering: false,
    mergeFollowUp: false,
    archiveSupported: false,
    archivePreviewSupported: false,
    archiveSnapshotRetentionDays: 30,
    autoArchiveIdleDays: 0,
    archivedWorktreeMaxCount: 0,
    archivedWorktreeTtlDays: 0,
    maxRollbackCheckpoints: 20,
    allowBrowserInternalCookies: false,
    browserUseAllowedDomains: null,
    computerUseAllowedApps: null,
    customAcpProviders: [],
  };
}

afterEach(() => {
  hookBridge.current = null;
  vi.restoreAllMocks();
  resetVerdorClientForTests();
  useUiStore.getState().reset();
  usePluginStore.getState().reset();
  useConnectionStore.getState().reset();
  routerState.navigate.mockReset();
});

describe('Settings 入口收口与各设置域面板行为', () => {
  it('SidebarPanel 移除顶部「节点与连接」独立导航行，保留「新对话」与底部设备胶囊/设置按钮直达设置分组', () => {
    useConnectionStore.setState({ activeNodeId: 'node-main' });

    const html = renderToStaticMarkup(React.createElement(SidebarPanel));
    expect(html).toContain('新对话');
    expect(html).not.toContain('节点与连接');
    expect(html).toContain('data-slot="node-switcher-trigger"');
    expect(html).toContain('aria-label="偏好与系统设置"');

    const sidebarHarness = mountHookHarness(hookBridge, SidebarPanel, {});
    const settingsBtn = findElement(
      sidebarHarness.getTree(),
      (el) => el.props['aria-label'] === '偏好与系统设置',
    );
    expect(settingsBtn).not.toBeNull();
    (settingsBtn!.props.onClick as () => void)();
    expect(useUiStore.getState().settingsModalOpen).toBe(true);
    expect(useUiStore.getState().settingsActiveSection).toBe('appearance');

    useUiStore.getState().closeSettingsModal();
    const nodeSwitcherEl = findElement(sidebarHarness.getTree(), (el) => el.type === NodeSwitcher);
    expect(nodeSwitcherEl).not.toBeNull();
    const switcherHarness = mountHookHarness(hookBridge, NodeSwitcher, {
      onOpenNodes: nodeSwitcherEl!.props.onOpenNodes as () => void,
    });
    const manageNodesBtn = findElement(
      switcherHarness.getTree(),
      (el) => el.type === 'button' && renderToStaticMarkup(el).includes('管理设备与连接…'),
    );
    expect(manageNodesBtn).not.toBeNull();
    (manageNodesBtn!.props.onClick as () => void)();
    expect(useUiStore.getState().settingsModalOpen).toBe(true);
    expect(useUiStore.getState().settingsActiveSection).toBe('devices');

    switcherHarness.unmount();
    sidebarHarness.unmount();
  });

  it('ExtensionsSection 渲染未信任插件信任流、托管技能只读展示、全局指令并联动消除 SettingsNav 琥珀提示点', async () => {
    const untrustedPlugin = makePlugin({
      pluginId: 'ws-plugin-1',
      displayName: '随仓代码检查器',
      trusted: false,
      enabled: false,
      state: 'untrusted',
      permissions: ['workspace:read', 'shell:exec'],
    });
    const trustedPlugin = makePlugin({
      pluginId: 'global-plugin-1',
      displayName: 'Git 协同助手',
      source: 'global',
      trusted: true,
      enabled: true,
      state: 'ready',
    });

    let currentPlugins: PluginInfoDto[] = [untrustedPlugin, trustedPlugin];
    const setPluginTrust = vi.fn(
      async (params: { pluginId: string; trusted: boolean; enabled: boolean }) => {
        currentPlugins = currentPlugins.map((p) =>
          p.pluginId === params.pluginId
            ? { ...p, trusted: params.trusted, enabled: params.enabled, state: 'ready' as const }
            : p,
        );
        return currentPlugins.find((p) => p.pluginId === params.pluginId)!;
      },
    );

    setVerdorClientForTests({
      listPlugins: vi.fn(async () => ({ plugins: currentPlugins, pluginsEnabled: true })),
      setPluginTrust,
      listSkills: vi.fn(async () => [
        {
          name: 'rust-doc',
          description: 'Rust 中文注释与文档校验',
          scope: 'user',
          path: '/home/user/.verdor/skills/rust-doc/SKILL.md',
          enabled: true,
          hasReferences: false,
        },
      ]),
      getConfigSummary: vi.fn(async () => makeConfigSummary('/home/user/.verdor/AGENTS.md')),
    } as unknown as VerdorClient);

    usePluginStore.setState({ plugins: currentPlugins, pluginsEnabled: true });

    const navProps = {
      activeSection: 'instructions' as const,
      onSelectSection: vi.fn(),
      searchQuery: '',
      onSearchQueryChange: vi.fn(),
    };
    expect(renderToStaticMarkup(React.createElement(SettingsNav, navProps))).toContain(
      'data-slot="settings-nav-item-instructions"',
    );

    const extHarness = mountHookHarness(hookBridge, ExtensionsSection, {});
    await new Promise((r) => setTimeout(r, 0));

    // 默认「插件」页签展示未信任与已信任插件
    const pluginsHtml = renderToStaticMarkup(extHarness.rerender() as React.ReactElement);
    expect(pluginsHtml).toContain('data-slot="settings-extensions-subtabs"');
    expect(pluginsHtml).toContain('data-slot="plugin-trust-card"');
    expect(pluginsHtml).toContain('data-slot="settings-plugin-switch-global-plugin-1"');

    // 切换至「托管技能」页签验证严格只读无 switch
    useUiStore.getState().setSettingsExtensionsTab('skills');
    const skillsHtml = renderToStaticMarkup(extHarness.rerender() as React.ReactElement);
    expect(skillsHtml).toContain('只读总览');
    expect(skillsHtml).toContain('rust-doc');

    const skillsCard = findElement(
      extHarness.getTree(),
      (el) =>
        el.props.dataSlot === 'settings-extensions-skills-card' ||
        el.props['data-slot'] === 'settings-extensions-skills-card',
    );
    expect(skillsCard).not.toBeNull();
    expect(renderToStaticMarkup(skillsCard!)).not.toContain('role="switch"');

    // 切换至「全局指令」页签验证来源路径与字节大小
    useUiStore.getState().setSettingsExtensionsTab('instructions');
    const instructionsHtml = renderToStaticMarkup(extHarness.rerender() as React.ReactElement);
    expect(instructionsHtml).toContain('AGENTS.md');
    expect(instructionsHtml).toContain('2.0 KB');

    const trustCardHarness = mountHookHarness(hookBridge, PluginTrustCard, {
      plugin: untrustedPlugin,
    });
    const approveBtn = findElement(
      trustCardHarness.getTree(),
      (el) => el.props['data-plugin-approve-btn'] === 'ws-plugin-1',
    );
    expect(approveBtn).not.toBeNull();
    (approveBtn!.props.onClick as () => void)();
    await new Promise((r) => setTimeout(r, 0));

    expect(setPluginTrust).toHaveBeenCalledWith({
      pluginId: 'ws-plugin-1',
      workspaceRoot: '/work/demo',
      manifestHash: 'abc123def456',
      trusted: true,
      enabled: true,
      // spec/0005 §4.2 默认拒绝基线：未显式勾选的敏感/高风险权限不随初次信任自动授予。
      grantedPermissions: [],
    });

    expect(renderToStaticMarkup(React.createElement(SettingsNav, navProps))).not.toContain(
      'data-slot="settings-nav-extensions-alert"',
    );

    trustCardHarness.unmount();
    extHarness.unmount();
  });

  it('关于页按运行时裁剪本机运行方式并触发即时切换横幅，设备页聚焦电脑列表与协议裁剪', () => {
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
    const launchModeControl = findElement(
      aboutHarness.getTree(),
      (el) => el.props.ariaLabel === '本机服务运行方式',
    );
    expect(launchModeControl).not.toBeNull();
    (launchModeControl!.props.onChange as (v: 'persistent') => void)('persistent');
    const afterSwitchHtml = renderToStaticMarkup(
      aboutHarness.rerender() as React.ReactElement,
    );
    expect(afterSwitchHtml).toContain('data-slot="settings-launch-mode"');
    expect(afterSwitchHtml).toContain('是否立即切换？');
    expect(afterSwitchHtml).toContain('data-slot="settings-switch-runtime-btn"');
    aboutHarness.unmount();

    const electronDevicesHtml = renderToStaticMarkup(
      React.createElement(DevicesConnectionSection, {}),
    );
    expect(electronDevicesHtml).not.toContain('data-slot="settings-launch-mode"');
    expect(electronDevicesHtml).not.toContain('data-slot="linked-service-update-panel"');
    expect(electronDevicesHtml).toContain('已连接 1 台 · 共 1 台电脑');

    setSimulatedRuntimeOverride('web');
    const webAboutHtml = renderToStaticMarkup(React.createElement(ShortcutsAboutSection, {}));
    expect(webAboutHtml).not.toContain('data-slot="settings-launch-mode"');

    const webHarness = mountHookHarness(hookBridge, DevicesConnectionSection, {
      focusRowId: 'settings-row-add-device',
    });
    const webHtml = renderToStaticMarkup(webHarness.rerender() as React.ReactElement);
    expect(webHtml).not.toContain('data-slot="settings-launch-mode"');
    expect(webHtml).toContain('data-slot="remote-tab-connect_https"');
    expect(webHtml).not.toContain('data-slot="remote-tab-ssh_tunnel"');
    webHarness.unmount();
  });

  it('旧版 Daemon UNIMPLEMENTED 与部分异步子面板异常仅局部降级，切节点代次守卫丢弃迟到回包', async () => {
    const nodeADeferred = createDeferred<GetConfigSummaryResponse__Output>();
    const nodeBDeferred = createDeferred<GetConfigSummaryResponse__Output>();
    let summaryCallCount = 0;

    setVerdorClientForTests({
      listPlugins: vi.fn(async () => ({ plugins: [], pluginsEnabled: true })),
      listMcpServers: vi.fn(async () => {
        throw Object.assign(new Error('UNIMPLEMENTED'), { grpcCode: 12 });
      }),
      listSkills: vi.fn(async () => {
        throw new Error('skills timeout');
      }),
      getConfigSummary: vi.fn(() => {
        summaryCallCount += 1;
        return summaryCallCount === 1 ? nodeADeferred.promise : nodeBDeferred.promise;
      }),
    } as unknown as VerdorClient);

    useConnectionStore.setState({ activeNodeId: 'node-a' });
    const harness = mountHookHarness(hookBridge, ExtensionsSection, {});

    useConnectionStore.setState({ activeNodeId: 'node-b' });
    harness.rerender();

    nodeBDeferred.resolve(makeConfigSummary('/srv/node-b/AGENTS.md'));
    await new Promise((r) => setTimeout(r, 0));

    nodeADeferred.resolve(makeConfigSummary('/srv/node-a/STALE.md'));
    await new Promise((r) => setTimeout(r, 0));

    useUiStore.getState().setSettingsExtensionsTab('mcp');
    const mcpHtml = renderToStaticMarkup(harness.rerender() as React.ReactElement);
    expect(mcpHtml).toContain('data-slot="settings-mcp-unsupported"');

    useUiStore.getState().setSettingsExtensionsTab('skills');
    const skillsHtml = renderToStaticMarkup(harness.rerender() as React.ReactElement);
    expect(skillsHtml).toContain('暂时无法读取托管技能列表');

    useUiStore.getState().setSettingsExtensionsTab('instructions');
    const instructionsHtml = renderToStaticMarkup(harness.rerender() as React.ReactElement);
    expect(instructionsHtml).toContain('/srv/node-b/AGENTS.md');
    expect(instructionsHtml).not.toContain('/srv/node-a/STALE.md');

    harness.unmount();
  });

  it('启停已信任插件保留既有授权子集，且普通 404 / unavailable 不误判为旧版服务', async () => {
    const partialTrustedPlugin = makePlugin({
      pluginId: 'partial-plugin-1',
      displayName: '部分授权插件',
      source: 'global',
      trusted: true,
      enabled: true,
      state: 'ready',
      permissions: ['workspace:read', 'shell:exec'],
      grantedPermissions: ['workspace:read'],
    });
    const setPluginTrust = vi.fn(async (req) => ({
      ...partialTrustedPlugin,
      enabled: req.enabled,
      grantedPermissions: [...(req.grantedPermissions ?? [])],
    }));

    setVerdorClientForTests({
      listPlugins: vi.fn(async () => ({ plugins: [partialTrustedPlugin], pluginsEnabled: true })),
      setPluginTrust,
      listSkills: vi.fn(async () => {
        throw new Error('HTTP 404: service unavailable');
      }),
      getConfigSummary: vi.fn(async () => makeConfigSummary('')),
    } as unknown as VerdorClient);

    usePluginStore.setState({ plugins: [partialTrustedPlugin], pluginsEnabled: true });
    const harness = mountHookHarness(hookBridge, ExtensionsSection, {});
    await new Promise((r) => setTimeout(r, 0));

    useUiStore.getState().setSettingsExtensionsTab('skills');
    const skillsHtml = renderToStaticMarkup(harness.rerender() as React.ReactElement);
    expect(skillsHtml).not.toContain('data-slot="settings-skills-unsupported"');
    expect(skillsHtml).toContain('暂时无法读取托管技能列表');

    useUiStore.getState().setSettingsExtensionsTab('plugins');
    harness.rerender();
    const switchEl = findElement(
      harness.getTree(),
      (el) => el.props.dataSlot === `settings-plugin-switch-${partialTrustedPlugin.pluginId}`,
    );
    expect(switchEl).not.toBeNull();
    await (switchEl!.props.onCheckedChange as (next: boolean) => Promise<void>)(false);
    expect(setPluginTrust).toHaveBeenCalledWith(
      expect.objectContaining({
        pluginId: partialTrustedPlugin.pluginId,
        trusted: true,
        enabled: false,
        grantedPermissions: ['workspace:read'],
      }),
    );

    harness.unmount();
  });
});

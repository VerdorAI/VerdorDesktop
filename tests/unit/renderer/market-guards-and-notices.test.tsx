/**
 * plan/0090 Stage 3C：M5 通知净化、M6 插件宿主停用态双分栏守卫、只读外部发现项控制与自动发现市场源停用测试。
 */

import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

import type { VerdorClient } from '@shared/contracts/desktop-api';
import type { PluginInfoDto } from '@shared/types/index';
import { setVerdorClientForTests } from '@/platform/runtime';
import { dispatchPluginNoticeFrame } from '@/stores/plugin/helpers';
import { usePluginStore } from '@/stores/plugin.store';
import { useMarketStore } from '@/stores/market.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { SettingsSwitch } from '@/features/settings/components/SettingRow';
import { MarketInstalledView } from '@/features/market/MarketInstalledView';
import { MarketSourcesView } from '@/features/market/MarketSourcesView';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

function collectElements(
  node: React.ReactNode,
  predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
  acc: Array<React.ReactElement<Record<string, unknown>>> = [],
): Array<React.ReactElement<Record<string, unknown>>> {
  if (!node || typeof node !== 'object') return acc;
  if (Array.isArray(node)) {
    for (const child of node) collectElements(child, predicate, acc);
    return acc;
  }
  const el = node as React.ReactElement<Record<string, unknown>>;
  if (predicate(el)) acc.push(el);
  collectElements(el.props?.children as React.ReactNode, predicate, acc);
  return acc;
}

function makePlugin(overrides: Partial<PluginInfoDto> = {}): PluginInfoDto {
  return {
    pluginId: 'demo-plugin',
    displayName: 'Demo Plugin',
    version: '1.0.0',
    description: 'Demo description',
    source: 'global',
    workspaceRoot: '',
    runtimeKind: 'assets',
    state: 'ready',
    trusted: true,
    enabled: true,
    manifestHash: 'hash-1',
    lastError: '',
    abilitiesProvides: [],
    abilitiesUses: [],
    permissions: [],
    grantedPermissions: [],
    grantRevision: 1,
    pendingSensitivePermissions: [],
    requiresPermissionReview: false,
    slashCommands: [],
    supportsMention: false,
    supportsCommitMessage: false,
    tools: [],
    links: [],
    ...overrides,
  };
}

describe('plan/0090 Stage 3C: M5 通知净化、M6 停用态双分栏守卫与只读外部项控制', () => {
  beforeEach(() => {
    hookBridge.current = null;
    useUiStore.setState({ toasts: [] });
    useConnectionStore.setState({ activeNodeId: 'node-1', focusedNodeId: 'node-1' });
    usePluginStore.setState({
      plugins: [],
      pluginsEnabled: true,
      unimplemented: false,
      loading: false,
      byNode: {},
    });
    useMarketStore.setState({
      targetNodeId: 'node-1',
      mcpServers: [],
      mcpLoading: false,
      mcpError: null,
      mcpUnsupported: false,
      skills: [],
      skillsLoading: false,
      skillsError: null,
      sources: [],
      sourcesLoading: false,
      sourcesError: null,
      sourcesUnimplemented: false,
      updates: [],
    });
  });

  afterEach(() => {
    hookBridge.current = null;
    setVerdorClientForTests(null);
    vi.restoreAllMocks();
  });

  it('M5: 正常生命周期 PluginStateChangedNotice 绝不弹英文裸警告，真告警按结构化错误码翻译', () => {
    const refreshSpy = vi.fn().mockResolvedValue(undefined);
    const noop = vi.fn();

    for (const reason of ['market_installed', 'uninstalled', 'auth_account_updated', 'trust_updated']) {
      dispatchPluginNoticeFrame(
        {
          payload: 'pluginStateChanged',
          pluginStateChanged: {
            pluginId: 'verdor-github',
            workspaceRoot: '',
            state: 'PLUGIN_LIFECYCLE_STATE_READY',
            trusted: true,
            enabled: true,
            reason,
            manifestHash: 'h1',
            grantRevision: '1',
            severity: 'info',
            errorReason: '',
            errorMetadata: {},
          },
        } as never,
        {
          skipStateChangedRefresh: true,
          refreshPlugins: refreshSpy,
          loadBoardStatus: vi.fn().mockResolvedValue([]),
          updateState: noop,
        },
      );
    }
    expect(useUiStore.getState().toasts).toHaveLength(0);

    // 真实 warning + 结构化错误码应弹窗且绝不暴露裸英文 reason。
    dispatchPluginNoticeFrame(
      {
        payload: 'pluginStateChanged',
        pluginStateChanged: {
          pluginId: 'verdor-github',
          workspaceRoot: '',
          state: 'PLUGIN_LIFECYCLE_STATE_UNTRUSTED',
          trusted: false,
          enabled: false,
          reason: 'raw_internal_english_code',
          manifestHash: 'h2',
          grantRevision: '2',
          severity: 'warning',
          errorReason: 'PLUGIN_MANIFEST_HASH_MISMATCH',
          errorMetadata: {},
        },
      } as never,
      {
        skipStateChangedRefresh: true,
        refreshPlugins: refreshSpy,
        loadBoardStatus: vi.fn().mockResolvedValue([]),
        updateState: noop,
      },
    );
    const toasts = useUiStore.getState().toasts;
    expect(toasts).toHaveLength(1);
    expect(toasts[0]?.message).not.toContain('raw_internal_english_code');
  });

  it('M6: pluginsEnabled=false 时顶置停用横幅并同时锁定 verdorPlugins 与 agentPlugins 开关，无假成功弹回', async () => {
    const setPluginTrust = vi.fn().mockResolvedValue(undefined);
    const mockClient = {
      forNode: () => mockClient,
      setPluginTrust,
      listPlugins: vi.fn().mockResolvedValue({ plugins: [], pluginsEnabled: false }),
    } as unknown as VerdorClient;
    setVerdorClientForTests(mockClient);

    const verdorPlug = makePlugin({
      pluginId: 'verdor-github',
      displayName: 'GitHub Workbench',
      source: 'builtin',
      runtimeKind: 'builtin',
      enabled: false,
    });
    const agentPlug = makePlugin({
      pluginId: 'claude-superpowers',
      displayName: 'Superpowers',
      originEcosystem: 'claude_code',
      enabled: false,
      origin: {
        ecosystem: 'claude_code',
        sourceKind: 'claude_cache',
        externalKey: 'superpowers',
        marketplaceName: 'claude-plugins-official',
        sourceLocation: '',
        installedVersion: '1.0.0',
        sourceRevision: '',
        importedUnixMs: 0,
      },
    });
    usePluginStore.setState({
      plugins: [verdorPlug, agentPlug],
      pluginsEnabled: false,
    });

    const harness = mountHookHarness(hookBridge, MarketInstalledView, {
      activeTab: 'all',
      onChangeTab: vi.fn(),
      selection: null,
      onSelect: vi.fn(),
      workspaceRoot: '',
      onOpenAddWizard: vi.fn(),
    });
    const tree = harness.getTree();

    const banner = findElement(tree, (el) => el.props?.['data-slot'] === 'market-plugins-disabled-banner');
    expect(banner).not.toBeNull();

    const switches = collectElements(tree, (el) => el.type === SettingsSwitch);
    expect(switches.length).toBeGreaterThanOrEqual(2);
    for (const sw of switches) {
      expect(sw.props.disabled).toBe(true);
      await (sw.props.onCheckedChange as (checked: boolean) => Promise<void> | void)(true);
    }
    expect(setPluginTrust).not.toHaveBeenCalled();
    expect(useUiStore.getState().toasts).toHaveLength(0);
    harness.unmount();
  });

  it('只读外部发现项支持带 expectedSourceSha256 审批确认，自动发现市场源停用走 setExternalCapabilityDecision', async () => {
    const setExternalCapabilityDecision = vi.fn().mockResolvedValue({
      originKey: 'plugin:claude_code:playwright-runner',
      approvalState: 'active',
      approved: true,
      enabled: true,
      decisionRev: 1,
    });
    const upsertMarketSource = vi.fn();
    const mockClient = {
      forNode: () => mockClient,
      setExternalCapabilityDecision,
      upsertMarketSource,
      listPlugins: vi.fn().mockResolvedValue({ plugins: [], pluginsEnabled: true }),
      listMcpServers: vi.fn().mockResolvedValue([]),
      listSkills: vi.fn().mockResolvedValue([]),
      listMarketSources: vi.fn().mockResolvedValue({ sources: [] }),
      getConfigSummary: vi.fn().mockResolvedValue({}),
      searchMarket: vi.fn().mockResolvedValue({ items: [], nextCursor: '', totalEstimate: 0, warnings: [] }),
    } as unknown as VerdorClient;
    setVerdorClientForTests(mockClient);

    const extPlugin = makePlugin({
      pluginId: 'ext-claude-playwright',
      displayName: 'Playwright Runner',
      originEcosystem: 'claude_code',
      readonlyExternal: true,
      originKey: 'plugin:claude_code:playwright-runner',
      discoveryApprovalState: 'needs_approval',
      sourceSha256: 'sha256-expected-123',
      enabled: false,
      hasNativeHooks: true,
      shadowedEcosystems: ['codex'],
    });
    usePluginStore.setState({ plugins: [extPlugin], pluginsEnabled: true });

    const installedHarness = mountHookHarness(hookBridge, MarketInstalledView, {
      activeTab: 'all',
      onChangeTab: vi.fn(),
      selection: null,
      onSelect: vi.fn(),
      workspaceRoot: '',
      onOpenAddWizard: vi.fn(),
    });
    const tree = installedHarness.getTree();
    expect(findElement(tree, (el) => el.props?.['data-slot'] === 'market-hooks-skipped-hint')).not.toBeNull();
    expect(findElement(tree, (el) => el.props?.['data-slot'] === 'market-shadowed-notice')).not.toBeNull();

    const confirmBtn = findElement(
      tree,
      (el) => el.props?.['data-slot'] === 'market-external-review-confirm-btn',
    );
    expect(confirmBtn).not.toBeNull();
    await (confirmBtn!.props.onClick as () => Promise<void> | void)();
    await Promise.resolve();
    expect(setExternalCapabilityDecision).toHaveBeenCalledWith(
      expect.objectContaining({
        originKey: 'plugin:claude_code:playwright-runner',
        capabilityKind: 'plugin',
        originEcosystem: 'claude_code',
        expectedSourceSha256: 'sha256-expected-123',
        approved: true,
        enabled: true,
      }),
    );
    installedHarness.unmount();

    setExternalCapabilityDecision.mockClear();
    useMarketStore.setState({
      sources: [
        {
          id: 'claude-local-official',
          name: 'claude-plugins-official',
          kind: 'agent_marketplace_local',
          url: '/Users/demo/.claude/plugins/marketplaces/claude-plugins-official',
          enabled: true,
          builtin: false,
          pinnedPubkeys: [],
          authConfigured: false,
          itemCount: 12,
          lastSyncedUnixMs: 0,
          lastError: '',
          scope: 'agent_plugin',
          ecosystem: 'claude_code',
          autoDiscovered: true,
        },
      ],
    });

    const sourcesHarness = mountHookHarness(hookBridge, MarketSourcesView, {
      selection: null,
      onSelect: vi.fn(),
    });
    const srcTree = sourcesHarness.getTree();
    const srcSwitch = findElement(srcTree, (el) => el.type === SettingsSwitch);
    expect(srcSwitch).not.toBeNull();
    await (srcSwitch!.props.onCheckedChange as (checked: boolean) => Promise<void> | void)(false);
    await Promise.resolve();
    expect(upsertMarketSource).not.toHaveBeenCalled();
    expect(setExternalCapabilityDecision).toHaveBeenCalledWith(
      expect.objectContaining({
        originKey: 'market_source:claude-local-official',
        capabilityKind: 'market_source',
        originEcosystem: 'claude_code',
        enabled: false,
      }),
    );
    sourcesHarness.unmount();
  });
});

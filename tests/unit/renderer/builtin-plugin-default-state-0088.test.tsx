/**
 * design/0088：内置插件发布阶段（Beta）、默认状态演进、用户覆写分离、
 * 权限保存 PRESERVE 防误锁与已信任插件升级复核回归测试。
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

import {
  normalizePluginInfo,
  toProtoPluginEnabledOverrideOp,
  type PluginInfoDto,
  type SetPluginTrustInput,
} from '@shared/types/index';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import { setVerdorClientForTests } from '@/platform/runtime';
import { usePluginStore } from '@/stores/plugin.store';
import { useMarketStore } from '@/stores/market.store';
import { useConnectionStore } from '@/stores/connection.store';
import { MarketInstalledView } from '@/features/market/MarketInstalledView';
import { MarketRSide } from '@/features/market/MarketRSide';
import { PluginTrustCard } from '@/features/plugins/PluginTrustCard';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

function makeBuiltinPlugin(overrides: Partial<PluginInfoDto> = {}): PluginInfoDto {
  return {
    pluginId: 'verdor-github',
    displayName: 'GitHub',
    version: '0.2.0',
    description: 'GitHub built-in plugin',
    source: 'builtin',
    workspaceRoot: '',
    runtimeKind: 'builtin',
    state: 'disabled',
    trusted: true,
    enabled: false,
    manifestHash: 'hash-gh-v1',
    lastError: 'built-in plugin is disabled by default; enable it in Market to activate',
    abilitiesProvides: ['ai.tools@v1'],
    abilitiesUses: ['host.http@v1'],
    permissions: ['network:api.github.com', 'git:status', 'workspace:write'],
    grantedPermissions: ['network:api.github.com', 'git:status'],
    grantRevision: 1,
    pendingSensitivePermissions: [],
    requiresPermissionReview: false,
    slashCommands: [],
    supportsMention: false,
    supportsCommitMessage: false,
    tools: [],
    links: [],
    releaseStage: 'beta',
    defaultEnabled: false,
    enabledMode: 'default',
    ...overrides,
  };
}

describe('design/0088 builtin plugin default state & override separation', () => {
  beforeEach(() => {
    hookBridge.current = null;
    useConnectionStore.setState({ devices: [], focusedNodeId: null });
    usePluginStore.setState({ plugins: [], pluginsEnabled: true, byNode: {} });
    useMarketStore.setState({
      targetNodeId: null,
      mcpServers: [],
      skills: [],
      updates: [],
      sources: [],
    });
  });

  afterEach(() => {
    hookBridge.current = null;
    setVerdorClientForTests(null);
    vi.restoreAllMocks();
  });

  it('normalizes builtin metadata and omits unspecified override op for old daemons', () => {
    const builtin = normalizePluginInfo({
      pluginId: 'verdor-github',
      source: 'PLUGIN_SOURCE_KIND_BUILTIN',
      runtimeKind: 'PLUGIN_RUNTIME_KIND_BUILTIN',
      releaseStage: 'beta',
      defaultEnabled: false,
      enabledMode: 'PLUGIN_ENABLED_MODE_DEFAULT',
    });
    expect(builtin.releaseStage).toBe('beta');
    expect(builtin.defaultEnabled).toBe(false);
    expect(builtin.enabledMode).toBe('default');

    // 非内置或旧版 Daemon 缺省返回 undefined，不污染 DTO
    const legacy = normalizePluginInfo({
      pluginId: 'third-party',
      source: 'PLUGIN_SOURCE_KIND_GLOBAL',
      releaseStage: 'beta',
      defaultEnabled: true,
      enabledMode: 'PLUGIN_ENABLED_MODE_DEFAULT',
    });
    expect(legacy.releaseStage).toBeUndefined();
    expect(legacy.defaultEnabled).toBeUndefined();
    expect(legacy.enabledMode).toBeUndefined();

    expect(toProtoPluginEnabledOverrideOp(undefined)).toBeUndefined();
    expect(toProtoPluginEnabledOverrideOp('unspecified')).toBeUndefined();
    expect(toProtoPluginEnabledOverrideOp('set_explicit')).toBe('PLUGIN_ENABLED_OVERRIDE_OP_SET_EXPLICIT');
    expect(toProtoPluginEnabledOverrideOp('preserve')).toBe('PLUGIN_ENABLED_OVERRIDE_OP_PRESERVE');
    expect(toProtoPluginEnabledOverrideOp('follow_default')).toBe('PLUGIN_ENABLED_OVERRIDE_OP_FOLLOW_DEFAULT');
  });

  it('renders Beta and permission-review badges on MarketInstalledView only when applicable', () => {
    const ghBeta = makeBuiltinPlugin({
      requiresPermissionReview: true,
      pendingSensitivePermissions: ['workspace:write'],
    });
    const ghStable = makeBuiltinPlugin({
      pluginId: 'verdor-stable',
      displayName: 'Stable Builtin',
      releaseStage: 'stable',
      enabled: true,
      defaultEnabled: true,
    });
    usePluginStore.setState({ plugins: [ghBeta, ghStable], pluginsEnabled: true });

    const harness = mountHookHarness(hookBridge, MarketInstalledView, {
      activeTab: 'plugins',
      onChangeTab: vi.fn(),
      workspaceRoot: '',
      selection: null,
      onSelect: vi.fn(),
      onOpenAddWizard: vi.fn(),
    });
    const tree = harness.getTree();

    const betaBadge = findElement(tree, (el) => el.props?.['data-slot'] === 'market-plugin-beta-badge');
    const reviewBadge = findElement(
      tree,
      (el) => el.props?.['data-slot'] === 'market-plugin-permission-review-badge',
    );
    expect(betaBadge).not.toBeNull();
    expect(reviewBadge).not.toBeNull();
    harness.unmount();
  });

  it('sends preserve on permission save, follow_default on reset, and mounts PluginTrustCard for upgrade review', async () => {
    const trustCalls: SetPluginTrustInput[] = [];
    const mockClient = {
      forNode: () => mockClient,
      setPluginTrust: vi.fn(async (req: SetPluginTrustInput) => {
        trustCalls.push(req);
        return makeBuiltinPlugin({
          enabled: req.enabled,
          grantedPermissions: [...(req.grantedPermissions ?? [])],
          enabledMode: req.enabledOverrideOp === 'follow_default' ? 'default' : 'explicit',
        });
      }),
      listPlugins: vi.fn(async () => ({ plugins: [], pluginsEnabled: true })),
      listMcpServers: vi.fn(async () => ({ servers: [] })),
      listSkills: vi.fn(async () => ({ skills: [] })),
      getPluginSecretStatus: vi.fn(async () => ({ keys: [] })),
    } as unknown as VerdorClient;
    setVerdorClientForTests(mockClient);

    const ghExplicitOff = makeBuiltinPlugin({
      enabled: false,
      enabledMode: 'explicit',
      requiresPermissionReview: true,
      pendingSensitivePermissions: ['workspace:write'],
    });
    usePluginStore.setState({ plugins: [ghExplicitOff], pluginsEnabled: true });

    const harness = mountHookHarness(hookBridge, MarketRSide, {
      selection: { kind: 'plugin', pluginId: 'verdor-github' },
      workspaceRoot: '',
      wideRead: false,
      isMobile: false,
      onToggleWideRead: vi.fn(),
      onClose: vi.fn(),
      onSelect: vi.fn(),
    });
    const tree = harness.getTree();

    // 1. 详情抽屉渲染 Beta 微标、手动关闭说明与「恢复默认」按钮
    expect(findElement(tree, (el) => el.props?.['data-slot'] === 'market-rside-beta-badge')).not.toBeNull();
    expect(findElement(tree, (el) => el.props?.['data-slot'] === 'market-rside-builtin-state-note')).not.toBeNull();
    const resetBtn = findElement(
      tree,
      (el) => el.props?.['data-slot'] === 'market-rside-reset-default-btn',
    );
    expect(resetBtn).not.toBeNull();

    // 2. 已信任但 requiresPermissionReview=true 的内置插件正确挂载 PluginTrustCard 并注入 onSubmitTrust
    const trustCard = findElement(tree, (el) => el.type === PluginTrustCard);
    expect(trustCard).not.toBeNull();
    expect(typeof trustCard?.props.onSubmitTrust).toBe('function');

    // 3. 点击「恢复默认」发送 enabledOverrideOp='follow_default'
    await (resetBtn?.props.onClick as () => Promise<void>)();
    expect(trustCalls.at(-1)?.enabledOverrideOp).toBe('follow_default');
    harness.unmount();

    // 4. 独立验证 PluginTrustCard 升级复核提交发送 enabledOverrideOp='preserve'
    const cardSubmitted: SetPluginTrustInput[] = [];
    const cardHarness = mountHookHarness(hookBridge, PluginTrustCard, {
      plugin: ghExplicitOff,
      onSubmitTrust: async (req) => {
        cardSubmitted.push(req);
      },
    });
    const cardTree = cardHarness.getTree();
    const approveBtn = findElement(
      cardTree,
      (el) => el.props?.['data-plugin-approve-btn'] === 'verdor-github',
    );
    expect(approveBtn).not.toBeNull();
    await (approveBtn?.props.onClick as () => Promise<void>)();
    expect(cardSubmitted).toHaveLength(1);
    expect(cardSubmitted[0]?.enabledOverrideOp).toBe('preserve');
    expect(cardSubmitted[0]?.enabled).toBe(false);
    cardHarness.unmount();
  });

  it('disables toggle and hides reset button when disabled by settings.json', () => {
    const blocked = makeBuiltinPlugin({
      enabled: false,
      enabledMode: 'explicit',
      lastError: 'disabled by settings.json',
    });
    usePluginStore.setState({ plugins: [blocked], pluginsEnabled: true });

    const harness = mountHookHarness(hookBridge, MarketRSide, {
      selection: { kind: 'plugin', pluginId: 'verdor-github' },
      workspaceRoot: '',
      wideRead: false,
      isMobile: false,
      onToggleWideRead: vi.fn(),
      onClose: vi.fn(),
      onSelect: vi.fn(),
    });
    const tree = harness.getTree();

    const toggleBtn = findElement(
      tree,
      (el) => el.props?.['data-slot'] === 'market-plugin-toggle-enabled',
    );
    expect(toggleBtn?.props.disabled).toBe(true);
    expect(
      findElement(tree, (el) => el.props?.['data-slot'] === 'market-rside-reset-default-btn'),
    ).toBeNull();
    harness.unmount();
  });
});

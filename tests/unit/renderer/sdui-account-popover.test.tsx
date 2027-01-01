// @vitest-environment node
/**
 * 顶栏账号头像弹出卡片（基础档案 + 实时 API 剩余额度）单元测试（严守 `spec/0003` 单文件 <= 400 行、零跳过）：
 * 1. 未展开时零查询切片；点击展开后懒加载 `account:profile` 并完整展示基础信息、统计数字、授权范围与分级进度条；
 * 2. 限流冷却徽标、手动强制刷新（`force: true`）、打开个人主页且不渲染底部 footer/断开连接栏；
 * 3. `SduiNode` 对声明 `accountCardDataKey` 的 `button` 自动路由至弹出卡原语，并收纳同栏重复独立刷新按钮，双语零裸键。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PluginViewNodeDto } from '@shared/types/index';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const a = await vi.importActual<typeof import('react')>('react');
  const w: typeof a = {
    ...a,
    useState: ((...x: Parameters<typeof a.useState>) =>
      hookBridge.current ? hookBridge.current.useState(...x) : a.useState(...x)) as typeof a.useState,
    useMemo: ((...x: Parameters<typeof a.useMemo>) =>
      hookBridge.current ? hookBridge.current.useMemo(...x) : a.useMemo(...x)) as typeof a.useMemo,
    useCallback: ((...x: Parameters<typeof a.useCallback>) =>
      hookBridge.current ? hookBridge.current.useCallback(...x) : a.useCallback(...x)) as typeof a.useCallback,
    useRef: ((...x: Parameters<typeof a.useRef>) =>
      hookBridge.current ? hookBridge.current.useRef(...x) : a.useRef(...x)) as typeof a.useRef,
    useEffect: ((...x: Parameters<typeof a.useEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...x) : a.useEffect(...x)) as typeof a.useEffect,
    useLayoutEffect: ((...x: Parameters<typeof a.useLayoutEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...x) : a.useLayoutEffect(...x)) as typeof a.useLayoutEffect,
    useContext: ((...x: Parameters<typeof a.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...x) : a.useContext(...x)) as typeof a.useContext,
    useSyncExternalStore: ((
      sub: Parameters<typeof a.useSyncExternalStore>[0],
      getSnap: () => unknown,
      getServer?: () => unknown,
    ) =>
      hookBridge.current ? getSnap() : a.useSyncExternalStore(sub, getSnap, getServer)) as typeof a.useSyncExternalStore,
  };
  return { ...w, default: w };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (s: unknown) => unknown) =>
      selector ? selector(store.getState()) : store.getState();
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import { changeRendererLanguage, rendererI18n } from '@/i18n';
import * as sduiContext from '@/features/plugins/sdui/primitives/context';
import { SduiAccountPopoverButton } from '@/features/plugins/sdui/primitives/SduiAccountPopoverButton';
import { SduiNode } from '@/features/plugins/sdui/SduiNode';

function makeAccountButtonNode(): PluginViewNodeDto {
  return {
    id: 'gh-account-btn',
    kind: 'button',
    label: '@xiao_lfeng',
    text: '',
    tone: 'default',
    surface: 'base',
    visibleWhen: '',
    disabledWhen: '',
    stateKey: '',
    actionId: 'toggle_auth_card',
    actionKind: '',
    actionPayloadJson: '',
    propsJson: JSON.stringify({
      avatarResolveDataKey: 'avatars:resolve',
      avatarResolveTarget: 'account:self',
      accountCardDataKey: 'account:profile',
      accountLogin: 'xiao_lfeng',
      accountHost: 'github.com',
      authMethod: 'oauth_device',
      authMethodLabel: 'OAuth 授权',
      disconnectActionId: 'disconnect_auth',
      disconnectLabel: '断开连接',
      profileWebUrl: 'https://github.com/xiao_lfeng',
    }),
    clientOnly: false,
    linkTargetId: '',
    optimisticSheetJson: '',
    dataKey: '',
    children: [],
  };
}

function buildRichAccountSlice(nowSec: number): Record<string, unknown> {
  return {
    connected: true,
    login: 'xiao_lfeng',
    name: '筱锋',
    host: 'github.com',
    authMethod: 'oauth_device',
    authMethodLabel: 'OAuth 授权',
    profileUrl: 'https://github.com/xiao_lfeng',
    bio: 'Building Verdor desktop workbench',
    company: 'VerdorAI',
    location: 'Shanghai',
    email: 'hi@verdor.dev',
    scopes: ['repo', 'read:org', 'workflow'],
    stats: [
      { key: 'repos', label: '仓库', value: 42 },
      { key: 'followers', label: '关注者', value: 120 },
      { key: 'following', label: '关注中', value: 35 },
    ],
    rateLimits: [
      { resource: 'core', label: '核心接口 (REST)', limit: 5000, remaining: 4820, used: 180, resetUnix: nowSec + 1800 },
      { resource: 'graphql', label: 'GraphQL', limit: 5000, remaining: 600, used: 4400, resetUnix: nowSec + 900 },
      { resource: 'search', label: '搜索接口', limit: 30, remaining: 1, used: 29, resetUnix: nowSec + 45 },
    ],
    rateLimitCooldownUntilUnix: nowSec + 120,
  };
}

describe('SduiAccountPopoverButton & SduiNode toolbar account popover', () => {
  beforeEach(async () => {
    await changeRendererLanguage('zh-CN');
  });

  afterEach(() => {
    hookBridge.current = null;
    vi.restoreAllMocks();
  });

  it('routes toolbar button with accountCardDataKey through SduiAccountPopoverButton without breaking node anchors', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        I18nextProvider,
        { i18n: rendererI18n },
        React.createElement(SduiNode, {
          node: makeAccountButtonNode(),
          state: {},
          onStateChange: () => {},
          onAction: () => true,
        }),
      ),
    );
    expect(html).toContain('data-sdui-node="gh-account-btn"');
    expect(html).toContain('data-sdui-account-popover-trigger="true"');
    expect(html).toContain('@xiao_lfeng');
    expect(html).not.toContain('sdui.accountPopover.');
  });

  it('lazy-loads account:profile only when opened, displays profile details and tiered quota levels, omits footer/disconnect, and supports refresh/profile actions', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const slicePayload = buildRichAccountSlice(nowSec);
    const reloadSpy = vi.fn();
    const sliceCalls: Array<{ key?: string; params?: unknown }> = [];
    vi.spyOn(sduiContext, 'useSduiDataSlice').mockImplementation((key, params) => {
      sliceCalls.push({ key, params });
      return {
        data: key ? slicePayload : null,
        loading: false,
        reload: reloadSpy,
      };
    });

    const onAction = vi.fn(async () => true);
    const harness = mountHookHarness(hookBridge, SduiAccountPopoverButton, {
      nodeId: 'gh-account-btn',
      displayLabel: '@xiao_lfeng',
      buttonClassName: 'h-7 px-2',
      accountCardDataKey: 'account:profile',
      accountLogin: 'xiao_lfeng',
      accountHost: 'github.com',
      authMethod: 'oauth_device',
      authMethodLabel: 'OAuth 授权',
      profileWebUrl: 'https://github.com/xiao_lfeng',
      onAction,
    });

    // 关闭态不请求切片
    expect(sliceCalls[0]?.key).toBeUndefined();

    // 打开浮层后触发 account:profile 拉取
    let tree = harness.getTree();
    const popoverRoot = findElement(tree, (el) => typeof el.props.onOpenChange === 'function');
    expect(popoverRoot).toBeTruthy();
    (popoverRoot!.props.onOpenChange as (next: boolean) => void)(true);
    tree = harness.rerender();

    expect(sliceCalls[sliceCalls.length - 1]?.key).toBe('account:profile');
    expect(sliceCalls[sliceCalls.length - 1]?.params).toBeUndefined();

    // 校验基础资料、限流徽标与三档配额健康色（ok / warn / critical）
    const nameEl = findElement(tree, (el) => el.props['data-slot'] === 'sdui-account-display-name');
    expect(nameEl?.props.children).toBe('筱锋');
    expect(findElement(tree, (el) => el.props['data-slot'] === 'sdui-account-bio')).toBeTruthy();
    expect(findElement(tree, (el) => el.props['data-slot'] === 'sdui-account-stats')).toBeTruthy();
    expect(findElement(tree, (el) => el.props['data-slot'] === 'sdui-account-scopes')).toBeTruthy();
    expect(findElement(tree, (el) => el.props['data-slot'] === 'sdui-account-cooldown-badge')).toBeTruthy();

    const coreRow = findElement(tree, (el) => el.props['data-quota-resource'] === 'core');
    const gqlRow = findElement(tree, (el) => el.props['data-quota-resource'] === 'graphql');
    const searchRow = findElement(tree, (el) => el.props['data-quota-resource'] === 'search');
    expect(coreRow?.props['data-quota-level']).toBe('ok');
    expect(gqlRow?.props['data-quota-level']).toBe('warn');
    expect(searchRow?.props['data-quota-level']).toBe('critical');

    // 点击手动刷新携带 force: true 并调用 reload
    const refreshBtn = findElement(tree, (el) => el.props['data-sdui-account-refresh'] === 'true');
    (refreshBtn!.props.onClick as () => void)();
    tree = harness.rerender();
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(sliceCalls[sliceCalls.length - 1]?.params).toMatchObject({ force: true });

    // 点击打开个人主页；且卡片底部不渲染 footer 与断开连接按钮
    const openProfileBtn = findElement(tree, (el) => el.props['data-sdui-account-open-profile'] === 'true');
    (openProfileBtn!.props.onClick as () => void)();
    const disconnectBtn = findElement(tree, (el) => el.props['data-sdui-account-disconnect'] === 'true');
    expect(disconnectBtn).toBeNull();

    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenCalledWith({
      actionId: 'open_account_profile',
      actionKind: 'open_link',
      payloadJson: JSON.stringify({ url: 'https://github.com/xiao_lfeng' }),
    });

    // 切换英文语言后同样零裸键
    await changeRendererLanguage('en-US');
    tree = harness.rerender();
    expect(JSON.stringify(tree)).not.toContain('sdui.accountPopover.');
    harness.unmount();
  });

  it('invokes linked refreshActionId from avatar popover and never renders empty/connected placeholder', () => {
    const reloadSpy = vi.fn();
    vi.spyOn(sduiContext, 'useSduiDataSlice').mockImplementation(() => ({
      data: null,
      loading: false,
      reload: reloadSpy,
    }));
    const onAction = vi.fn(async () => true);
    const harness = mountHookHarness(hookBridge, SduiAccountPopoverButton, {
      nodeId: 'gh-account-btn',
      displayLabel: '',
      buttonClassName: 'h-7 px-2',
      accountCardDataKey: 'account:profile',
      accountHost: 'github.com',
      refreshActionId: 'refresh',
      refreshLabel: '刷新',
      onAction,
    });

    let tree = harness.getTree();
    const popoverRoot = findElement(tree, (el) => typeof el.props.onOpenChange === 'function');
    (popoverRoot!.props.onOpenChange as (next: boolean) => void)(true);
    tree = harness.rerender();

    const refreshBtn = findElement(tree, (el) => el.props['data-sdui-account-refresh'] === 'true');
    expect(refreshBtn).toBeTruthy();
    (refreshBtn!.props.onClick as () => void)();

    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenCalledWith({
      actionId: 'refresh',
      actionKind: 'call_plugin_action',
      payloadJson: '{}',
    });
    harness.unmount();
  });

  it('absorbs redundant standalone refresh icon button in toolbar when sibling account popover is present', () => {
    const toolbarNode: PluginViewNodeDto = {
      id: 'gh-toolbar',
      kind: 'toolbar',
      label: '',
      text: '',
      tone: 'default',
      surface: 'base',
      visibleWhen: '',
      disabledWhen: '',
      stateKey: '',
      actionId: '',
      actionKind: '',
      actionPayloadJson: '',
      propsJson: '',
      clientOnly: false,
      linkTargetId: '',
      optimisticSheetJson: '',
      dataKey: '',
      children: [
        makeAccountButtonNode(),
        {
          id: 'gh-refresh-btn',
          kind: 'button',
          label: '刷新',
          text: '',
          tone: 'default',
          surface: 'base',
          visibleWhen: '',
          disabledWhen: '',
          stateKey: '',
          actionId: 'refresh',
          actionKind: '',
          actionPayloadJson: '',
          propsJson: JSON.stringify({ icon: 'refresh-cw', iconOnly: true }),
          clientOnly: false,
          linkTargetId: '',
          optimisticSheetJson: '',
          dataKey: '',
          children: [],
        },
      ],
    };
    const html = renderToStaticMarkup(
      React.createElement(
        I18nextProvider,
        { i18n: rendererI18n },
        React.createElement(SduiNode, {
          node: toolbarNode,
          state: {},
          onStateChange: () => {},
          onAction: () => true,
        }),
      ),
    );
    expect(html).toContain('data-sdui-node="gh-account-btn"');
    expect(html).not.toContain('data-sdui-node="gh-refresh-btn"');
  });
});

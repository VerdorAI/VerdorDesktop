// @vitest-environment node
/**
 * `BUG 0193` 市场凭据区交互回归测试（P1-6 / P1-7 / P2-6，纯 Node 轻量 React Hooks 驱动，零 jsdom/happy-dom）：
 * - 验证 `PluginSecretsSection` 嵌入声明式 `device_auth_card`（OAuth + 本机 `gh`）与认证来源徽标；
 * - 验证多设备场景下订阅远端 `targetNodeId` 分桶的 `refreshNonceByPlugin` 自动刷新；
 * - 验证后台刷新触发时原位更新状态且不清空用户尚未保存的 PAT 草稿。
 */

import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PluginInfoDto } from '@shared/types/index';

const hookHarness = vi.hoisted(() => {
  let active = false;
  let states: unknown[] = [];
  let refs: Array<{ current: unknown }> = [];
  let memos: Array<{ deps?: unknown[]; value: unknown }> = [];
  let effects: Array<{ deps?: unknown[]; cleanup?: () => void }> = [];
  let pendingEffects: Array<() => void> = [];
  let stateIdx = 0;
  let refIdx = 0;
  let memoIdx = 0;
  let effectIdx = 0;
  let onStateChange: (() => void) | null = null;

  const depsChanged = (prev?: unknown[], next?: unknown[]) => {
    if (!prev || !next || prev.length !== next.length) return true;
    for (let i = 0; i < prev.length; i += 1) {
      if (!Object.is(prev[i], next[i])) return true;
    }
    return false;
  };

  return {
    isActive: () => active,
    beginMount(rerender: () => void) {
      active = true;
      states = [];
      refs = [];
      memos = [];
      effects = [];
      pendingEffects = [];
      onStateChange = rerender;
    },
    beginRender() {
      stateIdx = 0;
      refIdx = 0;
      memoIdx = 0;
      effectIdx = 0;
      pendingEffects = [];
    },
    flushEffects() {
      const queue = pendingEffects.splice(0);
      for (const fn of queue) fn();
    },
    unmount() {
      for (const entry of effects) entry.cleanup?.();
      active = false;
      states = [];
      refs = [];
      memos = [];
      effects = [];
      pendingEffects = [];
      onStateChange = null;
    },
    useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
      const idx = stateIdx++;
      if (!(idx in states)) {
        states[idx] = typeof initial === 'function' ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const prevVal = states[idx] as T;
        const resolved = typeof next === 'function' ? (next as (p: T) => T)(prevVal) : next;
        if (!Object.is(prevVal, resolved)) {
          states[idx] = resolved;
          onStateChange?.();
        }
      };
      return [states[idx] as T, setState];
    },
    useRef<T>(initial: T) {
      const idx = refIdx++;
      if (!refs[idx]) refs[idx] = { current: initial };
      return refs[idx] as { current: T };
    },
    useMemo<T>(factory: () => T, deps?: unknown[]): T {
      const idx = memoIdx++;
      const entry = memos[idx];
      if (!entry || depsChanged(entry.deps, deps)) {
        const value = factory();
        memos[idx] = { deps, value };
        return value;
      }
      return entry.value as T;
    },
    useCallback<T extends (...args: never[]) => unknown>(fn: T, deps?: unknown[]): T {
      return this.useMemo(() => fn, deps);
    },
    useEffect(effect: () => void | (() => void), deps?: unknown[]) {
      const idx = effectIdx++;
      const prev = effects[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        pendingEffects.push(() => {
          prev?.cleanup?.();
          effects[idx] = { deps };
          const cleanup = effect();
          effects[idx] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined };
        });
      }
    },
  };
});

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const useState = <T,>(initial: T | (() => T)) =>
    hookHarness.isActive() ? hookHarness.useState(initial) : actual.useState(initial);
  const useRef = <T,>(initial: T) =>
    hookHarness.isActive() ? hookHarness.useRef(initial) : actual.useRef(initial);
  const useMemo = <T,>(factory: () => T, deps: React.DependencyList) =>
    hookHarness.isActive() ? hookHarness.useMemo(factory, deps as unknown[]) : actual.useMemo(factory, deps);
  const useCallback = <T extends (...args: never[]) => unknown>(fn: T, deps: React.DependencyList) =>
    hookHarness.isActive() ? hookHarness.useCallback(fn, deps as unknown[]) : actual.useCallback(fn, deps);
  const useEffect = (effect: React.EffectCallback, deps?: React.DependencyList) =>
    hookHarness.isActive() ? hookHarness.useEffect(effect, deps as unknown[]) : actual.useEffect(effect, deps);
  const patched = { ...actual, useState, useRef, useMemo, useCallback, useEffect };
  return { ...patched, default: patched };
});

vi.mock('@/i18n/useAppTranslation', () => ({
  useAppTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@/stores/ui.store', () => ({
  useUiStore: (sel: (s: { pushToast: () => void }) => unknown) => sel({ pushToast: vi.fn() }),
}));

const storeState = vi.hoisted(() => ({
  market: {
    targetNodeId: 'node-B' as string | null,
    getTargetPluginSecretStatus: vi.fn(),
    setTargetPluginSecrets: vi.fn(),
    getTargetPluginView: vi.fn(),
    invokeTargetPluginAction: vi.fn(),
  },
  plugin: {
    activeNodeId: 'node-A',
    refreshNonceByPlugin: { 'verdor-github': 0 } as Record<string, number>,
    byNode: {
      'node-B': { refreshNonceByPlugin: { 'verdor-github': 1 } as Record<string, number> },
    } as Record<string, { refreshNonceByPlugin: Record<string, number> }>,
  },
}));

vi.mock('@/stores/market.store', () => ({
  useMarketStore: (sel: (s: typeof storeState.market) => unknown) => sel(storeState.market),
}));

vi.mock('@/stores/plugin.store', () => ({
  usePluginStore: (sel: (s: typeof storeState.plugin) => unknown) => sel(storeState.plugin),
}));

import { PluginSecretsSection } from '@/features/market/PluginSecretsSection';
import { SduiDeviceAuthCardNode } from '@/features/plugins/sdui/primitives/SduiDeviceAuthCardNode';

afterEach(() => {
  hookHarness.unmount();
  vi.clearAllMocks();
});

function walkElements(node: React.ReactNode, visit: (el: React.ReactElement<Record<string, unknown>>) => void): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const child of node) walkElements(child, visit);
    return;
  }
  if (React.isValidElement(node)) {
    const el = node as React.ReactElement<Record<string, unknown>>;
    visit(el);
    walkElements(el.props.children as React.ReactNode, visit);
  }
}

function makeGitHubPlugin(): PluginInfoDto {
  return {
    pluginId: 'verdor-github',
    displayName: 'GitHub',
    version: '0.2.0',
    enabled: true,
    trusted: true,
    builtin: true,
    workspaceRoot: '',
    permissions: ['secret:github_token', 'auth:account'],
    grantedPermissions: ['secret:github_token', 'auth:account'],
    abilitiesProvides: ['ui.sdui@v1'],
    abilitiesUses: ['host.auth@v1', 'host.secret@v1'],
  } as unknown as PluginInfoDto;
}

function makeAuthViewDoc(connected: boolean) {
  return {
    document: {
      viewId: 'main',
      dataRev: connected ? 2 : 1,
      layoutHash: connected ? 'h2' : 'h1',
      chromeMode: 'edge',
      staleAfterMs: 30000,
      stateJson: '{}',
      root: {
        id: 'gh-root',
        kind: 'stack',
        children: [
          {
            id: 'gh-device-auth-card',
            kind: 'device_auth_card',
            label: '连接 GitHub 账号',
            propsJson: JSON.stringify({
              provider: 'github',
              host: 'github.com',
              status: connected ? 'connected' : 'idle',
              connected,
              accountLogin: connected ? 'xiaolfeng' : '',
              authMethod: connected ? 'oauth_device' : '',
              authMethodLabel: connected ? '浏览器 OAuth' : '',
              localCliAvailable: !connected,
              localCliLogin: 'xiaolfeng',
              localCliActionId: 'use_gh_cli_auth',
            }),
            children: [],
          },
        ],
      },
    },
  };
}

describe('BUG 0193 PluginSecretsSection remote node refresh & draft preservation', () => {
  it('reads targetNodeId bucket refreshNonce and keeps unsaved PAT draft on silent refresh', async () => {
    let remoteConnected = false;
    storeState.market.getTargetPluginSecretStatus.mockImplementation(async () => ({
      keys: [
        {
          key: 'github_token',
          configured: remoteConnected,
          updatedUnixMs: 1000,
          authMethod: remoteConnected ? 'oauth_device' : 'gh_cli_available',
          accountLogin: 'xiaolfeng',
          accountHost: 'github.com',
        },
      ],
      unimplemented: false,
    }));
    storeState.market.getTargetPluginView.mockImplementation(async () => makeAuthViewDoc(remoteConnected));

    const plugin = makeGitHubPlugin();
    let tree: React.ReactNode = null;
    const renderNow = () => {
      hookHarness.beginRender();
      tree = PluginSecretsSection({ plugin, workspaceRoot: '/ws/demo' }) as React.ReactNode;
      hookHarness.flushEffects();
    };
    hookHarness.beginMount(renderNow);
    renderNow();
    await Promise.resolve();
    await Promise.resolve();

    let authCardProps: Record<string, unknown> | null = null;
    let secretInput: React.ReactElement<Record<string, unknown>> | null = null;
    walkElements(tree, (el) => {
      if (el.type === SduiDeviceAuthCardNode) authCardProps = el.props.props as Record<string, unknown>;
      if (el.type === 'input' && el.props.type === 'password') secretInput = el;
    });
    expect(authCardProps?.['connected']).toBe(false);
    expect(authCardProps?.['localCliAvailable']).toBe(true);
    expect(secretInput).not.toBeNull();

    // 用户输入未保存草稿
    const onChange = secretInput!.props.onChange as (e: { target: { value: string } }) => void;
    onChange({ target: { value: 'ghp_unsaved_draft_123' } });

    // 模拟远端 node-B 后台完成 OAuth 并递增 node-B 分桶 refreshNonce（顶层 node-A 保持 0）
    remoteConnected = true;
    storeState.plugin.byNode['node-B'] = { refreshNonceByPlugin: { 'verdor-github': 2 } };
    renderNow();
    await Promise.resolve();
    await Promise.resolve();

    let authCardAfter: Record<string, unknown> | null = null;
    let inputValueAfter = '';
    walkElements(tree, (el) => {
      if (el.type === SduiDeviceAuthCardNode) authCardAfter = el.props.props as Record<string, unknown>;
      if (el.type === 'input' && el.props.type === 'password') inputValueAfter = String(el.props.value ?? '');
    });

    expect(storeState.market.getTargetPluginSecretStatus).toHaveBeenCalledTimes(2);
    expect(storeState.market.getTargetPluginView).toHaveBeenCalledTimes(2);
    expect(authCardAfter?.['connected']).toBe(true);
    expect(authCardAfter?.['accountLogin']).toBe('xiaolfeng');
    expect(inputValueAfter).toBe('ghp_unsaved_draft_123');
  });
});

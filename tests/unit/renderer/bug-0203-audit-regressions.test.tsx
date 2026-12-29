// @vitest-environment node
/**
 * BUG 0203 审计闭环判别性回归测试（严守 spec/0003 单文件 <= 400 行）：
 * - P0-1：`invokePluginAction('refresh')` 前台会话一致性守卫（切会话丢弃旧会话缓存写入与 nonce）与并发 refresh 合并；
 * - P0-2：`loadBoardStatus` 同会话去重（免疫 workspaceRoot 空/非空分叉）、`staleAfterMs` 窗口零请求与 `force` 覆写旧在途；
 * - P0-4/P0-7：冷启动初始载荷 `_pollMeta.stopped` 经缓存订阅立刻取消定时器、`401` 立刻停轮询保正文、限流 `>300s` 精确退避；
 * - P1-8/P1-10/P1-11/P1-13：`reduced` 动效静默、`listSubscribedByPlugin` 隔离未挂载切片、`invalidateKey` 驱逐离屏单文件 Diff、`partial: true` 不误锁 5 分钟负缓存与 `account:self` 清理。
 */

import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import type { PluginViewDocumentDto, PluginViewNodeDto } from '@shared/types/index';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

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

import { SduiNode } from '@/features/plugins/sdui/SduiNode';
import {
  SduiHostContext,
  type SduiHostContextValue,
} from '@/features/plugins/sdui/primitives/context';
import {
  registerSlicePollingConsumer,
  resetPollingSchedulerForTests,
} from '@/features/plugins/sdui/primitives/pollingScheduler';
import {
  SduiUserAvatar,
  clearSduiAvatarCaches,
  resetSduiAvatarResolverForTests,
} from '@/features/plugins/sdui/primitives/SduiUserAvatar';
import {
  buildPluginDataSliceCacheKey,
  buildPluginViewCacheKey,
  sharedPluginDataSliceCache,
  sharedPluginViewCache,
} from '@/features/plugins/sdui/viewCache';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform';
import { registerActiveSessionIdGetter } from '@/stores/activeSessionBridge';
import { useConnectionStore } from '@/stores/connection.store';
import {
  getPluginScopeDirtyAt,
  markPluginScopeDirty,
  usePluginStore,
} from '@/stores/plugin.store';
import { useUiStore } from '@/stores/ui.store';

const SAFE_TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

const HOST_CTX: SduiHostContextValue = {
  pluginId: 'verdor-github',
  workspaceRoot: '/repo',
  sessionId: 'sess-a',
  viewId: 'pr-a/b#1',
  slot: 'sheet',
  paneIdx: 0,
  edgeChrome: true,
  isSlotVisible: true,
  isRefreshing: false,
};

function makeNode(overrides: Partial<PluginViewNodeDto> = {}): PluginViewNodeDto {
  return {
    id: 'n', kind: 'button', label: '', text: '', stateKey: '', clientOnly: false,
    actionId: '', actionKind: '', actionPayloadJson: '', tone: 'default', surface: 'base',
    visibleWhen: '', disabledWhen: '', propsJson: '{}', linkTargetId: '',
    optimisticSheetJson: '', dataKey: '', children: [], ...overrides,
  };
}

async function withHostContext<T>(fn: () => Promise<T> | T): Promise<T> {
  const ctx = SduiHostContext as unknown as { _currentValue: SduiHostContextValue };
  const prev = ctx._currentValue;
  ctx._currentValue = HOST_CTX;
  try {
    return await fn();
  } finally {
    ctx._currentValue = prev;
  }
}

describe('BUG 0203 审计闭环判别性回归', () => {
  let activeSession = 'sess-a';
  const prevWindow = globalThis.window;

  beforeEach(() => {
    activeSession = 'sess-a';
    vi.useRealTimers();
    sharedPluginDataSliceCache.clear();
    sharedPluginViewCache.clear();
    resetPollingSchedulerForTests();
    resetSduiAvatarResolverForTests();
    usePluginStore.getState().reset();
    registerActiveSessionIdGetter(() => activeSession);
    useUiStore.setState({ isWindowVisible: true, resolvedMotionMode: 'full' });
    useConnectionStore.setState((prev) => ({
      ...prev,
      connection: { ...prev.connection, status: 'connected' },
    }));
  });

  afterEach(() => {
    hookBridge.current = null;
    vi.useRealTimers();
    resetPollingSchedulerForTests();
    resetSduiAvatarResolverForTests();
    resetVerdorClientForTests();
    (globalThis as { window?: unknown }).window = prevWindow;
  });

  it('refresh 期间切换会话时严禁写回旧会话文档或递增 refreshNonce；同会话并发 refresh 自动合并', async () => {
    let resolveFirst!: (v: unknown) => void;
    const invokeMock = vi
      .fn()
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }))
      .mockResolvedValueOnce({ ok: true, patches: [] });
    setVerdorClientForTests({ invokePluginAction: invokeMock } as unknown as VerdorClient);

    const p1 = usePluginStore.getState().invokePluginAction({
      pluginId: 'verdor-github', workspaceRoot: '/repo', sessionId: 'sess-a',
      viewId: 'pr-a/b#1', slot: 'sheet', actionId: 'refresh',
    });
    const p2 = usePluginStore.getState().invokePluginAction({
      pluginId: 'verdor-github', workspaceRoot: '/repo', sessionId: 'sess-a',
      viewId: 'pr-a/b#1', slot: 'sheet', actionId: 'refresh',
    });
    expect(invokeMock).toHaveBeenCalledTimes(1);

    // 请求返回前已切换至会话 B
    activeSession = 'sess-b';
    const staleDoc: PluginViewDocumentDto = {
      viewId: 'pr-a/b#1', layoutHash: 'h1', dataRev: 9, chromeMode: 'edge',
      staleAfterMs: 30_000, revalidatingHint: false, title: '#1', subtitle: '',
      stateJson: '{}', root: makeNode(), footerActions: [],
    };
    resolveFirst({ ok: true, updatedDocument: staleDoc, patches: [] });
    await Promise.all([p1, p2]);

    const sheetKey = buildPluginViewCacheKey('verdor-github', 'pr-a/b#1', 'sheet', 'local', '/repo');
    expect(usePluginStore.getState().views[sheetKey]).toBeUndefined();
    expect(usePluginStore.getState().refreshNonceByPlugin['verdor-github']).toBeUndefined();
  });

  it('loadBoardStatus 遵守 staleAfterMs 快速回焦零请求，force 穿透旧在途并防旧响应覆写', async () => {
    let resolveOld!: (v: unknown) => void;
    const listMock = vi
      .fn()
      .mockImplementationOnce(() => new Promise((r) => { resolveOld = r; }))
      .mockResolvedValueOnce([{ pluginId: 'verdor-github', itemId: 'pr:2', title: 'FRESH' }]);
    setVerdorClientForTests({ listPluginBoardStatus: listMock } as unknown as VerdorClient);

    // 同会话空/非空 workspaceRoot 共享在途合并；随后 force 启动新代次请求
    const oldP1 = usePluginStore.getState().loadBoardStatus({ workspaceRoot: '', sessionId: 'sess-a' });
    const oldP2 = usePluginStore.getState().loadBoardStatus({ workspaceRoot: '/repo', sessionId: 'sess-a' });
    expect(listMock).toHaveBeenCalledTimes(1);

    const freshItems = await usePluginStore
      .getState()
      .loadBoardStatus({ workspaceRoot: '/repo', sessionId: 'sess-a' }, undefined, { force: true });
    expect(listMock).toHaveBeenCalledTimes(2);
    expect(freshItems[0]?.title).toBe('FRESH');

    // 旧在途稍后返回，须被代次守卫丢弃
    resolveOld([{ pluginId: 'verdor-github', itemId: 'pr:1', title: 'STALE' }]);
    await Promise.all([oldP1, oldP2]);
    expect(usePluginStore.getState().boardStatusItems[0]?.title).toBe('FRESH');

    // 30s 新鲜窗口内快速回焦零请求
    await usePluginStore
      .getState()
      .loadBoardStatus({ workspaceRoot: '/repo', sessionId: 'sess-a' }, undefined, { staleAfterMs: 30_000 });
    expect(listMock).toHaveBeenCalledTimes(2);
  });

  it('冷启动终态 _pollMeta.stopped 经缓存订阅即刻取消定时器；401 停轮询；限流 >300s 精确退避', async () => {
    const winTarget = new EventTarget();
    (globalThis as { window?: unknown }).window = winTarget;
    vi.useFakeTimers();

    const queryMock = vi.fn();
    setVerdorClientForTests({ queryPluginData: queryMock } as unknown as VerdorClient);

    // 1. 冷启动先挂轮询槽，200ms 后首载写入 stopped: true -> 60s 内绝不发出多余轮询
    const closedKey = buildPluginDataSliceCacheKey({
      nodeKey: 'local', workspaceScope: '/repo', pluginId: 'verdor-github', dataKey: 'issue:a/b#2:discussion', paramsJson: '{}',
    });
    const cClosed = registerSlicePollingConsumer({
      sliceCacheKey: closedKey, pluginId: 'verdor-github', workspaceRoot: '/repo', sessionId: 'sess-a',
      dataKey: 'issue:a/b#2:discussion', paramsJson: '{}',
      polling: { enabled: true, intervalMs: 15_000, minIntervalMs: 15_000 },
      isSlotVisible: true, refreshNonce: 0,
    });
    sharedPluginDataSliceCache.set({
      key: closedKey, nodeKey: 'local', workspaceScope: '/repo', pluginId: 'verdor-github',
      dataKey: 'issue:a/b#2:discussion', paramsJson: '{}', etag: 'e1',
      payloadJson: JSON.stringify({ state: 'closed', _pollMeta: { stopped: true, reason: 'terminal' } }),
      fetchedAtMs: Date.now(), staleAfterMs: 30_000,
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(queryMock).toHaveBeenCalledTimes(0);
    cClosed.unregister();

    // 2. 限流返回 >300s 服务端退避（420s），不截断为 300s；下一次返回 401 立刻停轮询
    const openKey = buildPluginDataSliceCacheKey({
      nodeKey: 'local', workspaceScope: '/repo', pluginId: 'verdor-github', dataKey: 'pr:a/b#9:discussion', paramsJson: '{}',
    });
    queryMock
      .mockResolvedValueOnce({
        notModified: false, etag: '', staleAfterMs: 0, errorReason: 'PLUGIN_RATE_LIMITED',
        payloadJson: JSON.stringify({ _pollMeta: { nextIntervalMs: 420_000, reason: 'primary_rate_limit' } }),
      })
      .mockResolvedValueOnce({
        notModified: false, etag: '', staleAfterMs: 0, errorReason: 'PLUGIN_SECRET_REQUIRED',
        payloadJson: JSON.stringify({ _pollMeta: { stopped: true, reason: 'unauthorized' } }),
      });

    const cOpen = registerSlicePollingConsumer({
      sliceCacheKey: openKey, pluginId: 'verdor-github', workspaceRoot: '/repo', sessionId: 'sess-a',
      dataKey: 'pr:a/b#9:discussion', paramsJson: '{}',
      polling: { enabled: true, intervalMs: 15_000, minIntervalMs: 15_000 },
      isSlotVisible: true, refreshNonce: 0,
    });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(queryMock).toHaveBeenCalledTimes(1);
    // 350s 时仍处于 420s 冷却内（已超过 300s 本地默认上限），绝不提前发包
    await vi.advanceTimersByTimeAsync(350_000);
    expect(queryMock).toHaveBeenCalledTimes(1);
    // 保持用户活跃并在抵达 420s 后发起第 2 次并命中 401 -> 立刻停轮询，再过 5 分钟仍为 2 次
    winTarget.dispatchEvent(new Event('pointerdown'));
    await vi.advanceTimersByTimeAsync(80_000);
    expect(queryMock).toHaveBeenCalledTimes(2);
    winTarget.dispatchEvent(new Event('pointerdown'));
    await vi.advanceTimersByTimeAsync(300_000);
    expect(queryMock).toHaveBeenCalledTimes(2);
    cOpen.unregister();
  });

  it('reduced 动效静止刷新图标；listSubscribedByPlugin 隔离未挂载切片；invalidateKey 驱逐离屏补丁；partial 头像不误锁 5 分钟', async () => {
    // 1. reduced 动效档位禁止旋转
    useUiStore.setState({ resolvedMotionMode: 'reduced', isWindowVisible: true });
    const refreshNode = makeNode({
      id: 'gh-refresh-btn', label: '刷新', actionId: 'refresh', actionKind: 'call_plugin_action',
      propsJson: '{"icon":"refresh-cw","iconOnly":true}',
    });
    await withHostContext(async () => {
      const ctx = SduiHostContext as unknown as { _currentValue: SduiHostContextValue };
      ctx._currentValue = { ...HOST_CTX, isRefreshing: true };
      const h = mountHookHarness(hookBridge, SduiNode, {
        node: refreshNode, state: {}, onStateChange: () => {}, onAction: () => {},
      });
      const icon = findElement(h.getTree(), (e) => String(e.props.className ?? '').includes('size-3.5'));
      expect(String(icon?.props.className ?? '')).not.toContain('animate-spin');
      h.unmount();
    });

    // 2. listSubscribedByPlugin 仅返回活跃挂载切片，invalidateKey 精准驱逐单文件补丁
    const mountedKey = buildPluginDataSliceCacheKey({
      nodeKey: 'local', workspaceScope: '/repo', pluginId: 'verdor-github', dataKey: 'pr:a/b#1:files', paramsJson: '{}',
    });
    const offscreenDiffKey = buildPluginDataSliceCacheKey({
      nodeKey: 'local', workspaceScope: '/repo', pluginId: 'verdor-github', dataKey: 'pr:a/b#1:diff:src/x.ts', paramsJson: '{}',
    });
    sharedPluginDataSliceCache.set({
      key: mountedKey, nodeKey: 'local', workspaceScope: '/repo', pluginId: 'verdor-github',
      dataKey: 'pr:a/b#1:files', paramsJson: '{}', etag: 'e-f', payloadJson: '{}', fetchedAtMs: 1, staleAfterMs: 30_000,
    });
    sharedPluginDataSliceCache.set({
      key: offscreenDiffKey, nodeKey: 'local', workspaceScope: '/repo', pluginId: 'verdor-github',
      dataKey: 'pr:a/b#1:diff:src/x.ts', paramsJson: '{}', etag: 'e-d', payloadJson: '{"unifiedDiff":"old"}', fetchedAtMs: 1, staleAfterMs: 30_000,
    });
    const unsub = sharedPluginDataSliceCache.subscribe(mountedKey, () => {});
    expect(sharedPluginDataSliceCache.listSubscribedByPlugin('verdor-github', { nodeKey: 'local', workspaceScope: '/repo' }).map((e) => e.key)).toEqual([mountedKey]);
    unsub();

    expect(sharedPluginDataSliceCache.invalidateKey(offscreenDiffKey)).toBe(true);
    expect(sharedPluginDataSliceCache.get(offscreenDiffKey)).toBeUndefined();

    // 3. 脏态时间戳不产生父子消费竞争
    markPluginScopeDirty('local', '/repo', 'verdor-github');
    expect(getPluginScopeDirtyAt('local', '/repo', 'verdor-github')).toBeGreaterThan(0);

    // 4. avatars:resolve 返回 partial: true 时，未包含 URL 不应被锁进 5 分钟负缓存；clearSduiAvatarCaches({ accountOnly: true }) 清理 account:self
    vi.useFakeTimers();
    const avatarRpc = vi
      .fn()
      .mockResolvedValueOnce({
        notModified: false, etag: '', staleAfterMs: 0,
        payloadJson: JSON.stringify({ avatars: {}, partial: true }),
      })
      .mockResolvedValueOnce({
        notModified: false, etag: 'av2', staleAfterMs: 3_600_000,
        payloadJson: JSON.stringify({ avatars: { 'https://avatars.githubusercontent.com/u/500?v=4': SAFE_TINY_PNG } }),
      });
    setVerdorClientForTests({ queryPluginData: avatarRpc } as unknown as VerdorClient);

    await withHostContext(async () => {
      const h1 = mountHookHarness(hookBridge, SduiUserAvatar, {
        name: 'u500', avatarUrl: 'https://avatars.githubusercontent.com/u/500?v=4', resolveDataKey: 'avatars:resolve',
      });
      await vi.advanceTimersByTimeAsync(32);
      expect(avatarRpc).toHaveBeenCalledTimes(1);
      h1.unmount();

      // 再次挂载同 URL 应立即重试并成功，而非被锁 5 分钟
      const h2 = mountHookHarness(hookBridge, SduiUserAvatar, {
        name: 'u500', avatarUrl: 'https://avatars.githubusercontent.com/u/500?v=4', resolveDataKey: 'avatars:resolve',
      });
      await vi.advanceTimersByTimeAsync(32);
      expect(avatarRpc).toHaveBeenCalledTimes(2);
      expect(findElement(h2.rerender(), (e) => e.type === 'img')?.props.src).toBe(SAFE_TINY_PNG);
      h2.unmount();

      clearSduiAvatarCaches({ accountOnly: true });
    });
  });
});

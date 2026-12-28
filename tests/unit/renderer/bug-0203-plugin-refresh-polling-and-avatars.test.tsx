// @vitest-environment node
/**
 * BUG 0203 / design/0078 v2.1 专项判别性单元测试（严守 spec/0003 单文件 <= 400 行）：
 * 1. `refresh` 动作在 `sheet` 槽位保留原槽位与局部状态、消费 directNonce 防双刷并合并刷新看板；
 * 2. `revalidateMode: 'conditional'` 与业务缓存键分离、回传旧 ETag，失效代次阻断旧在途请求回写；
 * 3. 单作用域聚合轮询：双栏去重、blur 即停且不动 `isWindowVisible`、`_pollMeta.stopped` 停轮询保正文；
 * 4. `SduiUserAvatar` 三格式白名单（png/jpeg/webp，拒 svg/gif/https 外链）与批量 `avatars:resolve` 即时呈现；
 * 5. `SduiNode` 刷新按钮防重入忙碌态、`aria-busy` 与 `off` 动效档位静态降级。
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

import {
  buildPluginDataSliceCacheKey,
  buildPluginViewCacheKey,
  sharedPluginDataSliceCache,
  sharedPluginViewCache,
} from '@/features/plugins/sdui/viewCache';
import { SduiNode } from '@/features/plugins/sdui/SduiNode';
import { SduiHostContext, type SduiHostContextValue } from '@/features/plugins/sdui/primitives/context';
import {
  getActivePollingSlotCountForTests,
  registerSlicePollingConsumer,
  resetPollingSchedulerForTests,
} from '@/features/plugins/sdui/primitives/pollingScheduler';
import {
  SduiUserAvatar,
  isSafeSduiAvatarDataUrl,
  resetSduiAvatarResolverForTests,
} from '@/features/plugins/sdui/primitives/SduiUserAvatar';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform';
import { registerActiveSessionIdGetter } from '@/stores/activeSessionBridge';
import { useConnectionStore } from '@/stores/connection.store';
import { consumeDirectPluginRefreshNonce, usePluginStore } from '@/stores/plugin.store';
import { useUiStore } from '@/stores/ui.store';

const SAFE_TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

const HOST_CTX: SduiHostContextValue = {
  pluginId: 'verdor-github',
  workspaceRoot: '/repo',
  sessionId: 'sess-1',
  viewId: 'pr-VerdorAI/VerdorDaemon#42',
  slot: 'sheet',
  paneIdx: 0,
  edgeChrome: true,
  isSlotVisible: true,
  isRefreshing: false,
};

function makeNode(overrides: Partial<PluginViewNodeDto> = {}): PluginViewNodeDto {
  return {
    id: 'node', kind: 'button', label: '', text: '', stateKey: '', clientOnly: false,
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

describe('BUG 0203 · 刷新协调、条件轮询与零 CSP 安全头像原语', () => {
  const prevWindow = globalThis.window;

  beforeEach(() => {
    vi.useRealTimers();
    sharedPluginDataSliceCache.clear();
    sharedPluginViewCache.clear();
    resetPollingSchedulerForTests();
    resetSduiAvatarResolverForTests();
    usePluginStore.getState().reset();
    registerActiveSessionIdGetter(() => 'sess-1');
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

  it('sheet 槽位执行 refresh 保留原槽位与局部状态、跳过本槽位重复 GetView 并合并刷新看板', async () => {
    const viewDoc: PluginViewDocumentDto = {
      viewId: 'pr-VerdorAI/VerdorDaemon#42', layoutHash: 'h-new', dataRev: 2, chromeMode: 'edge',
      staleAfterMs: 30_000, revalidatingHint: false, title: '#42', subtitle: 'VerdorAI/VerdorDaemon',
      stateJson: JSON.stringify({ detail_tab: 'overview', repo: 'VerdorAI/VerdorDaemon' }),
      root: makeNode({ id: 'root', kind: 'segmented', stateKey: 'detail_tab', clientOnly: true }),
      footerActions: [],
    };
    const listBoardMock = vi.fn().mockResolvedValue([]);
    setVerdorClientForTests({
      invokePluginAction: vi.fn().mockResolvedValue({ ok: true, updatedDocument: viewDoc, patches: [] }),
      listPluginBoardStatus: listBoardMock,
    } as unknown as VerdorClient);

    const sheetKey = buildPluginViewCacheKey('verdor-github', viewDoc.viewId, 'sheet', 'local', '/repo');
    const compactKey = buildPluginViewCacheKey('verdor-github', viewDoc.viewId, 'compact', 'local', '/repo');
    usePluginStore.setState({
      views: {
        [sheetKey]: {
          key: sheetKey, daemonId: 'local', nodeKey: 'local', workspaceScope: '/repo',
          pluginId: 'verdor-github', viewId: viewDoc.viewId, slot: 'sheet', layoutHash: 'h-old',
          dataRev: 1, document: viewDoc, state: { detail_tab: 'changes', repo: 'VerdorAI/VerdorDaemon' },
          updatedAt: Date.now() - 5000,
        },
      },
    });

    await usePluginStore.getState().invokePluginAction({
      pluginId: 'verdor-github', workspaceRoot: '/repo', sessionId: 'sess-1',
      viewId: viewDoc.viewId, slot: 'sheet', actionId: 'refresh',
    });

    const st = usePluginStore.getState();
    expect(st.views[compactKey]).toBeUndefined();
    expect(st.views[sheetKey]?.dataRev).toBe(2);
    expect(st.views[sheetKey]?.state.detail_tab).toBe('changes');
    const nonce = st.refreshNonceByPlugin['verdor-github'] ?? 0;
    expect(consumeDirectPluginRefreshNonce(sheetKey, nonce)).toBe(true);
    expect(consumeDirectPluginRefreshNonce(sheetKey, nonce)).toBe(false);
    expect(listBoardMock).toHaveBeenCalledTimes(1);
  });

  it('conditional 重验不分裂业务缓存键并回传旧 ETag；失效代次阻断旧在途请求回写', async () => {
    const rpcCalls: Array<{ paramsJson?: string; knownEtag?: string }> = [];
    let resolveSlow!: (v: unknown) => void;
    let idx = 0;

    setVerdorClientForTests({
      queryPluginData: vi.fn().mockImplementation((req: { paramsJson?: string; knownEtag?: string }) => {
        rpcCalls.push({ paramsJson: req.paramsJson, knownEtag: req.knownEtag });
        idx += 1;
        if (idx === 1) return Promise.resolve({ notModified: false, etag: 'sha256:v1', payloadJson: '{"title":"V1"}', staleAfterMs: 30_000 });
        if (idx === 2) return Promise.resolve({ notModified: true, etag: 'sha256:v1', payloadJson: '', staleAfterMs: 30_000 });
        if (idx === 3) return new Promise((r) => { resolveSlow = r; });
        return Promise.resolve({ notModified: false, etag: 'sha256:v2', payloadJson: '{"title":"V2-FRESH"}', staleAfterMs: 30_000 });
      }),
    } as unknown as VerdorClient);

    const q = { pluginId: 'verdor-github', workspaceRoot: '/repo', dataKey: 'issue:a/b#7:discussion', paramsJson: '{"repo":"a/b"}' };
    await usePluginStore.getState().queryPluginData(q);
    const r2 = await usePluginStore.getState().queryPluginData({ ...q, revalidateMode: 'conditional', conditionalHintKey: '__verdor_revalidate' });
    expect(r2.notModified).toBe(true);
    expect(r2.payloadJson).toContain('V1');
    expect(rpcCalls[1]?.knownEtag).toBe('sha256:v1');
    expect(rpcCalls[1]?.paramsJson).toContain('"__verdor_revalidate":"conditional"');
    expect(sharedPluginDataSliceCache.size).toBe(1);

    const slowPromise = usePluginStore.getState().queryPluginData({ ...q, revalidateMode: 'conditional' });
    sharedPluginDataSliceCache.invalidateByPlugin('verdor-github', { nodeKey: 'local', workspaceScope: '/repo' });
    const freshRes = await usePluginStore.getState().queryPluginData({ ...q, revalidateMode: 'force' });
    expect(freshRes.payloadJson).toContain('V2-FRESH');

    resolveSlow({ notModified: false, etag: 'sha256:stale', payloadJson: '{"title":"STALE"}', staleAfterMs: 30_000 });
    await slowPromise;

    const bizKey = buildPluginDataSliceCacheKey({ nodeKey: 'local', workspaceScope: '/repo', ...q });
    expect(sharedPluginDataSliceCache.get(bizKey)?.payloadJson).toContain('V2-FRESH');
  });

  it('单作用域轮询双栏去重、blur 即停且不动 isWindowVisible、_pollMeta.stopped 停轮询保正文', async () => {
    const winTarget = new EventTarget();
    (globalThis as { window?: unknown }).window = winTarget;
    vi.useFakeTimers();

    let pollCalls = 0;
    setVerdorClientForTests({
      queryPluginData: vi.fn().mockImplementation(() => {
        pollCalls += 1;
        return Promise.resolve({
          notModified: false,
          etag: `sha256:p${pollCalls}`,
          payloadJson: JSON.stringify({ title: 'PR Closed', _pollMeta: { stopped: true, reason: 'terminal' } }),
          staleAfterMs: 30_000,
        });
      }),
    } as unknown as VerdorClient);

    const sliceKey = buildPluginDataSliceCacheKey({
      nodeKey: 'local', workspaceScope: '/repo', pluginId: 'verdor-github', dataKey: 'pr:a/b#1:discussion', paramsJson: '{}',
    });
    const reg = {
      sliceCacheKey: sliceKey, pluginId: 'verdor-github', workspaceRoot: '/repo', sessionId: 'sess-1',
      dataKey: 'pr:a/b#1:discussion', paramsJson: '{}',
      polling: { enabled: true, intervalMs: 15_000, minIntervalMs: 15_000 },
      isSlotVisible: true, refreshNonce: 0,
    };

    const c1 = registerSlicePollingConsumer(reg);
    const c2 = registerSlicePollingConsumer(reg);
    expect(getActivePollingSlotCountForTests()).toBe(1);

    winTarget.dispatchEvent(new Event('blur'));
    expect(useUiStore.getState().isWindowVisible).toBe(true);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(pollCalls).toBe(0);

    winTarget.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(pollCalls).toBe(1);
    expect(sharedPluginDataSliceCache.get(sliceKey)?.payloadJson).toContain('PR Closed');

    await vi.advanceTimersByTimeAsync(60_000);
    expect(pollCalls).toBe(1);

    c1.unregister();
    c2.unregister();
    expect(getActivePollingSlotCountForTests()).toBe(0);
  });

  it('SduiUserAvatar 仅放行 png/jpeg/webp 绝不直出 https <img>，并经 avatars:resolve 批量即时渲染', async () => {
    expect(isSafeSduiAvatarDataUrl(SAFE_TINY_PNG)).toBe(true);
    expect(isSafeSduiAvatarDataUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false);
    expect(isSafeSduiAvatarDataUrl('data:image/gif;base64,R0lGODlhAQABAAAAACw=')).toBe(false);
    expect(isSafeSduiAvatarDataUrl('https://avatars.githubusercontent.com/u/42?v=4')).toBe(false);

    vi.useFakeTimers();
    const resolveMock = vi.fn().mockResolvedValue({
      notModified: false,
      etag: 'sha256:av1',
      payloadJson: JSON.stringify({ avatars: { 'https://avatars.githubusercontent.com/u/42?v=4': SAFE_TINY_PNG } }),
      staleAfterMs: 3_600_000,
    });
    setVerdorClientForTests({ queryPluginData: resolveMock } as unknown as VerdorClient);

    await withHostContext(async () => {
      const h1 = mountHookHarness(hookBridge, SduiUserAvatar, {
        name: 'konata', avatarUrl: 'https://avatars.githubusercontent.com/u/42?v=4', resolveDataKey: 'avatars:resolve', size: 'sm',
      });
      const h2 = mountHookHarness(hookBridge, SduiUserAvatar, {
        name: 'konata-dup', avatarUrl: 'https://avatars.githubusercontent.com/u/42?v=4', resolveDataKey: 'avatars:resolve', size: 'xs',
      });
      expect(findElement(h1.getTree(), (e) => e.type === 'img')).toBeNull();
      expect(findElement(h1.getTree(), (e) => e.props['data-slot'] === 'sdui-user-avatar-fallback')).not.toBeNull();

      await vi.advanceTimersByTimeAsync(32);
      expect(resolveMock).toHaveBeenCalledTimes(1);
      const img = findElement(h1.rerender(), (e) => e.type === 'img');
      expect(img?.props.src).toBe(SAFE_TINY_PNG);
      h1.unmount();
      h2.unmount();
    });
  });

  it('SduiNode 刷新按钮在忙碌期禁用防连点、保留 aria-label/aria-busy 并在 off 动效档位静止', async () => {
    useUiStore.setState({ resolvedMotionMode: 'off' });
    let finishAction!: (ok: boolean) => void;
    const onAction = vi.fn(() => new Promise<boolean>((resolve) => { finishAction = resolve; }));
    const refreshNode = makeNode({
      id: 'gh-refresh-btn', label: '刷新', actionId: 'refresh', actionKind: 'call_plugin_action',
      propsJson: '{"icon":"refresh-cw","iconOnly":true}',
    });

    await withHostContext(async () => {
      const h = mountHookHarness(hookBridge, SduiNode, {
        node: refreshNode, state: {}, onStateChange: () => {}, onAction,
      });
      const btn = findElement(h.getTree(), (e) => e.type === 'button');
      expect(btn).not.toBeNull();
      (btn!.props.onClick as () => void)();
      (btn!.props.onClick as () => void)();
      expect(onAction).toHaveBeenCalledTimes(1);

      const busyBtn = findElement(h.rerender(), (e) => e.type === 'button');
      expect(busyBtn?.props.disabled).toBe(true);
      expect(busyBtn?.props['aria-label']).toBe('刷新');
      expect(busyBtn?.props['aria-busy']).toBe(true);
      const iconEl = findElement(busyBtn, (e) => String(e.props.className ?? '').includes('size-3.5'));
      expect(String(iconEl?.props.className ?? '')).not.toContain('animate-spin');

      finishAction(true);
      await Promise.resolve();
      expect(findElement(h.rerender(), (e) => e.type === 'button')?.props.disabled).toBe(false);
      h.unmount();
    });
  });
});

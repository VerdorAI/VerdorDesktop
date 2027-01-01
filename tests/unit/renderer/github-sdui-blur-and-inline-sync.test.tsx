// @vitest-environment node
/**
 * GitHub SDUI 高斯模糊切换原语与对话内联标签实时状态同步回归测试：
 * - `SduiBlurReveal`：首帧不误播、切页触发合规 WAAPI 模糊入场（`<= 3.5px`、`<= 300ms`、零 `fill: 'forwards'`）及三态降级；
 * - `buildLiveSnapshotsFromBoardItems` + `LinkPreviewCache.applyEntitySnapshots`：
 *   看板 0ms 修补 `/issues/{n}`↔`/pull/{n}` 等价缓存、严防 CI 失败红标（`✕ 1/3` + `tone: 'destructive'`）污染 Open PR；
 * - `LinkPreviewCache.invalidatePlugin`：活跃订阅条目走后台 SWR 不回退 `'loading'`、瞬态失败保留旧卡；
 * - `BareRepoRefChip`：实时响应总线状态变更重排候选并随 `refreshNonceByPlugin` 强制复验；
 * - `SduiEntityRefProvider`：`clearSduiEntityRefCaches({ entityOnly: true })` 触发订阅者版本递增。
 */

import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  InlineLabelPresentation,
  PluginBoardStatusItemDto,
  PluginLinkPatternRule,
  PreviewLinkResult,
} from '@shared/types/index';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useId: (() => (hookBridge.current ? ':test-sync-id:' : actual.useId())) as typeof actual.useId,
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
    useSyncExternalStore: ((
      sub: Parameters<typeof actual.useSyncExternalStore>[0],
      getSnap: () => unknown,
      getServer?: () => unknown,
    ) =>
      hookBridge.current ? getSnap() : actual.useSyncExternalStore(sub, getSnap, getServer)) as typeof actual.useSyncExternalStore,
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
  BareRepoRefChip,
  InlineLabel,
  LinkPreviewCache,
  buildLinkPreviewCacheKey,
  buildLiveSnapshotsFromBoardItems,
  emitLivePluginEntitySnapshots,
  resolvePluginLeadingIconState,
} from '@/features/link-preview';
import { SduiBlurReveal } from '@/features/plugins/sdui/primitives/SduiBlurTransition';
import {
  clearSduiEntityRefCaches,
  getSduiEntityRefCacheVersion,
  subscribeSduiEntityRefCache,
} from '@/features/plugins/sdui/primitives/SduiEntityRefProvider';
import { sharedPluginDataSliceCache } from '@/features/plugins/sdui/viewCache';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { makeCard } from './helpers/link-preview-fixtures';

const GITHUB_RULES: readonly PluginLinkPatternRule[] = [
  {
    pluginId: 'verdor-github',
    ruleId: 'verdor-github-pr',
    patterns: ['https://github.com/{owner}/{repo}/pull/{number}'],
    icon: 'git-pull-request',
    openViewIdTemplate: 'pr-{{owner}}/{{repo}}#{{number}}',
    openSheet: true,
  },
];

const InnerBareRepoRefChip = (
  BareRepoRefChip as unknown as { type: React.FC<React.ComponentProps<typeof BareRepoRefChip>> }
).type;

function attachFakeAnimate(el: React.ReactNode) {
  const calls: Array<{ keyframes: Keyframe[]; options: KeyframeAnimationOptions }> = [];
  const cancel = vi.fn();
  const fakeNode = {
    animate: (keyframes: Keyframe[], options: KeyframeAnimationOptions) => {
      calls.push({ keyframes, options });
      return { cancel };
    },
  };
  const propsRef = (el as React.ReactElement<{ ref?: React.RefObject<unknown> }> | null)?.props?.ref;
  if (propsRef && typeof propsRef === 'object' && 'current' in propsRef) {
    (propsRef as { current: unknown }).current = fakeNode;
  }
  return { calls, cancel };
}

function makeReadyPrResult(
  url: string,
  stateText: string,
  tone: 'primary' | 'default' | 'destructive' | 'muted',
  icon: string,
  title = 'feat: initial pr title',
): PreviewLinkResult {
  return {
    ok: true,
    source: 'plugin',
    pluginId: 'verdor-github',
    card: makeCard({
      template: 'reference',
      title,
      badges: [{ text: stateText, tone, icon }],
      canonicalUrl: url,
      openViewId: 'pr-VerdorAI/VerdorDesktop#42',
      openSheet: true,
    }),
  };
}

function readInlineLabelPresentation(tree: React.ReactNode): InlineLabelPresentation | undefined {
  const el = findElement(tree, (e) => e.type === InlineLabel);
  return el?.props.presentation as InlineLabelPresentation | undefined;
}

describe('GitHub SDUI 高斯模糊切换与内联对话标签实时状态同步', () => {
  beforeEach(() => {
    sharedPluginDataSliceCache.clear();
    useUiStore.setState({ resolvedMotionMode: 'full', isWindowVisible: true });
    useConnectionStore.setState({ activeNodeId: 'local' });
    useWorkspaceStore.setState({ workspaceRoot: '/ws/verdor' });
  });

  afterEach(() => {
    hookBridge.current = null;
    vi.restoreAllMocks();
  });

  it('SduiBlurReveal：首帧零误播、切换触发合规 WAAPI 模糊入场且完整遵守三态降级', () => {
    const harness = mountHookHarness(hookBridge, SduiBlurReveal, {
      triggerKey: 'prs',
      radiusPx: 6,
      durationMs: 600,
      children: React.createElement('div', null, 'list'),
    });
    const { calls, cancel } = attachFakeAnimate(harness.getTree());
    expect(calls).toHaveLength(0);

    // full 档位切页：自动夹紧至 <= 3.5px / <= 300ms，纯原地零位移（yPx = 0），严禁 fill: 'forwards'
    harness.rerender({ triggerKey: 'issues', radiusPx: 6, durationMs: 600, children: React.createElement('div', null, 'issues') });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.keyframes[0]?.filter).toBe('blur(3.5px)');
    expect(calls[0]!.keyframes[1]?.filter).toBe('none');
    expect(calls[0]!.keyframes[0]?.transform).toBeUndefined();
    expect(calls[0]!.keyframes[1]?.transform).toBeUndefined();
    expect(Number(calls[0]!.options.duration)).toBeLessThanOrEqual(300);
    expect(calls[0]!.options.fill).toBeUndefined();

    // reduced 档位切页：纯淡入无模糊 <= 120ms，并取消前一段动画
    useUiStore.setState({ resolvedMotionMode: 'reduced', isWindowVisible: true });
    harness.rerender({ triggerKey: 'actions', radiusPx: 6, durationMs: 600, children: React.createElement('div', null, 'actions') });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.keyframes[0]?.filter).toBeUndefined();
    expect(Number(calls[1]!.options.duration)).toBeLessThanOrEqual(120);

    // off 档位与离屏态：0ms 直接跳过动画
    useUiStore.setState({ resolvedMotionMode: 'off', isWindowVisible: true });
    harness.rerender({ triggerKey: 'stacks', radiusPx: 6, durationMs: 600, children: React.createElement('div', null, 'stacks') });
    useUiStore.setState({ resolvedMotionMode: 'full', isWindowVisible: false });
    harness.rerender({ triggerKey: 'prs', radiusPx: 6, durationMs: 600, children: React.createElement('div', null, 'prs') });
    expect(calls).toHaveLength(2);
    harness.unmount();
  });

  it('看板同步 0ms 修补 LinkPreviewCache：支持 /issues/↔/pull/ 等价并严格免疫 CI 失败红标污染', async () => {
    const cache = new LinkPreviewCache(32);
    const issueAliasUrl = 'https://github.com/VerdorAI/VerdorDesktop/issues/42';
    const prCanonicalUrl = 'https://github.com/VerdorAI/VerdorDesktop/pull/42';
    const actionUrl = 'https://github.com/VerdorAI/VerdorDesktop/actions/runs/9001';

    await cache.fetch({
      hostId: 'local',
      url: issueAliasUrl,
      routeKind: 'plugin',
      pluginId: 'verdor-github',
      fetcher: async () => makeReadyPrResult(prCanonicalUrl, '开放中', 'primary', 'git-pull-request'),
    });
    await cache.fetch({
      hostId: 'local',
      url: actionUrl,
      routeKind: 'plugin',
      pluginId: 'verdor-github',
      fetcher: async () => ({
        ok: true,
        source: 'plugin',
        pluginId: 'verdor-github',
        card: makeCard({
          template: 'grid',
          title: 'CI Build',
          badges: [{ text: '运行中', tone: 'amber', icon: 'loader-2' }],
          canonicalUrl: actionUrl,
          openViewId: 'action-VerdorAI/VerdorDesktop#9001',
        }),
      }),
    });

    // 1. 看板 CI 失败（value: "✕ 1/3", tone: "destructive"），但 icon 为 pr-open：严禁误改为红色 Closed 或覆写徽章文本
    const ciFailBoardItem: PluginBoardStatusItemDto = {
      pluginId: 'verdor-github',
      pluginDisplayName: 'GitHub',
      id: 'pr:VerdorAI/VerdorDesktop#42',
      label: '#42 feat: initial pr title',
      value: '✕ 1/3',
      tone: 'destructive',
      detail: 'VerdorAI/VerdorDesktop · @xiaolfeng · 手动',
      actionId: '',
      lifecycle: 'active',
      trackSource: 'manual',
      canonicalUrl: prCanonicalUrl,
      openViewId: 'pr-VerdorAI/VerdorDesktop#42',
      openSheet: true,
      removable: true,
      icon: 'pr-open',
      updatedUnixMs: Date.now(),
    };
    const ciSnapshots = buildLiveSnapshotsFromBoardItems([ciFailBoardItem]);
    expect(ciSnapshots[0]?.stateLabel).toBeUndefined();
    cache.applyEntitySnapshots('local', ciSnapshots);

    const afterCiFail = cache.get('local', issueAliasUrl)?.result?.card;
    expect(afterCiFail?.badges[0]?.text).toBe('开放中');
    expect(resolvePluginLeadingIconState({ badge: afterCiFail?.badges[0] })).toEqual({
      leadingIcon: 'git-pull-request',
      leadingIconTone: 'success',
    });

    // 2. 看板检测到 PR 已合并 & Action 运行通过：0ms 跨 /issues/42 键变紫、Action 变绿
    const patchedCount = cache.applyEntitySnapshots(
      'local',
      buildLiveSnapshotsFromBoardItems([
        { ...ciFailBoardItem, label: '#42 feat: merged pr title', value: '✓ 4/4', tone: 'primary', lifecycle: 'completed', icon: 'pr-merged' },
        { ...ciFailBoardItem, id: 'run:VerdorAI/VerdorDesktop#9001', label: '#9001 CI Build', value: '', tone: 'default', lifecycle: 'completed', canonicalUrl: actionUrl, openViewId: 'action-VerdorAI/VerdorDesktop#9001', icon: 'action-success' },
      ]),
    );
    expect(patchedCount).toBe(2);

    const mergedCard = cache.get('local', issueAliasUrl)?.result?.card;
    expect(mergedCard?.title).toBe('feat: merged pr title');
    expect(mergedCard?.badges[0]).toEqual({ text: '已合并', tone: 'default', icon: 'git-merge' });
    expect(resolvePluginLeadingIconState({ badge: mergedCard?.badges[0] })).toEqual({
      leadingIcon: 'git-merge',
      leadingIconTone: 'purple',
    });
    expect(resolvePluginLeadingIconState({ badge: cache.get('local', actionUrl)?.result?.card?.badges[0] })).toEqual({
      leadingIcon: 'check-circle-2',
      leadingIconTone: 'success',
    });
  });

  it('LinkPreviewCache.invalidatePlugin：仅对活跃订阅条目后台 SWR 复验，期间不回退 loading 且失败保旧卡', async () => {
    const cache = new LinkPreviewCache(32);
    const activeUrl = 'https://github.com/VerdorAI/VerdorDesktop/pull/101';
    const inactiveUrl = 'https://github.com/VerdorAI/VerdorDesktop/pull/102';
    let calls = 0;
    let resolveRevalidate!: (r: PreviewLinkResult) => void;
    const activeFetcher = vi.fn(async () => {
      calls += 1;
      if (calls === 1) return makeReadyPrResult(activeUrl, 'Open', 'primary', 'git-pull-request');
      return new Promise<PreviewLinkResult>((resolve) => { resolveRevalidate = resolve; });
    });
    const inactiveFetcher = vi.fn(async () => makeReadyPrResult(inactiveUrl, 'Open', 'primary', 'git-pull-request'));

    await cache.fetch({ hostId: 'local', url: activeUrl, routeKind: 'plugin', pluginId: 'verdor-github', fetcher: activeFetcher });
    await cache.fetch({ hostId: 'local', url: inactiveUrl, routeKind: 'plugin', pluginId: 'verdor-github', fetcher: inactiveFetcher });

    const unsub = cache.subscribe(buildLinkPreviewCacheKey('local', activeUrl), vi.fn());
    expect(cache.invalidatePlugin('local', 'verdor-github', { revalidateActive: true })).toBe(2);
    expect(activeFetcher).toHaveBeenCalledTimes(2);
    expect(inactiveFetcher).toHaveBeenCalledTimes(1);
    expect(cache.get('local', inactiveUrl)?.stale).toBe(true);
    expect(cache.get('local', activeUrl)?.status).toBe('ready');

    resolveRevalidate({ ok: false, source: 'plugin', card: null, failureReason: 'rate_limited' });
    await Promise.resolve();
    await Promise.resolve();
    expect(cache.get('local', activeUrl)?.status).toBe('ready');
    expect(cache.get('local', activeUrl)?.stale).toBe(true);
    expect(cache.get('local', activeUrl)?.result?.card?.badges[0]?.icon).toBe('git-pull-request');
    unsub();
  });

  it('BareRepoRefChip 实时响应总线重排及 refreshNonceByPlugin，且 entityOnly 失效递增版本', async () => {
    const dualCandidatesPayload = JSON.stringify({
      candidates: [
        {
          repo: 'VerdorAI/VerdorDesktop',
          shortRepo: 'VerdorDesktop',
          kind: 'pr',
          state: 'open',
          icon: 'git-pull-request',
          iconTone: 'success',
          canonicalUrl: 'https://github.com/VerdorAI/VerdorDesktop/pull/88',
          openViewId: 'pr-VerdorAI/VerdorDesktop#88',
          card: makeCard({ title: 'Desktop PR', badges: [{ text: 'Open', tone: 'primary', icon: 'git-pull-request' }], canonicalUrl: 'https://github.com/VerdorAI/VerdorDesktop/pull/88', openViewId: 'pr-VerdorAI/VerdorDesktop#88' }),
        },
        {
          repo: 'VerdorAI/VerdorDaemon',
          shortRepo: 'VerdorDaemon',
          kind: 'issue',
          state: 'open',
          icon: 'circle-dot',
          iconTone: 'success',
          canonicalUrl: 'https://github.com/VerdorAI/VerdorDaemon/issues/88',
          openViewId: 'issue-VerdorAI/VerdorDaemon#88',
          card: makeCard({ title: 'Daemon Issue', badges: [{ text: 'Open', tone: 'primary', icon: 'circle-dot' }], canonicalUrl: 'https://github.com/VerdorAI/VerdorDaemon/issues/88', openViewId: 'issue-VerdorAI/VerdorDaemon#88' }),
        },
      ],
    });
    const querySpy = vi.spyOn(usePluginStore.getState(), 'queryPluginData').mockResolvedValue({
      notModified: false,
      etag: 'etag-88',
      payloadJson: dualCandidatesPayload,
      staleAfterMs: 30_000,
    });

    const harness = mountHookHarness(hookBridge, InnerBareRepoRefChip, {
      number: 88,
      pluginId: 'verdor-github',
      pluginLinkRules: GITHUB_RULES,
      workspaceRoot: '/ws/verdor',
      children: '#88',
    });
    await Promise.resolve();
    await Promise.resolve();
    harness.rerender();

    expect(readInlineLabelPresentation(harness.getTree())).toMatchObject({
      displayName: 'VerdorDesktop #88',
      leadingIcon: 'git-pull-request',
      leadingIconTone: 'success',
    });

    // 广播 VerdorDesktop #88 已合并：Open 优先重排后 VerdorDaemon #88 自动升至首位，零额外 RPC
    emitLivePluginEntitySnapshots('local', [
      { pluginId: 'verdor-github', canonicalUrl: 'https://github.com/VerdorAI/VerdorDesktop/pull/88', openViewId: 'pr-VerdorAI/VerdorDesktop#88', icon: 'pr-merged' },
    ]);
    harness.rerender();
    expect(readInlineLabelPresentation(harness.getTree())?.displayName).toBe('VerdorDaemon #88');
    expect(querySpy).toHaveBeenCalledTimes(1);

    // refreshNonce 递增触发 revalidateMode='force' 且保留胶囊不闪退 <code>
    usePluginStore.setState({ refreshNonceByPlugin: { 'verdor-github': 1 } });
    harness.rerender();
    expect(querySpy).toHaveBeenCalledTimes(2);
    expect(querySpy.mock.calls[1]?.[0]?.revalidateMode).toBe('force');
    expect(findElement(harness.getTree(), (e) => e.type === InlineLabel)).not.toBeNull();
    harness.unmount();

    // 验证 SduiEntityRefProvider entityOnly 失效递增缓存版本号并唤醒监听者
    const beforeVer = getSduiEntityRefCacheVersion();
    const onEntityInvalidated = vi.fn();
    const unsubEntity = subscribeSduiEntityRefCache(onEntityInvalidated);
    clearSduiEntityRefCaches({ entityOnly: true });
    expect(getSduiEntityRefCacheVersion()).toBe(beforeVer + 1);
    expect(onEntityInvalidated).toHaveBeenCalledTimes(1);
    unsubEntity();
  });
});

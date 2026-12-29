// @vitest-environment node
/**
 * 对话内 GitHub / 插件行内渲染器慢速识别高斯模糊平滑过渡与 Carbon 复核回归测试：
 * - `InlineLabel` 统一 WAAPI 控制器（`morphOnMount` + `morphOnChange`）：无 `fill: 'forwards'` 级联残留，
 *   快速连发收敛柔焦，且在 `reduced`/`off`/离屏三态下严格降级；
 * - `BareRepoRefChip`：冷查询转正经 `morphOnMount` 柔焦（零 CSS class 残留），切号立即清旧防串号，
 *   热缓存 SWR 遭遇瞬态失败时保留胶囊不闪回 `<code>`；
 * - `SmartThreadLink`：外链升格改走 `morphOnMount`、`> 48` 字符流式分段裸 URL 直接显示语义短名；
 * - `verdor-github-run` 含 `已取消`、`action-pass/fail/pending/skipped` 与 `check-circle-2 + primary` 绿标映射。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InlineLabelPresentation, PluginLinkPatternRule } from '@shared/types/index';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useId: (() => (hookBridge.current ? ':test-id:' : actual.useId())) as typeof actual.useId,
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
  classifyLinkTarget,
  resolveLabelPresentation,
} from '@/features/link-preview';
import { ResolvedSmartThreadLink } from '@/features/link-preview/SmartThreadLink';
import {
  buildPluginDataSliceCacheKey,
  sharedPluginDataSliceCache,
} from '@/features/plugins/sdui/viewCache';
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
  {
    pluginId: 'verdor-github',
    ruleId: 'verdor-github-run',
    patterns: ['https://github.com/{owner}/{repo}/actions/runs/{runId}'],
    icon: 'play',
    openViewIdTemplate: 'run-{{owner}}/{{repo}}#{{runId}}',
    openSheet: true,
  },
];

const BARE_REF_PAYLOAD = JSON.stringify({
  candidates: [
    {
      repo: 'VerdorAI/VerdorDesktop',
      shortRepo: 'VerdorDesktop',
      kind: 'pr',
      state: 'open',
      icon: 'git-pull-request',
      iconTone: 'success',
      canonicalUrl: 'https://github.com/VerdorAI/VerdorDesktop/pull/607',
      openViewId: 'pr-VerdorAI/VerdorDesktop#607',
      card: {
        template: 'reference',
        label: 'VerdorAI/VerdorDesktop',
        end: '#607',
        title: 'feat(sdui): smooth gaussian blur morph',
        subtitle: 'VerdorAI/VerdorDesktop',
        badges: [{ text: '开放中', tone: 'primary', icon: 'git-pull-request' }],
        fields: [],
        footerText: 'GitHub',
        canonicalUrl: 'https://github.com/VerdorAI/VerdorDesktop/pull/607',
        openViewId: 'pr-VerdorAI/VerdorDesktop#607',
        openSheet: true,
      },
    },
  ],
});

const InnerInlineLabel = (InlineLabel as unknown as { type: React.FC<React.ComponentProps<typeof InlineLabel>> }).type;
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

describe('对话内 GitHub / 插件行内渲染器慢速识别高斯模糊过渡', () => {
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

  it('InlineLabel：统一 WAAPI 零 forwards 残留、快速连发收敛柔焦及三态降级', () => {
    const initialPres: InlineLabelPresentation = {
      kind: 'plugin',
      leadingIcon: 'git-pull-request',
      displayName: 'VerdorAI/VerdorDesktop #607',
      trailing: { kind: 'icon', icon: 'arrow-up-right' },
      tone: 'plugin',
      targetKey: 'https://github.com/VerdorAI/VerdorDesktop/pull/607',
    };
    const hydratedPres: InlineLabelPresentation = {
      ...initialPres,
      leadingIcon: 'git-merge',
      leadingIconTone: 'purple',
      trailing: null,
    };

    const harness = mountHookHarness(hookBridge, InnerInlineLabel, {
      presentation: initialPres,
      morphOnChange: true,
    });
    const { calls, cancel } = attachFakeAnimate(harness.getTree());
    expect(calls).toHaveLength(0);

    // 首次异步升级：blur(2.6px) -> none（<=300ms），且禁止设置 fill:'forwards'
    harness.rerender({ presentation: hydratedPres, morphOnChange: true });
    expect(calls).toHaveLength(1);
    expect(String(calls[0]!.keyframes[0]?.filter ?? '')).toMatch(/^blur\((?:[12]\.\d+|3(?:\.[0-5])?)px\)$/);
    expect(calls[0]!.keyframes[1]?.filter).toBe('none');
    expect(Number(calls[0]!.options.duration)).toBeLessThanOrEqual(300);
    expect(calls[0]!.options.fill).toBeUndefined();

    // 160ms 窗口内紧邻二次补齐：收敛至更轻柔 blur(1.4px) / opacity 0.72，避免二次闪暗
    harness.rerender({
      presentation: { ...hydratedPres, displayName: 'VerdorDesktop #607' },
      morphOnChange: true,
    });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.keyframes[0]?.filter).toBe('blur(1.4px)');
    expect(calls[1]!.keyframes[0]?.opacity).toBe(0.72);
    expect(Number(calls[1]!.options.duration)).toBeLessThanOrEqual(200);

    // reduced 档位：纯淡入无模糊，时长 <= 120ms
    useUiStore.setState({ resolvedMotionMode: 'reduced', isWindowVisible: true });
    harness.rerender({
      presentation: { ...hydratedPres, leadingIcon: 'git-pull-request-closed', leadingIconTone: 'danger' },
      morphOnChange: true,
    });
    expect(calls).toHaveLength(3);
    expect(calls[2]!.keyframes[0]?.filter).toBeUndefined();
    expect(Number(calls[2]!.options.duration)).toBeLessThanOrEqual(120);

    // 窗口不可见：完全跳过动画
    useUiStore.setState({ resolvedMotionMode: 'full', isWindowVisible: false });
    harness.rerender({
      presentation: { ...hydratedPres, displayName: 'VerdorDesktop #607-b' },
      morphOnChange: true,
    });
    expect(calls).toHaveLength(3);
    harness.unmount();
  });

  it('BareRepoRefChip：冷转正用 morphOnMount、切号即时清旧、热缓存遇瞬态失败保留 SWR', async () => {
    let resolveQuery!: (v: { notModified: boolean; etag: string; payloadJson: string; staleAfterMs: number; errorReason?: string }) => void;
    const querySpy = vi.spyOn(usePluginStore.getState(), 'queryPluginData').mockImplementation(
      () => new Promise((resolve) => { resolveQuery = resolve; }),
    );

    const baseProps = {
      number: 607,
      pluginId: 'verdor-github',
      pluginLinkRules: GITHUB_RULES,
      workspaceRoot: '/ws/verdor',
      'data-sd-animate': 'true',
      style: { '--sd-delay': '40ms' } as React.CSSProperties,
      children: '#607',
    };
    const coldHarness = mountHookHarness(hookBridge, InnerBareRepoRefChip, baseProps);
    expect(findElement(coldHarness.getTree(), (e) => e.type === 'code')?.props['data-sd-animate']).toBe('true');

    // 冷查询命中：通过 InlineLabel.morphOnMount=true 柔焦（零 CSS class 残留），并剥离过期 data-sd-animate
    resolveQuery({ notModified: false, etag: 'etag-607', payloadJson: BARE_REF_PAYLOAD, staleAfterMs: 30_000 });
    await Promise.resolve();
    await Promise.resolve();
    coldHarness.rerender();

    const hoverEl = findElement(coldHarness.getTree(), (e) => e.props.bareTrigger === true);
    expect(hoverEl?.props['data-sd-animate']).toBeUndefined();
    expect(hoverEl?.props.style).toBeUndefined();
    const labelEl = findElement(coldHarness.getTree(), (e) => e.type === InlineLabel);
    expect(labelEl?.props.morphOnMount).toBe(true);
    expect(labelEl?.props.className).toBeUndefined();
    expect(labelEl?.props.morphOnChange).toBe(true);

    // 切换为冷编号 #608：同帧立即清空 #607 旧候选回归 <code>，绝不串号渲染
    coldHarness.rerender({ ...baseProps, number: 608, children: '#608' });
    expect(findElement(coldHarness.getTree(), (e) => e.type === 'code')).not.toBeNull();
    expect(findElement(coldHarness.getTree(), (e) => e.type === InlineLabel)).toBeNull();
    coldHarness.unmount();

    // 热缓存命中 + 后台刷新瞬态失败（errorReason）：首帧直出且 morphOnMount=false，失败后保留 SWR 胶囊
    const cacheKey = buildPluginDataSliceCacheKey({
      nodeKey: 'local',
      workspaceScope: '/ws/verdor',
      pluginId: 'verdor-github',
      dataKey: 'ref:lookup',
      paramsJson: JSON.stringify({ number: 607 }),
    });
    sharedPluginDataSliceCache.set({
      key: cacheKey,
      nodeKey: 'local',
      workspaceScope: '/ws/verdor',
      pluginId: 'verdor-github',
      dataKey: 'ref:lookup',
      paramsJson: JSON.stringify({ number: 607 }),
      etag: 'etag-607',
      payloadJson: BARE_REF_PAYLOAD,
      staleAfterMs: 30_000,
      fetchedAtMs: Date.now(),
    });
    querySpy.mockResolvedValue({
      notModified: false,
      etag: '',
      payloadJson: '',
      staleAfterMs: 0,
      errorReason: 'rate_limited',
    });

    const warmHarness = mountHookHarness(hookBridge, InnerBareRepoRefChip, {
      number: 607,
      pluginId: 'verdor-github',
      pluginLinkRules: GITHUB_RULES,
      workspaceRoot: '/ws/verdor',
      children: '#607',
    });
    const warmLabel = findElement(warmHarness.getTree(), (e) => e.type === InlineLabel);
    expect(warmLabel?.props.morphOnMount).toBe(false);
    expect(warmLabel?.props.className).toBeUndefined();

    await Promise.resolve();
    await Promise.resolve();
    warmHarness.rerender();
    expect(findElement(warmHarness.getTree(), (e) => e.type === InlineLabel)).not.toBeNull();
    warmHarness.unmount();
  });

  it('ResolvedSmartThreadLink：外链升格走 morphOnMount；超 48 字符流式分段裸 URL 直接显示语义短名', () => {
    const longUrl = 'https://github.com/VerdorAI/VerdorDesktop/pull/607';
    const webRoute = classifyLinkTarget(longUrl, { pluginLinkRules: [], webLinkPreviewEnabled: true });
    const pluginRoute = classifyLinkTarget(longUrl, { pluginLinkRules: GITHUB_RULES, webLinkPreviewEnabled: true });
    if (webRoute.kind === 'incomplete' || pluginRoute.kind === 'incomplete') throw new Error('unexpected incomplete');

    const cache = new LinkPreviewCache();
    const harness = mountHookHarness(hookBridge, ResolvedSmartThreadLink, {
      href: longUrl,
      route: webRoute,
      hostId: 'local',
      workspaceRoot: '/ws/verdor',
      webPreviewEnabled: true,
      'data-sd-animate': 'true',
      cache,
      children: longUrl as React.ReactNode,
    });
    expect(findElement(harness.getTree(), (e) => e.props['data-slot'] === 'external-link-inline')).not.toBeNull();

    // 规则到达升格为插件胶囊：走 WAAPI morphOnMount（无 CSS class），同时传入 streamBlurPlugin 拆分的 <span data-sd-animate>
    harness.rerender({
      href: longUrl,
      route: pluginRoute,
      hostId: 'local',
      workspaceRoot: '/ws/verdor',
      webPreviewEnabled: true,
      'data-sd-animate': 'true',
      cache,
      children: React.createElement('span', { 'data-sd-animate': 'true' }, longUrl),
    });

    const hoverEl = findElement(harness.getTree(), (e) => e.props.bareTrigger === true);
    expect(hoverEl?.props['data-sd-animate']).toBeUndefined();
    const labelEl = findElement(harness.getTree(), (e) => e.type === InlineLabel);
    expect(labelEl?.props.morphOnMount).toBe(true);
    expect(labelEl?.props.className).toBeUndefined();
    expect(labelEl?.props.morphOnChange).toBe(true);
    expect(labelEl?.props.children).toBe('VerdorAI/VerdorDesktop #607');
    harness.unmount();
  });

  it('verdor-github-run Action 图标与色调完整映射（含已取消、action-* 别名及 check-circle-2 绿标不串紫）', () => {
    const runUrl = 'https://github.com/VerdorAI/VerdorDesktop/actions/runs/987654';
    const route = classifyLinkTarget(runUrl, { pluginLinkRules: GITHUB_RULES });
    if (route.kind !== 'plugin') throw new Error('expected plugin route');

    const cases = [
      { badge: { text: '成功', tone: 'primary' as const, icon: 'play' }, icon: 'check-circle-2', tone: 'success' },
      { badge: { text: '通过', tone: 'primary' as const, icon: 'check-circle-2' }, icon: 'check-circle-2', tone: 'success' },
      { badge: { text: '失败', tone: 'destructive' as const, icon: 'play' }, icon: 'x-circle', tone: 'danger' },
      { badge: { text: '运行中', tone: 'amber' as const, icon: 'play' }, icon: 'loader-2', tone: 'amber' },
      { badge: { text: '已取消', tone: 'muted' as const, icon: 'play' }, icon: 'minus-circle', tone: 'muted' },
      { badge: { text: 'Action', tone: 'muted' as const, icon: 'play' }, icon: 'play', tone: undefined },
    ];

    for (const tc of cases) {
      const pres = resolveLabelPresentation({
        route,
        markdownText: runUrl,
        canDirectOpenPlugin: true,
        card: makeCard({
          label: 'VerdorAI/VerdorDesktop',
          end: '#1938',
          badges: [tc.badge],
          openViewId: 'run-VerdorAI/VerdorDesktop#987654',
          openSheet: true,
        }),
      });
      expect(pres.leadingIcon).toBe(tc.icon);
      expect(pres.leadingIconTone).toBe(tc.tone);
      const html = renderToStaticMarkup(React.createElement(InlineLabel, { presentation: pres }));
      expect(html).toContain(`data-leading-icon="${tc.icon}"`);
      if (tc.icon === 'loader-2') expect(html).toContain('verdor-inline-label__spin');
    }

    // 验证 action-pass / action-fail / action-pending / action-skipped 别名直出对应语义 SVG 而非回退 Link2
    for (const alias of ['action-pass', 'action-fail', 'action-pending', 'action-skipped']) {
      const html = renderToStaticMarkup(
        React.createElement(InlineLabel, {
          presentation: {
            kind: 'plugin',
            leadingIcon: alias,
            displayName: 'VerdorDesktop #1938',
            trailing: null,
            tone: 'plugin',
            targetKey: runUrl,
          },
        }),
      );
      expect(html).toContain(`data-leading-icon="${alias}"`);
      if (alias === 'action-pending') expect(html).toContain('verdor-inline-label__spin');
    }
  });
});

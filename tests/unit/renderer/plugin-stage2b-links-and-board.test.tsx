// @vitest-environment node
/**
 * `plan/0087` Stage 4.3（Part 2）：四套主题绛梅紫棠独立插件胶囊色、`SmartThreadLink` 左键 0ms 直开插件 Sheet
 * （绝不开浏览器）、`RightSideCardHeader` 拖拽悬停 320ms 自动切看板 Tab、以及 `PluginStatusCard` 动态落槽 /
 * 拖拽人工登记 / `lifecycle` 折叠 / 点击直开 Sheet 单元测试。
 */

import fs from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import { normalizePluginInfo } from '@shared/types/index';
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
    useSyncExternalStore: ((sub: Parameters<typeof actual.useSyncExternalStore>[0], getSnap: () => unknown, getServer?: () => unknown) =>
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

import { resetLabelDragManagerForTests, startPendingLabelDrag } from '@/components/label-drag';
import type { LiveBoardStatusItem } from '@/entities/live-overview';
import {
  InlineLabel,
  LinkHoverCard,
  LinkPreviewCache,
  SmartThreadLink,
  classifyLinkTarget,
} from '@/features/link-preview';
import { buildPluginLinkRulesFromPlugins } from '@/features/link-preview/linkPatterns';
import { createInlineLabelPresentation } from '@/features/link-preview/resolveLabelPresentation';
import { ResolvedSmartThreadLink } from '@/features/link-preview/SmartThreadLink';
import { PluginStatusCard } from '@/features/right-side/board/PluginStatusCard';
import { RightSideCardHeader } from '@/features/right-side/RightSideCardHeader';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform';
import { useBrowserStore } from '@/stores/browser.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useUiStore } from '@/stores/ui.store';

function installFakeWindowForDrag() {
  const handlers = new Map<string, Set<EventListener>>();
  const win = {
    innerWidth: 1440,
    innerHeight: 900,
    addEventListener: (type: string, fn: EventListener) => {
      if (!handlers.has(type)) handlers.set(type, new Set());
      handlers.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: EventListener) => {
      handlers.get(type)?.delete(fn);
    },
    dispatch: (type: string, init: Record<string, unknown>) => {
      const ev = { type, preventDefault: () => {}, stopPropagation: () => {}, ...init };
      for (const fn of handlers.get(type) ?? []) fn(ev as unknown as Event);
    },
    setTimeout: (...args: Parameters<typeof globalThis.setTimeout>) => globalThis.setTimeout(...args),
    clearTimeout: (...args: Parameters<typeof globalThis.clearTimeout>) => globalThis.clearTimeout(...args),
  };
  vi.stubGlobal('window', win);
  return win;
}

function setupGithubV2Plugin() {
  const plugin = normalizePluginInfo({
    pluginId: 'verdor-github',
    displayName: 'GitHub',
    version: '0.2.0',
    source: 'builtin',
    runtimeKind: 'builtin',
    state: 'ready',
    trusted: true,
    enabled: true,
    supportsBoardTracking: true,
    abilitiesProvides: ['ui.right_side@v1', 'ui.sdui@v1', 'link.card@v1', 'board.status@v1'],
    rightSide: {
      register: true,
      title: 'GitHub',
      icon: 'GitPullRequest',
      uiMode: 'declarative',
      sheetEnabled: true,
      sheetPolicy: 'sheet-on-select',
      defaultWidthRatio: 0.72,
      chromeMode: 'edge',
      keepAlive: true,
    },
    links: [
      {
        id: 'gh-pr',
        patterns: ['https://github.com/{owner}/{repo}/pull/{number}'],
        icon: 'GitPullRequest',
        openViewIdTemplate: 'pr-{{owner}}/{{repo}}#{{number}}',
        openSheet: true,
      },
    ],
  });
  usePluginStore.setState({ plugins: [plugin], pluginsEnabled: true });
  useUiStore.getState().registerRightSidePluginSlot({
    pluginId: 'verdor-github',
    register: true,
    title: 'GitHub',
    icon: 'GitPullRequest',
    sheet: { enabled: true, policy: 'sheet-on-select', defaultWidthRatio: 0.72 },
    chromeMode: 'edge',
    keepAlive: true,
    supportsBoardTracking: true,
  });
  return plugin;
}

describe('Stage 2B.5 & 2B.6 · 插件胶囊独立配色、左键直开 Sheet 与实况看板双向状态登记', () => {
  beforeEach(() => {
    hookBridge.current = null;
    resetLabelDragManagerForTests();
    resetVerdorClientForTests();
    usePluginStore.getState().reset();
    useUiStore.getState().reset();
  });

  afterEach(() => {
    hookBridge.current = null;
    resetLabelDragManagerForTests();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('四套主题 CSS 定义绛梅紫棠 --label-plugin（浅 #8e3562 / 暗 #e095bc）且 SDUI 原语零业务插件 ID 硬编码', () => {
    const themesDir = path.resolve(process.cwd(), 'src/renderer/styles/themes');
    for (const file of ['qinqi-seal-light.css', 'moon-grove-light.css']) {
      const css = fs.readFileSync(path.join(themesDir, file), 'utf8');
      expect(css).toContain('--label-plugin: #8e3562;');
      expect(css).toContain('--label-plugin-indigo: #7b3d8f;');
    }
    for (const file of ['qinqi-seal-dark.css', 'moon-grove-dark.css']) {
      const css = fs.readFileSync(path.join(themesDir, file), 'utf8');
      expect(css).toContain('--label-plugin: #e095bc;');
      expect(css).toContain('--label-plugin-indigo: #d29ce6;');
    }
    const primitivesDir = path.resolve(process.cwd(), 'src/renderer/features/plugins/sdui/primitives');
    for (const name of fs.readdirSync(primitivesDir)) {
      if (!name.endsWith('.ts') && !name.endsWith('.tsx')) continue;
      const src = fs.readFileSync(path.join(primitivesDir, name), 'utf8');
      expect(src).not.toMatch(/pluginId\s*===\s*['"]verdor-github['"]/);
    }
  });

  it('SmartThreadLink：插件链接渲染绛梅紫棠胶囊并携带 pluginEntity，左键点击 0ms 直开插件 Sheet 且严禁调用浏览器', () => {
    const plugin = setupGithubV2Plugin();
    const openBrowserSpy = vi
      .spyOn(useBrowserStore.getState(), 'openUrlInRightBrowser')
      .mockImplementation(() => {});

    const url = 'https://github.com/VerdorAI/VerdorDaemon/pull/251';
    const cache = new LinkPreviewCache();
    const html = renderToStaticMarkup(
      <SmartThreadLink href={url} cache={cache}>
        {url}
      </SmartThreadLink>,
    );
    expect(html).toContain('VerdorAI/VerdorDaemon');
    expect(html).toContain('data-slot="inline-label-ref-suffix"');
    expect(html).toContain('#251');
    expect(html).toContain('verdor-inline-label--plugin');
    expect(html).toContain('data-label-tone="plugin"');
    expect(html).not.toContain('data-slot="inline-label-trailing-icon"');

    const route = classifyLinkTarget(url, {
      pluginLinkRules: buildPluginLinkRulesFromPlugins([plugin], true),
    });
    expect(route.kind).toBe('plugin');
    if (route.kind !== 'plugin') return;

    const harness = mountHookHarness(hookBridge, ResolvedSmartThreadLink, {
      href: url,
      route,
      hostId: 'local',
      workspaceRoot: '/ws/repo',
      webPreviewEnabled: true,
      cache,
      children: url,
    });
    const inlineLabelEl = findElement(harness.getTree(), (el) => el.type === InlineLabel);
    expect(inlineLabelEl?.props.draggablePayload).toMatchObject({
      pluginEntity: {
        pluginId: 'verdor-github',
        canonicalUrl: url,
        openViewId: 'pr-VerdorAI/VerdorDaemon#251',
      },
    });

    const hoverCardEl = findElement(harness.getTree(), (el) => el.type === LinkHoverCard);
    let prevented = false;
    (hoverCardEl!.props.onLinkClick as (e: unknown) => void)({
      button: 0,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      defaultPrevented: false,
      preventDefault: () => {
        prevented = true;
      },
    });
    expect(prevented).toBe(true);
    expect(openBrowserSpy).not.toHaveBeenCalled();
    expect(useUiStore.getState().panes[0]).toMatchObject({
      activePluginTabId: 'plugin:verdor-github',
      selectedItemPath: 'pr-VerdorAI/VerdorDaemon#251',
      sheetOpen: true,
    });
  });

  it('PluginStatusCard & RightSideCardHeader：悬停 320ms 自动切看板、空态动态显现虚线落槽并松手人工登记', () => {
    vi.useFakeTimers();
    const win = installFakeWindowForDrag();
    setupGithubV2Plugin();

    const trackMock = vi.fn(async () => ({ ok: true, item: null, items: [] }));
    setVerdorClientForTests({ trackPluginBoardStatus: trackMock } as unknown as VerdorClient);

    expect(
      renderToStaticMarkup(<PluginStatusCard items={[]} workspaceRoot="/ws/repo" sessionId="s1" />),
    ).toBe('');

    // 启动携带 pluginEntity 的拖拽
    const prUrl = 'https://github.com/VerdorAI/VerdorDaemon/pull/251';
    const rect = { left: 100, top: 200, width: 140, height: 24 };
    startPendingLabelDrag(
      {
        button: 0, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false,
        pointerId: 1, clientX: 120, clientY: 210,
        currentTarget: { getBoundingClientRect: () => rect },
        preventDefault: () => {},
      } as unknown as React.PointerEvent<HTMLElement>,
      {
        sourceId: 'thread-link-pr-251',
        presentation: createInlineLabelPresentation({
          kind: 'plugin', displayName: 'VerdorDaemon #251', targetKey: prUrl, tone: 'plugin', trailing: null,
        }),
        chipPayload: {
          targetKey: prUrl,
          displayName: 'VerdorDaemon #251',
          pluginEntity: {
            pluginId: 'verdor-github', canonicalUrl: prUrl,
            targetKey: 'pr:VerdorAI/VerdorDaemon#251', openViewId: 'pr-VerdorAI/VerdorDaemon#251',
          },
        },
      },
    );
    win.dispatch('pointermove', { pointerId: 1, clientX: 160, clientY: 220 });

    // RightSideCardHeader：当前在 files 页签，拖拽悬停在 board 页签上满 320ms 自动切至 board
    useUiStore.getState().openModuleInPane(0, 'board');
    useUiStore.getState().openModuleInPane(0, 'files');
    const headerProps = {
      paneIdx: 0 as const, pane: useUiStore.getState().panes[0], effectiveActiveTab: 'files' as const,
      registeredPluginSlots: [], activePluginSlot: null, isMobileViewport: false,
      isMobileFullscreenSheet: false, headerTitleRef: { current: null },
    };
    const headerHarness = mountHookHarness(hookBridge, RightSideCardHeader, headerProps);
    const boardTabEl = findElement(headerHarness.getTree(), (el) => el.props?.['data-tab-id'] === 'board');
    (boardTabEl!.props.onPointerEnter as () => void)();
    headerHarness.rerender(headerProps);
    vi.advanceTimersByTime(330);
    expect(useUiStore.getState().panes[0].activeTab).toBe('board');

    // 空态浮现虚线承接落槽并在松手时人工登记
    expect(
      renderToStaticMarkup(<PluginStatusCard items={[]} workspaceRoot="/ws/repo" sessionId="s1" />),
    ).toContain('data-slot="board-status-drop-slot"');

    const harness = mountHookHarness(hookBridge, PluginStatusCard, {
      items: [],
      workspaceRoot: '/ws/repo',
      sessionId: 's1',
    });
    const dropContainer = findElement(
      harness.getTree(),
      (el) => el.props?.['data-slot'] === 'board-status-drop-container',
    );
    (dropContainer as unknown as { ref: { current: unknown } }).ref.current = {
      isConnected: true,
      getBoundingClientRect: () => ({ left: 980, top: 140, width: 320, height: 110 }),
    };
    win.dispatch('pointermove', { pointerId: 1, clientX: 1060, clientY: 180 });
    win.dispatch('pointerup', { pointerId: 1, clientX: 1060, clientY: 180 });

    expect(trackMock).toHaveBeenCalledWith(
      expect.objectContaining({
        pluginId: 'verdor-github',
        workspaceRoot: '/ws/repo',
        sessionId: 's1',
        source: 'manual',
        targetKey: 'pr:VerdorAI/VerdorDaemon#251',
      }),
    );
  });

  it('PluginStatusCard：manual > mcp 排序、lifecycle=completed 折叠且点击状态行 0ms 直开 Sheet（不开浏览器）', () => {
    setupGithubV2Plugin();
    const openBrowserSpy = vi
      .spyOn(useBrowserStore.getState(), 'openUrlInRightBrowser')
      .mockImplementation(() => {});

    const items: LiveBoardStatusItem[] = [
      {
        pluginId: 'verdor-github', id: 'pr:101', label: '#101 AI 读取项', value: '开放', tone: 'primary',
        detail: 'VerdorAI/VerdorDaemon', actionId: '', lifecycle: 'active', trackSource: 'mcp',
        openViewId: 'pr-VerdorAI/VerdorDaemon#101', openSheet: true, removable: true,
      },
      {
        pluginId: 'verdor-github', id: 'pr:251', label: '#251 人工置顶项', value: '开放', tone: 'primary',
        detail: 'VerdorAI/VerdorDaemon', actionId: '', lifecycle: 'active', trackSource: 'manual',
        canonicalUrl: 'https://github.com/VerdorAI/VerdorDaemon/pull/251',
        openViewId: 'pr-VerdorAI/VerdorDaemon#251', openSheet: true, removable: true,
      },
      {
        pluginId: 'verdor-github', id: 'pr:88', label: '#88 已合并历史项', value: 'v2', tone: 'muted',
        detail: 'VerdorAI/VerdorDaemon', actionId: '', lifecycle: 'completed', trackSource: 'mcp',
        openViewId: 'pr-VerdorAI/VerdorDaemon#88', openSheet: true, removable: true,
      },
    ];

    const html = renderToStaticMarkup(
      <PluginStatusCard items={items} workspaceRoot="/ws/repo" sessionId="s1" />,
    );
    expect(html.indexOf('#251 人工置顶项')).toBeLessThan(html.indexOf('#101 AI 读取项'));
    expect(html).toContain('人工登记');
    expect(html).toContain('AI 关联');
    expect(html).toContain('data-slot="board-completed"');
    expect(html).not.toContain('#88 已合并历史项');

    const harness = mountHookHarness(hookBridge, PluginStatusCard, {
      items, workspaceRoot: '/ws/repo', sessionId: 's1', paneIdx: 0,
    });
    const treeEl = harness.getTree() as React.ReactElement<{ children?: React.ReactElement<{ children?: React.ReactNode[] }> }> | null;
    const rows = (treeEl?.props?.children?.props?.children ?? []) as React.ReactElement[];
    const firstRowEl = Array.isArray(rows[1]) ? rows[1][0] : null;
    expect(firstRowEl).not.toBeNull();
    const rowHarness = mountHookHarness(
      hookBridge,
      firstRowEl!.type as React.FC<Record<string, unknown>>,
      firstRowEl!.props as Record<string, unknown>,
    );
    const firstHoverCard = findElement(rowHarness.getTree(), (el) => el.type === LinkHoverCard);
    expect(firstHoverCard).not.toBeNull();
    (firstHoverCard!.props.onLinkClick as (e: unknown) => void)({
      target: null, preventDefault: () => {}, stopPropagation: () => {},
    });

    expect(openBrowserSpy).not.toHaveBeenCalled();
    expect(useUiStore.getState().panes[0]).toMatchObject({
      activePluginTabId: 'plugin:verdor-github',
      selectedItemPath: 'pr-VerdorAI/VerdorDaemon#251',
      sheetOpen: true,
    });
  });
});

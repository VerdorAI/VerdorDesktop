// @vitest-environment node
/**
 * `plan/0087` Stage 4.3（Part 1A）：开放注册式 RSide `<React.Activity>` 保活池、
 * `sheet-on-select` 默认严格合拢、`chromeMode: "edge"` 全出血两栏 `${viewId}:rail` 共享状态、
 * 0ms 乐观展开 Sheet 与 SWR 零闪烁刷新单元测试。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import { normalizePluginInfo, normalizePluginViewDocument } from '@shared/types/index';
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

import { PluginPaneContent } from '@/features/plugins/PluginPaneContent';
import { SduiRenderer } from '@/features/plugins/sdui/SduiRenderer';
import {
  buildPluginViewCacheKey,
  sharedPluginDataSliceCache,
  sharedPluginViewCache,
} from '@/features/plugins/sdui/viewCache';
import { RightPluginSlotPane } from '@/features/right-side/RightPluginSlotPane';
import { RightSideCard } from '@/features/right-side/RightSideCard';
import { MotionFeatureBoundary } from '@/lib/motion';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform';
import { usePluginStore } from '@/stores/plugin.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

function registerEdgePlugin(pluginId = 'code-host') {
  const info = normalizePluginInfo({
    pluginId,
    displayName: 'Code Host',
    version: '0.2.0',
    source: 'builtin',
    runtimeKind: 'builtin',
    state: 'ready',
    trusted: true,
    enabled: true,
    abilitiesProvides: ['ui.right_side@v1', 'ui.sdui@v1', 'board.status@v1'],
    rightSide: {
      register: true,
      title: 'Code Host',
      icon: 'GitPullRequest',
      uiMode: 'declarative',
      sheetEnabled: true,
      sheetPolicy: 'sheet-on-select',
      defaultWidthRatio: 0.72,
      chromeMode: 'edge',
      keepAlive: true,
    },
  });
  usePluginStore.setState({ plugins: [info], pluginsEnabled: true });
  useUiStore.getState().registerRightSidePluginSlot({
    pluginId,
    register: true,
    title: 'Code Host',
    icon: 'GitPullRequest',
    sheet: { enabled: true, policy: 'sheet-on-select', defaultWidthRatio: 0.72 },
    chromeMode: 'edge',
    keepAlive: true,
    supportsBoardTracking: true,
  });
  return info;
}

describe('Stage 2B.1 & 2B.2 · RSide Activity 保活池、edge 两栏语境轨与 0ms 乐观展开 / SWR', () => {
  beforeEach(() => {
    hookBridge.current = null;
    resetVerdorClientForTests();
    sharedPluginViewCache.clear();
    sharedPluginDataSliceCache.clear();
    usePluginStore.getState().reset();
    useUiStore.getState().reset();
    useWorkspaceStore.getState().reset();
    useWorkspaceStore.setState({ workspaceRoot: '/ws/repo' });
  });

  afterEach(() => {
    hookBridge.current = null;
    vi.restoreAllMocks();
  });

  it('RightSideCard：keepAlive 插件槽位默认严格合拢，切回内置标签期间保持 Activity 挂载，关闭标签后立即回收', () => {
    registerEdgePlugin('code-host');
    useUiStore.getState().openPluginInPane(0, 'code-host');

    const activeHtml = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <RightSideCard paneIdx={0} viewportWidth={1440} />
      </MotionFeatureBoundary>,
    );
    expect(activeHtml).toContain('data-slot="right-plugin-keepalive-slot"');
    expect(activeHtml).toContain('data-keepalive-active="true"');
    expect(activeHtml).toContain('data-sheet-open="false"');
    expect(activeHtml).not.toContain('data-slot="right-plugin-sheet"');

    useUiStore.getState().openModuleInPane(0, 'files');
    const hiddenHtml = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <RightSideCard paneIdx={0} viewportWidth={1440} />
      </MotionFeatureBoundary>,
    );
    expect(useUiStore.getState().panes[0].openPluginTabs).toContain('plugin:code-host');
    expect(hiddenHtml).not.toContain('data-keepalive-active="true"');

    useUiStore.getState().closePluginTabInPane(0, 'code-host');
    expect(useUiStore.getState().panes[0].openPluginTabs).not.toContain('plugin:code-host');
  });

  it('RightPluginSlotPane & PluginPaneContent：chromeMode=edge 无双收起栏、0ms 乐观展开、SWR 脉搏、:rail 共享状态与 ui_navigate', () => {
    registerEdgePlugin('code-host');
    const slot = useUiStore.getState().rightSidePluginSlots['plugin:code-host']!;

    useUiStore.getState().openPluginInPane(0, 'code-host');
    const compactHtml = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <RightPluginSlotPane
          paneIdx={0}
          pane={useUiStore.getState().panes[0]}
          slot={slot}
          isMobileViewport={false}
        />
      </MotionFeatureBoundary>,
    );
    expect(compactHtml).toContain('data-chrome-mode="edge"');
    expect(compactHtml).not.toContain('data-plugin-open-sheet-trigger');
    expect(compactHtml).not.toContain('data-slot="right-plugin-sheet"');

    // 0ms 乐观展开 Sheet：远端未水合前先展示乐观标题骨架，且无二级收起顶栏
    useUiStore.getState().openPluginInPane(0, 'code-host', {
      viewId: 'pr-251',
      openSheet: true,
      optimisticTitle: '#251 开放插件 RSide v2',
      optimisticSubtitle: 'feat/rside-v2 → main',
    });
    const optimisticHtml = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <RightPluginSlotPane
          paneIdx={0}
          pane={useUiStore.getState().panes[0]}
          slot={slot}
          isMobileViewport={false}
        />
      </MotionFeatureBoundary>,
    );
    expect(optimisticHtml).toContain('data-slot="right-plugin-sheet"');
    expect(optimisticHtml).toContain('data-contextual-rail="true"');
    expect(optimisticHtml).toContain('data-slot="plugin-optimistic-sheet"');
    expect(optimisticHtml).toContain('#251 开放插件 RSide v2');
    expect(optimisticHtml).not.toContain('收起详情');

    // SWR 刷新脉搏 + :rail 与主 Sheet 共享 localViewState + ui_navigate 本地跳页
    const sheetKey = buildPluginViewCacheKey('local', '/ws/repo', 'code-host', 'pr-251', 'sheet');
    const railKey = buildPluginViewCacheKey('local', '/ws/repo', 'code-host', 'pr-251:rail', 'compact');
    usePluginStore.setState((prev) => ({
      views: {
        ...prev.views,
        [sheetKey]: {
          key: sheetKey,
          daemonId: 'local',
          workspaceScope: '/ws/repo',
          pluginId: 'code-host',
          viewId: 'pr-251',
          slot: 'sheet',
          layoutHash: 'lh-s',
          dataRev: 1,
          document: normalizePluginViewDocument({
            viewId: 'pr-251',
            chromeMode: 'edge',
            root: { id: 'tab-echo', kind: 'text', text: '激活页签：{{subTab}}' },
          })!,
          state: { subTab: 'changes' },
          updatedAt: Date.now(),
        },
        [railKey]: {
          key: railKey,
          daemonId: 'local',
          workspaceScope: '/ws/repo',
          pluginId: 'code-host',
          viewId: 'pr-251:rail',
          slot: 'compact',
          layoutHash: 'lh-r',
          dataRev: 1,
          document: normalizePluginViewDocument({
            viewId: 'pr-251:rail',
            chromeMode: 'edge',
            root: { id: 'rail-seg', kind: 'text', text: 'rail' },
          })!,
          state: { subTab: 'changes' },
          updatedAt: Date.now(),
        },
      },
      revalidatingByViewKey: { [sheetKey]: true },
    }));

    const swrHtml = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <PluginPaneContent pluginId="code-host" slot="sheet" viewId="pr-251" edgeChrome />
      </MotionFeatureBoundary>,
    );
    expect(swrHtml).toContain('data-revalidating="true"');
    expect(swrHtml).toContain('data-slot="plugin-pane-revalidating-bar"');
    expect(swrHtml).toContain('激活页签：changes');

    setVerdorClientForTests({
      getPluginView: vi.fn(async () => ({
        notModified: true,
        layoutUnchanged: true,
        document: null,
        patches: [],
      })),
    } as unknown as VerdorClient);

    const railHarness = mountHookHarness(hookBridge, PluginPaneContent, {
      pluginId: 'code-host',
      slot: 'compact',
      viewId: 'pr-251:rail',
      sharedStateViewId: 'pr-251',
      edgeChrome: true,
    });
    const sduiEl = findElement(railHarness.getTree(), (el) => el.type === SduiRenderer);
    expect(sduiEl).not.toBeNull();
    (sduiEl!.props.onStateChange as (k: string, v: unknown) => void)('subTab', 'commits');
    expect(usePluginStore.getState().views[sheetKey]?.state.subTab).toBe('commits');

    (sduiEl!.props.onAction as (req: unknown) => void)({
      actionId: 'nav_commit',
      actionKind: 'open_sheet',
      payloadJson: JSON.stringify({ viewId: 'commit-951e094', title: '951e094 feat' }),
    });
    expect(useUiStore.getState().panes[0]).toMatchObject({
      selectedItemPath: 'commit-951e094',
      sheetOpen: true,
    });

    (sduiEl!.props.onAction as (req: unknown) => void)({
      actionId: 'close',
      actionKind: 'close_sheet',
      payloadJson: '{}',
    });
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);
  });
});

// @vitest-environment node
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Node SSR 环境下代理 zustand.create，令 renderToStaticMarkup 实时读取最新 store.getState()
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

import { RightSideCardHeader } from '@/features/right-side/RightSideCardHeader';
import {
  useUiStore,
  type PluginTabId,
  type RightPaneState,
  type RightSidePluginSlot,
} from '@/stores/ui.store';

function createPaneState(overrides: Partial<RightPaneState> = {}): RightPaneState {
  return {
    openTabs: ['git', 'files'],
    activeTab: 'files',
    openPluginTabs: [],
    activePluginTabId: null,
    sheetOpen: false,
    selectedItemPath: null,
    selectedItemRoot: null,
    openFileTabs: [],
    fsViewMode: 'source',
    fsFilter: '',
    customSheetWidth: null,
    ...overrides,
  };
}

function renderHeader(
  pane: RightPaneState,
  options?: {
    effectiveActiveTab?: RightPaneState['activeTab'] | PluginTabId | null;
    registeredPluginSlots?: readonly RightSidePluginSlot[];
    activePluginSlot?: RightSidePluginSlot | null;
  },
): string {
  const headerTitleRef = React.createRef<HTMLDivElement>();
  return renderToStaticMarkup(
    <RightSideCardHeader
      paneIdx={0}
      pane={pane}
      effectiveActiveTab={
        options && 'effectiveActiveTab' in options
          ? (options.effectiveActiveTab ?? null)
          : pane.activeTab
      }
      registeredPluginSlots={options?.registeredPluginSlots ?? []}
      activePluginSlot={options?.activePluginSlot ?? null}
      isMobileViewport={false}
      isMobileFullscreenSheet={false}
      inlineDetail={false}
      headerTitleRef={headerTitleRef}
    />,
  );
}

describe('RightSideCardHeader 双加号协作模块入口', () => {
  afterEach(() => {
    useUiStore.setState({ rightSidePluginSlots: {} });
  });

  it('有已打开内置模块标签时，在标签末尾渲染行内加号并保留右侧常驻加号', () => {
    const html = renderHeader(createPaneState());

    const tablistStart = html.indexOf('data-pane-tablist="0"');
    const filesTabIndex = html.indexOf('data-tab-id="files"');
    const inlineAddIndex = html.indexOf('data-slot="right-side-tab-add-btn"');
    const toolbarAddIndex = html.indexOf('data-slot="right-side-toolbar-add-btn"');
    const rightCloseIndex = html.indexOf('data-right-close="true"');

    expect(tablistStart).toBeGreaterThan(-1);
    expect(filesTabIndex).toBeGreaterThan(tablistStart);
    expect(inlineAddIndex).toBeGreaterThan(filesTabIndex);
    expect(toolbarAddIndex).toBeGreaterThan(inlineAddIndex);
    expect(rightCloseIndex).toBeGreaterThan(toolbarAddIndex);

    // 行内加号位于 tablist 内部末尾且不带 data-tab-id，避免干扰页签拖拽排序快照
    const tablistCloseIndex = html.indexOf('</div><div class="flex shrink-0 items-center gap-0.5">', tablistStart);
    expect(tablistCloseIndex).toBeGreaterThan(inlineAddIndex);
    expect(toolbarAddIndex).toBeGreaterThan(tablistCloseIndex);

    const tabIdMatches = html.match(/data-tab-id="/g) ?? [];
    expect(tabIdMatches).toHaveLength(2);

    expect(html).toContain('data-picker-placement="inline"');
    expect(html).toContain('data-picker-placement="trailing"');
  });

  it('仅打开已注册插件标签时，行内加号紧跟在插件标签后并保留右侧加号', () => {
    const pluginTabId: PluginTabId = 'plugin:demo-plugin';
    const slot: RightSidePluginSlot = {
      tabId: pluginTabId,
      pluginId: 'demo-plugin',
      title: '演示扩展',
      description: '扩展描述',
      icon: 'puzzle',
      register: true,
      sheet: {
        enabled: true,
        policy: 'sheet-on-select',
        defaultWidthRatio: 0.6,
      },
    };
    useUiStore.setState({ rightSidePluginSlots: { [pluginTabId]: slot } });

    const html = renderHeader(
      createPaneState({
        openTabs: [],
        activeTab: null,
        openPluginTabs: [pluginTabId],
        activePluginTabId: pluginTabId,
      }),
      {
        effectiveActiveTab: pluginTabId,
        registeredPluginSlots: [slot],
        activePluginSlot: slot,
      },
    );

    const pluginTabIndex = html.indexOf(`data-tab-id="${pluginTabId}"`);
    const inlineAddIndex = html.indexOf('data-slot="right-side-tab-add-btn"');
    const toolbarAddIndex = html.indexOf('data-slot="right-side-toolbar-add-btn"');

    expect(pluginTabIndex).toBeGreaterThan(-1);
    expect(inlineAddIndex).toBeGreaterThan(pluginTabIndex);
    expect(toolbarAddIndex).toBeGreaterThan(inlineAddIndex);
  });

  it('仅存在未注册的失效插件标签时，视作无可见标签且不渲染孤立行内加号', () => {
    const pluginTabId: PluginTabId = 'plugin:hidden-plugin';
    const hiddenSlot: RightSidePluginSlot = {
      tabId: pluginTabId,
      pluginId: 'hidden-plugin',
      title: '隐藏扩展',
      register: false,
      sheet: {
        enabled: false,
        policy: 'locked-compact',
      },
    };
    useUiStore.setState({ rightSidePluginSlots: { [pluginTabId]: hiddenSlot } });

    const html = renderHeader(
      createPaneState({
        openTabs: [],
        activeTab: null,
        openPluginTabs: [pluginTabId],
        activePluginTabId: null,
      }),
      { effectiveActiveTab: null },
    );

    expect(html).not.toContain('data-slot="right-side-tab-add-btn"');
    expect(html).toContain('data-slot="right-side-toolbar-add-btn"');
  });

  it('无任何可见标签（启动台空态）时仅保留右侧常驻加号，不渲染孤立行内加号', () => {
    const html = renderHeader(
      createPaneState({
        openTabs: [],
        activeTab: null,
        openPluginTabs: [],
        activePluginTabId: null,
      }),
      { effectiveActiveTab: null },
    );

    expect(html).not.toContain('data-slot="right-side-tab-add-btn"');
    expect(html).toContain('data-slot="right-side-toolbar-add-btn"');
  });
});

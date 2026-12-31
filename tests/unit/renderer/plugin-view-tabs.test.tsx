// @vitest-environment node
/**
 * 右侧插件多视图标签页（`openPluginViewTabs`）：
 * 覆盖规范化唯一实体键去重（跨 `pr-`/`issue-`/评论锚点/子路径/`:rail`）、
 * Store 多标签生命周期（打开/切换/关闭回退/实况元信息回写/上限淘汰/跨分栏迁移）
 * 以及 `RightSideCardHeader` 顶部多标签条渲染与同编号多仓消歧。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
import { RightPluginViewTabList } from '@/features/right-side/RightPluginViewTabList';
import {
  MAX_PLUGIN_VIEW_TABS_PER_PLUGIN,
  mergePreferredPluginViewId,
  normalizePluginViewTabIdentity,
  sanitizePluginViewTabTitle,
  useUiStore,
  type RightSidePluginSlot,
} from '@/stores/ui.store';

function registerGithubSlot(pluginId = 'verdor-github'): RightSidePluginSlot {
  return useUiStore.getState().registerRightSidePluginSlot({
    pluginId,
    register: true,
    title: 'GitHub',
    icon: 'github',
    sheet: { enabled: true, policy: 'sheet-on-select', defaultWidthRatio: 0.72 },
    chromeMode: 'edge',
    keepAlive: true,
  });
}

function renderPluginHeader(slot: RightSidePluginSlot, paneIdx: 0 | 1 = 0): string {
  const state = useUiStore.getState();
  const pane = state.panes[paneIdx];
  const headerTitleRef = React.createRef<HTMLDivElement>();
  return renderToStaticMarkup(
    <RightSideCardHeader
      paneIdx={paneIdx}
      pane={pane}
      effectiveActiveTab={slot.tabId}
      registeredPluginSlots={[slot]}
      activePluginSlot={slot}
      isMobileViewport={false}
      isMobileFullscreenSheet={false}
      inlineDetail={false}
      headerTitleRef={headerTitleRef}
    />,
  );
}

describe('plugin-view-tabs · 规范化实体键、多标签状态流与顶栏渲染', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('将同一 PR/Issue 的不同前缀、评论锚点、变更/检查子路径与 :rail 尾缀归一化到唯一实体键，且与 Run/Commit 命名空间严格隔离', () => {
    const variants = [
      'pr-momentstream/engineering-docs#973',
      'pull-MomentStream/engineering-docs#973',
      'issue-momentstream/engineering-docs#973#issuecomment-8212821909',
      'pr-momentstream/engineering-docs#973#discussion_r123456',
      'pr-momentstream/engineering-docs#973/files',
      'pr-momentstream/engineering-docs#973/changes',
      'pr-momentstream/engineering-docs#973?tab=checks',
      'pr-momentstream/engineering-docs#973:rail',
      'momentstream/engineering-docs#973',
    ];

    const keys = new Set(variants.map((v) => normalizePluginViewTabIdentity(v)?.entityKey));
    expect(Array.from(keys)).toEqual(['entity:momentstream/engineering-docs#973']);

    // 高保真视图升级：已打开 PR 不被评论锚点 issue- 或裸引用降级；Commit 保留更长 SHA
    expect(
      mergePreferredPluginViewId(
        'pr-momentstream/engineering-docs#973',
        'issue-momentstream/engineering-docs#973#issuecomment-8212821909',
      ),
    ).toBe('pr-momentstream/engineering-docs#973');
    expect(
      mergePreferredPluginViewId(
        'issue-momentstream/engineering-docs#973',
        'pr-momentstream/engineering-docs#973',
      ),
    ).toBe('pr-momentstream/engineering-docs#973');
    expect(
      mergePreferredPluginViewId(
        'pr-momentstream/engineering-docs#973',
        'momentstream/engineering-docs#973',
      ),
    ).toBe('pr-momentstream/engineering-docs#973');

    const fullSha = '8a96102abcdef0123456789abcdef01234567890';
    expect(
      normalizePluginViewTabIdentity(`commit-momentstream/engineering-docs@${fullSha}`)?.entityKey,
    ).toBe(
      normalizePluginViewTabIdentity('commit-momentstream/engineering-docs@8a96102')?.entityKey,
    );
    expect(
      mergePreferredPluginViewId(
        `commit-momentstream/engineering-docs@${fullSha}`,
        'commit-momentstream/engineering-docs@8a96102',
      ),
    ).toBe(`commit-momentstream/engineering-docs@${fullSha}`);

    // Workflow Run #973 与 PR #973 永不撞车
    expect(
      normalizePluginViewTabIdentity('run-momentstream/engineering-docs#973')?.entityKey,
    ).toBe('run:momentstream/engineering-docs#973');
    expect(normalizePluginViewTabIdentity('main')).toBeNull();
    expect(normalizePluginViewTabIdentity('')).toBeNull();

    // 标题清洗：去除重复前置编号、屏蔽裸 URL / 内联评论锚点引用串 / 占位骨架名
    expect(sanitizePluginViewTabTitle('#973 docs(designs): 隔离边界', '#973', 'GitHub')).toBe(
      'docs(designs): 隔离边界',
    );
    expect(
      sanitizePluginViewTabTitle('engineering-docs#969#issuecomment-8212821909', '#969', 'GitHub'),
    ).toBe('');
    expect(
      sanitizePluginViewTabTitle('https://github.com/momentstream/engineering-docs/pull/973', '#973'),
    ).toBe('');
    expect(sanitizePluginViewTabTitle('Pull Request', '#973', 'GitHub')).toBe('');
  });

  it('useUiStore 完整维护多标签打开、尾缀去重复用、切换、关闭回退、实况元信息同步与上限淘汰', () => {
    registerGithubSlot();
    const ui = useUiStore.getState();

    ui.openPluginInPane(0, 'verdor-github', {
      viewId: 'pr-momentstream/engineering-docs#973',
      openSheet: true,
      optimisticTitle: '#973 docs(designs): 明确共用 Langfuse',
    });
    ui.openPluginInPane(0, 'verdor-github', {
      viewId: 'pr-momentstream/engineering-docs#971',
      openSheet: true,
      optimisticTitle: 'feat: 补齐审计日志',
    });
    ui.openPluginInPane(0, 'verdor-github', {
      viewId: 'commit-momentstream/engineering-docs@8a96102',
      openSheet: true,
      optimisticTitle: 'refactor: 抽离签名工具',
    });
    ui.openPluginInPane(0, 'verdor-github', {
      viewId: 'run-momentstream/engineering-docs#973',
      openSheet: true,
      optimisticTitle: 'CI Build',
    });

    expect(useUiStore.getState().panes[0].openPluginViewTabs).toHaveLength(4);

    // 从对话评论链接点入同一 PR（携带 issue- 前缀与 #issuecomment 尾缀）：复用旧 PR Tab 且不降级、不覆写干净标题
    ui.openPluginInPane(0, 'verdor-github', {
      viewId: 'issue-momentstream/engineering-docs#973#issuecomment-8212821909',
      openSheet: true,
      optimisticTitle: 'engineering-docs#973#issuecomment-8212821909',
    });
    const afterReopen = useUiStore.getState().panes[0];
    expect(afterReopen.openPluginViewTabs).toHaveLength(4);
    expect(afterReopen.selectedItemPath).toBe('pr-momentstream/engineering-docs#973');
    expect(afterReopen.openPluginViewTabs?.[0].title).toBe('docs(designs): 明确共用 Langfuse');

    // 从 Changes 子路径再次点入同一 PR：同样零重复
    ui.openPluginInPane(0, 'verdor-github', {
      viewId: 'pr-momentstream/engineering-docs#973/files',
      openSheet: true,
    });
    expect(useUiStore.getState().panes[0].openPluginViewTabs).toHaveLength(4);

    // 实况水合更新标题与状态；重复写入相同值保持引用稳定零重绘
    ui.updatePluginViewTabMetaInPane(0, 'verdor-github', 'pr-momentstream/engineering-docs#973', {
      title: 'docs(designs): Langfuse 隔离边界（终稿）',
      entityKind: 'pr',
      entityState: 'merged',
    });
    const panesAfterMeta = useUiStore.getState().panes;
    expect(panesAfterMeta[0].openPluginViewTabs?.[0].title).toBe(
      'docs(designs): Langfuse 隔离边界（终稿）',
    );
    expect(panesAfterMeta[0].openPluginViewTabs?.[0].entityState).toBe('merged');

    ui.updatePluginViewTabMetaInPane(0, 'verdor-github', 'pr-momentstream/engineering-docs#973', {
      title: 'docs(designs): Langfuse 隔离边界（终稿）',
      entityKind: 'pr',
      entityState: 'merged',
    });
    expect(useUiStore.getState().panes).toBe(panesAfterMeta);

    // 收起 Sheet 后仍保留全部已打开标签，点击任意标签可 1 键恢复展开
    ui.collapsePaneSheet(0);
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);
    expect(useUiStore.getState().panes[0].openPluginViewTabs).toHaveLength(4);

    const activated = ui.activatePluginViewTabInPane(
      0,
      'verdor-github',
      'entity:momentstream/engineering-docs#971',
    );
    expect(activated).toBe(true);
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(true);
    expect(useUiStore.getState().panes[0].selectedItemPath).toBe(
      'pr-momentstream/engineering-docs#971',
    );

    // 关闭后台非激活标签不影响当前激活视图
    ui.closePluginViewTabInPane(0, 'verdor-github', 'run:momentstream/engineering-docs#973');
    expect(useUiStore.getState().panes[0].openPluginViewTabs).toHaveLength(3);
    expect(useUiStore.getState().panes[0].selectedItemPath).toBe(
      'pr-momentstream/engineering-docs#971',
    );

    // 关闭当前激活标签自动切向相邻标签；逐一关完最后一个后收起 Sheet
    ui.closePluginViewTabInPane(0, 'verdor-github', 'entity:momentstream/engineering-docs#971');
    expect(useUiStore.getState().panes[0].selectedItemPath).toBe(
      'commit-momentstream/engineering-docs@8a96102',
    );
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(true);

    ui.closePluginViewTabInPane(0, 'verdor-github', 'commit:momentstream/engineering-docs@8a96102');
    expect(useUiStore.getState().panes[0].selectedItemPath).toBe(
      'pr-momentstream/engineering-docs#973',
    );

    ui.closePluginViewTabInPane(0, 'verdor-github', 'entity:momentstream/engineering-docs#973');
    expect(useUiStore.getState().panes[0].openPluginViewTabs).toHaveLength(0);
    expect(useUiStore.getState().panes[0].selectedItemPath).toBeNull();
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);

    // 超出单插件 16 标签上限时淘汰最早非激活标签
    for (let i = 1; i <= MAX_PLUGIN_VIEW_TABS_PER_PLUGIN + 3; i += 1) {
      ui.openPluginInPane(0, 'verdor-github', {
        viewId: `pr-momentstream/repo#${i}`,
        openSheet: true,
        optimisticTitle: `PR ${i}`,
      });
    }
    const cappedTabs = useUiStore.getState().panes[0].openPluginViewTabs ?? [];
    expect(cappedTabs).toHaveLength(MAX_PLUGIN_VIEW_TABS_PER_PLUGIN);
    expect(cappedTabs.some((t) => t.entityKey === 'entity:momentstream/repo#1')).toBe(false);
    expect(
      cappedTabs.some(
        (t) => t.entityKey === `entity:momentstream/repo#${MAX_PLUGIN_VIEW_TABS_PER_PLUGIN + 3}`,
      ),
    ).toBe(true);

    // 跨分栏拖拽迁移插件标签时随同迁移该插件的详情标签，关闭插件页签后清空
    const moved = ui.moveTabToPane(0, 1, 'plugin:verdor-github', { splitIfNeeded: true });
    expect(moved).toBe(true);
    expect(useUiStore.getState().panes[0].openPluginViewTabs).toHaveLength(0);
    expect(useUiStore.getState().panes[1].openPluginViewTabs).toHaveLength(
      MAX_PLUGIN_VIEW_TABS_PER_PLUGIN,
    );

    ui.closePluginTabInPane(1, 'verdor-github');
    expect(useUiStore.getState().panes[1].openPluginViewTabs).toHaveLength(0);
  });

  it('RightSideCardHeader 渲染插件顶部多视图标签条、多仓同编号消歧与收起后一键回跳态', () => {
    const slot = registerGithubSlot();
    const ui = useUiStore.getState();

    // 尚未打开任何详情时零额外顶部高度占位
    ui.openPluginInPane(0, 'verdor-github');
    expect(renderPluginHeader(slot)).not.toContain('data-slot="plugin-open-tabs-bar"');

    // 打开来自两个不同仓库的同编号 #973：应分别建 Tab 并显示短仓库名消歧
    ui.openPluginInPane(0, 'verdor-github', {
      viewId: 'pr-momentstream/engineering-docs#973',
      openSheet: true,
      optimisticTitle: '明确共用 Langfuse 网络边界',
    });
    ui.openPluginInPane(0, 'verdor-github', {
      viewId: 'issue-verdor-ai/verdor-desktop#973',
      openSheet: true,
      optimisticTitle: '优化多标签滚动体验',
    });

    const openHtml = renderPluginHeader(slot);
    expect(openHtml).toContain('data-slot="plugin-open-tabs-bar"');
    expect(openHtml).toContain('data-entity-key="entity:momentstream/engineering-docs#973"');
    expect(openHtml).toContain('data-entity-key="entity:verdor-ai/verdor-desktop#973"');
    expect(openHtml).toContain('data-active="true"');
    expect(openHtml).toContain('data-plugin-view-tab-close="true"');
    expect(openHtml).toContain('明确共用 Langfuse 网络边界');
    expect(openHtml).toContain('优化多标签滚动体验');
    expect(openHtml).toContain('data-slot="plugin-open-tab-repo"');
    expect(openHtml).toContain('engineering-docs');
    expect(openHtml).toContain('verdor-desktop');

    // 收起 Sheet 回到紧凑列表时顶部横向标签栏应隐藏（仅展开态展示，收起态由顶栏「GitHub / 标签页」切换承接）
    ui.collapsePaneSheet(0);
    const collapsedHtml = renderPluginHeader(slot);
    expect(collapsedHtml).not.toContain('data-slot="plugin-open-tabs-bar"');

    // 收起态紧凑垂直标签页列表渲染全部已开页签与关闭按钮，零未翻译键
    const compactTabsHtml = renderToStaticMarkup(
      React.createElement(RightPluginViewTabList, {
        paneIdx: 0,
        slot,
        tabs: useUiStore.getState().panes[0].openPluginViewTabs ?? [],
        isMobileViewport: false,
      }),
    );
    expect(compactTabsHtml).toContain('data-slot="right-plugin-compact-tabs-list"');
    expect(compactTabsHtml).toContain('明确共用 Langfuse 网络边界');
    expect(compactTabsHtml).toContain('优化多标签滚动体验');
    expect(compactTabsHtml).toContain('data-plugin-compact-tab-close="true"');

    const emptyTabsHtml = renderToStaticMarkup(
      React.createElement(RightPluginViewTabList, {
        paneIdx: 0,
        slot,
        tabs: [],
        isMobileViewport: false,
      }),
    );
    expect(emptyTabsHtml).toContain('data-slot="right-plugin-compact-tabs-empty"');
    expect(emptyTabsHtml).not.toContain('shell.pluginCompactTabs');
  });
});

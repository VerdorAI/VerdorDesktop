import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeBackgroundTaskSummary } from '@shared/types/index';

// Node 环境下无 DOM 订阅触发重渲染，代理 zustand.create 令 SSR 期间直接读取最新 store.getState()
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
  return {
    ...actual,
    create: createLive,
  };
});

import {
  OUTSIDE_COLLAPSE_EXEMPT_SELECTORS,
  RightSideBrowserTab,
  RightSideCard,
  RightSideStack,
  SHEET_EXPAND_MOBILE_PAINT_MS,
  SHEET_EXPAND_REDUCED_MS,
  SHEET_EXPAND_SETTLE_BUFFER_MS,
  SHEET_EXPAND_TRANSITION_MS,
  SheetExpandContext,
  computeRightCardWidth,
  isOutsideCollapseExemptTarget,
  isSheetGeometryTransitionProperty,
  resolveRightTabDropTarget,
  resolveSheetExpandSettleTimeoutMs,
  shouldDeferSheetContentOnExpand,
  shouldTriggerBlurTransition,
  shouldTriggerSheetItemContentBlur,
  splitSheetItemPath,
  type RightBlurTransitionSnapshot,
} from '@/features/right-side';
import { FilePreviewSheet } from '@/features/right-side/files/FilePreviewSheet';
import { GitDiffSheet } from '@/features/right-side/git/GitDiffSheet';
import { RightPluginSlotPane } from '@/features/right-side/RightPluginSlotPane';
import { MotionFeatureBoundary } from '@/lib/motion';
import { useBrowserStore } from '@/stores/browser.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useWorkspaceStore, workspaceCacheKey } from '@/stores/workspace.store';
import {
  MOBILE_BREAKPOINT_PX,
  PLUGIN_SHEET_WIDTH_RATIO_MAX,
  PLUGIN_SHEET_WIDTH_RATIO_MIN,
  RIGHT_INLINE_DETAIL_MIN_WIDTH,
  RIGHT_MIN_WIDTH,
  SIDEBAR_WIDTH_DEFAULT,
  computePluginDefaultSheetWidth,
  computeSheetMaxWidth,
  normalizePluginSlot,
  useUiStore,
} from '@/stores/ui.store';
import { createMockElement } from './helpers/right-side-fixtures';

describe('Right Side shell Sheet geometry, blur & mobile (design/0008)', () => {
  afterEach(() => {
    useUiStore.getState().reset();
  });

  describe('1. 3/4-screen adaptive width, plugin ratio clamp & custom drag width priority', () => {
    it('clamps plugin defaultWidthRatio within [0.45, 0.80] and <= sheetMax while preferring customSheetWidth', () => {
      const vw = 1440;
      const sheetMax = computeSheetMaxWidth(vw, true, SIDEBAR_WIDTH_DEFAULT);
      expect(sheetMax).toBe(1070);

      // 合法区间内的插件宽度比例：round(1440 * 0.65) = 936 <= 1070
      const linearSlot = normalizePluginSlot({
        pluginId: 'linear-workbench',
        register: true,
        title: 'Linear',
        icon: 'Kanban',
        sheet: { enabled: true, policy: 'sheet-on-select', defaultWidthRatio: 0.65 },
      });
      expect(
        computeRightCardWidth({
          viewportWidth: vw,
          sidebarOpen: true,
          sidebarWidth: SIDEBAR_WIDTH_DEFAULT,
          rightBaseWidth: RIGHT_MIN_WIDTH,
          sheetOpen: true,
          customSheetWidth: null,
          activePluginSlot: linearSlot,
        }),
      ).toEqual({
        cardWidth: Math.round(vw * 0.65),
        sheetMax,
      });

      // 低于最小比例阈值（0.2 -> 钳制为 0.45 -> 648）
      const narrowPluginSlot = normalizePluginSlot({
        pluginId: 'compact-notes',
        register: true,
        title: 'Notes',
        sheet: { enabled: true, policy: 'sheet-on-select', defaultWidthRatio: 0.2 },
      });
      expect(narrowPluginSlot.sheet.defaultWidthRatio).toBe(PLUGIN_SHEET_WIDTH_RATIO_MIN);
      expect(
        computeRightCardWidth({
          viewportWidth: vw,
          sidebarOpen: true,
          sidebarWidth: SIDEBAR_WIDTH_DEFAULT,
          rightBaseWidth: RIGHT_MIN_WIDTH,
          sheetOpen: true,
          customSheetWidth: null,
          activePluginSlot: narrowPluginSlot,
        }).cardWidth,
      ).toBe(computePluginDefaultSheetWidth(vw, 0.2));

      // 超出最大比例阈值（0.98 -> 钳制为 0.80 -> 1152，再受 sheetMax = 1070 上限约束）
      const greedyPluginSlot = normalizePluginSlot({
        pluginId: 'greedy-canvas',
        register: true,
        title: 'Canvas',
        sheet: { enabled: true, policy: 'sheet-on-open', defaultWidthRatio: 0.98 },
      });
      expect(greedyPluginSlot.sheet.defaultWidthRatio).toBe(PLUGIN_SHEET_WIDTH_RATIO_MAX);
      expect(
        computeRightCardWidth({
          viewportWidth: vw,
          sidebarOpen: true,
          sidebarWidth: SIDEBAR_WIDTH_DEFAULT,
          rightBaseWidth: RIGHT_MIN_WIDTH,
          sheetOpen: true,
          customSheetWidth: null,
          activePluginSlot: greedyPluginSlot,
        }).cardWidth,
      ).toBe(sheetMax);

      // 用户手动拖拽宽度 customSheetWidth 始终优先于插件默认比例
      expect(
        computeRightCardWidth({
          viewportWidth: vw,
          sidebarOpen: true,
          sidebarWidth: SIDEBAR_WIDTH_DEFAULT,
          rightBaseWidth: RIGHT_MIN_WIDTH,
          sheetOpen: true,
          customSheetWidth: 780,
          activePluginSlot: linearSlot,
        }),
      ).toEqual({
        cardWidth: 780,
        sheetMax,
      });

      // 紧凑基态下忽略插件展开比例并保持 rightBaseWidth
      expect(
        computeRightCardWidth({
          viewportWidth: vw,
          sidebarOpen: true,
          sidebarWidth: SIDEBAR_WIDTH_DEFAULT,
          rightBaseWidth: 420,
          sheetOpen: false,
          customSheetWidth: 780,
          activePluginSlot: linearSlot,
        }),
      ).toEqual({
        cardWidth: 420,
        sheetMax,
      });
    });
  });

  describe('2. Layered transient Gaussian blur (zero right-list flicker)', () => {
    it('triggers whole-body blur vs item-content blur in strict mutual exclusion', () => {
      const closed: RightBlurTransitionSnapshot = {
        sheetOpen: false,
        activeTab: 'git',
        fsViewMode: 'diff',
        selectedItemPath: null,
      };
      const openFileA: RightBlurTransitionSnapshot = {
        sheetOpen: true,
        activeTab: 'git',
        fsViewMode: 'diff',
        selectedItemPath: 'src/a.ts',
      };
      const openFileB: RightBlurTransitionSnapshot = {
        sheetOpen: true,
        activeTab: 'git',
        fsViewMode: 'diff',
        selectedItemPath: 'src/b.ts',
      };
      const openFilesTab: RightBlurTransitionSnapshot = {
        sheetOpen: true,
        activeTab: 'files',
        fsViewMode: 'diff',
        selectedItemPath: 'src/b.ts',
      };
      const openFilesContentMode: RightBlurTransitionSnapshot = {
        sheetOpen: true,
        activeTab: 'files',
        fsViewMode: 'content',
        selectedItemPath: 'src/b.ts',
      };
      const openPluginTab: RightBlurTransitionSnapshot = {
        sheetOpen: true,
        activeTab: 'plugin:linear-workbench',
        fsViewMode: 'content',
        selectedItemPath: 'issue/VER-1',
      };
      const openPluginItem2: RightBlurTransitionSnapshot = {
        sheetOpen: true,
        activeTab: 'plugin:linear-workbench',
        fsViewMode: 'content',
        selectedItemPath: 'issue/VER-2',
      };

      // 首次挂载绝不触发模糊闪烁
      expect(shouldTriggerBlurTransition(null, openFileA)).toBe(false);
      expect(shouldTriggerSheetItemContentBlur(null, openFileA)).toBe(false);

      // 展开 Sheet：仅触发整卡过渡模糊
      expect(shouldTriggerBlurTransition(closed, openFileA)).toBe(true);
      expect(shouldTriggerSheetItemContentBlur(closed, openFileA)).toBe(false);

      // Sheet 已展开时仅切换选中项：仅模糊右侧详情内容，避免左侧列表闪烁
      expect(shouldTriggerBlurTransition(openFileA, openFileB)).toBe(false);
      expect(shouldTriggerSheetItemContentBlur(openFileA, openFileB)).toBe(true);

      // 选中项未变时两侧均不触发
      expect(shouldTriggerBlurTransition(openFileB, openFileB)).toBe(false);
      expect(shouldTriggerSheetItemContentBlur(openFileB, openFileB)).toBe(false);

      // 收起 Sheet / 切换 Tab / 切换文件视图模式：均触发整卡过渡模糊
      expect(shouldTriggerBlurTransition(openFileB, closed)).toBe(true);
      expect(shouldTriggerSheetItemContentBlur(openFileB, closed)).toBe(false);

      expect(shouldTriggerBlurTransition(openFileB, openFilesTab)).toBe(true);
      expect(shouldTriggerSheetItemContentBlur(openFileB, openFilesTab)).toBe(false);

      expect(shouldTriggerBlurTransition(openFilesTab, openFilesContentMode)).toBe(true);
      expect(shouldTriggerSheetItemContentBlur(openFilesTab, openFilesContentMode)).toBe(false);

      // 切入插件 Tab 触发整卡模糊；插件 Sheet 内切换条目仅模糊详情区
      expect(shouldTriggerBlurTransition(openFilesContentMode, openPluginTab)).toBe(true);
      expect(shouldTriggerSheetItemContentBlur(openFilesContentMode, openPluginTab)).toBe(false);
      expect(shouldTriggerBlurTransition(openPluginTab, openPluginItem2)).toBe(false);
      expect(shouldTriggerSheetItemContentBlur(openPluginTab, openPluginItem2)).toBe(true);
    });

    it('splits item paths cleanly for the layered Sheet header bar', () => {
      expect(splitSheetItemPath('src/renderer/stores/ui.store.ts')).toEqual({
        fileName: 'ui.store.ts',
        dirPath: 'src/renderer/stores',
      });
      expect(splitSheetItemPath('README.md')).toEqual({
        fileName: 'README.md',
        dirPath: '',
      });
      expect(splitSheetItemPath('src\\main\\index.ts')).toEqual({
        fileName: 'index.ts',
        dirPath: 'src/main',
      });
      expect(splitSheetItemPath(null)).toEqual({
        fileName: '',
        dirPath: '',
      });
    });

    it('renders desktop Sheet header bar with filename and directory path when expanded', () => {
      const store = useUiStore.getState();
      store.setRightOpen(true);
      store.openModuleInPane(0, 'git');
      store.selectItemForSheet(0, 'src/renderer/features/right-side/RightSideCard.tsx');

      const html = renderToStaticMarkup(
        React.createElement(RightSideCard, {
          paneIdx: 0,
          viewportWidth: 1440,
          isMobileViewport: false,
        }),
      );

      expect(html).toContain('data-sheet-header-bar="0"');
      expect(html).toContain('data-sheet-header-title="0"');
      expect(html).toContain('RightSideCard.tsx');
      expect(html).toContain('src/renderer/features/right-side');
      expect(html).toContain('data-pane-resize="true"');
      // BUG 0024：桌面端顶栏禁止渲染像素宽度角标与旧 Rows2 一分二按钮，改为直接展示关闭 RSide 按钮
      expect(html).not.toContain('data-pane-badge');
      expect(html).not.toContain('340px');
      expect(html).not.toContain('aria-label="上下一分二"');
      expect(html).toContain('data-right-close="true"');
      expect(html).toContain('aria-label="关闭右侧面板"');
    });
  });

  describe('3. Mobile Web (< 768px) full-screen pushed Sheet & exempt outside-collapse selectors', () => {
    it('exempts link hover cards, link context menus, and Base UI portals from outside-click collapse', () => {
      expect(OUTSIDE_COLLAPSE_EXEMPT_SELECTORS).toContain('[data-link-hover-card]');
      expect(OUTSIDE_COLLAPSE_EXEMPT_SELECTORS).toContain('[data-link-context-menu]');
      expect(OUTSIDE_COLLAPSE_EXEMPT_SELECTORS).toContain('[data-base-ui-portal]');

      for (const selector of [
        '[data-link-hover-card]',
        '[data-link-context-menu]',
        '[data-base-ui-portal]',
      ]) {
        expect(isOutsideCollapseExemptTarget(createMockElement([selector]))).toBe(true);
      }
    });

    it('hides resize handle, width badge, and split button in mobile viewport and pushes full-screen Sheet', () => {
      expect(MOBILE_BREAKPOINT_PX).toBe(768);
      const store = useUiStore.getState();
      store.setRightOpen(true);
      store.setRightSplit(true);
      store.openModuleInPane(0, 'git');

      // 移动端列表态：隐藏拖拽手柄、宽度角标、上下分栏按钮及第 2 窗格
      const listHtml = renderToStaticMarkup(
        React.createElement(RightSideStack, {
          visible: true,
          viewportWidth: 390,
          isNarrowViewport: true,
          isMobileViewport: true,
        }),
      );
      expect(listHtml).toContain('data-mobile-viewport="true"');
      expect(listHtml).toContain('data-right-split="false"');
      expect(listHtml).not.toContain('data-pane-resize="true"');
      expect(listHtml).not.toContain('data-pane-badge="true"');
      expect(listHtml).not.toContain('aria-label="上下一分二"');
      expect(listHtml).not.toContain('data-pane-card="1"');
      expect(listHtml).toContain('data-mobile-right-close="true"');

      // 移动端 Sheet 态：推送全屏详情视图并展示「返回列表」与「关闭回对话」按钮
      store.selectItemForSheet(0, 'src/renderer/app/layout/WorkbenchShell.tsx');
      const sheetHtml = renderToStaticMarkup(
        React.createElement(RightSideCard, {
          paneIdx: 0,
          viewportWidth: 390,
          isNarrowViewport: true,
          isMobileViewport: true,
        }),
      );
      expect(sheetHtml).toContain('data-mobile-sheet-fullscreen="true"');
      expect(sheetHtml).toContain('data-mobile-sheet-header="0"');
      expect(sheetHtml).toContain('data-mobile-sheet-back="true"');
      expect(sheetHtml).toContain('返回列表');
      expect(sheetHtml).toContain('data-mobile-sheet-close="true"');
      expect(sheetHtml).toContain('aria-label="关闭回对话"');
      expect(sheetHtml).toContain('WorkbenchShell.tsx');
    });
  });

  describe('4. BUG 0022: Sheet expand animation priority & lazy content decoupling', () => {
    afterEach(() => {
      useWorkspaceStore.getState().reset();
      useBrowserStore.getState().reset();
    });

    it('defers heavy content only on closed->open expand transitions and computes accurate settle timeouts', () => {
      expect(
        shouldDeferSheetContentOnExpand({
          prevSheetOpen: false,
          nextSheetOpen: true,
          effectiveMotionMode: 'full',
        }),
      ).toBe(true);
      expect(
        shouldDeferSheetContentOnExpand({
          prevSheetOpen: false,
          nextSheetOpen: true,
          effectiveMotionMode: 'reduced',
        }),
      ).toBe(true);
      // 动效关闭、已展开切文件、收起 Sheet 均不退回展开占位
      expect(
        shouldDeferSheetContentOnExpand({
          prevSheetOpen: false,
          nextSheetOpen: true,
          effectiveMotionMode: 'off',
        }),
      ).toBe(false);
      expect(
        shouldDeferSheetContentOnExpand({
          prevSheetOpen: true,
          nextSheetOpen: true,
          effectiveMotionMode: 'full',
        }),
      ).toBe(false);
      expect(
        shouldDeferSheetContentOnExpand({
          prevSheetOpen: true,
          nextSheetOpen: false,
          effectiveMotionMode: 'full',
        }),
      ).toBe(false);

      expect(resolveSheetExpandSettleTimeoutMs('full', false)).toBe(
        SHEET_EXPAND_TRANSITION_MS + SHEET_EXPAND_SETTLE_BUFFER_MS,
      );
      expect(resolveSheetExpandSettleTimeoutMs('reduced', false)).toBe(
        SHEET_EXPAND_REDUCED_MS + SHEET_EXPAND_SETTLE_BUFFER_MS,
      );
      expect(resolveSheetExpandSettleTimeoutMs('full', true)).toBe(SHEET_EXPAND_MOBILE_PAINT_MS);
      expect(resolveSheetExpandSettleTimeoutMs('off', false)).toBe(0);

      expect(isSheetGeometryTransitionProperty('width')).toBe(true);
      expect(isSheetGeometryTransitionProperty('height')).toBe(true);
      expect(isSheetGeometryTransitionProperty('top')).toBe(true);
      expect(isSheetGeometryTransitionProperty('opacity')).toBe(false);
      expect(isSheetGeometryTransitionProperty('box-shadow')).toBe(false);
    });

    it('gates FilePreviewSheet, GitDiffSheet, Browser, and Plugin heavy bodies behind lightweight loading during expanding phase', () => {
      const root = '/fixture/lazy-sheet';
      const filePath = 'src/heavy.ts';
      const expandingCtx = { phase: 'expanding' as const, contentReady: false, isExpanding: true };
      const readyCtx = { phase: 'ready' as const, contentReady: true, isExpanding: false };

      // 1. Files：即使文件缓存已命中，展开动画期间也仅渲染轻量 Loading 骨架，落位后呈现源码
      useWorkspaceStore.setState((prev) => ({
        ...prev,
        filePreviewCache: {
          [workspaceCacheKey(root, filePath)]: {
            path: filePath,
            textContent: 'export const HEAVY_SENTINEL = 42;\n',
            detectedMime: 'text/typescript',
            totalBytes: 34,
            truncated: false,
            isBinary: false,
            sha256: 'sha-heavy',
            nextOffsetBytes: 34,
            fetchedUnixMs: 1_700_000_000_000,
          },
        },
      }));
      const renderFileSheet = (ctx: typeof expandingCtx | typeof readyCtx) =>
        renderToStaticMarkup(
          React.createElement(
            SheetExpandContext.Provider,
            { value: ctx },
            React.createElement(FilePreviewSheet, {
              root,
              path: filePath,
              paneIdx: 0,
              mode: 'source',
              hasDiff: false,
              staged: false,
              onQuote: () => {},
            }),
          ),
        );
      const filesExpandingHtml = renderFileSheet(expandingCtx);
      expect(filesExpandingHtml).toContain('data-slot="right-files-sheet"');
      expect(filesExpandingHtml).toContain('data-slot="right-sheet-loading"');
      expect(filesExpandingHtml).toContain('data-loading-variant="code"');
      expect(filesExpandingHtml).not.toContain('HEAVY_SENTINEL');

      const filesReadyHtml = renderFileSheet(readyCtx);
      expect(filesReadyHtml).not.toContain('data-slot="right-sheet-loading"');
      expect(filesReadyHtml).toContain('HEAVY_SENTINEL');

      // 2. Git：展开动画期间零 GitDiffSection 挂载，落位后按锚点窗口挂载
      const gitFiles = [
        { path: 'src/a.ts', status: 'M', staged: false },
        { path: 'src/b.ts', status: 'M', staged: false },
      ];
      const renderGitSheet = (ctx: typeof expandingCtx | typeof readyCtx) =>
        renderToStaticMarkup(
          React.createElement(
            SheetExpandContext.Provider,
            { value: ctx },
            React.createElement(GitDiffSheet, {
              root,
              files: gitFiles,
              active: 'unstaged::src/a.ts',
              comments: [],
              moveTo: null,
              onActive: () => {},
              onNavigate: () => {},
              onComment: () => {},
              onClose: () => {},
              onStage: () => {},
              writable: true,
              pendingReview: null,
            }),
          ),
        );
      const gitExpandingHtml = renderGitSheet(expandingCtx);
      expect(gitExpandingHtml).toContain('data-slot="right-git-sheet"');
      expect(gitExpandingHtml).toContain('data-slot="right-sheet-loading"');
      expect(gitExpandingHtml).toContain('data-loading-variant="diff"');
      expect(gitExpandingHtml).not.toContain('data-slot="git-diff-section"');

      const gitReadyHtml = renderGitSheet(readyCtx);
      expect(gitReadyHtml).not.toContain('data-slot="right-sheet-loading"');
      expect(gitReadyHtml).toContain('data-slot="git-diff-section"');

      // 3. Browser：展开动画期间延迟首次创建 iframe 并展示轻量骨架，落位后挂载 iframe
      useUiStore.getState().setRightOpen(true);
      useBrowserStore.getState().openUrlInRightBrowser('http://localhost:5173/demo', 'pane-0', {
        openSheet: true,
      });
      const renderBrowserTab = (ctx: typeof expandingCtx | typeof readyCtx) =>
        renderToStaticMarkup(
          React.createElement(
            SheetExpandContext.Provider,
            { value: ctx },
            React.createElement(RightSideBrowserTab, { paneIdx: 0, visible: true }),
          ),
        );
      const browserExpandingHtml = renderBrowserTab(expandingCtx);
      expect(browserExpandingHtml).toContain('data-slot="right-sheet-loading"');
      expect(browserExpandingHtml).toContain('data-loading-variant="browser"');
      expect(browserExpandingHtml).not.toContain('data-slot="right-browser-iframe"');

      const browserReadyHtml = renderBrowserTab(readyCtx);
      expect(browserReadyHtml).not.toContain('data-slot="right-sheet-loading"');
      expect(browserReadyHtml).toContain('data-slot="right-browser-iframe"');

      // 4. Plugin：展开动画期间在 sheet 槽位展示轻量骨架，落位后展示插件详情内容
      const pluginSlot = normalizePluginSlot({
        pluginId: 'demo-plugin',
        register: true,
        title: '演示插件',
        description: 'PLUGIN_DETAIL_SENTINEL',
        sheet: { enabled: true, policy: 'sheet-on-select', defaultWidthRatio: 0.6 },
      });
      const paneState = { ...useUiStore.getState().panes[0], sheetOpen: true, selectedItemPath: 'item/1' };
      const renderPluginPane = (ctx: typeof expandingCtx | typeof readyCtx) =>
        renderToStaticMarkup(
          React.createElement(
            MotionFeatureBoundary,
            null,
            React.createElement(
              SheetExpandContext.Provider,
              { value: ctx },
              React.createElement(RightPluginSlotPane, {
                paneIdx: 0,
                pane: paneState,
                slot: pluginSlot,
                isMobileViewport: false,
              }),
            ),
          ),
        );
      const pluginExpandingHtml = renderPluginPane(expandingCtx);
      expect(pluginExpandingHtml).toContain('data-slot="right-sheet-loading"');
      expect(pluginExpandingHtml).toContain('data-loading-variant="plugin"');

      const pluginReadyHtml = renderPluginPane(readyCtx);
      expect(pluginReadyHtml).not.toContain('data-slot="right-sheet-loading"');
      expect(pluginReadyHtml).toContain('PLUGIN_DETAIL_SENTINEL');
    });
  });

  describe('5. Tab drag-to-split, cross-pane move & BUG 0024 header controls', () => {
    it('blocks splitting when pane 0 has only 1 tab and splits cleanly when pane 0 has >= 2 tabs', () => {
      const store = useUiStore.getState();
      store.setRightOpen(true);

      // 仅剩 1 个 Tab 时禁止拖出拆分上下分栏
      store.closeTabInPane(0, 'files');
      expect(useUiStore.getState().panes[0].openTabs).toEqual(['git']);
      expect(store.moveTabToPane(0, 1, 'git', { splitIfNeeded: true })).toBe(false);
      expect(useUiStore.getState().rightSplit).toBe(false);

      // 打开第 2 个 Tab（browser）后允许向下拖出触发上下分栏，下卡仅承载拖入的 Tab
      useBrowserStore.getState().openUrlInRightBrowser('http://localhost:5173/app', 'pane-0', {
        openSheet: true,
      });
      expect(useUiStore.getState().panes[0].openTabs).toEqual(['git', 'browser']);
      expect(useUiStore.getState().panes[0].sheetOpen).toBe(true);

      expect(store.moveTabToPane(0, 1, 'browser', { splitIfNeeded: true })).toBe(true);
      const afterSplit = useUiStore.getState();
      expect(afterSplit.rightSplit).toBe(true);
      expect(afterSplit.panes[0].openTabs).toEqual(['git']);
      expect(afterSplit.panes[0].activeTab).toBe('git');
      expect(afterSplit.panes[0].sheetOpen).toBe(false);
      expect(afterSplit.panes[1].openTabs).toEqual(['browser']);
      expect(afterSplit.panes[1].activeTab).toBe('browser');
      expect(afterSplit.panes[1].sheetOpen).toBe(false);

      // 跨分栏迁移 browser 时保留已打开的网页标签页并重绑至 pane-1
      const browserAfterSplit = useBrowserStore.getState();
      expect(browserAfterSplit.byPane['pane-0'].tabs).toHaveLength(0);
      expect(browserAfterSplit.byPane['pane-1'].tabs).toHaveLength(1);
      expect(browserAfterSplit.byPane['pane-1'].tabs[0]?.url).toBe('http://localhost:5173/app');
      expect(browserAfterSplit.byPane['pane-1'].tabs[0]?.surfaceKey).toMatch(/^pane-1::/);

      // 将下卡唯一 Tab 拖回上卡后自动合并关闭上下分栏，并把网页标签无损迁回 pane-0
      expect(store.moveTabToPane(1, 0, 'browser')).toBe(true);
      const afterMerge = useUiStore.getState();
      expect(afterMerge.rightSplit).toBe(false);
      expect(afterMerge.panes[0].openTabs).toEqual(['git', 'browser']);
      expect(afterMerge.panes[0].activeTab).toBe('browser');
      expect(useBrowserStore.getState().byPane['pane-1'].tabs).toHaveLength(0);
      expect(useBrowserStore.getState().byPane['pane-0'].tabs).toHaveLength(1);
      expect(useBrowserStore.getState().byPane['pane-0'].tabs[0]?.surfaceKey).toMatch(/^pane-0::/);
    });

    it('promotes pane 1 when dragging last tab out of pane 0 and reorders tabs within a pane', () => {
      const store = useUiStore.getState();
      store.setRightOpen(true);
      store.openModuleInPane(0, 'terminal');
      store.reorderTabInPane(0, 'terminal', 0);
      expect(useUiStore.getState().panes[0].openTabs).toEqual(['terminal', 'git', 'files']);

      store.moveTabToPane(0, 1, 'terminal', { splitIfNeeded: true });
      store.closeTabInPane(0, 'files');
      expect(useUiStore.getState().panes[0].openTabs).toEqual(['git']);

      // 从已分栏状态拖走 pane 0 最后一个 Tab 到 pane 1 时，自动归并回单卡并保留两者 Tab
      expect(store.moveTabToPane(0, 1, 'git')).toBe(true);
      const merged = useUiStore.getState();
      expect(merged.rightSplit).toBe(false);
      expect(merged.panes[0].openTabs).toEqual(['terminal', 'git']);
      expect(merged.panes[0].activeTab).toBe('git');
    });

    it('resolves split-bottom, cross-pane move and same-pane reorder drop targets accurately', () => {
      const stackRect = { left: 1000, right: 1340, top: 10, bottom: 810, width: 340, height: 800 };
      const pane0Rect = { left: 1000, right: 1340, top: 10, bottom: 405, width: 340, height: 395 };
      const pane1Rect = { left: 1000, right: 1340, top: 415, bottom: 810, width: 340, height: 395 };
      const list0Rect = { left: 1010, right: 1240, top: 18, bottom: 46, width: 230, height: 28 };
      const list1Rect = { left: 1010, right: 1240, top: 423, bottom: 451, width: 230, height: 28 };
      const tabs0 = [
        { index: 0, left: 1012, right: 1072, tabId: 'git' as const },
        { index: 1, left: 1076, right: 1146, tabId: 'files' as const },
      ];

      // 单面板仅 1 个 Tab 时拖到下半区不触发分栏
      expect(
        resolveRightTabDropTarget({
          clientX: 1150,
          clientY: 600,
          fromPaneIdx: 0,
          sourceTabCount: 1,
          rightSplit: false,
          stackRect,
          paneRects: [stackRect, null],
          tablistRects: [list0Rect, null],
          tabsByPane: [[tabs0[0]], []],
        }),
      ).toBeNull();

      // 单面板 >= 2 个 Tab 拖到下半区命中 split-bottom
      expect(
        resolveRightTabDropTarget({
          clientX: 1150,
          clientY: 600,
          fromPaneIdx: 0,
          sourceTabCount: 2,
          rightSplit: false,
          stackRect,
          paneRects: [stackRect, null],
          tablistRects: [list0Rect, null],
          tabsByPane: [tabs0, []],
        }),
      ).toEqual({ kind: 'split-bottom' });

      // 同栏顶栏拖拽命中 reorder
      expect(
        resolveRightTabDropTarget({
          clientX: 1130,
          clientY: 30,
          fromPaneIdx: 0,
          sourceTabCount: 2,
          rightSplit: false,
          stackRect,
          paneRects: [stackRect, null],
          tablistRects: [list0Rect, null],
          tabsByPane: [tabs0, []],
        }),
      ).toEqual({ kind: 'reorder', paneIdx: 0, insertIndex: 2 });

      // 分栏模式下拖入另一面板触发 move-pane
      expect(
        resolveRightTabDropTarget({
          clientX: 1150,
          clientY: 520,
          fromPaneIdx: 0,
          sourceTabCount: 2,
          rightSplit: true,
          stackRect,
          paneRects: [pane0Rect, pane1Rect],
          tablistRects: [list0Rect, list1Rect],
          tabsByPane: [tabs0, [{ index: 0, left: 1012, right: 1082, tabId: 'terminal' }]],
        }),
      ).toEqual({ kind: 'move-pane', targetPaneIdx: 1 });
    });

    it('renders close-RSide button on pane 0 and on pane 1 only when pane 1 Sheet expands', () => {
      const store = useUiStore.getState();
      store.setRightOpen(true);
      store.setRightSplit(true);
      store.openModuleInPane(1, 'files');

      const splitHtml = renderToStaticMarkup(
        React.createElement(RightSideStack, { visible: true, viewportWidth: 1440 }),
      );
      expect(splitHtml.match(/data-right-close="true"/g)?.length).toBe(1);

      store.selectItemForSheet(1, 'src/App.tsx');
      const pane1SheetHtml = renderToStaticMarkup(
        React.createElement(RightSideCard, { paneIdx: 1, viewportWidth: 1440 }),
      );
      expect(pane1SheetHtml).toContain('data-right-close="true"');
    });

    it('auto-collapses rightSplit when either split pane closes all tabs, while single-pane shows Launchpad', () => {
      const store = useUiStore.getState();
      store.setRightOpen(true);

      // 1. 拆分出 pane 1 后，关闭 pane 1 最后一个页签应自动结束分栏
      store.moveTabToPane(0, 1, 'files', { splitIfNeeded: true });
      expect(useUiStore.getState().rightSplit).toBe(true);
      store.closeTabInPane(1, 'files');
      expect(useUiStore.getState().rightSplit).toBe(false);
      expect(useUiStore.getState().panes[0].openTabs).toEqual(['git']);

      // 2. 分栏状态下关闭 pane 0 最后一个页签时，自动结束分栏并将 pane 1（含浏览器标签状态）提升为主卡
      useBrowserStore.getState().openUrlInRightBrowser('http://localhost:5173/split', 'pane-0', {
        openSheet: false,
      });
      store.moveTabToPane(0, 1, 'browser', { splitIfNeeded: true });
      expect(useUiStore.getState().rightSplit).toBe(true);
      store.closeTabInPane(0, 'git');
      expect(useUiStore.getState().rightSplit).toBe(false);
      expect(useUiStore.getState().panes[0].openTabs).toEqual(['browser']);
      expect(useBrowserStore.getState().byPane['pane-0'].tabs).toHaveLength(1);
      expect(useBrowserStore.getState().byPane['pane-1'].tabs).toHaveLength(0);

      // 3. 单卡状态下关闭全部页签保留单卡并展示 Launchpad 空白页
      store.closeTabInPane(0, 'browser');
      expect(useUiStore.getState().rightSplit).toBe(false);
      expect(useUiStore.getState().panes[0].openTabs).toEqual([]);
      expect(useUiStore.getState().panes[0].activeTab).toBeNull();
      const launchpadHtml = renderToStaticMarkup(
        React.createElement(RightSideCard, { paneIdx: 0, viewportWidth: 1440 }),
      );
      expect(launchpadHtml).toContain('data-pane-open-mod="git"');
    });
  });

  describe('7. BUG 0037: wide desktop inline detail split mode without overlay Sheet', () => {
    afterEach(() => {
      useBrowserStore.getState().reset();
      useTerminalStore.getState().reset();
      useWorkspaceStore.getState().reset();
      vi.unstubAllGlobals();
    });

    it('keeps sheetOpen=false for item/file/plugin selection once rightBaseWidth reaches inline threshold, and restores overlay Sheet when narrowed', () => {
      const store = useUiStore.getState();
      store.setRightOpen(true);
      store.setRightSplit(true);
      store.openModuleInPane(0, 'git');
      store.openModuleInPane(1, 'files');

      // 先在窄态展开覆盖 Sheet，再拉宽至内嵌直显阈值以上时应自动收敛覆盖 Sheet
      store.selectItemForSheet(0, 'src/a.ts');
      expect(useUiStore.getState().panes[0].sheetOpen).toBe(true);

      store.setRightBaseWidth(960);
      expect(useUiStore.getState().rightBaseWidth).toBe(960);
      expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);
      expect(useUiStore.getState().panes[1].sheetOpen).toBe(false);

      // 宽屏内嵌态点击变更、打开/切换/关闭文件标签、请求插件详情均只更新选中态，不置 sheetOpen=true
      store.selectItemForSheet(0, 'src/b.ts');
      expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);
      expect(useUiStore.getState().panes[0].selectedItemPath).toBe('src/b.ts');

      store.openFileTabInPane(1, '/repo', 'src/one.ts');
      store.openFileTabInPane(1, '/repo', 'src/two.ts', { pinned: true });
      expect(useUiStore.getState().panes[1].sheetOpen).toBe(false);
      expect(useUiStore.getState().panes[1].selectedItemPath).toBe('src/two.ts');

      store.activateFileTabInPane(1, '/repo', 'src/one.ts');
      expect(useUiStore.getState().panes[1].sheetOpen).toBe(false);
      expect(useUiStore.getState().panes[1].selectedItemPath).toBe('src/one.ts');

      store.closeFileTabInPane(1, '/repo', 'src/one.ts', { activeRoot: '/repo' });
      expect(useUiStore.getState().panes[1].sheetOpen).toBe(false);
      expect(useUiStore.getState().panes[1].selectedItemPath).toBe('src/two.ts');

      store.registerRightSidePluginSlot({
        pluginId: 'wide-inline-plugin',
        title: '宽屏扩展',
        register: true,
        sheet: { enabled: true, policy: 'sheet-on-open' },
      });
      store.openPluginInPane(0, 'wide-inline-plugin');
      expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);
      store.requestPluginSheetOpen(0, 'wide-inline-plugin', 'item/42');
      expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);
      expect(useUiStore.getState().panes[0].selectedItemPath).toBe('item/42');

      // 拖窄回阈值以下后保持 sheetOpen=false，再次点击条目则恢复弹出覆盖型 Sheet
      store.setRightBaseWidth(RIGHT_INLINE_DETAIL_MIN_WIDTH - 100);
      expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);
      store.openModuleInPane(0, 'git');
      store.selectItemForSheet(0, 'src/narrow.ts');
      expect(useUiStore.getState().panes[0].sheetOpen).toBe(true);

      // 即使 rightBaseWidth 持久化很大，但窗口缩窄到 1280px（开侧栏上限 576 < 640）时也应恢复覆盖 Sheet
      vi.stubGlobal('window', { innerWidth: 1280 });
      store.setRightBaseWidth(960);
      store.collapsePaneSheet(0);
      store.selectItemForSheet(0, 'src/narrow-window.ts');
      expect(useUiStore.getState().panes[0].sheetOpen).toBe(true);
    });

    it('renders inline split layout across files/git/browser/terminal/plugin panes at wide base width with phase=ready and without overlay collapse buttons', () => {
      const store = useUiStore.getState();
      store.setRightOpen(true);
      store.setRightBaseWidth(960);

      // 1. Files 面板：内嵌直显 FilePreviewSheet + 280px 文件树 + 多文件标签栏，无覆盖型收起按钮
      store.openFileTabInPane(0, '/repo', 'src/demo.ts');
      useWorkspaceStore.setState({
        workspaceRoot: '/repo',
        filePreviewCache: {
          [workspaceCacheKey('/repo', 'src/demo.ts')]: {
            path: 'src/demo.ts',
            textContent: 'export const inlineReady = true;\n',
            isBinary: false,
            detectedMime: 'text/typescript',
            totalBytes: 33,
            truncated: false,
            sha256: 'sha-demo',
            nextOffsetBytes: 33,
            fetchedUnixMs: 1_700_000_000_000,
          },
        },
      });
      const filesHtml = renderToStaticMarkup(
        React.createElement(
          MotionFeatureBoundary,
          null,
          React.createElement(RightSideCard, { paneIdx: 0, viewportWidth: 1920 }),
        ),
      );
      expect(filesHtml).toContain('data-inline-detail="true"');
      expect(filesHtml).toContain('data-sheet-open="false"');
      expect(filesHtml).toContain('data-sheet-phase="ready"');
      expect(filesHtml).toContain('data-slot="files-open-tabs-bar"');
      expect(filesHtml).toContain('data-slot="right-files-list"');
      expect(filesHtml).toContain('w-[280px]');
      expect(filesHtml).toContain('data-right-close="true"');
      expect(filesHtml).not.toContain('aria-label="收起详情"');
      expect(filesHtml).not.toContain('aria-label="收起预览"');

      // 2. Git 面板：内嵌直显 GitDiffSheet + 280px 列表，无覆盖型收起按钮
      store.openModuleInPane(0, 'git');
      const gitHtml = renderToStaticMarkup(
        React.createElement(
          MotionFeatureBoundary,
          null,
          React.createElement(RightSideCard, { paneIdx: 0, viewportWidth: 1920 }),
        ),
      );
      expect(gitHtml).toContain('data-slot="right-git-pane"');
      expect(gitHtml).toContain('data-slot="right-git-sheet"');
      expect(gitHtml).toContain('data-slot="right-git-list"');
      expect(gitHtml).toContain('w-[280px]');
      expect(gitHtml).not.toContain('aria-label="收起详情"');

      // 3. Browser 面板：内嵌直显网页视口 + 260px 列表，未遮挡（data-occluded="false"），无覆盖型收起按钮
      useBrowserStore.getState().openUrlInRightBrowser('http://localhost:5173/preview', 'pane-0');
      expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);
      const browserHtml = renderToStaticMarkup(
        React.createElement(
          MotionFeatureBoundary,
          null,
          React.createElement(RightSideCard, { paneIdx: 0, viewportWidth: 1920 }),
        ),
      );
      expect(browserHtml).toContain('data-slot="right-side-browser-tab"');
      expect(browserHtml).toContain('data-occluded="false"');
      expect(browserHtml).toContain('data-slot="right-browser-iframe"');
      expect(browserHtml).toContain('data-slot="right-browser-list"');
      expect(browserHtml).toContain('w-[260px]');
      expect(browserHtml).not.toContain('data-slot="right-browser-collapse-sheet"');

      // 4. Terminal 面板：内嵌直显宽屏视口 + 260px 终端会话列表，无覆盖型收起按钮
      store.openModuleInPane(0, 'terminal');
      useTerminalStore.setState({
        tasks: [
          normalizeBackgroundTaskSummary({
            taskId: 'wide-pty-1',
            sessionId: '',
            workspaceRoot: '/repo',
            scope: 'TASK_SCOPE_WORKSPACE',
            status: 'TASK_STATUS_RUNNING',
            title: 'dev',
            kind: 'user_pty',
            command: 'pnpm dev',
            cols: 100,
            rows: 30,
            exitCode: 0,
            viewportOwnerClientId: 'desktop-1',
            createdUnixMs: '1796252400000',
            updatedUnixMs: '1796252400000',
          }),
        ],
        activeTaskId: 'wide-pty-1',
      });
      const terminalHtml = renderToStaticMarkup(
        React.createElement(
          MotionFeatureBoundary,
          null,
          React.createElement(RightSideCard, { paneIdx: 0, viewportWidth: 1920 }),
        ),
      );
      expect(terminalHtml).toContain('data-slot="right-terminal-sheet-wrap"');
      expect(terminalHtml).toContain('data-slot="right-terminal-list"');
      expect(terminalHtml).not.toContain('data-slot="right-terminal-collapse-sheet"');

      // 5. Plugin 面板：允许 Sheet 的扩展直接双栏内嵌显示；locked-compact 扩展依然保持单栏紧凑态
      store.registerRightSidePluginSlot({
        pluginId: 'inline-sheet-plugin',
        title: '双栏扩展',
        register: true,
        sheet: { enabled: true, policy: 'sheet-on-select' },
      });
      store.registerRightSidePluginSlot({
        pluginId: 'inline-locked-plugin',
        title: '紧凑扩展',
        register: true,
        sheet: { enabled: false, policy: 'locked-compact' },
      });
      store.openPluginInPane(0, 'inline-sheet-plugin');
      const pluginInlineHtml = renderToStaticMarkup(
        React.createElement(
          MotionFeatureBoundary,
          null,
          React.createElement(RightSideCard, { paneIdx: 0, viewportWidth: 1920 }),
        ),
      );
      expect(pluginInlineHtml).toContain('data-slot="right-plugin-sheet"');
      expect(pluginInlineHtml).toContain('data-slot="right-plugin-list"');
      expect(pluginInlineHtml).not.toContain('aria-label="收起详情"');

      store.openPluginInPane(0, 'inline-locked-plugin');
      const pluginLockedHtml = renderToStaticMarkup(
        React.createElement(
          MotionFeatureBoundary,
          null,
          React.createElement(RightSideCard, { paneIdx: 0, viewportWidth: 1920 }),
        ),
      );
      expect(pluginLockedHtml).not.toContain('data-slot="right-plugin-sheet"');
      expect(pluginLockedHtml).toContain('data-plugin-locked-compact="true"');

      // 6. 移动视口（< 768px）永不进入宽屏内嵌直显态
      store.openModuleInPane(0, 'git');
      const mobileHtml = renderToStaticMarkup(
        React.createElement(
          MotionFeatureBoundary,
          null,
          React.createElement(RightSideCard, {
            paneIdx: 0,
            viewportWidth: 390,
            isNarrowViewport: true,
            isMobileViewport: true,
          }),
        ),
      );
      expect(mobileHtml).toContain('data-inline-detail="false"');
      expect(mobileHtml).not.toContain('data-slot="right-git-sheet"');
    });

    it('triggers item-only content blur without whole-card blur when switching selectedItemPath in inline detail mode', () => {
      const prev: RightBlurTransitionSnapshot = {
        sheetOpen: false,
        inlineDetail: true,
        activeTab: 'files',
        fsViewMode: 'source',
        selectedItemPath: 'src/a.ts',
      };
      const next: RightBlurTransitionSnapshot = {
        ...prev,
        selectedItemPath: 'src/b.ts',
      };
      expect(shouldTriggerBlurTransition(prev, next)).toBe(false);
      expect(shouldTriggerSheetItemContentBlur(prev, next)).toBe(true);
    });
  });
});

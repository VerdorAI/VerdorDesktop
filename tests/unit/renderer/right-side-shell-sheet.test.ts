import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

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
  RightSideCard,
  RightSideStack,
  computeRightCardWidth,
  isOutsideCollapseExemptTarget,
  shouldTriggerBlurTransition,
  shouldTriggerSheetItemContentBlur,
  splitSheetItemPath,
  type RightBlurTransitionSnapshot,
} from '@/features/right-side';
import {
  MOBILE_BREAKPOINT_PX,
  PLUGIN_SHEET_WIDTH_RATIO_MAX,
  PLUGIN_SHEET_WIDTH_RATIO_MIN,
  RIGHT_MIN_WIDTH,
  SIDEBAR_WIDTH_DEFAULT,
  computePluginDefaultSheetWidth,
  computeSheetMaxWidth,
  normalizePluginSlot,
  useUiStore,
} from '@/stores/ui.store';
import { createMockElement } from './helpers/right-side-fixtures';

describe('Right Side shell Sheet geometry, blur & mobile (plan/0004 Wave 1)', () => {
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
      expect(html).toContain('data-pane-badge="true"');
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
});

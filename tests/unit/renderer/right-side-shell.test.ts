import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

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
  RightModuleIcon,
  RightModuleLaunchpad,
  RightPluginIcon,
  RightSideCard,
  RightSideStack,
  computeKeepAliveKeys,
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
  RIGHT_SIDE_MODULES,
  SIDEBAR_WIDTH_DEFAULT,
  computePluginDefaultSheetWidth,
  computeSheetMaxWidth,
  normalizePluginSlot,
  useUiStore,
} from '@/stores/ui.store';

function createMockElement(matchedSelectors: readonly string[]): EventTarget {
  const matched = new Set(matchedSelectors);
  return {
    closest(selector: string) {
      return matched.has(selector) ? { selector } : null;
    },
  } as unknown as EventTarget;
}

describe('Right Side shell optimization (plan/0004 Wave 1)', () => {
  afterEach(() => {
    useUiStore.getState().reset();
  });

  describe('1. 3/4-screen adaptive width, plugin ratio clamp & custom drag width priority', () => {
    it('clamps plugin defaultWidthRatio within [0.45, 0.80] and <= sheetMax while preferring customSheetWidth', () => {
      const vw = 1440;
      const sheetMax = computeSheetMaxWidth(vw, true, SIDEBAR_WIDTH_DEFAULT);
      expect(sheetMax).toBe(1070);

      // Normal plugin ratio (0.65 -> round(1440 * 0.65) = 936 <= 1070)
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

      // Below-min ratio (0.2 -> clamped to 0.45 -> 648)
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

      // Above-max ratio (0.98 -> clamped to 0.80 -> 1152, then bounded by sheetMax = 1070)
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

      // User manual drag width always takes priority over plugin defaultWidthRatio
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

      // Base state ignores activePluginSlot ratio and enforces RIGHT_MIN_WIDTH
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

      // Initial mount -> neither blur fires
      expect(shouldTriggerBlurTransition(null, openFileA)).toBe(false);
      expect(shouldTriggerSheetItemContentBlur(null, openFileA)).toBe(false);

      // Expand Sheet -> whole blur only
      expect(shouldTriggerBlurTransition(closed, openFileA)).toBe(true);
      expect(shouldTriggerSheetItemContentBlur(closed, openFileA)).toBe(false);

      // Switch selected item while Sheet stays open -> item content blur ONLY (zero right-list flicker)
      expect(shouldTriggerBlurTransition(openFileA, openFileB)).toBe(false);
      expect(shouldTriggerSheetItemContentBlur(openFileA, openFileB)).toBe(true);

      // Same selected item -> neither fires
      expect(shouldTriggerBlurTransition(openFileB, openFileB)).toBe(false);
      expect(shouldTriggerSheetItemContentBlur(openFileB, openFileB)).toBe(false);

      // Collapse Sheet -> whole blur only
      expect(shouldTriggerBlurTransition(openFileB, closed)).toBe(true);
      expect(shouldTriggerSheetItemContentBlur(openFileB, closed)).toBe(false);

      // Switch Tab -> whole blur only
      expect(shouldTriggerBlurTransition(openFileB, openFilesTab)).toBe(true);
      expect(shouldTriggerSheetItemContentBlur(openFileB, openFilesTab)).toBe(false);

      // Switch fsViewMode -> whole blur only
      expect(shouldTriggerBlurTransition(openFilesTab, openFilesContentMode)).toBe(true);
      expect(shouldTriggerSheetItemContentBlur(openFilesTab, openFilesContentMode)).toBe(false);

      // Switch into plugin tab -> whole blur only; switch item inside plugin Sheet -> item blur only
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

      // Mobile list state: no resize handle, no width badge, no split button, no pane 1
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

      // Mobile Sheet state: pushed full-screen view with back-to-list & close-to-chat controls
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

  describe('4. Keep-Alive offscreen host & global overlay occlusion aggregation', () => {
    it('preserves terminal and registered plugin keys across tab switches via computeKeepAliveKeys', () => {
      const store = useUiStore.getState();
      expect(computeKeepAliveKeys(useUiStore.getState().panes)).toEqual([]);

      // Open terminal then switch back to git -> terminal stays in Keep-Alive host
      store.openModuleInPane(0, 'terminal');
      store.openModuleInPane(0, 'git');
      expect(computeKeepAliveKeys(useUiStore.getState().panes)).toEqual(['pane:0:terminal']);

      // Register & open plugin on pane 1, then switch back to files -> plugin stays in Keep-Alive host
      store.registerRightSidePluginSlot({
        pluginId: 'linear-workbench',
        register: true,
        title: 'Linear',
        icon: 'Kanban',
        sheet: { enabled: true, policy: 'sheet-on-select', defaultWidthRatio: 0.65 },
      });
      store.openPluginInPane(1, 'linear-workbench');
      store.openModuleInPane(1, 'files');
      expect(computeKeepAliveKeys(useUiStore.getState().panes)).toEqual([
        'pane:0:terminal',
        'pane:1:plugin:linear-workbench',
      ]);

      // Verify DOM renders offscreen data-keep-alive-host with both preserved slots
      const html = renderToStaticMarkup(
        React.createElement(RightSideStack, {
          visible: true,
          viewportWidth: 1440,
        }),
      );
      expect(html).toContain('data-keep-alive-host="true"');
      expect(html).toContain('data-keep-alive-slot="pane:0:terminal"');
      expect(html).toContain('data-keep-alive-slot="pane:1:plugin:linear-workbench"');

      // Closing terminal tab releases its Keep-Alive slot
      store.closeTabInPane(0, 'terminal');
      expect(computeKeepAliveKeys(useUiStore.getState().panes)).toEqual([
        'pane:1:plugin:linear-workbench',
      ]);
    });

    it('exposes global overlay and per-pane browser occlusion attributes on RightSideStack', () => {
      const store = useUiStore.getState();
      store.setRightOpen(true);

      // Baseline: nothing occluded
      let html = renderToStaticMarkup(
        React.createElement(RightSideStack, { visible: true, viewportWidth: 1440 }),
      );
      expect(html).toContain('data-overlay-occluded="false"');
      expect(html).toContain('data-pane0-browser-occluded="false"');
      expect(html).toContain('data-pane1-browser-occluded="false"');

      // Global overlay (hoverCardOpen / rightDragging / popoverOpenCount / commandPaletteOpen) occludes all
      store.setHoverCardOpen(true);
      html = renderToStaticMarkup(
        React.createElement(RightSideStack, { visible: true, viewportWidth: 1440 }),
      );
      expect(html).toContain('data-overlay-occluded="true"');
      expect(html).toContain('data-pane0-browser-occluded="true"');
      expect(html).toContain('data-pane1-browser-occluded="true"');
      store.setHoverCardOpen(false);

      store.setRightDragging(true);
      html = renderToStaticMarkup(
        React.createElement(RightSideStack, { visible: true, viewportWidth: 1440 }),
      );
      expect(html).toContain('data-overlay-occluded="true"');
      store.setRightDragging(false);

      store.adjustPopoverOpenCount(1);
      html = renderToStaticMarkup(
        React.createElement(RightSideStack, { visible: true, viewportWidth: 1440 }),
      );
      expect(html).toContain('data-overlay-occluded="true"');
      store.adjustPopoverOpenCount(-1);

      // Split mode: pane 0 full-height Sheet occludes sibling pane 1 browser ONLY
      store.setRightSplit(true);
      store.openModuleInPane(0, 'git');
      store.openModuleInPane(1, 'browser');
      store.selectItemForSheet(0, 'src/renderer/stores/ui.store.ts');

      html = renderToStaticMarkup(
        React.createElement(RightSideStack, { visible: true, viewportWidth: 1440 }),
      );
      expect(html).toContain('data-overlay-occluded="false"');
      expect(html).toContain('data-pane0-browser-occluded="false"');
      expect(html).toContain('data-pane1-browser-occluded="true"');
    });
  });

  describe('5. Plugin ui.right_side@v1 slots & «实况看板» naming/icon sync', () => {
    it('syncs board label to «实况看板» with Activity icon and maps RightPluginIcon with Puzzle fallback', () => {
      const boardMeta = RIGHT_SIDE_MODULES.find((m) => m.id === 'board');
      expect(boardMeta?.label).toBe('实况看板');
      expect(boardMeta?.lucideIcon).toBe('activity');

      const boardSvg = renderToStaticMarkup(
        React.createElement(RightModuleIcon, { moduleId: 'board' }),
      );
      expect(boardSvg).toContain('lucide-activity');
      expect(boardSvg).toContain('stroke-width="1.75"');

      const kanbanSvg = renderToStaticMarkup(
        React.createElement(RightPluginIcon, { icon: 'Kanban' }),
      );
      expect(kanbanSvg).toContain('lucide-kanban');
      expect(kanbanSvg).toContain('stroke-width="1.75"');

      const dbSvg = renderToStaticMarkup(
        React.createElement(RightPluginIcon, { icon: 'database' }),
      );
      expect(dbSvg).toContain('lucide-database');

      const fallbackSvg = renderToStaticMarkup(
        React.createElement(RightPluginIcon, { icon: 'NonExistentCustomIcon' }),
      );
      expect(fallbackSvg).toContain('lucide-puzzle');
    });

    it('renders extensions in Launchpad only when registered plugins exist (omits register=false)', () => {
      const store = useUiStore.getState();

      // No plugins -> no empty extensions section
      let html = renderToStaticMarkup(
        React.createElement(RightModuleLaunchpad, { paneIdx: 0 }),
      );
      expect(html).toContain('实况看板');
      expect(html).not.toContain('data-slot="right-launchpad-extensions"');

      // Plugin with register=false must NOT appear
      store.registerRightSidePluginSlot({
        pluginId: 'silent-tools',
        register: false,
        title: 'Silent Tools',
      });
      html = renderToStaticMarkup(
        React.createElement(RightModuleLaunchpad, { paneIdx: 0 }),
      );
      expect(html).not.toContain('data-slot="right-launchpad-extensions"');
      expect(html).not.toContain('Silent Tools');

      // Plugin with register=true appears under «扩展»
      store.registerRightSidePluginSlot({
        pluginId: 'linear-workbench',
        register: true,
        title: 'Linear',
        description: 'Linear Issue 协作看板',
        icon: 'Kanban',
        sheet: { enabled: true, policy: 'sheet-on-select', defaultWidthRatio: 0.65 },
      });
      html = renderToStaticMarkup(
        React.createElement(RightModuleLaunchpad, { paneIdx: 0 }),
      );
      expect(html).toContain('data-slot="right-launchpad-extensions"');
      expect(html).toContain('扩展');
      expect(html).toContain('Linear');
      expect(html).toContain('data-pane-open-plugin="linear-workbench"');
    });

    it('renders plugin tabs with Sheet vs locked-compact enforcement and hides list on mobile Sheet', () => {
      const store = useUiStore.getState();
      store.setRightOpen(true);

      // 1) sheet-on-open plugin auto-opens Sheet on activation
      store.registerRightSidePluginSlot({
        pluginId: 'linear-workbench',
        register: true,
        title: 'Linear',
        icon: 'Kanban',
        sheet: { enabled: true, policy: 'sheet-on-open', defaultWidthRatio: 0.65 },
      });
      expect(store.openPluginInPane(0, 'linear-workbench')).toBe(true);
      expect(useUiStore.getState().panes[0].sheetOpen).toBe(true);

      const desktopPluginHtml = renderToStaticMarkup(
        React.createElement(RightSideCard, {
          paneIdx: 0,
          viewportWidth: 1440,
          isMobileViewport: false,
        }),
      );
      expect(desktopPluginHtml).toContain('data-plugin-tab="linear-workbench"');
      expect(desktopPluginHtml).toContain('data-slot="right-plugin-pane"');
      expect(desktopPluginHtml).toContain('data-slot="right-plugin-sheet"');
      expect(desktopPluginHtml).toContain('data-slot="right-plugin-list"');
      // Width badge reflects 0.65 * 1440 = 936px
      expect(desktopPluginHtml).toContain('936px');

      // Mobile full-screen Sheet hides plugin compact list completely
      const mobilePluginHtml = renderToStaticMarkup(
        React.createElement(RightSideCard, {
          paneIdx: 0,
          viewportWidth: 390,
          isNarrowViewport: true,
          isMobileViewport: true,
        }),
      );
      expect(mobilePluginHtml).toContain('data-slot="right-plugin-sheet"');
      expect(mobilePluginHtml).not.toContain('data-slot="right-plugin-list"');

      // 2) locked-compact plugin (sheet.enabled === false) forces compact layout & blocks Sheet
      store.registerRightSidePluginSlot({
        pluginId: 'metrics-compact',
        register: true,
        title: 'Metrics',
        icon: 'Database',
        sheet: { enabled: false, policy: 'locked-compact' },
      });
      expect(store.openPluginInPane(0, 'metrics-compact')).toBe(true);
      expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);
      expect(store.requestPluginSheetOpen(0, 'metrics-compact', 'item/1')).toBe(false);

      const lockedHtml = renderToStaticMarkup(
        React.createElement(RightSideCard, {
          paneIdx: 0,
          viewportWidth: 1440,
          isMobileViewport: false,
        }),
      );
      expect(lockedHtml).toContain('data-plugin-locked-compact="true"');
      expect(lockedHtml).not.toContain('data-slot="right-plugin-sheet"');
      expect(lockedHtml).toContain('锁定紧凑');
    });
  });
});

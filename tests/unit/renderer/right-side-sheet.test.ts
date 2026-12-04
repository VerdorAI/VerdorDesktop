import { afterEach, describe, expect, it } from 'vitest';
import {
  OUTSIDE_COLLAPSE_EXEMPT_SELECTORS,
  computePaneVerticalGeometry,
  computeRightCardWidth,
  isOutsideCollapseExemptTarget,
  shouldTriggerBlurTransition,
  type RightBlurTransitionSnapshot,
} from '@/features/right-side';
import {
  FLOATING_EDGE_GAP,
  RIGHT_MIN_WIDTH,
  SHEET_LEFT_RESERVE_MAX,
  SHEET_LEFT_RESERVE_MIN,
  SIDEBAR_WIDTH_DEFAULT,
  computeSheetLeftReserve,
  computeSheetMaxWidth,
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

describe('Right Side v2 container, Sheet adaptive sizing, split exclusivity & blur guard', () => {
  afterEach(() => {
    useUiStore.getState().reset();
  });

  it('locks Right Side minimum width >= 340px in both base and Sheet modes', () => {
    const store = useUiStore.getState();

    store.setRightBaseWidth(180);
    expect(useUiStore.getState().rightBaseWidth).toBe(RIGHT_MIN_WIDTH);

    store.setPaneSheetWidth(0, 220);
    expect(useUiStore.getState().panes[0].customSheetWidth).toBe(RIGHT_MIN_WIDTH);

    const baseWidth = computeRightCardWidth({
      viewportWidth: 1440,
      sidebarOpen: true,
      sidebarWidth: SIDEBAR_WIDTH_DEFAULT,
      rightBaseWidth: 200,
      sheetOpen: false,
      customSheetWidth: null,
    });
    expect(baseWidth.cardWidth).toBe(RIGHT_MIN_WIDTH);

    const customSheetWidth = computeRightCardWidth({
      viewportWidth: 1440,
      sidebarOpen: true,
      sidebarWidth: SIDEBAR_WIDTH_DEFAULT,
      rightBaseWidth: RIGHT_MIN_WIDTH,
      sheetOpen: true,
      customSheetWidth: 120,
    });
    expect(customSheetWidth.cardWidth).toBe(RIGHT_MIN_WIDTH);
  });

  it('expands Sheet adaptively across 1920/1440/1280/1024/800 viewports using 1/4-screen left reserve (3/4-screen Sheet width)', () => {
    const expected: ReadonlyArray<readonly [number, number, number]> = [
      [1920, 480, 1430],
      [1440, 360, 1070],
      [1280, 320, 950],
      [1024, 256, 758],
      [800, 200, 590],
    ];

    for (const [vw, expectedReserve, expectedMax] of expected) {
      const reserve = computeSheetLeftReserve(vw);
      expect(reserve).toBe(expectedReserve);
      expect(reserve).toBeGreaterThanOrEqual(SHEET_LEFT_RESERVE_MIN);
      expect(reserve).toBeLessThanOrEqual(SHEET_LEFT_RESERVE_MAX);

      const sheetMax = computeSheetMaxWidth(vw, true, SIDEBAR_WIDTH_DEFAULT);
      expect(sheetMax).toBe(expectedMax);

      const { cardWidth, sheetMax: computedMax } = computeRightCardWidth({
        viewportWidth: vw,
        sidebarOpen: true,
        sidebarWidth: SIDEBAR_WIDTH_DEFAULT,
        rightBaseWidth: RIGHT_MIN_WIDTH,
        sheetOpen: true,
        customSheetWidth: null,
      });

      expect(computedMax).toBe(sheetMax);
      expect(cardWidth).toBe(sheetMax);
      expect(cardWidth).toBeGreaterThanOrEqual(RIGHT_MIN_WIDTH);

      // 验证从窗口左边缘算起的剩余留白严格等于 1/4 视口预留值
      const actualRemainingReserve = vw - cardWidth - FLOATING_EDGE_GAP;
      expect(actualRemainingReserve).toBe(reserve);
    }

    // 自定义拖拽宽度受 sheetMax 上限钳制
    const clamped = computeRightCardWidth({
      viewportWidth: 1280,
      sidebarOpen: true,
      sidebarWidth: SIDEBAR_WIDTH_DEFAULT,
      rightBaseWidth: RIGHT_MIN_WIDTH,
      sheetOpen: true,
      customSheetWidth: 9999,
    });
    expect(clamped.cardWidth).toBe(clamped.sheetMax);
  });

  it('enforces mutually exclusive full-height Sheet expansion across upper & lower panes in 1-to-2 split mode', () => {
    const store = useUiStore.getState();
    store.setRightSplit(true);
    store.setSplitRatio(0.55);
    store.openModuleInPane(0, 'git');
    store.openModuleInPane(1, 'files');

    // 未展开 Sheet 时上下两窗格按 splitRatio 平分垂直空间
    expect(
      computePaneVerticalGeometry({
        paneIdx: 0,
        rightSplit: true,
        splitRatio: 0.55,
        sheetOpen: false,
      }),
    ).toEqual({
      top: '0px',
      height: 'calc(55% - 5px)',
      zIndex: 20,
    });
    expect(
      computePaneVerticalGeometry({
        paneIdx: 1,
        rightSplit: true,
        splitRatio: 0.55,
        sheetOpen: false,
      }),
    ).toEqual({
      top: 'calc(55% + 5px)',
      height: 'calc(45% - 5px)',
      zIndex: 20,
    });

    // 上窗格展开 Sheet 时独享全高覆盖（top: 0px, height: 100%, zIndex: 25）
    store.selectItemForSheet(0, 'src/renderer/features/right-side/RightSideStack.tsx');
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(true);
    expect(useUiStore.getState().panes[1].sheetOpen).toBe(false);
    expect(
      computePaneVerticalGeometry({
        paneIdx: 0,
        rightSplit: true,
        splitRatio: 0.55,
        sheetOpen: true,
      }),
    ).toEqual({
      top: '0px',
      height: '100%',
      zIndex: 25,
    });

    // 下窗格展开 Sheet 时互斥收起上窗格并接管全高覆盖
    store.selectItemForSheet(1, 'README.md');
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);
    expect(useUiStore.getState().panes[1].sheetOpen).toBe(true);
    expect(
      computePaneVerticalGeometry({
        paneIdx: 1,
        rightSplit: true,
        splitRatio: 0.55,
        sheetOpen: true,
      }),
    ).toEqual({
      top: '0px',
      height: '100%',
      zIndex: 25,
    });

    // 收起下窗格 Sheet 后恢复原始分栏几何
    store.collapsePaneSheet(1);
    expect(useUiStore.getState().panes[1].sheetOpen).toBe(false);
  });

  it('auto-collapses Sheet and blocks re-expansion when switching into locked-compact modules (board/terminal) while allowing sheet-on-select for browser', () => {
    const store = useUiStore.getState();

    for (const lockedModule of ['board', 'terminal'] as const) {
      store.openModuleInPane(0, 'git');
      store.selectItemForSheet(0, 'src/renderer/stores/ui.store.ts');
      expect(useUiStore.getState().panes[0].sheetOpen).toBe(true);

      store.openModuleInPane(0, lockedModule);
      expect(useUiStore.getState().panes[0].activeTab).toBe(lockedModule);
      expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);

      // 处于锁定紧凑模块时，强行选中文件不得重新撑开 Sheet
      store.selectItemForSheet(0, 'src/renderer/stores/ui.store.ts');
      expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);
    }

    // 切入 browser 模块时默认合上展示标签列表，选中标签后允许展开 Sheet
    store.openModuleInPane(0, 'git');
    store.selectItemForSheet(0, 'src/renderer/stores/ui.store.ts');
    store.openModuleInPane(0, 'browser');
    expect(useUiStore.getState().panes[0].activeTab).toBe('browser');
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);

    store.selectItemForSheet(0, 'tab-1');
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(true);
    expect(useUiStore.getState().panes[0].selectedItemPath).toBe('tab-1');

    // 关闭全部标签页后回到 Launchpad（activeTab === null），Sheet 同步保持关闭
    const openTabs = [...useUiStore.getState().panes[0].openTabs];
    for (const tab of openTabs) {
      store.closeTabInPane(0, tab);
    }
    expect(useUiStore.getState().panes[0].activeTab).toBeNull();
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);
  });

  it('triggers Gaussian blur only on Sheet expand/collapse, tab switch, or fsViewMode switch — NEVER on item-only switches while Sheet stays open', () => {
    const baseClosed: RightBlurTransitionSnapshot = {
      sheetOpen: false,
      activeTab: 'git',
      fsViewMode: 'diff',
      selectedItemPath: null,
    };

    // 首次挂载绝不触发整卡模糊闪烁
    expect(shouldTriggerBlurTransition(null, baseClosed)).toBe(false);

    // Sheet 展开（false -> true）：触发整卡过渡模糊
    const expandedFileA: RightBlurTransitionSnapshot = {
      ...baseClosed,
      sheetOpen: true,
      selectedItemPath: 'src/a.ts',
    };
    expect(shouldTriggerBlurTransition(baseClosed, expandedFileA)).toBe(true);

    // 零闪烁红线：Sheet 保持展开且仅切换选中项（仅 selectedItemPath 变化）时必须返回 false
    const expandedFileB: RightBlurTransitionSnapshot = {
      ...expandedFileA,
      selectedItemPath: 'src/b.ts',
    };
    expect(shouldTriggerBlurTransition(expandedFileA, expandedFileB)).toBe(false);

    // Sheet 收起（true -> false）：触发整卡过渡模糊
    const collapsedAfterB: RightBlurTransitionSnapshot = {
      ...expandedFileB,
      sheetOpen: false,
    };
    expect(shouldTriggerBlurTransition(expandedFileB, collapsedAfterB)).toBe(true);

    // 切换 activeTab（含切回 null 启动台）：触发整卡过渡模糊
    const switchedToFiles: RightBlurTransitionSnapshot = {
      ...expandedFileB,
      activeTab: 'files',
    };
    expect(shouldTriggerBlurTransition(expandedFileB, switchedToFiles)).toBe(true);

    const switchedToLaunchpad: RightBlurTransitionSnapshot = {
      ...collapsedAfterB,
      activeTab: null,
    };
    expect(shouldTriggerBlurTransition(collapsedAfterB, switchedToLaunchpad)).toBe(true);

    // 切换 fsViewMode（diff -> content）：触发整卡过渡模糊
    const switchedFsMode: RightBlurTransitionSnapshot = {
      ...switchedToFiles,
      fsViewMode: 'content',
    };
    expect(shouldTriggerBlurTransition(switchedToFiles, switchedFsMode)).toBe(true);
  });

  it('exempts resize handles, diff/file openers, dialogs, menus, popovers, and toasts from outside-click collapse', () => {
    for (const selector of OUTSIDE_COLLAPSE_EXEMPT_SELECTORS) {
      const target = createMockElement([selector]);
      expect(isOutsideCollapseExemptTarget(target)).toBe(true);
    }

    // 文本子节点需沿 parentElement 向上命中豁免选择器
    const textNodeLike = {
      parentElement: createMockElement(['[data-open-diff]']),
    } as unknown as EventTarget;
    expect(isOutsideCollapseExemptTarget(textNodeLike)).toBe(true);

    // 普通外部画布节点与 null 目标不享有豁免
    const normalOutsideTarget = createMockElement([]);
    expect(isOutsideCollapseExemptTarget(normalOutsideTarget)).toBe(false);
    expect(isOutsideCollapseExemptTarget(null)).toBe(false);
  });
});

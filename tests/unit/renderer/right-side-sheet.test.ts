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

      // Verify exact remaining left-side reserve from window left edge matches 1/4 reserve
      const actualRemainingReserve = vw - cardWidth - FLOATING_EDGE_GAP;
      expect(actualRemainingReserve).toBe(reserve);
    }

    // Custom dragged Sheet width is clamped cleanly to sheetMax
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

    // Both panes share split geometry before any Sheet opens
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

    // Upper card opens Sheet -> stretches full-height (top: 0px, height: 100%, zIndex: 25)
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

    // Lower card opens Sheet -> automatically collapses upper card & takes full-height overlay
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

    // Collapsing lower card restores original split geometry
    store.collapsePaneSheet(1);
    expect(useUiStore.getState().panes[1].sheetOpen).toBe(false);
  });

  it('auto-collapses Sheet and blocks re-expansion when switching into locked-compact modules (board/terminal/browser)', () => {
    const store = useUiStore.getState();

    for (const lockedModule of ['board', 'terminal', 'browser'] as const) {
      store.openModuleInPane(0, 'git');
      store.selectItemForSheet(0, 'src/renderer/stores/ui.store.ts');
      expect(useUiStore.getState().panes[0].sheetOpen).toBe(true);

      store.openModuleInPane(0, lockedModule);
      expect(useUiStore.getState().panes[0].activeTab).toBe(lockedModule);
      expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);

      // Attempting to expand Sheet while locked-compact is active must be rejected
      store.selectItemForSheet(0, 'src/renderer/stores/ui.store.ts');
      expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);
    }

    // Closing all tabs enters Launchpad (activeTab === null) and ensures Sheet is closed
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

    // Initial mount never triggers blur flash
    expect(shouldTriggerBlurTransition(null, baseClosed)).toBe(false);

    // Sheet expand (false -> true): MUST trigger blur
    const expandedFileA: RightBlurTransitionSnapshot = {
      ...baseClosed,
      sheetOpen: true,
      selectedItemPath: 'src/a.ts',
    };
    expect(shouldTriggerBlurTransition(baseClosed, expandedFileA)).toBe(true);

    // Switching files while Sheet stays open (true -> true, only selectedItemPath changes):
    // STRICT ZERO-FLICKER REDLINE -> MUST return false!
    const expandedFileB: RightBlurTransitionSnapshot = {
      ...expandedFileA,
      selectedItemPath: 'src/b.ts',
    };
    expect(shouldTriggerBlurTransition(expandedFileA, expandedFileB)).toBe(false);

    // Sheet collapse (true -> false): MUST trigger blur
    const collapsedAfterB: RightBlurTransitionSnapshot = {
      ...expandedFileB,
      sheetOpen: false,
    };
    expect(shouldTriggerBlurTransition(expandedFileB, collapsedAfterB)).toBe(true);

    // Switching activeTab (git -> files, or files -> null Launchpad): MUST trigger blur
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

    // Switching fsViewMode (diff -> content): MUST trigger blur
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

    // Text node child whose parentElement matches an exempt selector
    const textNodeLike = {
      parentElement: createMockElement(['[data-open-diff]']),
    } as unknown as EventTarget;
    expect(isOutsideCollapseExemptTarget(textNodeLike)).toBe(true);

    // Regular outside element (e.g. main conversation paragraph) is NOT exempt
    const normalOutsideTarget = createMockElement([]);
    expect(isOutsideCollapseExemptTarget(normalOutsideTarget)).toBe(false);
    expect(isOutsideCollapseExemptTarget(null)).toBe(false);
  });
});

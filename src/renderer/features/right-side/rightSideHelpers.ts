import {
  RIGHT_MIN_WIDTH,
  computePluginDefaultSheetWidth,
  computeSheetMaxWidth,
  type RightPaneState,
  type RightSidePluginSlot,
  type RightSideTabId,
} from '@/stores/ui.store';

/**
 * Selectors exempted from triggering outside-click Sheet collapse (`mousedown`).
 * Prevents drag handles, cross-side diff/file openers, dialogs, popovers, menus,
 * link hover cards, context menus, Base UI portals, and toast notifications from
 * prematurely collapsing an active Right Side Sheet.
 */
export const OUTSIDE_COLLAPSE_EXEMPT_SELECTORS = [
  '[data-pane-resize]',
  '[data-open-diff]',
  '[data-open-file]',
  '[data-slot="command-palette"]',
  '[role="dialog"]',
  '[role="menu"]',
  '[data-radix-popper-content-wrapper]',
  '[data-toast-viewport]',
  '[data-link-hover-card]',
  '[data-link-context-menu]',
  '[data-base-ui-portal]',
] as const;

interface ClosestCapableTarget {
  closest?: (selector: string) => unknown;
  parentElement?: ClosestCapableTarget | null;
}

/**
 * Pure check determining whether a pointer event target belongs to an exempt surface
 * that must NOT trigger Right Side Sheet outside collapse.
 */
export function isOutsideCollapseExemptTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') {
    return false;
  }
  const candidate = target as ClosestCapableTarget;
  const element =
    typeof candidate.closest === 'function'
      ? candidate
      : candidate.parentElement && typeof candidate.parentElement.closest === 'function'
        ? candidate.parentElement
        : null;

  if (!element || typeof element.closest !== 'function') {
    return false;
  }

  for (const selector of OUTSIDE_COLLAPSE_EXEMPT_SELECTORS) {
    if (element.closest(selector)) {
      return true;
    }
  }
  return false;
}

export interface RightBlurTransitionSnapshot {
  readonly sheetOpen: boolean;
  readonly activeTab: RightSideTabId | null;
  readonly fsViewMode: 'content' | 'diff';
  readonly selectedItemPath: string | null;
}

/**
 * Determines whether the Right Side card body should play the transient `<= 3.5px`
 * whole-body Gaussian blur transition (`.right-blur-enter`):
 * - Triggers on Sheet expand/collapse (`sheetOpen` toggled)
 * - Triggers on `activeTab` switches (including plugin tabs & entering/leaving Launchpad `null`)
 * - Triggers on `fsViewMode` switches (`content` <-> `diff`)
 * - Strictly returns `false` when `sheetOpen` stays `true` and ONLY `selectedItemPath`
 *   changes (prevents flicker on the right-anchored list when browsing files inside an open Sheet).
 */
export function shouldTriggerBlurTransition(
  prev: RightBlurTransitionSnapshot | null,
  next: RightBlurTransitionSnapshot,
): boolean {
  if (!prev) {
    return false;
  }
  if (prev.sheetOpen !== next.sheetOpen) {
    return true;
  }
  if (prev.activeTab !== next.activeTab) {
    return true;
  }
  if (prev.fsViewMode !== next.fsViewMode) {
    return true;
  }
  return false;
}

/**
 * Determines whether an already-open Sheet should play the layered item-switch
 * transient Gaussian blur transition (design/0008 §1):
 * - Header filename/path: `.sheet-header-blur-enter` (top-down <= 2.5px)
 * - Left detail body: `.sheet-body-blur-enter` (<= 3px)
 * - Right-anchored list stays completely static with zero blur flicker.
 */
export function shouldTriggerSheetItemContentBlur(
  prev: RightBlurTransitionSnapshot | null,
  next: RightBlurTransitionSnapshot,
): boolean {
  if (!prev) {
    return false;
  }
  return (
    prev.sheetOpen &&
    next.sheetOpen &&
    prev.activeTab === next.activeTab &&
    prev.fsViewMode === next.fsViewMode &&
    prev.selectedItemPath !== next.selectedItemPath
  );
}

/**
 * Splits a workspace-relative item path into basename + parent directory path
 * for layered Sheet header display.
 */
export function splitSheetItemPath(itemPath: string | null): {
  fileName: string;
  dirPath: string;
} {
  if (!itemPath) {
    return { fileName: '', dirPath: '' };
  }
  const normalized = itemPath.replace(/\\/g, '/').replace(/\/+$/, '');
  const lastSlash = normalized.lastIndexOf('/');
  if (lastSlash < 0) {
    return { fileName: normalized, dirPath: '' };
  }
  return {
    fileName: normalized.slice(lastSlash + 1),
    dirPath: normalized.slice(0, lastSlash),
  };
}

export interface ComputeRightCardWidthParams {
  readonly viewportWidth: number;
  readonly sidebarOpen: boolean;
  readonly sidebarWidth: number;
  readonly rightBaseWidth: number;
  readonly sheetOpen: boolean;
  readonly customSheetWidth: number | null;
  /** Active registered plugin slot (`ui.right_side@v1`) when a plugin tab is active. */
  readonly activePluginSlot?: RightSidePluginSlot | null;
}

/**
 * Computes the effective Right Side card width and dynamic adaptive `sheetMax`:
 * - Base state (`!sheetOpen`): `Math.max(RIGHT_MIN_WIDTH, rightBaseWidth)`
 * - Sheet state (`sheetOpen`):
 *   - User manual drag width `customSheetWidth` takes highest priority (clamped `[RIGHT_MIN_WIDTH, sheetMax]`)
 *   - Registered plugin slot: `computePluginDefaultSheetWidth(vw, slot.sheet.defaultWidthRatio)` (clamped `[0.45, 0.80]` & `<= sheetMax`)
 *   - Built-in module (`git` / `files`): adaptive `sheetMax` (~3/4 viewport width)
 */
export function computeRightCardWidth(params: ComputeRightCardWidthParams): {
  cardWidth: number;
  sheetMax: number;
} {
  const sheetMax = computeSheetMaxWidth(
    params.viewportWidth,
    params.sidebarOpen,
    params.sidebarWidth,
  );
  if (!params.sheetOpen) {
    return {
      cardWidth: Math.max(RIGHT_MIN_WIDTH, Math.round(params.rightBaseWidth)),
      sheetMax,
    };
  }
  if (params.customSheetWidth !== null) {
    return {
      cardWidth: Math.max(
        RIGHT_MIN_WIDTH,
        Math.min(sheetMax, Math.round(params.customSheetWidth)),
      ),
      sheetMax,
    };
  }
  if (params.activePluginSlot) {
    return {
      cardWidth: computePluginDefaultSheetWidth(
        params.viewportWidth,
        params.activePluginSlot.sheet.defaultWidthRatio,
      ),
      sheetMax,
    };
  }
  return { cardWidth: sheetMax, sheetMax };
}

/**
 * Computes stable offscreen Keep-Alive slot keys for `terminal` and registered plugin tabs
 * across both Right Side panes so switching tabs never unmounts stateful terminal/plugin hosts.
 */
export function computeKeepAliveKeys(
  panes: readonly [RightPaneState, RightPaneState],
): string[] {
  const keys: string[] = [];
  const seen = new Set<string>();

  const pushKey = (key: string) => {
    if (!seen.has(key)) {
      seen.add(key);
      keys.push(key);
    }
  };

  for (let idx = 0; idx < panes.length; idx += 1) {
    const pane = panes[idx];
    if (!pane) continue;
    if (pane.openTabs.includes('terminal') || pane.activeTab === 'terminal') {
      pushKey(`pane:${idx}:terminal`);
    }
    for (const pluginTabId of pane.openPluginTabs) {
      pushKey(`pane:${idx}:${pluginTabId}`);
    }
    if (pane.activePluginTabId) {
      pushKey(`pane:${idx}:${pane.activePluginTabId}`);
    }
  }

  return keys;
}

export interface PaneVerticalGeometry {
  readonly top: string;
  readonly height: string;
  readonly zIndex: number;
}

/**
 * Computes the vertical geometry (`top`, `height`, `zIndex`) for a Right Side card.
 * In 1-to-2 split mode, expanding either pane's Sheet stretches it smoothly to full
 * height (`top: 0px; height: 100%; zIndex: 25`) covering the sibling half-card.
 */
export function computePaneVerticalGeometry(params: {
  readonly paneIdx: 0 | 1;
  readonly rightSplit: boolean;
  readonly splitRatio: number;
  readonly sheetOpen: boolean;
}): PaneVerticalGeometry {
  if (!params.rightSplit || params.sheetOpen) {
    return {
      top: '0px',
      height: '100%',
      zIndex: params.sheetOpen ? 25 : 20,
    };
  }

  const topPercent = Math.round(params.splitRatio * 1000) / 10;
  const bottomPercent = Math.round((1 - params.splitRatio) * 1000) / 10;
  if (params.paneIdx === 0) {
    return {
      top: '0px',
      height: `calc(${topPercent}% - 5px)`,
      zIndex: 20,
    };
  }
  return {
    top: `calc(${topPercent}% + 5px)`,
    height: `calc(${bottomPercent}% - 5px)`,
    zIndex: 20,
  };
}

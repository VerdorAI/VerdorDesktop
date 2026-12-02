import * as React from 'react';
import { cn } from '@/lib/utils';
import {
  RIGHT_MIN_WIDTH,
  SPLIT_RATIO_MAX,
  SPLIT_RATIO_MIN,
  selectGlobalOverlayOccluded,
  selectPaneOccludedForBrowser,
  useUiStore,
} from '@/stores/ui.store';
import { RightSideCard } from './RightSideCard';
import { computeKeepAliveKeys } from './rightSideHelpers';

export { computeKeepAliveKeys };

export const RIGHT_SIDE_OCCLUSION_EVENT = 'verdor:right-side-occlusion';

export interface RightSideOcclusionEventDetail {
  readonly globalOccluded: boolean;
  readonly pane0Occluded: boolean;
  readonly pane1Occluded: boolean;
  readonly commandPaletteOpen: boolean;
  readonly popoverOpenCount: number;
  readonly modalOpenCount: number;
  readonly rightDragging: boolean;
  readonly hoverCardOpen: boolean;
  readonly rightSplit: boolean;
}

export interface RightSideStackProps {
  visible: boolean;
  viewportWidth: number;
  isNarrowViewport?: boolean;
  isMobileViewport?: boolean;
  className?: string;
}

/**
 * Full-height floating Right Side stack container (`fixed top-2.5 right-2.5 bottom-2.5` on desktop,
 * full-screen `fixed inset-0` on mobile Web `< 768px`).
 * - Single-card mode (`!rightSplit` or mobile): renders pane 0 at full height (`top: 0; height: 100%`)
 * - 1-to-2 vertical split mode (`rightSplit` on desktop): renders panes 0 & 1 without clipping overflow
 *   so either card can expand smoothly to full height (`top: 0; height: 100%; zIndex: 25`)
 *   and adaptive horizontal Sheet width simultaneously, covering its sibling half-card.
 * - Maintains an offscreen Keep-Alive host (`data-keep-alive-host`) for `terminal` & registered plugin tabs.
 * - Aggregates global overlay & split-Sheet occlusion signals (`data-overlay-occluded`,
 *   `data-pane0-browser-occluded`, `data-pane1-browser-occluded`) and broadcasts
 *   `verdor:right-side-occlusion` CustomEvents for Electron `WebContentsView` freeze coordination.
 */
export const RightSideStack: React.FC<RightSideStackProps> = ({
  visible,
  viewportWidth,
  isNarrowViewport = false,
  isMobileViewport = false,
  className,
}) => {
  const rightOpen = useUiStore((s) => s.rightOpen);
  const rightBaseWidth = useUiStore((s) => s.rightBaseWidth);
  const rightSplit = useUiStore((s) => s.rightSplit);
  const splitRatio = useUiStore((s) => s.splitRatio);
  const panes = useUiStore((s) => s.panes);
  const commandPaletteOpen = useUiStore((s) => s.commandPaletteOpen);
  const popoverOpenCount = useUiStore((s) => s.popoverOpenCount);
  const modalOpenCount = useUiStore((s) => s.modalOpenCount);
  const rightDragging = useUiStore((s) => s.rightDragging);
  const hoverCardOpen = useUiStore((s) => s.hoverCardOpen);
  const setSplitRatio = useUiStore((s) => s.setSplitRatio);

  const mountRef = React.useRef<HTMLDivElement | null>(null);
  const splitDragCleanupRef = React.useRef<(() => void) | null>(null);

  const effectiveRightSplit = rightSplit && !isMobileViewport;
  const pane0SheetOpen = panes[0].sheetOpen;
  const pane1SheetOpen = panes[1].sheetOpen;

  const occlusionSnapshot = React.useMemo(
    () => ({
      commandPaletteOpen,
      popoverOpenCount,
      modalOpenCount,
      rightDragging,
      hoverCardOpen,
      rightSplit: effectiveRightSplit,
      panes,
    }),
    [
      commandPaletteOpen,
      popoverOpenCount,
      modalOpenCount,
      rightDragging,
      hoverCardOpen,
      effectiveRightSplit,
      panes,
    ],
  );

  const globalOccluded = selectGlobalOverlayOccluded(occlusionSnapshot);
  const pane0Occluded = selectPaneOccludedForBrowser(occlusionSnapshot, 0);
  const pane1Occluded = selectPaneOccludedForBrowser(occlusionSnapshot, 1);

  const keepAliveKeys = React.useMemo(() => computeKeepAliveKeys(panes), [panes]);

  const prevOcclusionRef = React.useRef<{
    globalOccluded: boolean;
    pane0Occluded: boolean;
    pane1Occluded: boolean;
  } | null>(null);

  React.useEffect(() => {
    if (!visible || typeof window === 'undefined' || typeof CustomEvent === 'undefined') {
      return;
    }
    const prev = prevOcclusionRef.current;
    if (
      prev &&
      prev.globalOccluded === globalOccluded &&
      prev.pane0Occluded === pane0Occluded &&
      prev.pane1Occluded === pane1Occluded
    ) {
      return;
    }
    prevOcclusionRef.current = { globalOccluded, pane0Occluded, pane1Occluded };
    const detail: RightSideOcclusionEventDetail = {
      globalOccluded,
      pane0Occluded,
      pane1Occluded,
      commandPaletteOpen,
      popoverOpenCount,
      modalOpenCount,
      rightDragging,
      hoverCardOpen,
      rightSplit: effectiveRightSplit,
    };
    window.dispatchEvent(new CustomEvent<RightSideOcclusionEventDetail>(RIGHT_SIDE_OCCLUSION_EVENT, { detail }));
  }, [
    visible,
    globalOccluded,
    pane0Occluded,
    pane1Occluded,
    commandPaletteOpen,
    popoverOpenCount,
    modalOpenCount,
    rightDragging,
    hoverCardOpen,
    effectiveRightSplit,
  ]);

  React.useEffect(() => {
    return () => {
      splitDragCleanupRef.current?.();
    };
  }, []);

  if (!visible) {
    return null;
  }

  const anySheetOpen = pane0SheetOpen || (effectiveRightSplit && pane1SheetOpen);
  const splitPercent = Math.round(splitRatio * 1000) / 10;

  const handleSplitDividerMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0 || isMobileViewport) return;
    event.preventDefault();
    event.stopPropagation();

    const mountEl = mountRef.current;
    if (!mountEl) return;

    splitDragCleanupRef.current?.();
    document.body.classList.add('resizing-row');
    useUiStore.getState().setRightDragging(true);

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const rect = mountEl.getBoundingClientRect();
      if (rect.height <= 0) return;
      const rawRatio = (moveEvent.clientY - rect.top) / rect.height;
      const clamped = Math.max(SPLIT_RATIO_MIN, Math.min(SPLIT_RATIO_MAX, rawRatio));
      setSplitRatio(clamped);
    };

    const cleanup = () => {
      document.body.classList.remove('resizing-row');
      useUiStore.getState().setRightDragging(false);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', cleanup);
      window.removeEventListener('blur', cleanup);
      splitDragCleanupRef.current = null;
    };

    splitDragCleanupRef.current = cleanup;
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', cleanup);
    window.addEventListener('blur', cleanup);
  };

  return (
    <div
      data-slot="right-side-stack"
      data-right-open={rightOpen ? 'true' : 'false'}
      data-right-split={effectiveRightSplit ? 'true' : 'false'}
      data-mobile-viewport={isMobileViewport ? 'true' : 'false'}
      data-overlay-occluded={String(globalOccluded)}
      data-pane0-browser-occluded={String(pane0Occluded)}
      data-pane1-browser-occluded={String(pane1Occluded)}
      aria-hidden={!rightOpen}
      className={cn(
        'fixed flex flex-col tx-panel',
        isMobileViewport ? 'inset-0' : 'top-2.5 right-2.5 bottom-2.5',
        anySheetOpen ? 'z-[var(--z-sheet-float)]' : 'z-[var(--z-side-float)]',
        rightOpen
          ? 'translate-x-0 opacity-100 pointer-events-auto'
          : 'translate-x-[calc(100%+24px)] opacity-0 pointer-events-none',
        className,
      )}
      style={{
        width: isMobileViewport
          ? '100%'
          : `${Math.max(RIGHT_MIN_WIDTH, Math.round(rightBaseWidth))}px`,
      }}
    >
      {/* Offscreen Keep-Alive host preserving terminal & registered plugin identities across tab switches */}
      <div
        data-keep-alive-host="true"
        aria-hidden="true"
        className="pointer-events-none fixed -left-[9999px] top-0 h-0 w-0 overflow-hidden opacity-0"
      >
        {keepAliveKeys.map((slotKey) => (
          <div key={slotKey} data-keep-alive-slot={slotKey} />
        ))}
      </div>

      {/* Intentionally NOT overflow-hidden so cards can expand both leftward and to full height */}
      <div ref={mountRef} className="relative flex min-h-0 flex-1 flex-col">
        <RightSideCard
          paneIdx={0}
          viewportWidth={viewportWidth}
          isNarrowViewport={isNarrowViewport}
          isMobileViewport={isMobileViewport}
        />

        {effectiveRightSplit && !anySheetOpen ? (
          <div
            data-split-divider="true"
            role="separator"
            aria-orientation="horizontal"
            aria-label="拖拽调整上下分栏高度比例"
            title="拖拽调整上下两个 Right Side 高度比例"
            onMouseDown={handleSplitDividerMouseDown}
            className="group absolute right-0 left-0 z-[21] flex h-[10px] cursor-row-resize items-center justify-center"
            style={{ top: `calc(${splitPercent}% - 5px)` }}
          >
            <div className="h-1 w-12 rounded-full bg-border tx-fast group-hover:bg-primary/60" />
          </div>
        ) : null}

        {effectiveRightSplit ? (
          <RightSideCard
            paneIdx={1}
            viewportWidth={viewportWidth}
            isNarrowViewport={isNarrowViewport}
            isMobileViewport={isMobileViewport}
          />
        ) : null}
      </div>
    </div>
  );
};
RightSideStack.displayName = 'RightSideStack';

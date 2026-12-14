import { useCallback, useEffect, useRef, useState } from 'react';
import { m } from 'motion/react';
import { ResizeHandle } from '@/components/ui/resize-handle';
import {
  CHOREO_DELAY_BOARD_AUTO_REVEAL_SEC,
  SPRING_VELVET_PANEL,
  resolveEffectiveMotionMode,
  resolveVelvetTransition,
} from '@/lib/motion';
import { useUiStore } from '@/stores/ui.store';
import { BoardCardsStack } from './board/BoardCardsStack';
import {
  clampFloatingBoardWidth,
  resolveBoardLayout,
  useDesktopBoardLayout,
} from './board/boardPlacement';

function clampHeight(value: number) {
  return Math.round(Math.max(20, Math.min(85, value)));
}

/**
 * 对话区外部悬浮实况看板（`design/0011`、`design/0008`）。
 * 宽屏独立占列、窄屏 30% 覆盖悬浮；卡片固定位于主画布右侧滚动条（`right-6`）之内侧，
 * 彻底隐藏自身 y 轴滚动条并支持直接左右拖拽第一张「项目」卡片调宽。
 */
export function FloatingBoardOverlay({
  chatAvailWidth,
  desktop: desktopOverride,
  placement: placementOverride,
  onDraftWidthChange,
}: {
  chatAvailWidth: number;
  desktop?: boolean;
  placement?: 'embedded' | 'floating';
  onDraftWidthChange?: (widthPx: number | null) => void;
}) {
  const storePlacement = useUiStore((state) => state.boardPlacement);
  const placement = placementOverride ?? storePlacement;
  const heightPct = useUiStore((state) => state.floatingOverlayHeightPct);
  const widthPx = useUiStore((state) => state.floatingBoardWidthPx);
  const resolvedMotionMode = useUiStore((state) => state.resolvedMotionMode);
  const isWindowVisible = useUiStore((state) => state.isWindowVisible);
  const [playAutoReveal] = useState(() => useUiStore.getState().sessionBoardRevealSeq > 0);
  const detectedDesktop = useDesktopBoardLayout();
  const desktop = desktopOverride ?? detectedDesktop;
  const layout = resolveBoardLayout(placement, chatAvailWidth, desktop);
  const overlayRef = useRef<HTMLElement>(null);
  const heightDragRef = useRef<{ pointer: number; startY: number; pct: number; height: number } | null>(null);
  const widthDragRef = useRef<{
    pointer: number;
    edge: 'left' | 'right';
    startX: number;
    startWidth: number;
    maxWidth: number;
  } | null>(null);

  const [draftPct, setDraftPct] = useState<number | null>(null);
  const [draftWidthPx, setDraftWidthPx] = useState<number | null>(null);

  const covered = layout === 'overlay';
  const maxWidth = covered ? 460 : 520;
  const activePct = draftPct ?? heightPct;
  const activeWidthPx = clampFloatingBoardWidth(draftWidthPx ?? widthPx, maxWidth);

  useEffect(() => {
    onDraftWidthChange?.(draftWidthPx);
  }, [draftWidthPx, onDraftWidthChange]);

  useEffect(() => {
    return () => {
      onDraftWidthChange?.(null);
    };
  }, [onDraftWidthChange]);

  const handleDock = useCallback(() => {
    const ui = useUiStore.getState();
    ui.setBoardPlacement('embedded');
    const paneIdx = ui.rightSplit && ui.panes[1].activeTab === 'board' ? 1 : 0;
    ui.openModuleInPane(paneIdx, 'board');
  }, []);

  const handleResetWidth = useCallback(() => {
    setDraftWidthPx(null);
    useUiStore.getState().setFloatingBoardWidthPx(356);
  }, []);

  const handleWidthPointerDown = useCallback(
    (edge: 'left' | 'right', event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || widthDragRef.current) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      widthDragRef.current = {
        pointer: event.pointerId,
        edge,
        startX: event.clientX,
        startWidth: activeWidthPx,
        maxWidth,
      };
      setDraftWidthPx(activeWidthPx);
    },
    [activeWidthPx, maxWidth],
  );

  const handleWidthPointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const drag = widthDragRef.current;
    if (!drag || drag.pointer !== event.pointerId) return;
    const dx = drag.edge === 'right' ? event.clientX - drag.startX : drag.startX - event.clientX;
    setDraftWidthPx(clampFloatingBoardWidth(drag.startWidth + dx, drag.maxWidth));
  }, []);

  const handleWidthPointerUp = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const drag = widthDragRef.current;
    if (!drag || drag.pointer !== event.pointerId) return;
    const dx = drag.edge === 'right' ? event.clientX - drag.startX : drag.startX - event.clientX;
    const finalWidth = clampFloatingBoardWidth(drag.startWidth + dx, drag.maxWidth);
    widthDragRef.current = null;
    setDraftWidthPx(null);
    useUiStore.getState().setFloatingBoardWidthPx(finalWidth);
  }, []);

  const handleWidthPointerCancel = useCallback(() => {
    widthDragRef.current = null;
    setDraftWidthPx(null);
  }, []);

  if (layout === 'embedded') return null;

  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const isDragging = draftWidthPx !== null || draftPct !== null;
  const boardEnterTransition = resolveVelvetTransition(resolvedMotionMode, SPRING_VELVET_PANEL, {
    dragging: isDragging,
    delaySec: playAutoReveal ? CHOREO_DELAY_BOARD_AUTO_REVEAL_SEC : 0,
    isWindowVisible,
  });

  const dragHeight = (clientY: number) => {
    const start = heightDragRef.current;
    return start ? clampHeight(start.pct + ((clientY - start.startY) * 100) / start.height) : activePct;
  };

  return (
    <m.aside
      ref={overlayRef}
      data-slot="floating-board-overlay"
      data-board-layout={layout}
      aria-label="悬浮看板"
      initial={
        playAutoReveal && effectiveMotionMode !== 'off'
          ? effectiveMotionMode === 'full'
            ? { x: activeWidthPx + 24, opacity: 0 }
            : { x: 0, opacity: 0 }
          : false
      }
      animate={{ x: 0, opacity: 1 }}
      transition={boardEnterTransition}
      className={`z-[var(--z-side-float)] flex min-h-0 max-w-[calc(100%_-_2rem)] select-none flex-col ${
        covered ? 'absolute right-6 top-1' : 'absolute top-0 right-6 bottom-0 pl-2 pt-3 pb-4'
      }`}
      style={{
        width: `${activeWidthPx}px`,
        ...(covered ? { height: `${activePct}%`, minHeight: '172px', maxHeight: 'calc(100% - 140px)' } : {}),
      }}
    >
      <div
        data-slot="floating-board-scroll"
        className={`no-scrollbar min-h-0 flex-1 overflow-y-auto ${
          covered
            ? 'px-1.5 pt-3 pb-6 [mask-image:linear-gradient(to_bottom,black_calc(100%_-_28px),transparent)]'
            : 'px-0.5 pb-2'
        }`}
      >
        <BoardCardsStack
          embedded={false}
          overlay={covered}
          floatingWidthPx={activeWidthPx}
          draggingWidth={draftWidthPx !== null}
          onDockToRight={handleDock}
          onResetFloatingWidth={handleResetWidth}
          onFloatingWidthPointerDown={handleWidthPointerDown}
          onFloatingWidthPointerMove={handleWidthPointerMove}
          onFloatingWidthPointerUp={handleWidthPointerUp}
          onFloatingWidthPointerCancel={handleWidthPointerCancel}
        />
      </div>

      {covered ? (
        <ResizeHandle
          orientation="horizontal"
          idleVisible
          active={draftPct !== null}
          role="slider"
          aria-label="悬浮看板高度"
          aria-orientation="vertical"
          aria-valuemin={20}
          aria-valuemax={85}
          aria-valuenow={activePct}
          aria-valuetext={`${activePct}%`}
          tabIndex={0}
          title="上下拖拽调节覆盖高度（双击切换 36% / 70%）"
          className="relative h-4 shrink-0 rounded-md focus-visible:outline-2 focus-visible:outline-primary"
          onDoubleClick={() => useUiStore.getState().setFloatingOverlayHeightPct(activePct <= 48 ? 70 : 36)}
          onPointerDown={(event) => {
            const height = overlayRef.current?.parentElement?.clientHeight ?? 0;
            if (event.button !== 0 || !height || heightDragRef.current) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            heightDragRef.current = { pointer: event.pointerId, startY: event.clientY, pct: activePct, height };
          }}
          onPointerMove={(event) => {
            if (heightDragRef.current?.pointer === event.pointerId) setDraftPct(dragHeight(event.clientY));
          }}
          onPointerUp={(event) => {
            if (heightDragRef.current?.pointer !== event.pointerId) return;
            useUiStore.getState().setFloatingOverlayHeightPct(dragHeight(event.clientY));
            heightDragRef.current = null;
            setDraftPct(null);
          }}
          onLostPointerCapture={() => {
            heightDragRef.current = null;
            setDraftPct(null);
          }}
          onKeyDown={(event) => {
            const next = { ArrowDown: activePct - 2, ArrowUp: activePct + 2, Home: 20, End: 85 }[event.key];
            if (next === undefined) return;
            event.preventDefault();
            useUiStore.getState().setFloatingOverlayHeightPct(clampHeight(next));
          }}
        />
      ) : null}
    </m.aside>
  );
}

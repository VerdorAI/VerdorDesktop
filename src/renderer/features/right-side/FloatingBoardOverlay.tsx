import { useCallback, useEffect, useRef, useState } from 'react';
import { m, type MotionValue } from 'motion/react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useUiStore } from '@/stores/ui.store';
import { BoardCardsStack } from './board/BoardCardsStack';
import {
  clampFloatingBoardWidth,
  resolveBoardLayout,
  useDesktopBoardLayout,
} from './board/boardPlacement';

/**
 * 对话区外部悬浮实况看板（`design/0011`、`design/0008`）。
 * 宽屏独立占列、窄屏按外观设置的覆盖高度悬浮；卡片固定位于主画布右侧滚动条（`right-6`）之内侧，
 * 彻底隐藏自身 y 轴滚动条并支持直接左右拖拽第一张「项目」卡片调宽。
 */
export function FloatingBoardOverlay({
  chatAvailWidth,
  rightInset = 0,
  rightX,
  desktop: desktopOverride,
  placement: placementOverride,
  onDraftWidthChange,
}: {
  chatAvailWidth: number;
  /** 右侧面板占位；浮动看板不随正文一起平移。 */
  rightInset?: number;
  /** 与顶栏右侧按钮组及 RSide 开合双向同步的只读横向位移 MotionValue（展开被推左、收起平滑推回零穿模）。 */
  rightX?: MotionValue<number>;
  desktop?: boolean;
  placement?: 'embedded' | 'floating';
  onDraftWidthChange?: (widthPx: number | null) => void;
}) {
  const { t } = useAppTranslation('rightSide');
  const storePlacement = useUiStore((state) => state.boardPlacement);
  const placement = placementOverride ?? storePlacement;
  const heightPct = useUiStore((state) => state.floatingOverlayHeightPct);
  const widthPx = useUiStore((state) => state.floatingBoardWidthPx);
  const visible = useUiStore((state) => state.floatingBoardVisible);
  const detectedDesktop = useDesktopBoardLayout();
  const desktop = desktopOverride ?? detectedDesktop;
  const layout = resolveBoardLayout(placement, chatAvailWidth, desktop);
  const widthDragRef = useRef<{
    pointer: number;
    edge: 'left' | 'right';
    startX: number;
    startWidth: number;
    maxWidth: number;
  } | null>(null);

  const [draftWidthPx, setDraftWidthPx] = useState<number | null>(null);

  const covered = layout === 'overlay';
  const maxWidth = covered ? 460 : 520;
  const activeWidthPx = clampFloatingBoardWidth(draftWidthPx ?? widthPx, maxWidth);

  useEffect(() => {
    onDraftWidthChange?.(draftWidthPx);
  }, [draftWidthPx, onDraftWidthChange]);

  useEffect(() => {
    return () => {
      onDraftWidthChange?.(null);
    };
  }, [onDraftWidthChange]);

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

  return (
    <m.aside
      id="floating-board"
      inert={!visible}
      aria-hidden={!visible}
      data-slot="floating-board-overlay"
      data-board-layout={layout}
      aria-label={t('shell.floatingBoardAria')}
      className={`z-[var(--z-side-float)] flex min-h-0 max-w-[calc(100%_-_2rem)] select-none flex-col ${
        covered ? 'absolute right-6 top-1' : 'absolute top-0 right-6 bottom-0 pl-2 pt-3 pb-4'
      }`}
      style={{
        width: `${activeWidthPx}px`,
        marginRight: rightInset,
        ...(rightX ? { x: rightX } : {}),
        ...(covered ? { height: `${heightPct}%`, minHeight: '172px', maxHeight: 'calc(100% - 140px)' } : {}),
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
        {/* 壳体常驻保留滚动位置，只有卡片栈编排进退。 */}
        <BoardCardsStack
          visible={visible}
          embedded={false}
          overlay={covered}
          floatingWidthPx={activeWidthPx}
          draggingWidth={draftWidthPx !== null}
          onResetFloatingWidth={handleResetWidth}
          onFloatingWidthPointerDown={handleWidthPointerDown}
          onFloatingWidthPointerMove={handleWidthPointerMove}
          onFloatingWidthPointerUp={handleWidthPointerUp}
          onFloatingWidthPointerCancel={handleWidthPointerCancel}
        />
      </div>
    </m.aside>
  );
}

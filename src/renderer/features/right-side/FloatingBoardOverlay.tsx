/**
 * `[Renderer]` 对话区右侧外部悬浮实况看板容器。
 *
 * @remarks
 * 对应设计与规范见 `design/0011`、`design/0008` 与 `spec/0008`；管理宽屏独立占列、窄屏覆层微缩胶囊收束、
 * 左右拖拽调宽（`300–520px`）以及与顶栏和右侧栏开合联动的 `rightX` 横向让位动画。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { m, type MotionValue } from 'motion/react';
import { releaseConversationEntranceImmediately } from '@/app/layout/conversationEntranceGate';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useUiStore } from '@/stores/ui.store';
import { BoardCardsStack } from './board/BoardCardsStack';
import {
  clampFloatingBoardWidth,
  resolveBoardLayout,
  useDesktopBoardLayout,
} from './board/boardPlacement';

/**
 * 对话区外部悬浮实况看板（`design/0011 v2`、`design/0008`）。
 *
 * @remarks
 * - 宽屏（`>=960px`）独立占列：以独立 `.popover-glass` 光学分卡栈停驻主画布右侧滚动条（`right-6`）内侧；
 * - 窄屏（`<960px`）覆盖态：微通透独立分卡栈 + 一键收束为 `36px` 单行微缩实况胶囊（Compact HUD Pill），
 *   切回宽屏占列时自动忽略临时收束态；
 * - 支持直接左右拖拽首张工作区卡片调宽（`300–520px`，双击复位 `356px`）。
 */
export function FloatingBoardOverlay({
  chatAvailWidth,
  rightInset = 0,
  rightX,
  desktop: desktopOverride,
  placement: placementOverride,
  deferred = false,
  onDraftWidthChange,
}: {
  chatAvailWidth: number;
  /** 右侧面板占位；浮动看板不随正文一起平移。 */
  rightInset?: number;
  /** 与顶栏右侧按钮组及 RSide 开合双向同步的只读横向位移 MotionValue（展开被推左、收起平滑推回零穿模）。 */
  rightX?: MotionValue<number>;
  desktop?: boolean;
  placement?: 'embedded' | 'floating';
  /** 是否处于 `session-switch` 对话优先入场门禁期（外壳稳驻冻结、满 180ms 内部轻柔待同步并暂停数据加载，plan/0107）。 */
  deferred?: boolean;
  onDraftWidthChange?: (widthPx: number | null) => void;
}) {
  const { t } = useAppTranslation('rightSide');
  const storePlacement = useUiStore((state) => state.boardPlacement);
  const placement = placementOverride ?? storePlacement;
  const heightPct = useUiStore((state) => state.floatingOverlayHeightPct);
  const widthPx = useUiStore((state) => state.floatingBoardWidthPx);
  const visible = useUiStore((state) => state.floatingBoardVisible);
  const overlayCompact = useUiStore((state) => state.floatingOverlayCompact);
  const setOverlayCompact = useUiStore((state) => state.setFloatingOverlayCompact);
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
  const compactActive = covered && overlayCompact;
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
      releaseConversationEntranceImmediately();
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
      aria-busy={deferred || undefined}
      data-slot="floating-board-overlay"
      data-board-layout={layout}
      data-board-deferred={deferred ? 'true' : undefined}
      data-overlay-compact={compactActive ? 'true' : undefined}
      aria-label={t('shell.floatingBoardAria')}
      className={`pointer-events-none z-[var(--z-side-float)] flex min-h-0 max-w-[calc(100%_-_2rem)] select-none flex-col ${
        compactActive
          ? 'absolute top-2.5 right-6 items-end'
          : covered
            ? 'absolute right-6 top-1'
            : 'absolute top-0 right-6 bottom-0 pl-2 pt-3 pb-4'
      }`}
      style={{
        width: compactActive ? 'auto' : `${activeWidthPx}px`,
        marginRight: rightInset,
        ...(rightX ? { x: rightX } : {}),
        ...(covered && !compactActive
          ? { height: `${heightPct}%`, minHeight: '172px', maxHeight: 'calc(100% - 140px)' }
          : {}),
      }}
    >
      <div
        data-slot="floating-board-scroll"
        className={
          compactActive
            ? 'pointer-events-none min-h-0'
            : `pointer-events-none no-scrollbar min-h-0 flex-1 overflow-x-hidden overflow-y-auto ${
                covered
                  ? '-ml-1.5 -mr-6 pt-3 pb-6 pl-3 pr-[30px] [mask-image:linear-gradient(to_bottom,black_calc(100%_-_28px),transparent)]'
                  : '-ml-2 -mr-6 pb-2 pl-2.5 pr-[26px]'
              }`
        }
      >
        {/* 壳体与滚动槽全透传指针（不遮挡右侧纵轴滚动条与卡片下方空白区），
            右缘经 -mr-6 贴齐窗口右界/RSide 左缘，保证弹入滑出贴最边缘穿行而不被滚动条槽裁切。 */}
        <BoardCardsStack
          visible={visible}
          deferred={deferred}
          embedded={false}
          overlay={covered}
          overlayCompact={compactActive}
          onOverlayCompactChange={covered ? setOverlayCompact : undefined}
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

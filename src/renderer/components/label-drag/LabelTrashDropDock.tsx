/**
 * `[Renderer]` 对话舞台顶部居中按需悬浮拖拽回收坞（`LabelTrashDropDock`）。
 *
 * @remarks
 * 承接 `design/0084` 与 `spec/0007` / `spec/0008` / `spec/0020`：
 * - **常态及拎起只读源时 100% 静默**：无拖拽或 `activeDrag.source.discard === undefined`（如已发送历史消息中的
 *   只读 `InlineLabel`、右侧文件树真实磁盘文件、插件原始远端列表行）时直接返回 `null`（零 DOM、零遮挡、零误删风险）；
 * - **按契约双层唤醒（费茨定律宽靶面）**：起拖声明了 `discard` 契约的可移除源时，同步亮起 `120px` 顶沿朱砂柔光接引幕
 *   并以 {@link SPRING_VELVET_CARD} 丝绒弹簧滑出 `min(420px, calc(100% - 36px)) × 62px` 宽幅虚线回收坞（外扩 `+22px` 磁吸热区垫）；
 * - **桶盖微掀物理状态机**：`Ready (-6deg)` → `Approaching (< 140px 近场, -12deg)` → `Armed (悬停锁定, -22deg + 实心红座)` → `Absorbing (向心收缩)`；
 * - **轻量 4 秒非模态撤回**：移除结算完成后若源提供 `onUndo` 恢复闭包，原位展示 4 秒一键「撤回」轻提示。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import { m } from 'motion/react';
import { RotateCcw, X } from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  SPRING_VELVET_CARD,
  TRANSITION_INSTANT,
  TRANSITION_REDUCED_FADE,
  resolveEffectiveMotionMode,
} from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import {
  dismissActiveLabelDiscardUndo,
  triggerActiveLabelDiscardUndo,
  useActiveLabelDiscardUndo,
  useActiveLabelDrag,
  useLabelDropZone,
} from './manager';
import type { DragPoint, LabelDiscardKind } from './types';

// ==============================
// 导出回收坞组件属性契约
// ==============================

/**
 * {@link LabelTrashDropDock} 组件输入属性。
 */
export interface LabelTrashDropDockProps {
  /**
   * 右侧悬浮看板占列预留宽度（像素），确保回收坞始终水平居中于未被遮挡的可见对话走廊。
   *
   * @defaultValue 0
   */
  readonly reserveRightPx?: number;
  /** 可选附加至锚定外层的样式类名。 */
  readonly className?: string;
}

// ==============================
// 私有近场距离与双层垃圾桶图标辅助
// ==============================

const APPROACHING_DISTANCE_PX = 140;
const TRASH_HIT_SLOP_PX = 22;
let nextTrashDockSeq = 0;

type TrashDockVisualState = 'ready' | 'approaching' | 'armed' | 'absorbing';

function computeDistanceToElement(point: DragPoint, el: HTMLElement | null): number {
  if (!el || !el.isConnected) return point.y;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return point.y;
  const dx = point.x < rect.left ? rect.left - point.x : point.x > rect.right ? point.x - rect.right : 0;
  const dy = point.y < rect.top ? rect.top - point.y : point.y > rect.bottom ? point.y - rect.bottom : 0;
  return Math.hypot(dx, dy);
}

function resolveDefaultConfirmHint(
  kind: LabelDiscardKind,
  t: (key: string, opts?: Record<string, unknown>) => string,
): string {
  if (kind === 'board-status') return t('dragTrash.dropUntrackBoard');
  if (kind === 'composer-attachment') return t('dragTrash.dropDiscardAttachment');
  if (kind === 'composer-quote') return t('dragTrash.dropDiscardQuote');
  return t('dragTrash.dropDiscardChip');
}

const DecomposedTrashIcon: React.FC<{
  readonly state: TrashDockVisualState;
  readonly allowLidRotation: boolean;
}> = ({ state, allowLidRotation }) => {
  const lidRotate = !allowLidRotation
    ? 0
    : state === 'armed' ? -22 : state === 'approaching' ? -12 : state === 'ready' ? -6 : 0;
  const lidY = !allowLidRotation ? 0 : state === 'armed' ? -2 : state === 'approaching' ? -0.5 : 0;

  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.85"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="overflow-visible shrink-0"
    >
      <m.g
        data-slot="label-trash-lid"
        initial={false}
        animate={{ rotate: lidRotate, y: lidY }}
        transition={allowLidRotation ? SPRING_VELVET_CARD : TRANSITION_INSTANT}
        style={{ transformOrigin: '4px 6px' }}
      >
        <path d="M3 6h18" />
        <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
      </m.g>
      <g data-slot="label-trash-bin">
        <path d="M19 6v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
        <line x1="10" y1="11" x2="10" y2="16.5" />
        <line x1="14" y1="11" x2="14" y2="16.5" />
      </g>
    </svg>
  );
};

// ==============================
// 导出对话顶部悬浮拖拽回收坞组件
// ==============================

/**
 * `[Renderer]` 对话主舞台顶栏正下方居中悬浮的可移除标签回收坞。
 */
export const LabelTrashDropDock: React.FC<LabelTrashDropDockProps> = ({
  reserveRightPx = 0,
  className,
}) => {
  const { t } = useAppTranslation('chat');
  const dockZoneIdRef = React.useRef('');
  if (!dockZoneIdRef.current) {
    dockZoneIdRef.current = `label-trash-dock-${++nextTrashDockSeq}`;
  }
  const dockRef = React.useRef<HTMLDivElement | null>(null);

  const activeDrag = useActiveLabelDrag();
  const undoEntry = useActiveLabelDiscardUndo();
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);

  const discardDescriptor = activeDrag?.source.discard;
  const isDraggingDiscard = Boolean(
    activeDrag && activeDrag.phase === 'dragging' && discardDescriptor,
  );
  const isAbsorbingDiscard = Boolean(
    activeDrag &&
      activeDrag.phase === 'settling' &&
      activeDrag.outcome === 'discarded' &&
      discardDescriptor,
  );
  const showTrashDock = isDraggingDiscard || isAbsorbingDiscard;

  const { isHovered } = useLabelDropZone({
    id: dockZoneIdRef.current,
    kind: 'trash',
    priority: 60,
    hitSlopPx: TRASH_HIT_SLOP_PX,
    elementRef: dockRef,
    disabled: !isDraggingDiscard,
    accepts: (_payload, source) => Boolean(source?.discard),
    onDrop: () => true,
  });

  if (!showTrashDock && !undoEntry) {
    return null;
  }

  const reserveStyle: React.CSSProperties | undefined =
    reserveRightPx > 0 ? { right: `${reserveRightPx}px` } : undefined;

  if (!showTrashDock && undoEntry) {
    const undoMessage =
      undoEntry.message ||
      (undoEntry.kind === 'board-status'
        ? t('dragTrash.discardedBoardToast', { label: undoEntry.itemLabel })
        : t('dragTrash.discardedDraftToast', { label: undoEntry.itemLabel }));

    return (
      <div
        data-slot="label-trash-undo-anchor"
        style={reserveStyle}
        className={cn(
          'pointer-events-none absolute inset-x-0 top-[14px] z-[var(--z-popover)] flex justify-center px-4 select-none',
          className,
        )}
      >
        <m.div
          role="status"
          data-slot="label-trash-undo-bar"
          initial={
            effectiveMode === 'off'
              ? false
              : effectiveMode === 'reduced'
                ? { opacity: 0 }
                : { opacity: 0, y: -8, scale: 0.98 }
          }
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={
            effectiveMode === 'off'
              ? TRANSITION_INSTANT
              : effectiveMode === 'reduced'
                ? TRANSITION_REDUCED_FADE
                : SPRING_VELVET_CARD
          }
          className="pointer-events-auto inline-flex max-w-[min(420px,calc(100%-36px))] items-center gap-2.5 rounded-xl border border-border bg-popover/95 px-3 py-1.5 text-[12px] text-foreground shadow-[var(--shadow-popover)] backdrop-blur-md"
        >
          <span className="min-w-0 flex-1 truncate">{undoMessage}</span>
          <button
            type="button"
            data-slot="label-trash-undo-btn"
            onClick={() => void triggerActiveLabelDiscardUndo()}
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md bg-emphasis/12 px-2 text-[11.5px] font-medium text-emphasis tx-fast cursor-pointer hover:bg-emphasis/20"
          >
            <RotateCcw className="size-3" strokeWidth={1.85} />
            <span>{t('dragTrash.undoAction')}</span>
          </button>
          <button
            type="button"
            data-slot="label-trash-undo-dismiss"
            onClick={() => dismissActiveLabelDiscardUndo(undoEntry.id)}
            aria-label="关闭提示"
            className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:text-foreground"
          >
            <X className="size-3" strokeWidth={1.75} />
          </button>
        </m.div>
      </div>
    );
  }

  const isArmed = !isAbsorbingDiscard && isHovered;
  const distancePx =
    !isArmed && !isAbsorbingDiscard && activeDrag
      ? computeDistanceToElement(activeDrag.pointer, dockRef.current)
      : Number.POSITIVE_INFINITY;
  const isApproaching = !isArmed && !isAbsorbingDiscard && distancePx < APPROACHING_DISTANCE_PX;

  const visualState: TrashDockVisualState = isAbsorbingDiscard
    ? 'absorbing'
    : isArmed
      ? 'armed'
      : isApproaching
        ? 'approaching'
        : 'ready';

  const itemName =
    discardDescriptor?.itemLabel?.trim() ||
    activeDrag?.source.presentation.displayName?.trim() ||
    '';
  const primaryCopy = isArmed
    ? discardDescriptor?.confirmHint?.trim() ||
      resolveDefaultConfirmHint(discardDescriptor?.kind ?? 'custom', t)
    : t('dragTrash.idleTitle');
  const baseSubtitle = itemName
    ? discardDescriptor?.kind === 'board-status'
      ? t('dragTrash.subUntrackBoardItem', { label: itemName })
      : t('dragTrash.subRemoveDraftItem', { label: itemName })
    : t('dragTrash.idleSubDefault');
  const secondaryCopy = isArmed
    ? `${baseSubtitle} · ${t('dragTrash.armedUndoSuffix')}`
    : baseSubtitle;
  const pillText = isArmed
    ? t('dragTrash.pillArmed')
    : isApproaching
      ? t('dragTrash.pillApproaching')
      : t('dragTrash.pillReady');

  const isFullMotion = effectiveMode === 'full';
  const dockTransition =
    effectiveMode === 'off'
      ? TRANSITION_INSTANT
      : effectiveMode === 'reduced'
        ? TRANSITION_REDUCED_FADE
        : SPRING_VELVET_CARD;

  const targetScale = !isFullMotion
    ? 1
    : isArmed ? 1.04 : isApproaching ? 1.018 : isAbsorbingDiscard ? 0.97 : 1;
  const targetY = !isFullMotion
    ? 0
    : isAbsorbingDiscard ? -6 : isArmed ? 2 : isApproaching ? 1 : 0;

  return (
    <>
      <div
        aria-hidden="true"
        data-slot="label-trash-wake-aura"
        data-armed={isArmed ? 'true' : undefined}
        style={reserveStyle}
        className={cn(
          'verdor-trash-wake-aura pointer-events-none absolute inset-x-0 top-0 z-[calc(var(--z-popover)-1)] h-[120px] select-none transition-opacity duration-150 ease-out',
          isAbsorbingDiscard ? 'opacity-0' : 'opacity-100',
        )}
      />

      <div
        data-slot="label-trash-dock-anchor"
        style={reserveStyle}
        className={cn(
          'pointer-events-none absolute inset-x-0 top-[14px] z-[var(--z-popover)] flex justify-center px-4 select-none',
          className,
        )}
      >
        <m.div
          ref={dockRef}
          role="region"
          aria-label={t('dragTrash.regionAriaLabel')}
          data-slot="label-trash-dock"
          data-state={visualState}
          data-armed={isArmed ? 'true' : undefined}
          data-approaching={isApproaching ? 'true' : undefined}
          initial={
            effectiveMode === 'off'
              ? false
              : isFullMotion
                ? { opacity: 0, y: -16, scale: 0.95 }
                : { opacity: 0 }
          }
          animate={{
            opacity: isAbsorbingDiscard ? 0 : 1,
            y: targetY,
            scale: targetScale,
          }}
          transition={dockTransition}
          className={cn(
            'pointer-events-auto flex min-h-[62px] w-[min(420px,calc(100%-36px))] items-center gap-3 rounded-2xl px-3.5 py-2.5 shadow-[var(--shadow-popover)] backdrop-blur-md transition-[background-color,border-color,box-shadow] duration-150 ease-out',
            isArmed
              ? 'border-2 border-solid border-destructive bg-destructive/16 ring-[6px] ring-destructive/20 dark:bg-destructive/22'
              : isApproaching
                ? 'border-[1.5px] border-dashed border-destructive/75 bg-destructive/11'
                : 'border-[1.5px] border-dashed border-destructive/55 bg-destructive/[0.07]',
          )}
        >
          <span
            data-slot="label-trash-icon-badge"
            className={cn(
              'inline-flex size-[38px] shrink-0 items-center justify-center rounded-xl border transition-[background-color,border-color,color] duration-150 ease-out',
              isArmed
                ? 'border-destructive bg-destructive text-white'
                : 'border-destructive/25 bg-destructive/12 text-destructive',
            )}
          >
            <DecomposedTrashIcon state={visualState} allowLidRotation={isFullMotion} />
          </span>

          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span
              data-slot="label-trash-title"
              className={cn(
                'truncate text-[13.5px] font-semibold leading-tight transition-colors duration-150 ease-out',
                isArmed ? 'text-destructive' : 'text-foreground',
              )}
            >
              {primaryCopy}
            </span>
            <span
              data-slot="label-trash-subtitle"
              className={cn(
                'truncate text-[11.5px] leading-snug',
                isArmed ? 'text-destructive/90' : 'text-muted-foreground',
              )}
            >
              {secondaryCopy}
            </span>
          </div>

          <span
            data-slot="label-trash-pill"
            className={cn(
              'shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap transition-[background-color,color] duration-150 ease-out',
              isArmed ? 'bg-destructive text-white' : 'bg-destructive/12 text-destructive',
            )}
          >
            {pillText}
          </span>
        </m.div>
      </div>
    </>
  );
};
LabelTrashDropDock.displayName = 'LabelTrashDropDock';

/**
 * `[Renderer]` 对话时间轴（Timeline）连续行间滑板（Hover Plate）宿主容器（`spec/0008` · `spec/0020`）。
 *
 * @remarks
 * 复用与侧边栏（`ProjectTree`）、文件树（`file-tree`）同源的 {@link useHoverPlate} GPU 合成层滑板模型，
 * 通过容器级事件委托统一追踪所有标记 `data-timeline-hover-row="true"` 的可点击过程组头与步骤行：
 * - **行间丝滑连贯**：在相邻步骤与过程组头之间移动（包含跨越 `6px` 行间缝隙的短宽限窗）时，
 *   底色滑板以 `EASE_MICRO`（`150ms`）连续平移并自适应宽高，彻底消除传统 `:hover` 灭一下再亮下一个的割裂感；
 * - **远距防飞渡与空白淡出**：离开可点击行停留在正文/空白区超过短宽限窗或移出容器时柔和淡出；
 *   跨越大段回复正文跳往远处步骤行（垂直间距 `> 140px`）时自动静默复位并原地淡入，绝不横穿正文长途飞渡；
 * - **滚动静默与点击校准**：继承 `useHoverPlate(pauseOnScroll: true)` 在滚轮期收起防抽搐，点击折叠/展开后
 *   次帧重新校准贴合当前行，全程零 React 重渲染、遵守 `full / reduced / off` 三档动效降级与 `isolate` 负层叠。
 */

import * as React from 'react';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import { resolveEffectiveMotionMode } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出常量、纯连续性判定与宿主组件属性契约
// ==============================

/** Timeline 内参与连续行间滑板追踪的可点击行选择器。 */
export const TIMELINE_HOVER_ROW_SELECTOR = '[data-timeline-hover-row="true"]';

/** 指针在相邻步骤行 6px 缝隙间掠过时保持滑板连贯的短暂宽限时长（ms）。 */
export const TIMELINE_HOVER_GAP_GRACE_MS = 85;

/** 允许滑板在两行之间连续滑移的最大垂直间距（px）；超过则视为跨段跳转，原地淡入不跨正文飞渡。 */
export const TIMELINE_HOVER_CONTINUOUS_MAX_GAP_PX = 140;

/** 供连续滑移判定使用的最小纵向边界矩形。 */
export interface VerticalBounds {
  readonly top: number;
  readonly bottom: number;
}

/**
 * 判定指针从前一行移至下一行时，滑板是否应连续滑移（而非先隐身复位再原地淡入）。
 *
 * @param prevBounds - 上一个已点亮行的纵向视口边界
 * @param nextBounds - 新命中行的纵向视口边界
 * @param maxGapPx - 允许连续滑移的最大垂直间距上限（默认 {@link TIMELINE_HOVER_CONTINUOUS_MAX_GAP_PX}）
 * @returns 为 `true` 时连续平移；为 `false` 时静默锚定新位置并原地淡入
 */
export function shouldGlideBetweenTimelineRows(
  prevBounds: VerticalBounds | null,
  nextBounds: VerticalBounds,
  maxGapPx = TIMELINE_HOVER_CONTINUOUS_MAX_GAP_PX,
): boolean {
  if (!prevBounds) return false;
  const verticalGap = Math.max(
    0,
    nextBounds.top - prevBounds.bottom,
    prevBounds.top - nextBounds.bottom,
  );
  return verticalGap <= maxGapPx;
}

/** {@link TimelineHoverPlateHost} 组件输入属性。 */
export interface TimelineHoverPlateHostProps {
  /** 时间轴内容子树（列表块、活跃尾部等）。 */
  readonly children: React.ReactNode;
  /** 追加至宿主定位容器的类名。 */
  readonly className?: string;
}

// ==============================
// 导出时间轴连续行间滑板宿主组件
// ==============================

/**
 * `[Renderer]` 挂载于主对话与子代理时间轴列上的共享行间滑板（Hover Plate）宿主容器。
 */
export const TimelineHoverPlateHost = React.memo(function TimelineHoverPlateHost({
  children,
  className,
}: TimelineHoverPlateHostProps) {
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);

  const hoverPlate = useHoverPlate({
    pauseOnScroll: true,
    rowSelector: TIMELINE_HOVER_ROW_SELECTOR,
  });

  const activeRowRef = React.useRef<HTMLElement | null>(null);
  const activeBoundsRef = React.useRef<VerticalBounds | null>(null);
  const pendingHideTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const clickRecalibrateRafRef = React.useRef<number | null>(null);

  const cancelPendingHide = React.useCallback(() => {
    if (pendingHideTimerRef.current !== null) {
      clearTimeout(pendingHideTimerRef.current);
      pendingHideTimerRef.current = null;
    }
  }, []);

  const cancelClickRecalibrate = React.useCallback(() => {
    if (clickRecalibrateRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(clickRecalibrateRafRef.current);
    }
    clickRecalibrateRafRef.current = null;
  }, []);

  const hideNow = React.useCallback(() => {
    cancelPendingHide();
    cancelClickRecalibrate();
    activeRowRef.current = null;
    activeBoundsRef.current = null;
    hoverPlate.hide();
  }, [cancelClickRecalibrate, cancelPendingHide, hoverPlate]);

  const scheduleGraceHide = React.useCallback(() => {
    const plateVisible = hoverPlate.plateRef.current?.style.opacity === '1';
    if ((!activeRowRef.current && !plateVisible) || pendingHideTimerRef.current !== null) return;
    pendingHideTimerRef.current = setTimeout(() => {
      pendingHideTimerRef.current = null;
      activeRowRef.current = null;
      activeBoundsRef.current = null;
      hoverPlate.hide();
    }, TIMELINE_HOVER_GAP_GRACE_MS);
  }, [hoverPlate]);

  React.useEffect(() => {
    if (effectiveMode === 'off') {
      cancelPendingHide();
    }
  }, [cancelPendingHide, effectiveMode]);

  React.useEffect(
    () => () => {
      cancelPendingHide();
      cancelClickRecalibrate();
    },
    [cancelClickRecalibrate, cancelPendingHide],
  );

  const handlePointerMove = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.pointerType !== 'mouse') return;
      const container = hoverPlate.containerRef.current;
      if (!container) return;

      const rawTarget = event.target instanceof Element ? event.target : null;
      const row = rawTarget ? rawTarget.closest<HTMLElement>(TIMELINE_HOVER_ROW_SELECTOR) : null;
      if (!row || !container.contains(row)) {
        if (effectiveMode === 'off') {
          hideNow();
        } else {
          scheduleGraceHide();
        }
        return;
      }

      cancelPendingHide();
      if (hoverPlate.isScrolling()) {
        // 交由 useHoverPlate 滚动静默守卫记录待恢复目标，停稳后再亮起。
        activeRowRef.current = null;
        activeBoundsRef.current = null;
        hoverPlate.moveTo(row);
        return;
      }

      if (activeRowRef.current === row && hoverPlate.plateRef.current?.style.opacity === '1') {
        return;
      }

      const nextRect = row.getBoundingClientRect();
      if (nextRect.width <= 0 || nextRect.height <= 0) {
        hideNow();
        return;
      }

      const prevBounds = activeBoundsRef.current;
      if (prevBounds && !shouldGlideBetweenTimelineRows(prevBounds, nextRect)) {
        // 跨越大段正文跳往远处步骤行时先复位隐身，使下一句 moveTo 0ms 锚定并原地淡入，杜绝跨屏飞渡。
        hoverPlate.hide();
      }
      activeRowRef.current = row;
      activeBoundsRef.current = { top: nextRect.top, bottom: nextRect.bottom };
      hoverPlate.moveTo(row);
    },
    [cancelPendingHide, effectiveMode, hideNow, hoverPlate, scheduleGraceHide],
  );

  const handlePointerLeave = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.pointerType !== 'mouse') return;
      hideNow();
    },
    [hideNow],
  );

  // 点击展开/收起过程组或步骤详情后，次帧重新校准贴合该行最新坐标，防止展开导致滑板错位。
  const handleClickCapture = React.useCallback(() => {
    const currentRow = activeRowRef.current;
    if (!currentRow || typeof requestAnimationFrame !== 'function') return;
    cancelClickRecalibrate();
    clickRecalibrateRafRef.current = requestAnimationFrame(() => {
      clickRecalibrateRafRef.current = null;
      const container = hoverPlate.containerRef.current;
      const row = activeRowRef.current;
      if (!container || !row || !row.isConnected || !container.contains(row)) {
        hideNow();
        return;
      }
      const rect = row.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        hideNow();
        return;
      }
      activeBoundsRef.current = { top: rect.top, bottom: rect.bottom };
      hoverPlate.moveTo(row);
    });
  }, [cancelClickRecalibrate, hideNow, hoverPlate]);

  const plateTransitionClass =
    effectiveMode === 'off'
      ? ''
      : effectiveMode === 'reduced'
        ? 'transition-opacity duration-100 ease-out'
        : 'transition-[transform,width,height,opacity] duration-150 ease-out';

  return (
    <div
      ref={hoverPlate.containerRef}
      data-slot="timeline-hover-plate-host"
      data-timeline-hover-plate-host="true"
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      onClickCapture={handleClickCapture}
      className={cn('relative isolate', className)}
    >
      <div
        ref={hoverPlate.plateRef}
        data-slot="timeline-hover-plate"
        data-motion-effective={effectiveMode}
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute top-0 left-0 -z-[1] rounded-md bg-accent/70 opacity-0',
          plateTransitionClass,
        )}
      />
      {children}
    </div>
  );
});
TimelineHoverPlateHost.displayName = 'TimelineHoverPlateHost';

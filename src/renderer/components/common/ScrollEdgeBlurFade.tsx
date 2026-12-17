/**
 * `[Renderer]` 滚动视口上下沿纯透明度渐入渐出羽化控制器（`spec/0008`）。
 *
 * @remarks
 * 仅在滚动容器存在上下溢出时为其施加 `[data-scroll-edge-viewport]` S 曲线透明度羽化，
 * 随实际卷出距离连续展开，不挂载任何额外覆盖层或 `backdrop-filter` 节点，
 * 彻底避免 Chromium 滚动层滤镜硬切边界并完整透出底层主题画布与环境光晕。
 */

import * as React from 'react';

// ==============================
// 导出常量、类型契约与纯度量函数
// ==============================

export const DEFAULT_SCROLL_EDGE_THRESHOLD_PX = 4;
export const DEFAULT_SCROLL_EDGE_HEIGHT_PX = 44;
export const DEFAULT_SCROLL_EDGE_RIGHT_INSET_PX = 16;

export interface ScrollEdgeOverflowState {
  readonly top: boolean;
  readonly bottom: boolean;
}

export interface ScrollEdgeBlurFadeProps {
  readonly scrollRef?: React.RefObject<HTMLElement | null>;
  readonly getScrollElement?: () => HTMLElement | null;
  readonly observeKey?: string | number | boolean | null;
  readonly topHeightPx?: number;
  readonly bottomHeightPx?: number;
  readonly rightInsetPx?: number;
  readonly thresholdPx?: number;
}

type ScrollMetrics = Pick<HTMLElement, 'scrollTop' | 'scrollHeight' | 'clientHeight'>;

/** 随实际卷出距离连续展开羽化高度，不让刚跨过阈值的几像素突变触发整条淡化带。 */
export function computeScrollEdgeHeights(
  { scrollTop, scrollHeight, clientHeight }: ScrollMetrics,
  thresholdPx = DEFAULT_SCROLL_EDGE_THRESHOLD_PX,
  topHeightPx = DEFAULT_SCROLL_EDGE_HEIGHT_PX,
  bottomHeightPx = DEFAULT_SCROLL_EDGE_HEIGHT_PX,
) {
  const max = Math.max(0, scrollHeight - clientHeight);
  const offset = Math.min(max, Math.max(0, scrollTop));
  const height = (distance: number, limit: number) =>
    Math.max(0, Math.min(distance - thresholdPx, limit, clientHeight / 3));
  return { top: height(offset, topHeightPx), bottom: height(max - offset, bottomHeightPx) };
}

export function computeScrollEdgeOverflow(
  el: ScrollMetrics,
  thresholdPx = DEFAULT_SCROLL_EDGE_THRESHOLD_PX,
): ScrollEdgeOverflowState {
  const { top, bottom } = computeScrollEdgeHeights(el, thresholdPx);
  return { top: top > 0, bottom: bottom > 0 };
}

// ==============================
// 导出无 DOM 开销的视口边缘渐隐同步组件
// ==============================

/** 直接驱动滚动视口的上下沿 Alpha 渐入渐出，不渲染任何额外覆盖节点。 */
export const ScrollEdgeBlurFade = React.memo(function ScrollEdgeBlurFade({
  scrollRef,
  getScrollElement,
  observeKey,
  topHeightPx = DEFAULT_SCROLL_EDGE_HEIGHT_PX,
  bottomHeightPx = DEFAULT_SCROLL_EDGE_HEIGHT_PX,
  thresholdPx = DEFAULT_SCROLL_EDGE_THRESHOLD_PX,
}: ScrollEdgeBlurFadeProps) {
  React.useLayoutEffect(() => {
    const el = scrollRef?.current ?? getScrollElement?.();
    if (!el) return;

    let previousTop = -1;
    let previousBottom = -1;
    let active = false;
    const sync = () => {
      const { top, bottom } = computeScrollEdgeHeights(el, thresholdPx, topHeightPx, bottomHeightPx);
      const nextActive = top > 0 || bottom > 0;
      if (nextActive !== active) {
        if (nextActive) el.dataset.scrollEdgeViewport = '';
        else delete el.dataset.scrollEdgeViewport;
        active = nextActive;
      }
      if (top !== previousTop) {
        el.style.setProperty('--verdor-edge-top', `${top}px`);
        previousTop = top;
      }
      if (bottom !== previousBottom) {
        el.style.setProperty('--verdor-edge-bottom', `${bottom}px`);
        previousBottom = bottom;
      }
    };
    sync();
    el.addEventListener('scroll', sync, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(sync);
    observer?.observe(el);
    for (const child of Array.from(el.children)) observer?.observe(child);

    return () => {
      el.removeEventListener('scroll', sync);
      observer?.disconnect();
      delete el.dataset.scrollEdgeViewport;
      el.style.removeProperty('--verdor-edge-top');
      el.style.removeProperty('--verdor-edge-bottom');
    };
  }, [getScrollElement, observeKey, scrollRef, thresholdPx, topHeightPx, bottomHeightPx]);

  return null;
});

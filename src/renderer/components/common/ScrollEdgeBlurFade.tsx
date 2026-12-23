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
  const boundRef = React.useRef<{
    el: HTMLElement;
    top: number;
    bottom: number;
    active: boolean;
  } | null>(null);

  const clearElement = React.useCallback((el: HTMLElement) => {
    delete el.dataset.scrollEdgeViewport;
    el.style.removeProperty('--verdor-edge-top');
    el.style.removeProperty('--verdor-edge-bottom');
  }, []);

  const syncElement = React.useCallback(
    (el: HTMLElement) => {
      const prev = boundRef.current;
      if (prev && prev.el !== el) {
        clearElement(prev.el);
      }
      const state =
        prev && prev.el === el
          ? prev
          : { el, top: -1, bottom: -1, active: false };
      boundRef.current = state;

      const { top, bottom } = computeScrollEdgeHeights(
        el,
        thresholdPx,
        topHeightPx,
        bottomHeightPx,
      );
      // 写入 CSS 变量前做整数像素量化，规避 2× Retina 半像素 scrollTop 引发 0.5px ↔ 0px 遮罩震荡。
      const nextTop = Math.round(top);
      const nextBottom = Math.round(bottom);
      const nextActive = nextTop > 0 || nextBottom > 0;

      if (nextActive !== state.active) {
        if (nextActive) el.dataset.scrollEdgeViewport = '';
        else delete el.dataset.scrollEdgeViewport;
        state.active = nextActive;
      }
      if (nextTop !== state.top) {
        el.style.setProperty('--verdor-edge-top', `${nextTop}px`);
        state.top = nextTop;
      }
      if (nextBottom !== state.bottom) {
        el.style.setProperty('--verdor-edge-bottom', `${nextBottom}px`);
        state.bottom = nextBottom;
      }
    },
    [bottomHeightPx, clearElement, thresholdPx, topHeightPx],
  );

  // 首帧绘制前仅同步初始羽化变量；同节点 observeKey 变更时严禁拆装属性，避免强制同步重排与全视口遮罩重光栅化。
  React.useLayoutEffect(() => {
    const el = scrollRef?.current ?? getScrollElement?.();
    if (!el) {
      if (boundRef.current) {
        clearElement(boundRef.current.el);
        boundRef.current = null;
      }
      return;
    }
    syncElement(el);
  }, [clearElement, getScrollElement, observeKey, scrollRef, syncElement]);

  // 仅在组件真正卸载时回收视口上的遮罩属性与内联 CSS 变量。
  React.useLayoutEffect(
    () => () => {
      if (boundRef.current) {
        clearElement(boundRef.current.el);
        boundRef.current = null;
      }
    },
    [clearElement],
  );

  // 故意在 passive useEffect 中注册 ResizeObserver：严格晚于父组件 ChatTimeline 的 useLayoutEffect
  // 自动吸底 ResizeObserver，保证流式增高或视口缩放时先压底再算边缘羽化，杜绝 Frame N 底部黑闪。
  React.useEffect(() => {
    const el = scrollRef?.current ?? getScrollElement?.();
    if (!el) return;

    const sync = () => syncElement(el);
    sync();
    el.addEventListener('scroll', sync, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(sync);
    observer?.observe(el);
    for (const child of Array.from(el.children)) observer?.observe(child);

    return () => {
      el.removeEventListener('scroll', sync);
      observer?.disconnect();
    };
  }, [getScrollElement, observeKey, scrollRef, syncElement]);

  return null;
});

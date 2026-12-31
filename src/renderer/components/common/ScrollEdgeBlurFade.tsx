/**
 * `[Renderer]` 滚动视口上下沿纯透明度渐入渐出羽化控制器（`spec/0008`）。
 *
 * @remarks
 * 仅在滚动容器存在上下溢出时为其施加 `[data-scroll-edge-viewport]` S 曲线透明度羽化，
 * 随实际卷出距离连续展开，不挂载任何额外覆盖层或 `backdrop-filter` 节点，
 * 彻底避免 Chromium 滚动层滤镜硬切边界并完整透出底层主题画布与环境光晕。
 */

import * as React from 'react';
import { TIMELINE_SMOOTH_SCROLL_DATA_ATTR } from '@/lib/autoScroll';

// ==============================
// 导出常量、类型契约与纯度量函数
// ==============================

/** 默认判定滚动边缘存在溢出的最小卷出阈值（像素）。 */
export const DEFAULT_SCROLL_EDGE_THRESHOLD_PX = 4;
/** 默认上下沿羽化渐隐带最大高度（像素）。 */
export const DEFAULT_SCROLL_EDGE_HEIGHT_PX = 44;
/** 默认右侧预留滚动条避让内缩宽度（像素）。 */
export const DEFAULT_SCROLL_EDGE_RIGHT_INSET_PX = 16;

/** 滚动容器上下两端的溢出布尔状态快照。 */
export interface ScrollEdgeOverflowState {
  /** 顶部是否已卷出超过阈值的内容。 */
  readonly top: boolean;
  /** 底部是否仍有超出阈值的未见内容。 */
  readonly bottom: boolean;
}

/** {@link ScrollEdgeBlurFade} 组件输入属性。 */
export interface ScrollEdgeBlurFadeProps {
  /** 受控目标滚动容器 Ref（与 `getScrollElement` 二选一）。 */
  readonly scrollRef?: React.RefObject<HTMLElement | null>;
  /** 动态解析滚动容器元素的 getter 回调。 */
  readonly getScrollElement?: () => HTMLElement | null;
  /** 外部内容变化签名键，变化时重新测量并同步边缘羽化高度。 */
  readonly observeKey?: string | number | boolean | null;
  /** 上沿羽化最大高度（像素，默认 {@link DEFAULT_SCROLL_EDGE_HEIGHT_PX}）。 */
  readonly topHeightPx?: number;
  /** 下沿羽化最大高度（像素，默认 {@link DEFAULT_SCROLL_EDGE_HEIGHT_PX}）。 */
  readonly bottomHeightPx?: number;
  /** 右侧预留内缩像素（兼容历史配置项）。 */
  readonly rightInsetPx?: number;
  /** 触发羽化的最小卷出阈值（像素，默认 {@link DEFAULT_SCROLL_EDGE_THRESHOLD_PX}）。 */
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

/** 判定滚动容器顶部与底部是否分别存在超过阈值的可滚动溢出。 */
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

      const isSmoothChasing = el.dataset?.[TIMELINE_SMOOTH_SCROLL_DATA_ATTR] === 'true';
      // 流式平滑追底期间视口仍处于吸底态：
      // 1) 若顶部羽化已满且底部羽化为 0，直接零布局读取早退，彻底规避逐帧重排与重绘；
      // 2) 其余情况仅按需更新顶部羽化，始终锁定底部羽化为 0，杜绝每帧修改 --verdor-edge-bottom
      //    触发 Chromium/Skia 全视口双层 CSS mask-image 重光栅化卡顿。
      if (isSmoothChasing && state.active && state.bottom === 0 && state.top >= topHeightPx) {
        return;
      }

      const { top, bottom } = computeScrollEdgeHeights(
        el,
        thresholdPx,
        topHeightPx,
        bottomHeightPx,
      );
      // 写入 CSS 变量前做整数像素量化，规避 2× Retina 半像素 scrollTop 引发 0.5px ↔ 0px 遮罩震荡。
      const nextTop = Math.round(top);
      const nextBottom = isSmoothChasing ? 0 : Math.round(bottom);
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

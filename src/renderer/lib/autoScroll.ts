/** `[Renderer]` 对话时间轴吸底状态与流式换行跟随（BUG 0118、spec/0020）。 */
import { cancelFrame, frame } from 'motion/react';
import { resolveStreamScrollTransition, STREAM_SCROLL_WINDOW, type ResolvedMotionMode } from '@/lib/motion';

export const CHAT_TIMELINE_BOTTOM_THRESHOLD_PX = 160;
export const TIMELINE_SMOOTH_SCROLL_DATA_ATTR = 'timelineSmoothScroll';

export interface ScrollViewportMetrics {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}

export interface EvaluateAtBottomParams {
  readonly prevAtBottom: boolean;
  readonly prevMetrics: ScrollViewportMetrics | null;
  readonly nextMetrics: ScrollViewportMetrics;
  readonly thresholdPx?: number;
  readonly userScrollUpIntent?: boolean;
  readonly isLayoutTransitioning?: boolean;
  readonly isSmoothChasingBottom?: boolean;
}

export interface AtBottomTransitionResult {
  readonly atBottom: boolean;
  readonly shouldReassertBottom: boolean;
  readonly distancePx: number;
}

export function readScrollViewportMetrics(
  el: Pick<HTMLElement, 'scrollTop' | 'scrollHeight' | 'clientHeight'>,
): ScrollViewportMetrics {
  return {
    scrollTop: el.scrollTop,
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
  };
}

export function distanceFromBottom(metrics: ScrollViewportMetrics): number {
  return Math.max(0, metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight);
}

/** 近底容差用于吸收布局波动，不能吞掉明确的用户接管。 */
export function evaluateAtBottomTransition({
  prevAtBottom,
  prevMetrics,
  nextMetrics,
  thresholdPx = CHAT_TIMELINE_BOTTOM_THRESHOLD_PX,
  userScrollUpIntent = false,
  isLayoutTransitioning = false,
  isSmoothChasingBottom = false,
}: EvaluateAtBottomParams): AtBottomTransitionResult {
  const distancePx = distanceFromBottom(nextMetrics);
  const result = (atBottom: boolean, shouldReassertBottom = false) => ({
    atBottom, shouldReassertBottom, distancePx,
  });
  const scrolledUp = prevMetrics !== null && nextMetrics.scrollTop < prevMetrics.scrollTop - 2;
  if (distancePx > 1 && (userScrollUpIntent || (isSmoothChasingBottom && scrolledUp && !isLayoutTransitioning))) {
    return result(false);
  }
  if (distancePx <= thresholdPx) return result(true);
  if (!prevAtBottom) return result(false);
  if (isSmoothChasingBottom && !scrolledUp) return result(true);
  if (isLayoutTransitioning) return result(true, true);
  const expanded = prevMetrics !== null && (
    nextMetrics.scrollHeight > prevMetrics.scrollHeight + 1 ||
    nextMetrics.clientHeight < prevMetrics.clientHeight - 1
  );
  return !scrolledUp && expanded ? result(true, true) : result(false);
}

export interface SmoothBottomScrollControllerOptions {
  readonly onProgress?: (metrics: ScrollViewportMetrics) => void;
  readonly onUserInterrupted?: (el: HTMLElement) => void;
}

export interface SmoothFollowBottomOptions {
  readonly mode: ResolvedMotionMode;
  readonly isWindowVisible?: boolean;
  readonly metrics?: ScrollViewportMetrics;
}

export interface SmoothBottomScrollController {
  readonly followToBottom: (el: HTMLElement, options: SmoothFollowBottomOptions) => boolean;
  readonly cancel: () => void;
  readonly isChasing: () => boolean;
  readonly isOwnScrollPosition: (scrollTop: number) => boolean;
}

/**
 * 每次增高只追加差值，不重置已有位移的时钟。用 Motion 的同一个帧任务按绝对时间采样，
 * 目标减去各段剩余位移即本帧位置；无需逐帧物理积分，也不把 DOM 像素舍入反馈进轨迹。
 */
export function createSmoothBottomScrollController(
  options?: SmoothBottomScrollControllerOptions,
): SmoothBottomScrollController {
  const segments: { start: number; delta: number }[] = [];
  let active: HTMLElement | null = null;
  let target = 0;
  let lastTop = 0;
  let snapshot: ScrollViewportMetrics;

  function cancel() {
    if (!active) return;
    cancelFrame(advance);
    delete active.dataset[TIMELINE_SMOOTH_SCROLL_DATA_ATTR];
    active = null;
    segments.length = 0;
  }

  function apply(el: HTMLElement, top: number) {
    el.scrollTop = top;
    lastTop = el.scrollTop;
    options?.onProgress?.({ ...snapshot, scrollTop: lastTop });
  }

  function interrupt(el: HTMLElement, metrics: ScrollViewportMetrics) {
    cancel();
    if (distanceFromBottom(metrics) > 1) options?.onUserInterrupted?.(el);
    else options?.onProgress?.(metrics); // 内容折叠，浏览器已自行钳制到底缘。
  }

  function advance({ timestamp }: { timestamp: number }) {
    const el = active;
    if (!el || !el.isConnected || el.dataset.timelinePositioning) return cancel();
    const actual = el.scrollTop;
    if (actual < lastTop) return interrupt(el, readScrollViewportMetrics(el));
    if (actual >= target) return cancel();
    lastTop = actual;
    const { durationMs, progress } = STREAM_SCROLL_WINDOW;
    let next = target;
    while (segments.length && timestamp - segments[0]!.start >= durationMs) segments.shift();
    for (const { start, delta } of segments) {
      next -= delta * (1 - progress(Math.max(0, timestamp - start) / durationMs));
    }
    // 用户向下推得更快时只让位，不停止帧任务，也绝不回写更小的位置。
    if (next > actual) apply(el, next);
    if (!segments.length || lastTop >= target) cancel();
  }

  function followToBottom(el: HTMLElement, follow: SmoothFollowBottomOptions) {
    if (active !== el) cancel();
    if (!el.isConnected || el.dataset.timelinePositioning) {
      cancel();
      return false;
    }
    snapshot = follow.metrics ?? readScrollViewportMetrics(el);
    const top = snapshot.scrollTop;
    const bottom = Math.max(0, snapshot.scrollHeight - snapshot.clientHeight);
    if (active && top < lastTop) {
      interrupt(el, snapshot);
      return false;
    }
    if (bottom <= top + 0.5) {
      cancel();
      if (top > bottom + 0.5) apply(el, bottom);
      return false;
    }
    if (!resolveStreamScrollTransition(follow.mode, follow.isWindowVisible) ||
        typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      cancel();
      apply(el, bottom);
      return false;
    }
    if (!active || bottom < target) {
      segments.length = 0;
      target = top;
    }
    lastTop = top;
    if (bottom > target) {
      segments.push({ start: performance.now(), delta: bottom - target });
      target = bottom;
    }
    if (!active) {
      active = el;
      el.dataset[TIMELINE_SMOOTH_SCROLL_DATA_ATTR] = 'true';
      frame.update(advance, true);
    }
    return true;
  }

  return {
    followToBottom,
    cancel,
    isChasing: () => active !== null,
    isOwnScrollPosition: (top) => active !== null && top === lastTop,
  };
}

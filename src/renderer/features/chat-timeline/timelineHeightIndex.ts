/**
 * `[Renderer]` 对话时间线单层文档流块高度索引与区间裁剪纯算法（`design/0052` · 关闭 `BUG 0128`）。
 *
 * @remarks
 * - 高度前缀和仅在块序列或 `ResizeObserver` 实测批次变化时重建，滚动热路径仅做 $O(\log N)$ 二分查找；
 * - 支持统一固定估高或按块类型动态估高，兼容历史调用与单层扁平块视口 `FlowTimelineViewport`。
 */

// ==============================
// 导出单层高度索引类型与缓冲区常量
// ==============================

/** 半开渲染区间 `[start, end)`，空区间仅输出占位。 */
export interface TimelineRange {
  readonly start: number;
  readonly end: number;
}

/** `FlowTimelineViewport` 上下预渲染缓冲区最小像素值（`design/0052` §2.4B）。 */
export const FLOW_VIEWPORT_MIN_BUFFER_PX = 480;

/**
 * 计算单层文档流视口的上下预渲染缓冲区高度：`max(480, ceil(viewportHeight * 0.75))`。
 *
 * @param viewportHeight - 当前滚动容器可视高度（px）
 * @returns 预渲染缓冲区高度（px）
 */
export function computeFlowViewportBuffer(viewportHeight: number): number {
  if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) {
    return FLOW_VIEWPORT_MIN_BUFFER_PX;
  }
  return Math.max(FLOW_VIEWPORT_MIN_BUFFER_PX, Math.ceil(viewportHeight * 0.75));
}

/** 块级初始估高参数：可传单一数值，或按 `(key, index)` 返回贴合块类型的初始估高。 */
export type TimelineHeightEstimator = number | ((key: string, index: number) => number);

// ==============================
// 导出单层高度前缀和索引类与挂载集合函数
// ==============================

/**
 * 单层扁平块高度前缀和索引，支持二分求交区间与锚点上方高度差单次补偿。
 */
export class TimelineHeightIndex {
  readonly offsets: number[] = [0];
  readonly positions = new Map<string, number>();

  constructor(
    readonly keys: readonly string[],
    estimate: TimelineHeightEstimator,
    measured: ReadonlyMap<string, number> = new Map(),
  ) {
    const resolveEstimate =
      typeof estimate === 'function'
        ? (key: string, index: number) => {
            const raw = estimate(key, index);
            return Number.isFinite(raw) && raw > 0 ? raw : 32;
          }
        : (() => {
            const fallback = Number.isFinite(estimate) && estimate > 0 ? estimate : 30;
            return () => fallback;
          })();

    for (let index = 0; index < keys.length; index += 1) {
      const key = keys[index]!;
      this.positions.set(key, index);
      const height = measured.get(key);
      const effective =
        height !== undefined && height > 0 && Number.isFinite(height)
          ? height
          : resolveEstimate(key, index);
      this.offsets.push(this.offsets[index]! + effective);
    }
  }

  /** 全部块累计总高度（px）。 */
  get total(): number {
    return this.offsets[this.keys.length] ?? 0;
  }

  // 上沿排除恰好结束的块，下沿排除恰好开始的块。
  private boundary(pixel: number, upper: boolean): number {
    let left = 0;
    let right = this.keys.length;
    while (left < right) {
      const mid = (left + right) >>> 1;
      const offset = this.offsets[mid]!;
      if (offset < pixel || (upper && offset === pixel)) left = mid + 1;
      else right = mid;
    }
    return left;
  }

  /**
   * 计算给定视口 `[top, top + height]` 及其缓冲区覆盖的半开块区间 `[start, end)`。
   *
   * @param top - 视口上沿相对列表起点的坐标（px，可为负）
   * @param height - 视口高度（px）
   * @param bufferPx - 可选上下预渲染缓冲区（px）；缺省为 `Math.ceil(height / 2)`
   */
  range(top: number, height: number, bufferPx?: number): TimelineRange {
    const buffer =
      bufferPx !== undefined && Number.isFinite(bufferPx) && bufferPx >= 0
        ? Math.ceil(bufferPx)
        : Math.ceil(height / 2);
    const lo = Math.max(0, top - buffer);
    const hi = Math.min(this.total, top + height + buffer);
    if (!(height > 0 && hi > lo)) return { start: 0, end: 0 };
    return { start: this.boundary(lo, true) - 1, end: this.boundary(hi, false) };
  }

  /**
   * 计算索引更新后，仅位于阅读锚点（`top`）之前的净高度变化量，避免将锚点块自身增长计入滚动补偿。
   */
  adjustment(next: TimelineHeightIndex, top: number): number {
    if (top <= 0) return 0;
    if (top >= this.total) return next.total - this.total;
    const anchor = this.boundary(top, true) - 1;
    const anchorKey = this.keys[anchor];
    if (anchorKey === undefined) return 0;
    const target = next.positions.get(anchorKey);
    return target === undefined ? 0 : next.offsets[target]! - this.offsets[anchor]!;
  }
}

/**
 * 计算最终挂载下标序列：在可见窗口 `[start, end)` 之外独立保留键盘聚焦行，不扩展两者间隙。
 */
export function mountedRows({ start, end }: TimelineRange, focused?: number): number[] {
  const result: number[] = [];
  if (focused !== undefined && focused < start) result.push(focused);
  for (let i = start; i < end; i++) result.push(i);
  if (focused !== undefined && focused >= end) result.push(focused);
  return result;
}

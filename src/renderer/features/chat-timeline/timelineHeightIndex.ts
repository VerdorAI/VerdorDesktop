/** 段内半开行区间，空区间仅输出占位。 */
export interface TimelineRange {
  start: number;
  end: number;
}

/** 高度只在行序列或测量批次变化时重建，滚动路径仅二分查找。 */
export class TimelineHeightIndex {
  readonly offsets = [0];
  readonly positions = new Map<string, number>();

  constructor(
    readonly keys: readonly string[],
    estimate: number,
    measured: ReadonlyMap<string, number> = new Map(),
  ) {
    const fallback = Number.isFinite(estimate) && estimate > 0 ? estimate : 30;
    keys.forEach((key, index) => {
      this.positions.set(key, index);
      const height = measured.get(key);
      this.offsets.push(this.offsets[index] + (height && height > 0 && Number.isFinite(height) ? height : fallback));
    });
  }

  get total() {
    return this.offsets[this.keys.length];
  }

  // 上沿排除恰好结束的行，下沿排除恰好开始的行。
  private boundary(pixel: number, upper: boolean) {
    let left = 0;
    let right = this.keys.length;
    while (left < right) {
      const mid = (left + right) >>> 1;
      const offset = this.offsets[mid];
      if (offset < pixel || (upper && offset === pixel)) left = mid + 1;
      else right = mid;
    }
    return left;
  }

  /** top 为视口上沿相对本段起点的坐标，可为负。 */
  range(top: number, height: number): TimelineRange {
    const buffer = Math.ceil(height / 2);
    const lo = Math.max(0, top - buffer);
    const hi = Math.min(this.total, top + height + buffer);
    if (!(height > 0 && hi > lo)) return { start: 0, end: 0 };
    return { start: this.boundary(lo, true) - 1, end: this.boundary(hi, false) };
  }

  /** 只补偿锚点之前的高度差，不把当前行自身的增长计入。 */
  adjustment(next: TimelineHeightIndex, top: number): number {
    if (top <= 0) return 0;
    if (top >= this.total) return next.total - this.total;
    const anchor = this.boundary(top, true) - 1;
    const target = next.positions.get(this.keys[anchor]);
    return target === undefined ? 0 : next.offsets[target] - this.offsets[anchor];
  }
}

/** 聚焦行独立保留，不扩展它与窗口之间的间隙。 */
export function mountedRows({ start, end }: TimelineRange, focused?: number): number[] {
  const result: number[] = [];
  if (focused !== undefined && focused < start) result.push(focused);
  for (let i = start; i < end; i++) result.push(i);
  if (focused !== undefined && focused >= end) result.push(focused);
  return result;
}

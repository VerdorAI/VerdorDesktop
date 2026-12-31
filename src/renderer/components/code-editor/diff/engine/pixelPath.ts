/** 以各栏实际 scrollTop 为坐标的折线。L∞ 弧长使最快一栏恰好走一个输入像素。 */
export function pixelPath(maxima: number[], anchors: number[][]) {
  const end = maxima.map(x => Math.max(0, x));
  const points = [{ s: 0, y: end.map(() => 0) }];
  for (const anchor of [...anchors, end]) {
    const prev = points[points.length - 1]!;
    const y = end.map((max, i) => Math.max(prev.y[i]!, Math.min(max, anchor[i]!)));
    const step = Math.max(...y.map((v, i) => v - prev.y[i]!));
    if (step > 0) points.push({ s: prev.s + step, y });
  }
  const length = points[points.length - 1]!.s;
  function lowerBound(value: number, side?: number) {
    let lo = 0, hi = points.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const p = points[mid]!;
      if ((side === undefined ? p.s : p.y[side]!) < value) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  function at(distance: number) {
    const s = Math.max(0, Math.min(length, distance));
    const i = lowerBound(s);
    const b = points[i]!;
    if (s === b.s) return b.y;
    const a = points[i - 1]!;
    const t = (s - a.s) / (b.s - a.s);
    return a.y.map((v, j) => v + t * (b.y[j]! - v));
  }
  // 零行插入/删除的逆像是闭区间，选离原位置最近的点，不能总跳回平台起点。
  function inverse(side: number, top: number, current: number) {
    const y = Math.max(0, Math.min(end[side]!, top));
    const i = lowerBound(y, side);
    const b = points[i]!;
    if (b.y[side] === y) {
      let last = i;
      while (points[last + 1]?.y[side] === y) last++;
      return Math.max(b.s, Math.min(points[last]!.s, current));
    }
    const a = points[i - 1]!;
    return a.s + (b.s - a.s) * (y - a.y[side]!) / (b.y[side]! - a.y[side]!);
  }
  return { length, at, inverse };
}

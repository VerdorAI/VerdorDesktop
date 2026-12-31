import { describe, expect, it } from 'vitest';
import { pixelPath } from '../../../src/renderer/components/code-editor/diff/engine/pixelPath';

describe('连接带实测像素路径', () => {
  it.each([
    { max: [800, 1703], knots: [[120, 120], [309, 1212]] }, // +52 -9
    { max: [0, 840], knots: [[0, 0], [0, 840]] }, // +40
    { max: [720, 840, 940], knots: [[20, 20, 21], [620, 20, 21], [620, 21.5, 800]] },
  ])('跨段小步单调且每栏位移不超过输入 $max', ({ max, knots }) => {
    const path = pixelPath(max, knots);
    let prev = path.at(0);
    let min = 0, peak = 0;
    for (let s = 0.125; s <= path.length; s += 0.125) {
      const next = path.at(s);
      next.forEach((v, i) => {
        min = Math.min(min, v - prev[i]!);
        peak = Math.max(peak, v - prev[i]!);
      });
      prev = next;
    }
    expect(min).toBe(0);
    expect(peak).toBeLessThanOrEqual(0.12500001);
    expect(path.at(path.length)).toEqual(max);
  });

  it('逆映射保留平台内部位置，跨平台选最近边界', () => {
    const path = pixelPath([200, 1040], [[100, 100], [100, 940]]);
    expect(path.inverse(0, 100, 500)).toBe(500);
    expect(path.inverse(0, 100, 0)).toBe(100);
    expect(path.inverse(0, 100, 1040)).toBe(940);
    expect(path.at(path.inverse(1, 600, 0))).toEqual([100, 600]);
  });

  it('重复折叠点、首尾截断和空文档不会引入跳变', () => {
    const path = pixelPath([80, 120], [[-10, -2], [20, 60], [20, 60], [120, 160]]);
    expect(path.length).toBe(120);
    for (const s of [60 - 1e-7, 60 + 1e-7]) {
      expect(path.at(s)[0]).toBeCloseTo(20, 6);
      expect(path.at(s)[1]).toBeCloseTo(60, 6);
    }
    expect(pixelPath([-20, 0], []).at(42)).toEqual([0, 0]);
  });
});

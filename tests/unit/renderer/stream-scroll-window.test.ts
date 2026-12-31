import { describe, expect, it } from 'vitest';
import { evaluateAtBottomTransition } from '@/lib/autoScroll';
import { STREAM_SCROLL_WINDOW } from '@/lib/motion';

describe('流式换行的速度连续性和接管优先级', () => {
  it.each([60, 120])('%i Hz 每 100ms 增高 24px 时，重叠区逐帧匀速', (hz) => {
    const { progress, durationMs } = STREAM_SCROLL_WINDOW;
    const position = (ms: number) => [0, 100, 200, 300].reduce(
      (sum, start) => sum + 24 * progress(Math.min(1, Math.max(0, (ms - start) / durationMs))),
      0,
    );
    const dt = 1000 / hz;
    for (let i = 0; i < hz * 0.3; i++) {
      const t = 100 + dt * i;
      expect(position(t + dt) - position(t)).toBeCloseTo(240 / hz, 6);
    }
    expect(position(500)).toBe(96);
  });

  it('一行以内上滑也立即解除吸底，布局护栏不抢回', () => {
    const metrics = { scrollTop: 1000, scrollHeight: 1624, clientHeight: 600 };
    expect(evaluateAtBottomTransition({
      prevAtBottom: true,
      prevMetrics: metrics,
      nextMetrics: { ...metrics, scrollTop: 999 },
      userScrollUpIntent: true,
      isLayoutTransitioning: true,
    })).toEqual({ atBottom: false, shouldReassertBottom: false, distancePx: 25 });
  });
});

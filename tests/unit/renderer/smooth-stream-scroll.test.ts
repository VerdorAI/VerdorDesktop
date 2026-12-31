import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const rafHarness = vi.hoisted(() => {
  const originalWindow = globalThis.window;
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCancelRaf = globalThis.cancelAnimationFrame;

  let nextId = 1;
  let fakeNow = 1000;
  const queue = new Map<number, FrameRequestCallback>();

  const raf = (cb: FrameRequestCallback): number => {
    const id = nextId++;
    queue.set(id, cb);
    return id;
  };
  const cancelRaf = (id: number): void => {
    queue.delete(id);
  };

  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    configurable: true,
    writable: true,
    value: raf,
  });
  Object.defineProperty(globalThis, 'cancelAnimationFrame', {
    configurable: true,
    writable: true,
    value: cancelRaf,
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      ...(originalWindow ?? {}),
      devicePixelRatio: 2,
      requestAnimationFrame: raf,
      cancelAnimationFrame: cancelRaf,
    },
  });

  const stepFrames = async (count: number, stepMs = 16) => {
    for (let i = 0; i < count; i += 1) {
      fakeNow += stepMs;
      const batch = Array.from(queue.entries());
      queue.clear();
      for (const [, cb] of batch) {
        cb(fakeNow);
      }
      // 模拟真实浏览器每帧渲染回调后的微任务清空，触发 motion/react 落稳通知。
      await Promise.resolve();
    }
  };

  const reset = () => {
    queue.clear();
    fakeNow += 100;
  };

  const restore = () => {
    queue.clear();
    Object.defineProperty(globalThis, 'requestAnimationFrame', {
      configurable: true,
      writable: true,
      value: originalRaf,
    });
    Object.defineProperty(globalThis, 'cancelAnimationFrame', {
      configurable: true,
      writable: true,
      value: originalCancelRaf,
    });
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: originalWindow,
    });
  };

  return {
    getNow: () => fakeNow,
    stepFrames,
    reset,
    restore,
  };
});

import {
  createSmoothBottomScrollController,
  evaluateAtBottomTransition,
  TIMELINE_SMOOTH_SCROLL_DATA_ATTR,
  type ScrollViewportMetrics,
} from '@/lib/autoScroll';
import {
  resolveStreamScrollTransition,
  STREAM_SCROLL_WINDOW,
} from '@/lib/motion';

interface MockScrollElement {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  isConnected: boolean;
  dataset: Record<string, string | undefined>;
}

function createMockScrollElement(initial: {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}): MockScrollElement {
  return {
    ...initial,
    isConnected: true,
    dataset: {},
  };
}

describe('流式打字自动换行丝绒平滑追底', () => {
  let perfSpy: ReturnType<typeof vi.spyOn> | null = null;

  beforeEach(() => {
    rafHarness.reset();
    perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => rafHarness.getNow());
  });

  afterEach(() => {
    perfSpy?.mockRestore();
    perfSpy = null;
    rafHarness.reset();
  });

  it('顺势下推不挂起追底', async () => {
    const el = createMockScrollElement({scrollTop: 1000, scrollHeight: 1624, clientHeight: 600});
    const controller = createSmoothBottomScrollController();
    controller.followToBottom(el as unknown as HTMLElement, {mode: 'full'});
    await rafHarness.stepFrames(2, 8);
    el.scrollTop = 1020;
    await rafHarness.stepFrames(30, 8);
    expect(el.scrollTop).toBe(1024);
    expect(controller.isChasing()).toBe(false);
  });

  afterAll(() => {
    rafHarness.restore();
  });

  it('仅在 full 且窗口可见时使用有限位移窗，其余档位降级同步贴底', () => {
    expect(resolveStreamScrollTransition('full', true)).toBe(STREAM_SCROLL_WINDOW);
    expect(STREAM_SCROLL_WINDOW.progress(0)).toBe(0);
    expect(STREAM_SCROLL_WINDOW.progress(1)).toBe(1);

    expect(resolveStreamScrollTransition('full', false)).toBeNull();
    expect(resolveStreamScrollTransition('reduced', true)).toBeNull();
    expect(resolveStreamScrollTransition('off', true)).toBeNull();
  });

  it('evaluateAtBottomTransition 在平滑追底在途且无上滑时维持吸底不硬跳；一旦用户上滑立刻解除吸底', () => {
    const prev: ScrollViewportMetrics = {
      scrollTop: 1020,
      scrollHeight: 1900,
      clientHeight: 600,
    };
    // 下一帧 scrollHeight 未再变大，scrollTop 正在平滑推进但距底仍有 240px > 160px
    const chasingNext: ScrollViewportMetrics = {
      scrollTop: 1060,
      scrollHeight: 1900,
      clientHeight: 600,
    };

    expect(
      evaluateAtBottomTransition({
        prevAtBottom: true,
        prevMetrics: prev,
        nextMetrics: chasingNext,
        isSmoothChasingBottom: true,
      }),
    ).toEqual({
      atBottom: true,
      shouldReassertBottom: false,
      distancePx: 240,
    });

    // 平滑追底中途用户主动向上拖动使 scrollTop 下降，必须立即解除吸底。
    expect(
      evaluateAtBottomTransition({
        prevAtBottom: true,
        prevMetrics: prev,
        nextMetrics: { scrollTop: 980, scrollHeight: 1900, clientHeight: 600 },
        isSmoothChasingBottom: true,
      }),
    ).toEqual({
      atBottom: false,
      shouldReassertBottom: false,
      distancePx: 320,
    });

    // 命中用户显式向上滚轮意图同样立即让出控制权。
    expect(
      evaluateAtBottomTransition({
        prevAtBottom: true,
        prevMetrics: prev,
        nextMetrics: chasingNext,
        isSmoothChasingBottom: true,
        userScrollUpIntent: true,
      }),
    ).toEqual({
      atBottom: false,
      shouldReassertBottom: false,
      distancePx: 240,
    });
  });

  it('full 档流式连续自动换行平滑单调递增、逐帧零布局读取且无空写，落稳后清理标记', async () => {
    let layoutReadCount = 0;
    let scrollHeightVal = 1624;
    let clientHeightVal = 600;
    let scrollTopVal = 1000;
    const el: MockScrollElement = {
      get scrollTop() {
        return scrollTopVal;
      },
      set scrollTop(v: number) {
        scrollTopVal = v;
      },
      get scrollHeight() {
        layoutReadCount += 1;
        return scrollHeightVal;
      },
      set scrollHeight(v: number) {
        scrollHeightVal = v;
      },
      get clientHeight() {
        layoutReadCount += 1;
        return clientHeightVal;
      },
      set clientHeight(v: number) {
        clientHeightVal = v;
      },
      isConnected: true,
      dataset: {},
    };
    const observedTops: number[] = [];
    const onUserInterrupted = vi.fn();

    const controller = createSmoothBottomScrollController({
      onProgress: (metrics) => observedTops.push(metrics.scrollTop),
      onUserInterrupted,
    });

    // 首次换行（+24px），传入 ResizeObserver 已读 metrics：启动后全程逐帧 0 次强制布局读
    const started = controller.followToBottom(el as unknown as HTMLElement, {
      mode: 'full',
      isWindowVisible: true,
      metrics: { scrollTop: 1000, scrollHeight: 1624, clientHeight: 600 },
    });
    expect(started).toBe(true);
    expect(controller.isChasing()).toBe(true);
    expect(el.dataset[TIMELINE_SMOOTH_SCROLL_DATA_ATTR]).toBe('true');
    expect(el.scrollTop).toBe(1000);
    expect(layoutReadCount).toBe(0);

    // 推进 4 帧（64ms）：应已平滑前进、命中 isOwnScrollPosition 且未读取任何布局属性
    await rafHarness.stepFrames(4);
    expect(el.scrollTop).toBeGreaterThan(1000);
    expect(el.scrollTop).toBeLessThan(1024);
    expect(controller.isOwnScrollPosition(el.scrollTop)).toBe(true);
    expect(controller.isOwnScrollPosition(el.scrollTop - 10)).toBe(false);
    expect(layoutReadCount).toBe(0);

    // 中途再次自动换行（+28px → 目标 1052）：无缝续追且不回退
    const midTop = el.scrollTop;
    el.scrollHeight = 1652;
    const continued = controller.followToBottom(el as unknown as HTMLElement, {
      mode: 'full',
      isWindowVisible: true,
      metrics: { scrollTop: midTop, scrollHeight: 1652, clientHeight: 600 },
    });
    expect(continued).toBe(true);
    expect(el.scrollTop).toBe(midTop);

    // 推进至自然落稳（半像素尾端截断后收敛更快且全程零布局读）
    await rafHarness.stepFrames(35);
    expect(el.scrollTop).toBe(1052);
    expect(controller.isChasing()).toBe(false);
    expect(el.dataset[TIMELINE_SMOOTH_SCROLL_DATA_ATTR]).toBeUndefined();
    expect(onUserInterrupted).not.toHaveBeenCalled();
    expect(layoutReadCount).toBe(0);

    // 校验全过程严格递增（零同像素空写）且绝不超过最终底缘 1052
    expect(observedTops.length).toBeGreaterThan(4);
    for (let i = 1; i < observedTops.length; i += 1) {
      expect(observedTops[i]).toBeGreaterThan(observedTops[i - 1]!);
      expect(observedTops[i]).toBeLessThanOrEqual(1052);
    }
  });

  it('平滑追底中途用户显式 cancel 或外部向上拉动滚动条时立即中止并交出控制权', async () => {
    const el = createMockScrollElement({
      scrollTop: 1000,
      scrollHeight: 1680,
      clientHeight: 600,
    });
    const onUserInterrupted = vi.fn();
    const controller = createSmoothBottomScrollController({ onUserInterrupted });

    // 场景 A：显式 cancel（模拟向上滚轮 / 触控 / 拖拽滚动条 / ArrowUp）
    controller.followToBottom(el as unknown as HTMLElement, {
      mode: 'full',
      isWindowVisible: true,
    });
    await rafHarness.stepFrames(3);
    const pausedTop = el.scrollTop;
    expect(pausedTop).toBeGreaterThan(1000);
    expect(pausedTop).toBeLessThan(1080);

    controller.cancel();
    expect(controller.isChasing()).toBe(false);
    expect(el.dataset[TIMELINE_SMOOTH_SCROLL_DATA_ATTR]).toBeUndefined();

    await rafHarness.stepFrames(15);
    expect(el.scrollTop).toBe(pausedTop);

    // 场景 B：外部直接将 scrollTop 向上拉起（兜底防线），下一帧立即中止且不拉回
    el.scrollTop = 1000;
    controller.followToBottom(el as unknown as HTMLElement, {
      mode: 'full',
      isWindowVisible: true,
    });
    await rafHarness.stepFrames(3);
    const userDraggedTop = el.scrollTop - 40;
    el.scrollTop = userDraggedTop;

    await rafHarness.stepFrames(5);
    expect(controller.isChasing()).toBe(false);
    expect(el.scrollTop).toBe(userDraggedTop);
    expect(onUserInterrupted).toHaveBeenCalledTimes(1);
  });

  it('平滑追底中途内容折叠变短被浏览器 clamp 时干净收口，不误判为用户上滑', async () => {
    const el = createMockScrollElement({
      scrollTop: 1000,
      scrollHeight: 1700,
      clientHeight: 600,
    });
    const onUserInterrupted = vi.fn();
    const controller = createSmoothBottomScrollController({ onUserInterrupted });

    controller.followToBottom(el as unknown as HTMLElement, {
      mode: 'full',
      isWindowVisible: true,
    });
    await rafHarness.stepFrames(3);

    // 模拟步骤折叠导致内容变短，浏览器同步将 scrollTop clamp 到新底缘 920
    el.scrollHeight = 1520;
    el.scrollTop = 920;

    await rafHarness.stepFrames(3);
    expect(controller.isChasing()).toBe(false);
    expect(el.scrollTop).toBe(920);
    expect(onUserInterrupted).not.toHaveBeenCalled();
  });

  it('reduced / off / 窗口不可见同步贴底；锚点定位期间不改写 scrollTop', () => {
    const controller = createSmoothBottomScrollController();

    for (const opts of [
      { mode: 'reduced' as const, isWindowVisible: true },
      { mode: 'off' as const, isWindowVisible: true },
      { mode: 'full' as const, isWindowVisible: false },
    ]) {
      const el = createMockScrollElement({
        scrollTop: 1000,
        scrollHeight: 1648,
        clientHeight: 600,
      });
      const chasing = controller.followToBottom(el as unknown as HTMLElement, opts);
      expect(chasing).toBe(false);
      expect(controller.isChasing()).toBe(false);
      expect(el.scrollTop).toBe(1048);
    }

    const positioningEl = createMockScrollElement({
      scrollTop: 1000,
      scrollHeight: 1648,
      clientHeight: 600,
    });
    positioningEl.dataset.timelinePositioning = 'true';
    expect(
      controller.followToBottom(positioningEl as unknown as HTMLElement, {
        mode: 'full',
        isWindowVisible: true,
      }),
    ).toBe(false);
    expect(positioningEl.scrollTop).toBe(1000);
  });
});

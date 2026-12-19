import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { animate, motionValue, useMotionValue, type MotionValue } from 'motion/react';
import { CorridorMotion } from '@/app/layout/CorridorMotion';
import { mountHookHarness, type HookDispatcher } from './helpers/settings-test-harness';

const hooks = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof React>();
  return {
    ...react,
    useRef: (value: unknown) => hooks.current?.useRef(value) ?? react.useRef(value),
    useLayoutEffect: (effect: React.EffectCallback, deps: React.DependencyList) => {
      if (hooks.current) hooks.current.useEffect(effect, deps);
      else react.useLayoutEffect(effect, deps);
    },
  };
});

// 保留真实 MotionValue，停在弹簧启动前，直接检验布局切换首帧而非仅验证落点。
vi.mock('motion/react', async (importOriginal) => {
  const motion = await importOriginal<typeof import('motion/react')>();
  return { ...motion, useMotionValue: vi.fn(), animate: vi.fn(() => ({ stop: vi.fn() })) };
});

const initial = {
  viewportWidth: 1800, left: 52, right: 730, rightInset: 0, enabled: true, children: null,
};

function mountMotion(column: MotionValue<number>, edgeX = motionValue(0)) {
  vi.mocked(useMotionValue<number>).mockReturnValue(column);
  return mountHookHarness(hooks, (props: typeof initial) => CorridorMotion({ ...props, edgeX }), initial);
}

afterEach(() => {
  vi.clearAllMocks();
});

describe('BUG 0154 · 面板开合的首帧连续性', () => {
  it.each([
    ['左侧栏', 332, 730, -140],
    ['右侧面板', 52, 1080, 175],
    ['悬浮看板', 52, 1110, 190],
  ] as const)('%s 展开后留白不足也必须走完整位移，关闭反向等距', (_, left, right, offset) => {
    const x = motionValue(0);
    const shell = mountMotion(x);
    try {
      shell.rerender({ ...initial, left, right });
      expect(x.get()).toBe(offset);
      x.jump(0);
      shell.rerender(initial);
      expect(x.get()).toBe(-offset);
      expect(animate).toHaveBeenCalledTimes(2);
    } finally {
      shell.unmount();
    }
  });

  it('RSide 开合时裁切右界双向走全程，正文走半程；快速反向后零瞬移无缝接续', () => {
    const edge = motionValue(0);
    const column = motionValue(0);
    const shell = mountMotion(column, edge);
    try {
      shell.rerender({ ...initial, right: 1440, rightInset: 710 });
      expect(edge.get()).toBe(710);
      expect(column.get()).toBe(-355);
      expect(edge.get() + column.get()).toBe(355);
      edge.jump(200);
      column.jump(-100);
      shell.rerender(initial);
      // 双向同步：收起反向首帧保留上一帧真实右界（200 - 710 = -510），滚动条与正文合成中心均零跳变
      expect(edge.get()).toBe(-510);
      expect(column.get()).toBe(255);
      expect(edge.get() + column.get()).toBe(-255);
    } finally {
      shell.unmount();
    }
  });

  it('中途反向从当前可见中心接续，缩窗立即清除偏移', () => {
    const x = motionValue(0);
    const shell = mountMotion(x);
    try {
      shell.rerender({ ...initial, left: 332 });
      x.jump(-90);
      shell.rerender(initial);
      expect(x.get()).toBe(50);
      shell.rerender({ ...initial, viewportWidth: 1100, right: 350 });
      expect(x.get()).toBe(0);
      expect(animate).toHaveBeenCalledTimes(2);
    } finally {
      shell.unmount();
    }
  });

  it('收起 RSide 同时触发悬浮看板由 overlay 切回 column（right 增大）时，仍按收起方向驱动双向 edgeX 与 SPRING_VELVET_DISMISS', () => {
    const edge = motionValue(0);
    const column = motionValue(0);
    const openState = {
      viewportWidth: 1440,
      left: 292,
      right: 350,
      rightInset: 350,
      enabled: true,
      children: null,
    };
    vi.mocked(useMotionValue<number>).mockReturnValue(column);
    const shell = mountHookHarness(
      hooks,
      (props: typeof openState) => CorridorMotion({ ...props, edgeX: edge }),
      openState,
    );
    try {
      // 收起 RSide（rightInset: 350 -> 0），看板跨 960px 切回占列（right: 350 -> 380）
      shell.rerender({ ...openState, right: 380, rightInset: 0 });
      expect(edge.get()).toBe(-350);
      expect(column.get()).toBe(365);
      expect(edge.get() + column.get()).toBe(15);
      // 确认 animate 使用的是 SPRING_VELVET_DISMISS（stiffness: 330），而非误判为展开（stiffness: 245）
      const calls = vi.mocked(animate).mock.calls;
      expect(calls.length).toBeGreaterThanOrEqual(2);
      for (const call of calls) {
        const opts = call[2] as { stiffness?: number } | undefined;
        expect(opts?.stiffness).toBe(330);
      }
    } finally {
      shell.unmount();
    }
  });
});

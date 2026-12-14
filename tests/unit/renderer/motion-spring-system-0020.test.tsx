import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (innerInitializer: unknown) => createLive(innerInitializer as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return typeof selector === 'function' ? selector(state) : state;
    };
    Object.assign(useLiveStore, store);
    return useLiveStore;
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import {
  CHOREO_STAGGER_MAX_SPAN_SEC,
  MotionFeatureBoundary,
  SPRING_VELVET_CARD,
  SPRING_VELVET_COMPOSER,
  SPRING_VELVET_DISMISS,
  SPRING_VELVET_DOCK,
  SPRING_VELVET_HERO,
  SPRING_VELVET_PANEL,
  computeStaggerDelaySec,
  resolveVelvetTransition,
} from '@/lib/motion';
import { LaunchSplash } from '@/features/connection/LaunchSplash';
import { useUiStore } from '@/stores/ui.store';

function computeDampingRatio(spring: { stiffness?: number; damping?: number; mass?: number }): number {
  const k = spring.stiffness ?? 0;
  const c = spring.damping ?? 0;
  const m = spring.mass ?? 1;
  return c / (2 * Math.sqrt(k * m));
}

describe('spec/0020 幽篁丝绒弹簧体系与三幕入场编排', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
  });

  it('六档丝绒弹簧的物理阻尼比严格落在 spec/0020 准临界阻尼与轻过阻尼区间', () => {
    const enterSprings = [
      SPRING_VELVET_HERO,
      SPRING_VELVET_PANEL,
      SPRING_VELVET_COMPOSER,
      SPRING_VELVET_DOCK,
      SPRING_VELVET_CARD,
    ] as Array<{ type?: string; stiffness?: number; damping?: number; mass?: number }>;

    for (const spring of enterSprings) {
      expect(spring.type).toBe('spring');
      const zeta = computeDampingRatio(spring);
      expect(zeta).toBeGreaterThanOrEqual(0.945);
      expect(zeta).toBeLessThanOrEqual(1.005);
    }

    const dismiss = SPRING_VELVET_DISMISS as {
      type?: string;
      stiffness?: number;
      damping?: number;
      mass?: number;
    };
    expect(dismiss.type).toBe('spring');
    const dismissZeta = computeDampingRatio(dismiss);
    expect(dismissZeta).toBeGreaterThanOrEqual(1.0);
    expect(dismissZeta).toBeLessThanOrEqual(1.08);
  });

  it('resolveVelvetTransition 在拖拽、离屏与 full/reduced/off 档位下准确仲裁过渡参数', () => {
    const fullWithDelay = resolveVelvetTransition('full', SPRING_VELVET_PANEL, { delaySec: 0.26 }) as {
      type?: string;
      stiffness?: number;
      delay?: number;
    };
    expect(fullWithDelay.type).toBe('spring');
    expect(fullWithDelay.stiffness).toBe(175);
    expect(fullWithDelay.delay).toBe(0.26);

    const reduced = resolveVelvetTransition('reduced', SPRING_VELVET_PANEL, { delaySec: 0.26 }) as {
      duration?: number;
      delay?: number;
    };
    expect(reduced.duration).toBeLessThanOrEqual(0.12);
    expect(reduced.delay).toBeUndefined();

    const dragging = resolveVelvetTransition('full', SPRING_VELVET_PANEL, { dragging: true }) as {
      duration?: number;
    };
    expect(dragging.duration).toBe(0);

    const hiddenWindow = resolveVelvetTransition('full', SPRING_VELVET_PANEL, {
      isWindowVisible: false,
    }) as { duration?: number };
    expect(hiddenWindow.duration).toBe(0);

    const offMode = resolveVelvetTransition('off', SPRING_VELVET_PANEL) as { duration?: number };
    expect(offMode.duration).toBe(0);
  });

  it('computeStaggerDelaySec 强制钳制长列表错拍延迟不突破 320ms 上限', () => {
    expect(computeStaggerDelaySec(0, 0.07)).toBe(0);
    expect(computeStaggerDelaySec(-2, 0.07)).toBe(0);
    expect(computeStaggerDelaySec(2, 0.07)).toBeCloseTo(0.14, 5);
    expect(computeStaggerDelaySec(20, 0.07)).toBe(CHOREO_STAGGER_MAX_SPAN_SEC);
  });

  it('LaunchSplash 渲染自然中文启卷加载页并响应降级档位且零工程黑话', () => {
    const onSwitch = vi.fn();
    useUiStore.setState({ resolvedMotionMode: 'reduced', isWindowVisible: true });

    const html = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <LaunchSplash launchMode="ephemeral" isElectron onSwitchOtherDevice={onSwitch} />
      </MotionFeatureBoundary>,
    );

    expect(html).toContain('data-slot="startup-autoconnect-card"');
    expect(html).toContain('data-splash-motion="reduced"');
    expect(html).toContain('data-slot="launch-splash-emblem"');
    expect(html).toContain('正在启动 Verdor');
    expect(html).toContain('切换其他设备');
    expect(html).not.toContain('Daemon');
    expect(html).not.toContain('--ephemeral');
  });

  it('ui.store 正确管理一次性冷启动入场标志与对话开启看板弹出序号', () => {
    const ui = useUiStore.getState();
    expect(ui.startupIntroPending).toBe(false);
    expect(ui.sessionBoardRevealSeq).toBe(0);

    ui.markStartupIntroPending();
    expect(useUiStore.getState().startupIntroPending).toBe(true);
    ui.clearStartupIntroPending();
    expect(useUiStore.getState().startupIntroPending).toBe(false);

    ui.applySessionStartBoard();
    expect(useUiStore.getState().sessionBoardRevealSeq).toBe(1);
    expect(useUiStore.getState().rightOpen).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import {
  MAX_TRANSIENT_BLUR_MS,
  MAX_TRANSIENT_BLUR_PX,
  REDUCED_FADE_MAX_MS,
  SESSION_RECAP_ENTER_Y_PX,
  SESSION_RECAP_EXIT_BLUR_PX,
  SESSION_RECAP_EXIT_REDUCED_SETTLE_MS,
  SESSION_RECAP_EXIT_SETTLE_MS,
  SESSION_RECAP_EXIT_X_PX,
  SPRING_PANEL,
  SPRING_VELVET_CARD,
  SPRING_VELVET_DISMISS,
  TRANSITION_FLOAT_ENTER,
  TRANSITION_INSTANT,
  clampTransientBlurPx,
  clampTransientDurationMs,
  clearInlineMotionFilter,
  createDiffFlipPreset,
  createOverlayMotionPreset,
  createSessionRecapMotionPreset,
  createToastMotionPreset,
  createTransientBlurPreset,
  resolveEffectiveMotionMode,
  resolveMotionConfigReduced,
} from '@/lib/motion';

describe('Wave 2 · motion/react 统一动效预算与预设', () => {
  describe('模式解析与窗口离屏节能', () => {
    it('resolveEffectiveMotionMode 在窗口可见时保持档位，离屏时强制降级为 off', () => {
      expect(resolveEffectiveMotionMode('full', true)).toBe('full');
      expect(resolveEffectiveMotionMode('reduced', true)).toBe('reduced');
      expect(resolveEffectiveMotionMode('off', true)).toBe('off');

      expect(resolveEffectiveMotionMode('full', false)).toBe('off');
      expect(resolveEffectiveMotionMode('reduced', false)).toBe('off');
      expect(resolveEffectiveMotionMode('off', false)).toBe('off');
    });

    it('resolveMotionConfigReduced 仅在 full 且可见时返回 never，其余返回 always', () => {
      expect(resolveMotionConfigReduced('full', true)).toBe('never');
      expect(resolveMotionConfigReduced('reduced', true)).toBe('always');
      expect(resolveMotionConfigReduced('off', true)).toBe('always');
      expect(resolveMotionConfigReduced('full', false)).toBe('always');
      expect(resolveMotionConfigReduced('reduced', false)).toBe('always');
      expect(resolveMotionConfigReduced('off', false)).toBe('always');
    });
  });

  describe('模糊半径与时长钳制守卫', () => {
    it('clampTransientBlurPx 严格限制在 [0, 3.5] 且异常值归 0', () => {
      expect(clampTransientBlurPx(0)).toBe(0);
      expect(clampTransientBlurPx(2.5)).toBe(2.5);
      expect(clampTransientBlurPx(MAX_TRANSIENT_BLUR_PX)).toBe(3.5);
      expect(clampTransientBlurPx(12)).toBe(3.5);
      expect(clampTransientBlurPx(-3)).toBe(0);
      expect(clampTransientBlurPx(Number.NaN)).toBe(0);
      expect(clampTransientBlurPx(Number.POSITIVE_INFINITY)).toBe(0);
    });

    it('clampTransientDurationMs 严格限制在 [0, 300] 且异常值归 0', () => {
      expect(clampTransientDurationMs(0)).toBe(0);
      expect(clampTransientDurationMs(180)).toBe(180);
      expect(clampTransientDurationMs(MAX_TRANSIENT_BLUR_MS)).toBe(300);
      expect(clampTransientDurationMs(900)).toBe(300);
      expect(clampTransientDurationMs(-50)).toBe(0);
      expect(clampTransientDurationMs(Number.NaN)).toBe(0);
      expect(clampTransientDurationMs(Number.NEGATIVE_INFINITY)).toBe(0);
    });
  });

  describe('createTransientBlurPreset 四态行为与终态锐利契约', () => {
    it('full 档应用钳制后的模糊与位移，终态强制 filter: none', () => {
      const preset = createTransientBlurPreset('full', {
        radiusPx: 8,
        yPx: 6,
        xPx: -4,
        scale: 0.98,
        durationMs: 600,
        delayMs: 50,
      });
      expect(preset.enabled).toBe(true);
      expect(preset.effectiveMode).toBe('full');
      expect(preset.initial).toEqual({
        opacity: 0,
        y: 6,
        x: -4,
        scale: 0.98,
        filter: 'blur(3.5px)',
      });
      expect(preset.animate).toEqual({
        opacity: 1,
        y: 0,
        x: 0,
        scale: 1,
        filter: 'none',
        transitionEnd: {
          filter: 'none',
          willChange: 'auto',
        },
      });
      expect(preset.transition).toMatchObject({
        duration: 0.3,
        delay: 0.05,
      });
    });

    it('reduced 档移除全部模糊、位移与交错延迟且时长 <= 0.12s', () => {
      const preset = createTransientBlurPreset('reduced', {
        radiusPx: 3.5,
        yPx: 10,
        xPx: 12,
        durationMs: 260,
        delayMs: 220,
      });
      expect(preset.enabled).toBe(true);
      expect(preset.effectiveMode).toBe('reduced');
      expect(preset.initial).toEqual({ opacity: 0 });
      expect(preset.animate).toEqual({
        opacity: 1,
        filter: 'none',
        transitionEnd: {
          filter: 'none',
          willChange: 'auto',
        },
      });
      expect((preset.transition as { duration: number; delay?: number }).duration).toBeLessThanOrEqual(
        REDUCED_FADE_MAX_MS / 1000,
      );
      expect((preset.transition as { delay?: number }).delay).toBe(0);
    });

    it('off 与离屏状态跳过入场过渡并立即归位', () => {
      for (const preset of [
        createTransientBlurPreset('off', { radiusPx: 3.5, yPx: 6 }),
        createTransientBlurPreset('full', { radiusPx: 3.5, yPx: 6, isWindowVisible: false }),
      ]) {
        expect(preset.enabled).toBe(false);
        expect(preset.effectiveMode).toBe('off');
        expect(preset.initial).toBe(false);
        expect(preset.animate).toEqual({
          opacity: 1,
          y: 0,
          filter: 'none',
        });
        expect(preset.transition).toEqual(TRANSITION_INSTANT);
      }
    });
  });

  describe('createDiffFlipPreset / createToastMotionPreset / createOverlayMotionPreset', () => {
    it('createDiffFlipPreset 支持 up/down 方向、reduced 纯淡入与 off 瞬切', () => {
      const up = createDiffFlipPreset('full', 'up');
      expect(up.initial).toEqual({ opacity: 0, y: 6, filter: 'blur(2px)' });
      expect(up.exit).toEqual({ opacity: 0, y: -6, filter: 'blur(2px)' });
      expect(up.animate.filter).toBe('none');

      const down = createDiffFlipPreset('full', 'down');
      expect(down.initial).toEqual({ opacity: 0, y: -6, filter: 'blur(2px)' });
      expect(down.exit).toEqual({ opacity: 0, y: 6, filter: 'blur(2px)' });
      expect(down.animate.filter).toBe('none');

      const reduced = createDiffFlipPreset('reduced', 'up');
      expect(reduced.initial).toEqual({ opacity: 0 });
      expect(reduced.exit).toEqual({ opacity: 0 });
      expect(reduced.animate).toEqual({ opacity: 1, filter: 'none' });
      expect((reduced.transition as { duration: number }).duration).toBeLessThanOrEqual(0.12);

      const off = createDiffFlipPreset('full', 'down', false);
      expect(off.enabled).toBe(false);
      expect(off.initial).toBe(false);
      expect(off.transition).toEqual(TRANSITION_INSTANT);
      expect(off.animate.filter).toBe('none');
    });

    it('createToastMotionPreset 在四态与底/顶停泊轴向下保持终态 filter: none 且无 blur(0px)', () => {
      const fullBottom = createToastMotionPreset('full');
      expect(fullBottom.enabled).toBe(true);
      expect(fullBottom.initial).toEqual({ opacity: 0, y: 14, scale: 0.96 });
      expect(fullBottom.animate).toEqual({ opacity: 1, y: 0, scale: 1, filter: 'none' });
      expect(fullBottom.exit).toEqual({ opacity: 0, y: 8, scale: 0.96 });
      expect(fullBottom.transition).toEqual(SPRING_VELVET_CARD);

      const fullTop = createToastMotionPreset('full', true, 'top');
      expect(fullTop.enabled).toBe(true);
      expect(fullTop.initial).toEqual({ opacity: 0, y: -14, scale: 0.96 });
      expect(fullTop.animate).toEqual({ opacity: 1, y: 0, scale: 1, filter: 'none' });
      expect(fullTop.exit).toEqual({ opacity: 0, y: -10, scale: 0.96 });
      expect(fullTop.transition).toEqual(SPRING_VELVET_CARD);

      const reduced = createToastMotionPreset('reduced');
      expect(reduced.initial).toEqual({ opacity: 0 });
      expect(reduced.animate).toEqual({ opacity: 1, filter: 'none' });
      expect((reduced.transition as { duration: number }).duration).toBeLessThanOrEqual(0.12);

      const hidden = createToastMotionPreset('full', false);
      expect(hidden.enabled).toBe(false);
      expect(hidden.initial).toBe(false);
      expect(hidden.animate.filter).toBe('none');
    });

    it('createOverlayMotionPreset 覆盖 modal / backdrop / drawer-{right,left,bottom} 全部变体', () => {
      const drawerLeft = createOverlayMotionPreset('full', 'drawer-left');
      expect(drawerLeft.initial).toEqual({ opacity: 0, x: -24 });
      expect(drawerLeft.exit).toEqual({ opacity: 0, x: -24 });
      expect(drawerLeft.animate).toEqual({ opacity: 1, x: 0, filter: 'none' });
      expect(drawerLeft.transition).toEqual(SPRING_PANEL);

      const drawerRight = createOverlayMotionPreset('full', 'drawer-right');
      expect(drawerRight.initial).toEqual({ opacity: 0, x: 24 });
      expect(drawerRight.animate).toEqual({ opacity: 1, x: 0, filter: 'none' });

      const drawerBottom = createOverlayMotionPreset('full', 'drawer-bottom');
      expect(drawerBottom.initial).toEqual({ opacity: 0, y: 24 });
      expect(drawerBottom.animate).toEqual({ opacity: 1, y: 0, filter: 'none' });

      const modal = createOverlayMotionPreset('full', 'modal');
      expect(modal.transition).toEqual(TRANSITION_FLOAT_ENTER);
      expect(modal.animate.filter).toBe('none');

      const backdrop = createOverlayMotionPreset('full', 'backdrop');
      expect(backdrop.animate).toEqual({ opacity: 1, filter: 'none' });

      const reduced = createOverlayMotionPreset('reduced', 'drawer-left');
      expect(reduced.initial).toEqual({ opacity: 0 });
      expect(reduced.animate).toEqual({ opacity: 1, filter: 'none' });
      expect((reduced.transition as { duration: number }).duration).toBeLessThanOrEqual(0.12);

      const off = createOverlayMotionPreset('off', 'drawer-left');
      expect(off.enabled).toBe(false);
      expect(off.initial).toBe(false);
      expect(off.animate.filter).toBe('none');
    });

    it('所有 Preset 终态均声明 filter: none 且绝不输出 blur(0px)', () => {
      const presets = [
        createTransientBlurPreset('full', { radiusPx: 2 }),
        createTransientBlurPreset('reduced'),
        createTransientBlurPreset('off'),
        createDiffFlipPreset('full', 'up'),
        createToastMotionPreset('full'),
        createOverlayMotionPreset('full', 'drawer-left'),
      ];
      for (const preset of presets) {
        const serialized = JSON.stringify(preset);
        expect(serialized).not.toContain('blur(0px)');
        expect(preset.animate.filter).toBe('none');
      }
    });
  });

  describe('clearInlineMotionFilter 合成层清理', () => {
    it('清除元素内联 filter 与 willChange，且对 null/undefined 安全幂等', () => {
      expect(() => clearInlineMotionFilter(null)).not.toThrow();
      expect(() => clearInlineMotionFilter(undefined)).not.toThrow();

      const fakeElement = {
        style: {
          filter: 'blur(3px)',
          willChange: 'transform, opacity, filter',
        },
      } as unknown as HTMLElement;

      clearInlineMotionFilter(fakeElement);
      expect(fakeElement.style.filter).toBe('');
      expect(fakeElement.style.willChange).toBe('');
    });
  });

  describe('createSessionRecapMotionPreset 生成入场与向左轻拂退场三档契约', () => {
    it('full 档自下而上轻浮入场、向左轻拂柔焦退场（绝不沿纵向向下反冲）并复用唯一丝绒弹簧', () => {
      const preset = createSessionRecapMotionPreset('full');
      expect(preset.enabled).toBe(true);
      expect(preset.effectiveMode).toBe('full');
      expect(preset.enterInitial).toEqual({ opacity: 0, y: SESSION_RECAP_ENTER_Y_PX });
      expect(preset.enterAnimate).toMatchObject({ opacity: 1, x: 0, y: 0, filter: 'none' });
      expect(preset.enterTransition).toEqual(SPRING_VELVET_CARD);
      expect(preset.exitAnimate).toEqual({
        opacity: 0,
        x: SESSION_RECAP_EXIT_X_PX,
        y: 0,
        filter: `blur(${SESSION_RECAP_EXIT_BLUR_PX}px)`,
      });
      expect(SESSION_RECAP_EXIT_X_PX).toBeLessThan(0);
      expect(preset.exitHeightTransition).toEqual(SPRING_VELVET_DISMISS);
      expect(preset.exitSettleMs).toBe(SESSION_RECAP_EXIT_SETTLE_MS);

      const suppressed = createSessionRecapMotionPreset('full', { suppressEnter: true });
      expect(suppressed.enterInitial).toBe(false);
      expect(suppressed.enterTransition).toEqual(TRANSITION_INSTANT);
    });

    it('reduced 档收敛为 <= 120ms 纯透明度淡入淡出（零位移零模糊），off 档与离屏零耗时直出', () => {
      const reduced = createSessionRecapMotionPreset('reduced');
      expect(reduced.enabled).toBe(true);
      expect(reduced.enterInitial).toEqual({ opacity: 0 });
      expect(reduced.exitAnimate).toEqual({ opacity: 0 });
      expect(reduced.exitSettleMs).toBeLessThanOrEqual(REDUCED_FADE_MAX_MS);
      expect(reduced.exitSettleMs).toBe(SESSION_RECAP_EXIT_REDUCED_SETTLE_MS);

      const off = createSessionRecapMotionPreset('off');
      expect(off.enabled).toBe(false);
      expect(off.enterInitial).toBe(false);
      expect(off.exitSettleMs).toBe(0);

      const hidden = createSessionRecapMotionPreset('full', { isWindowVisible: false });
      expect(hidden.enabled).toBe(false);
      expect(hidden.effectiveMode).toBe('off');
      expect(hidden.exitSettleMs).toBe(0);
    });
  });
});

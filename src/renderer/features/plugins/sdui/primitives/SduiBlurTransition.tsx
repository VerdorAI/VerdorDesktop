/**
 * `[Renderer]` SDUI 视图与原语局部切换专用瞬态高斯模糊过渡 Hook 与包装组件。
 *
 * @remarks
 * 严格遵循 `spec/0008` 与 `spec/0020` 动效预算与三级无障碍降级：
 * - 统一采用原生 WAAPI `el.animate(...)` 且**严禁设置 `fill: 'forwards'`**，动画结束或中断瞬间自动释放合成层与滤镜，
 *   绝不残留内联 `filter` / `transform` / `will-change` 影响子级 `position: fixed` 浮层或抗锯齿；
 * - `'full'` 档：模糊半径经 {@link clampTransientBlurPx} 钳制在 `<= 3.5px`，时长经 {@link clampTransientDurationMs}
 *   钳制在 `<= 300ms`，使用 {@link EASE_OUT_EXPO} 强减速入场（零 `ease-in`）；
 * - `'reduced'` 档：彻底移除高斯模糊与位移，收敛为 `<= 120ms` 纯 `opacity` 淡入；
 * - `'off'` 档或窗口不可见：零时长瞬态直出，并立即取消仍在途的 WAAPI 动画。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import {
  EASE_OUT_EXPO,
  REDUCED_FADE_MAX_MS,
  clampTransientBlurPx,
  clampTransientDurationMs,
  resolveEffectiveMotionMode,
} from '@/lib/motion';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出配置契约与瞬态高斯模糊 Hook
// ==============================

/**
 * {@link useSduiBlurTransition} 与 {@link SduiBlurReveal} 的动效参数配置。
 */
export interface SduiBlurTransitionOptions {
  /** 是否启用动效过渡。 @defaultValue `true` */
  readonly enabled?: boolean;
  /** 是否在组件首次挂载时立即播放一次柔焦入场（适用于条件显隐切入的新分支）。 @defaultValue `false` */
  readonly animateOnMount?: boolean;
  /** `'full'` 档起始高斯模糊半径（`px`，自动钳制至 `[0, 3.5]`）。 @defaultValue `2.6` */
  readonly radiusPx?: number;
  /** `'full'` 档起始垂直微位移（`px`，默认 `3`；设为 `0` 仅保留纯柔焦淡入）。 @defaultValue `3` */
  readonly yPx?: number;
  /** `'full'` 档起始不透明度（范围 `[0, 1]`）。 @defaultValue `0.34` */
  readonly fromOpacity?: number;
  /** `'full'` 档动画时长（`ms`，自动钳制至 `[0, 300]`）。 @defaultValue `200` */
  readonly durationMs?: number;
}

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

const SDUI_BLUR_EASING = `cubic-bezier(${EASE_OUT_EXPO.join(',')})`;

/**
 * 在给定元素上按 `triggerKey` 变化或条件首挂触发一次受控瞬态高斯模糊过渡。
 *
 * @remarks
 * 不修改 React `key`，保证有状态滚动容器、表单草稿与 GPU 滑板零销毁重建；
 * 若外部已持有 DOM `Ref`，可通过 `externalRef` 共享同一节点引用。
 */
export function useSduiBlurTransition<T extends HTMLElement>(
  triggerKey: string,
  options?: SduiBlurTransitionOptions & {
    readonly externalRef?: React.RefObject<T | null>;
  },
): React.RefObject<T | null> {
  const internalRef = React.useRef<T | null>(null);
  const elRef = options?.externalRef ?? internalRef;
  const prevKeyRef = React.useRef<string | null>(null);
  const activeAnimRef = React.useRef<Animation | null>(null);

  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);

  const enabled = options?.enabled ?? true;
  const animateOnMount = options?.animateOnMount ?? false;
  const radiusPx = options?.radiusPx ?? 2.6;
  const yPx = options?.yPx ?? 3;
  const fromOpacity = options?.fromOpacity ?? 0.34;
  const durationMs = options?.durationMs ?? 200;

  // 切入 `'off'` 或离屏时即时取消在途动画，确保零帧残留。
  useIsomorphicLayoutEffect(() => {
    if (effectiveMode === 'off' && activeAnimRef.current) {
      try {
        activeAnimRef.current.cancel();
      } catch {
        // 忽略已结束或受限环境的取消异常
      }
      activeAnimRef.current = null;
    }
  }, [effectiveMode]);

  useIsomorphicLayoutEffect(() => {
    const prevKey = prevKeyRef.current;
    prevKeyRef.current = triggerKey;

    const isMount = prevKey === null;
    const shouldPlay = enabled && (isMount ? animateOnMount : prevKey !== triggerKey);
    if (!shouldPlay) return;

    const el = elRef.current;
    if (!el || typeof el.animate !== 'function') return;

    const ui = useUiStore.getState();
    const liveMode = resolveEffectiveMotionMode(ui.resolvedMotionMode, ui.isWindowVisible);
    if (liveMode === 'off') return;

    if (activeAnimRef.current) {
      try {
        activeAnimRef.current.cancel();
      } catch {
        // 忽略已结束动画取消异常
      }
      activeAnimRef.current = null;
    }

    const clampedDurationMs = clampTransientDurationMs(durationMs);
    if (clampedDurationMs <= 0) return;

    const clampedBlurPx = clampTransientBlurPx(radiusPx);
    const reducedDurationMs = Math.min(REDUCED_FADE_MAX_MS, clampedDurationMs);

    const startFrame: Keyframe =
      liveMode === 'full'
        ? {
            opacity: fromOpacity,
            ...(yPx !== 0 ? { transform: `translate3d(0, ${yPx}px, 0)` } : {}),
            ...(clampedBlurPx > 0 ? { filter: `blur(${clampedBlurPx}px)` } : {}),
          }
        : {
            opacity: Math.max(0.45, fromOpacity),
          };

    const endFrame: Keyframe =
      liveMode === 'full'
        ? {
            opacity: 1,
            ...(yPx !== 0 ? { transform: 'translate3d(0, 0, 0)' } : {}),
            ...(clampedBlurPx > 0 ? { filter: 'none' } : {}),
          }
        : {
            opacity: 1,
          };

    const animation = el.animate([startFrame, endFrame], {
      duration: liveMode === 'full' ? clampedDurationMs : reducedDurationMs,
      easing: liveMode === 'full' ? SDUI_BLUR_EASING : 'ease-out',
    });
    activeAnimRef.current = animation;

    const clearRef = () => {
      if (activeAnimRef.current === animation) {
        activeAnimRef.current = null;
      }
    };
    if (animation.finished && typeof animation.finished.then === 'function') {
      void animation.finished.then(clearRef, clearRef);
    } else {
      animation.onfinish = clearRef;
      animation.oncancel = clearRef;
    }

    return () => {
      if (activeAnimRef.current === animation) {
        activeAnimRef.current = null;
      }
      try {
        animation.cancel();
      } catch {
        // 忽略受限测试环境取消异常
      }
    };
  }, [animateOnMount, durationMs, elRef, enabled, fromOpacity, radiusPx, triggerKey, yPx]);

  return elRef;
}

// ==============================
// 导出声明式瞬态高斯模糊容器组件
// ==============================

/**
 * {@link SduiBlurReveal} 组件属性。
 */
export interface SduiBlurRevealProps extends SduiBlurTransitionOptions {
  /** 触发原位重新柔焦的稳定键值（缺省时仅在 `animateOnMount` 首次挂载播放）。 */
  readonly triggerKey?: string;
  /** 容器自定义样式类名（应保留调用方所需的 Flex 填充约束）。 */
  readonly className?: string;
  /** 可选 `data-slot` 标识。 */
  readonly dataSlot?: string;
  /** 子节点。 */
  readonly children: React.ReactNode;
}

/**
 * `[Renderer]` 声明式 SDUI 局部切换高斯模糊容器（适用于条件分支显隐与选项卡内容切换）。
 */
export const SduiBlurReveal: React.FC<SduiBlurRevealProps> = ({
  triggerKey = '__mount__',
  enabled = true,
  animateOnMount = false,
  radiusPx = 2.6,
  yPx = 3,
  fromOpacity = 0.34,
  durationMs = 200,
  className,
  dataSlot,
  children,
}) => {
  const ref = useSduiBlurTransition<HTMLDivElement>(triggerKey, {
    enabled,
    animateOnMount,
    radiusPx,
    yPx,
    fromOpacity,
    durationMs,
  });

  return (
    <div ref={ref} data-slot={dataSlot} className={className}>
      {children}
    </div>
  );
};

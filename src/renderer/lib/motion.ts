/**
 * `[Renderer]` 渲染进程统一动效基础设施与预算守卫模块。
 *
 * @remarks
 * 本模块基于 `motion/react`（`LazyMotion` + `domMax` 树摇底座）提供全应用一致的动效常量、
 * 模式解析函数、瞬态高斯模糊预算钳制与组件级 Preset 构造器，严格对齐 `spec/0008` 条款三：
 * - **物理曲线与时长预算**：浮层入场使用 `EASE_OUT_EXPO`（`<= 220ms`），面板抽屉使用
 *   克制阻尼 `SPRING_PANEL` 或 `EASE_PANEL`（`220ms–300ms`），微交互与减动效档严格收紧；
 * - **瞬态高斯模糊白名单**：高斯模糊半径严格钳制在 `[0, 3.5px]`、时长钳制在 `[0, 300ms]`，
 *   且终态强制声明 `filter: 'none'`，并在动画结束后通过 {@link clearInlineMotionFilter}
 *   即时回收内联 `filter` 与 `willChange`；
 * - **离屏节能与无障碍降级**：窗口不可见（`isWindowVisible === false`）时统一降级为 `'off'`；
 *   `'reduced'` 档移除全部模糊与位移，收敛为 `<= 120ms` 纯淡入淡出。
 *
 * @packageDocumentation
 */

import React from 'react';
import {
  LazyMotion,
  MotionConfig,
  domMax,
  type TargetAndTransition,
  type Transition,
} from 'motion/react';
import type { ResolvedMotionMode } from '@/stores/ui.store';

// ==============================
// 动效物理常量与时长预算
// ==============================

/** 瞬态高斯模糊允许的最大半径（单位：`px`）。 */
export const MAX_TRANSIENT_BLUR_PX = 3.5;

/** 瞬态高斯模糊及常规面板过渡允许的最大时长（单位：`ms`）。 */
export const MAX_TRANSIENT_BLUR_MS = 300;

/** `'reduced'` 减弱动效档下纯淡入淡出过渡的最大时长（单位：`ms`）。 */
export const REDUCED_FADE_MAX_MS = 120;

/** 浮层与节点入场使用的强减速指数曲线（`cubic-bezier(0.16, 1, 0.3, 1)`）。 */
export const EASE_OUT_EXPO = [0.16, 1, 0.3, 1] as const;

/** 面板与抽屉展开使用的克制减速曲线（`cubic-bezier(0.22, 1, 0.36, 1)`）。 */
export const EASE_PANEL = [0.22, 1, 0.36, 1] as const;

/** 面板/抽屉专用克制弹簧参数（高阻尼、无浮夸回弹，约 `220ms–300ms` 收敛）。 */
export const SPRING_PANEL: Transition = {
  type: 'spring',
  stiffness: 360,
  damping: 34,
  mass: 0.9,
};

/** 数字翻页专用过渡参数（时长 `<= 240ms`，使用强减速 `EASE_OUT_EXPO`）。 */
export const SPRING_FLIP: Transition = {
  duration: 0.2,
  ease: EASE_OUT_EXPO,
};

/** 浮层（Popover / Toast / 菜单）入场标准过渡参数（`180ms`）。 */
export const TRANSITION_FLOAT_ENTER: Transition = {
  duration: 0.18,
  ease: EASE_OUT_EXPO,
};

/** `'off'` 档或拖拽期间使用的零耗时瞬时切换参数。 */
export const TRANSITION_INSTANT: Transition = {
  duration: 0,
};

// ==============================
// 动效模式解析与预算钳制
// ==============================

/**
 * 结合窗口可见性解析当前真正生效的动效模式。
 *
 * @remarks
 * 当应用窗口离屏或最小化（`isWindowVisible === false`）时，强制返回 `'off'` 以停止
 * 非必要动画渲染并降低功耗。
 *
 * @param resolvedMotionMode - Store 中解析后的动效档位（`'full' | 'reduced' | 'off'`）
 * @param isWindowVisible - 当前宿主窗口是否处于可见激活态
 * @returns 实际生效的动效档位
 */
export function resolveEffectiveMotionMode(
  resolvedMotionMode: ResolvedMotionMode,
  isWindowVisible: boolean,
): ResolvedMotionMode {
  if (!isWindowVisible) return 'off';
  return resolvedMotionMode;
}

/**
 * 计算全局 `<MotionConfig reducedMotion>` 所需的策略值。
 *
 * @remarks
 * 仅当有效动效模式为 `'full'` 时返回 `'never'`，其余情况（`'reduced'`、`'off'` 或窗口不可见）
 * 统一返回 `'always'`，确保全局 `m.*` 原语自动遵守无障碍与节能降级契约。
 *
 * @param resolvedMotionMode - Store 中解析后的动效档位
 * @param isWindowVisible - 当前宿主窗口是否处于可见激活态
 * @returns 传递给 `<MotionConfig reducedMotion>` 的 `'always' | 'never'`
 */
export function resolveMotionConfigReduced(
  resolvedMotionMode: ResolvedMotionMode,
  isWindowVisible: boolean,
): 'always' | 'never' {
  return resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible) === 'full'
    ? 'never'
    : 'always';
}

/**
 * 将瞬态高斯模糊半径钳制到 `[0, MAX_TRANSIENT_BLUR_PX]` 合法区间。
 *
 * @param radiusPx - 期望模糊半径（单位：`px`）
 * @returns 钳制后的安全模糊半径；非有限数或负数返回 `0`
 */
export function clampTransientBlurPx(radiusPx: number): number {
  if (!Number.isFinite(radiusPx) || radiusPx <= 0) return 0;
  return Math.min(radiusPx, MAX_TRANSIENT_BLUR_PX);
}

/**
 * 将瞬态动效时长钳制到 `[0, MAX_TRANSIENT_BLUR_MS]` 合法区间。
 *
 * @param durationMs - 期望动画时长（单位：`ms`）
 * @returns 钳制后的安全时长；非有限数或负数返回 `0`
 */
export function clampTransientDurationMs(durationMs: number): number {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return 0;
  return Math.min(durationMs, MAX_TRANSIENT_BLUR_MS);
}

/**
 * 将动画延迟毫秒数规整为非负秒数。
 *
 * @param delayMs - 延迟时间（单位：`ms`）
 * @returns 非负秒数；非有限数或负数返回 `0`
 */
function clampDelaySec(delayMs: number | undefined): number {
  if (delayMs === undefined || !Number.isFinite(delayMs) || delayMs <= 0) return 0;
  return delayMs / 1000;
}

// ==============================
// 瞬态模糊与组件动效 Preset 构造器
// ==============================

/**
 * {@link createTransientBlurPreset} 的可选配置参数。
 */
export interface TransientBlurPresetOptions {
  /** 初始瞬态高斯模糊半径（`px`），自动钳制至 `[0, 3.5]`。 */
  radiusPx?: number;
  /** 初始垂直偏移量（`px`）。 */
  yPx?: number;
  /** 初始水平偏移量（`px`）。 */
  xPx?: number;
  /** 初始缩放比例。 */
  scale?: number;
  /** 动画时长（`ms`），默认 `180`，自动钳制至 `[0, 300]`。 */
  durationMs?: number;
  /** 动画延迟（`ms`），默认 `0`。 */
  delayMs?: number;
  /** 当前窗口是否可见，默认 `true`。 */
  isWindowVisible?: boolean;
}

/**
 * 通用入场动效 Preset 结构，可直接展开绑定到 `m.*` 组件。
 */
export interface TransientBlurPreset {
  /** 初始关键帧；`'off'` 档为 `false` 以跳过入场过渡。 */
  initial: TargetAndTransition | false;
  /** 目标终态关键帧，始终显式声明 `filter: 'none'`。 */
  animate: TargetAndTransition;
  /** 过渡曲线与时长配置。 */
  transition: Transition;
  /** 是否启用了动画过渡（`'off'` 档或离屏时为 `false`）。 */
  enabled: boolean;
  /** 结合窗口可见性计算后的实际生效模式。 */
  effectiveMode: ResolvedMotionMode;
}

/**
 * 含离场关键帧的组件动效 Preset 结构，适用于 `<AnimatePresence>` 包裹的挂载/卸载节点。
 */
export interface MotionPresencePreset extends TransientBlurPreset {
  /** 离场关键帧，用于 `<AnimatePresence>` 退出过渡。 */
  exit: TargetAndTransition;
}

/**
 * 构造符合 `spec/0008` 瞬态高斯模糊预算的入场动效 Preset。
 *
 * @remarks
 * - `'off'`（或离屏）：`initial: false`，终态直接归位并声明 `filter: 'none'`，`duration: 0`；
 * - `'reduced'`：移除全部模糊与位移，收敛为 `<= 120ms` 纯淡入；
 * - `'full'`：应用钳制后的瞬态模糊与位移/缩放，终态强制 `filter: 'none'`。
 *
 * @param mode - 当前解析后的动效模式
 * @param options - 可选模糊半径、位移、缩放与时长配置
 * @returns 遵循预算的入场动效 Preset
 */
export function createTransientBlurPreset(
  mode: ResolvedMotionMode,
  options?: TransientBlurPresetOptions,
): TransientBlurPreset {
  const isWindowVisible = options?.isWindowVisible ?? true;
  const effectiveMode = resolveEffectiveMotionMode(mode, isWindowVisible);
  const clampedBlur = clampTransientBlurPx(options?.radiusPx ?? 0);
  const clampedDurationMs = clampTransientDurationMs(options?.durationMs ?? 180);
  const clampedDelaySec = clampDelaySec(options?.delayMs);
  const yPx = options?.yPx;
  const xPx = options?.xPx;
  const scale = options?.scale;

  const resetTransforms: TargetAndTransition = {
    ...(yPx ? { y: 0 } : {}),
    ...(xPx ? { x: 0 } : {}),
    ...(scale !== undefined ? { scale: 1 } : {}),
  };

  if (effectiveMode === 'off') {
    return {
      initial: false,
      animate: {
        opacity: 1,
        ...resetTransforms,
        filter: 'none',
      },
      transition: TRANSITION_INSTANT,
      enabled: false,
      effectiveMode,
    };
  }

  if (effectiveMode === 'reduced') {
    return {
      initial: { opacity: 0 },
      animate: {
        opacity: 1,
        filter: 'none',
        transitionEnd: {
          filter: 'none',
          willChange: 'auto',
        },
      },
      transition: {
        duration: Math.min(REDUCED_FADE_MAX_MS, clampedDurationMs) / 1000,
        delay: 0,
        ease: EASE_OUT_EXPO,
      },
      enabled: true,
      effectiveMode,
    };
  }

  const initial: TargetAndTransition = {
    opacity: 0,
    ...(yPx ? { y: yPx } : {}),
    ...(xPx ? { x: xPx } : {}),
    ...(scale !== undefined ? { scale } : {}),
    ...(clampedBlur > 0 ? { filter: `blur(${clampedBlur}px)` } : {}),
  };

  return {
    initial,
    animate: {
      opacity: 1,
      ...resetTransforms,
      filter: 'none',
      transitionEnd: {
        filter: 'none',
        willChange: 'auto',
      },
    },
    transition: {
      duration: clampedDurationMs / 1000,
      delay: clampedDelaySec,
      ease: EASE_OUT_EXPO,
    },
    enabled: true,
    effectiveMode,
  };
}

/**
 * 在动画完成回调（`onAnimationComplete`）中安全回收 DOM 元素的内联 `filter` 与 `willChange`。
 *
 * @remarks
 * 避免动画结束后浏览器残留合成层或内联滤镜样式，导致文本抗锯齿发虚或长期占用显存。
 *
 * @param el - 目标 HTML 元素引用，允许为 `null` 或 `undefined`
 */
export function clearInlineMotionFilter(el: HTMLElement | null | undefined): void {
  if (!el) return;
  el.style.filter = '';
  el.style.willChange = '';
}

/**
 * 当动效切至 `'off'` 或窗口离屏时，立即取消元素上正在运行的 WAAPI 动画并回收内联变换与滤镜样式。
 *
 * @param el - 目标 HTML 元素引用，允许为 `null` 或 `undefined`
 */
export function cancelElementMotion(el: HTMLElement | null | undefined): void {
  if (!el) return;
  if (typeof el.getAnimations === 'function') {
    for (const anim of el.getAnimations()) {
      try {
        anim.cancel();
      } catch {
        // 忽略已结束或不可取消的底层动画对象
      }
    }
  }
  el.style.filter = '';
  el.style.willChange = '';
  el.style.opacity = '';
  el.style.transform = '';
}

/**
 * 构造 `DiffFlipCounter` 双向数字翻页动效 Preset，配合 `<AnimatePresence mode="popLayout" initial={false}>` 使用。
 *
 * @param mode - 当前解析后的动效模式
 * @param direction - 数值变化方向：`'up'`（递增，自下而上）或 `'down'`（递减，自上而下）
 * @param isWindowVisible - 当前宿主窗口是否可见，默认 `true`
 * @returns 包含 `initial / animate / exit / transition` 的翻页动效 Preset
 */
export function createDiffFlipPreset(
  mode: ResolvedMotionMode,
  direction: 'up' | 'down',
  isWindowVisible = true,
): MotionPresencePreset {
  const effectiveMode = resolveEffectiveMotionMode(mode, isWindowVisible);

  if (effectiveMode === 'off') {
    return {
      initial: false,
      animate: { opacity: 1, y: 0, filter: 'none' },
      exit: { opacity: 1, y: 0, filter: 'none' },
      transition: TRANSITION_INSTANT,
      enabled: false,
      effectiveMode,
    };
  }

  if (effectiveMode === 'reduced') {
    return {
      initial: { opacity: 0 },
      animate: { opacity: 1, filter: 'none' },
      exit: { opacity: 0 },
      transition: {
        duration: REDUCED_FADE_MAX_MS / 1000,
        ease: EASE_OUT_EXPO,
      },
      enabled: true,
      effectiveMode,
    };
  }

  const enterY = direction === 'up' ? 6 : -6;
  const exitY = direction === 'up' ? -6 : 6;

  return {
    initial: { opacity: 0, y: enterY, filter: 'blur(2px)' },
    animate: {
      opacity: 1,
      y: 0,
      filter: 'none',
      transitionEnd: {
        filter: 'none',
        willChange: 'auto',
      },
    },
    exit: { opacity: 0, y: exitY, filter: 'blur(2px)' },
    transition: SPRING_FLIP,
    enabled: true,
    effectiveMode,
  };
}

/**
 * 构造全局 Toast 通知条入/离场动效 Preset。
 *
 * @param mode - 当前解析后的动效模式
 * @param isWindowVisible - 当前宿主窗口是否可见，默认 `true`
 * @returns Toast 动效 Preset
 */
export function createToastMotionPreset(
  mode: ResolvedMotionMode,
  isWindowVisible = true,
): MotionPresencePreset {
  const effectiveMode = resolveEffectiveMotionMode(mode, isWindowVisible);

  if (effectiveMode === 'off') {
    return {
      initial: false,
      animate: { opacity: 1, y: 0, scale: 1, filter: 'none' },
      exit: { opacity: 1, y: 0, scale: 1, filter: 'none' },
      transition: TRANSITION_INSTANT,
      enabled: false,
      effectiveMode,
    };
  }

  if (effectiveMode === 'reduced') {
    return {
      initial: { opacity: 0 },
      animate: { opacity: 1, filter: 'none' },
      exit: { opacity: 0 },
      transition: {
        duration: REDUCED_FADE_MAX_MS / 1000,
        ease: EASE_OUT_EXPO,
      },
      enabled: true,
      effectiveMode,
    };
  }

  return {
    initial: { opacity: 0, y: 10, scale: 0.98 },
    animate: { opacity: 1, y: 0, scale: 1, filter: 'none' },
    exit: { opacity: 0, y: -6, scale: 0.98 },
    transition: TRANSITION_FLOAT_ENTER,
    enabled: true,
    effectiveMode,
  };
}

/** 弹层与遮罩动效 Preset 支持的容器形态变体。 */
export type OverlayMotionVariant =
  | 'modal'
  | 'drawer-right'
  | 'drawer-left'
  | 'drawer-bottom'
  | 'backdrop';

/**
 * 构造弹窗、抽屉与背景遮罩的统一动效 Preset。
 *
 * @remarks
 * 时长严格遵守 `spec/0008` 条款三：
 * - `'backdrop'` / `'modal'`：`180ms` + `EASE_OUT_EXPO`；
 * - `'drawer-right'` / `'drawer-bottom'`：克制弹簧 {@link SPRING_PANEL}（约 `220ms–300ms` 收敛）；
 * - `'reduced'`：统一收敛为 `<= 120ms` 纯淡入淡出；
 * - `'off'`：零时长瞬态切态。
 *
 * @param mode - 当前解析后的动效模式
 * @param variant - 弹层容器形态变体
 * @param isWindowVisible - 当前宿主窗口是否可见，默认 `true`
 * @returns 对应变体的弹层动效 Preset
 */
export function createOverlayMotionPreset(
  mode: ResolvedMotionMode,
  variant: OverlayMotionVariant,
  isWindowVisible = true,
): MotionPresencePreset {
  const effectiveMode = resolveEffectiveMotionMode(mode, isWindowVisible);

  if (effectiveMode === 'off') {
    return {
      initial: false,
      animate: { opacity: 1, x: 0, y: 0, scale: 1, filter: 'none' },
      exit: { opacity: 1, x: 0, y: 0, scale: 1, filter: 'none' },
      transition: TRANSITION_INSTANT,
      enabled: false,
      effectiveMode,
    };
  }

  if (effectiveMode === 'reduced') {
    return {
      initial: { opacity: 0 },
      animate: { opacity: 1, filter: 'none' },
      exit: { opacity: 0 },
      transition: {
        duration: REDUCED_FADE_MAX_MS / 1000,
        ease: EASE_OUT_EXPO,
      },
      enabled: true,
      effectiveMode,
    };
  }

  switch (variant) {
    case 'backdrop':
      return {
        initial: { opacity: 0 },
        animate: { opacity: 1, filter: 'none' },
        exit: { opacity: 0 },
        transition: TRANSITION_FLOAT_ENTER,
        enabled: true,
        effectiveMode,
      };
    case 'modal':
      return {
        initial: { opacity: 0, scale: 0.97, y: 6 },
        animate: { opacity: 1, scale: 1, y: 0, filter: 'none' },
        exit: { opacity: 0, scale: 0.98, y: 4 },
        transition: TRANSITION_FLOAT_ENTER,
        enabled: true,
        effectiveMode,
      };
    case 'drawer-right':
      return {
        initial: { opacity: 0, x: 24 },
        animate: { opacity: 1, x: 0, filter: 'none' },
        exit: { opacity: 0, x: 24 },
        transition: SPRING_PANEL,
        enabled: true,
        effectiveMode,
      };
    case 'drawer-left':
      return {
        initial: { opacity: 0, x: -24 },
        animate: { opacity: 1, x: 0, filter: 'none' },
        exit: { opacity: 0, x: -24 },
        transition: SPRING_PANEL,
        enabled: true,
        effectiveMode,
      };
    case 'drawer-bottom':
      return {
        initial: { opacity: 0, y: 24 },
        animate: { opacity: 1, y: 0, filter: 'none' },
        exit: { opacity: 0, y: 24 },
        transition: SPRING_PANEL,
        enabled: true,
        effectiveMode,
      };
  }
}

// ==============================
// 动效特性边界包装器（用于测试与独立子树）
// ==============================

/**
 * {@link MotionFeatureBoundary} 的组件属性接口。
 */
export interface MotionFeatureBoundaryProps {
  /** 需要挂载 `m.*` 严格模式动效特性的子组件树。 */
  children?: React.ReactNode;
  /** 可选覆盖 `<MotionConfig reducedMotion>` 策略；未传时仅提供 `<LazyMotion strict>` 边界。 */
  reducedMotion?: 'always' | 'never' | 'user';
}

/**
 * `[Renderer]` 轻量级 `LazyMotion` 严格特性边界组件。
 *
 * @remarks
 * 主要用于在 Vitest 单元测试或独立预览子树中单独挂载 `m.*` 组件，避免在每个测试文件
 * 重复样板代码；生产根路由树由 `Providers.tsx` 统一挂载。
 *
 * @param props - 包含子节点与可选 `reducedMotion` 覆盖策略的属性对象
 * @returns 包裹了 `LazyMotion(features=domMax, strict=true)` 的 React 元素
 */
export function MotionFeatureBoundary({
  children,
  reducedMotion,
}: MotionFeatureBoundaryProps): React.ReactElement {
  const inner =
    reducedMotion !== undefined
      ? React.createElement(MotionConfig, { reducedMotion }, children)
      : children;

  return React.createElement(LazyMotion, { features: domMax, strict: true }, inner);
}

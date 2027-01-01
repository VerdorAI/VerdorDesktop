/**
 * `[Renderer]` 渲染进程统一动效基础设施与预算守卫模块。
 *
 * @remarks
 * 本模块基于 `motion/react`（`LazyMotion` + `domMax` 树摇底座）提供全应用唯一权威的动效弹簧常量、
 * 模式解析函数、瞬态高斯模糊预算钳制与组件级 Preset 构造器，严格对齐 `spec/0008` 条款三与 `spec/0020`：
 * - **唯一丝绒临界阻尼弹簧阶梯（`spec/0020` 条款 3）**：全应用共享六档准临界阻尼弹簧
 *   （`SPRING_VELVET_HERO / PANEL / COMPOSER / DOCK / CARD / DISMISS`，入场 $\zeta \in [0.95, 1.00]$、
 *   收起 $\zeta \in [1.00, 1.08]$），杜绝硬弹过冲与业务层多头手写 `stiffness/damping`；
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
export type { ResolvedMotionMode };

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

/** 微交互反馈使用的轻快减速曲线（`cubic-bezier(0.2, 0, 0, 1)`）。 */
export const EASE_MICRO = [0.2, 0, 0, 1] as const;

/**
 * 启卷冷启动完成后的品牌 Logo 共享元素单段归中与主视觉焦点弹簧（`spec/0020` 条款 3）。
 * 阻尼比 ζ = 0.970，自然收敛约 `410ms`，零过冲晃动，顺滑灵动不拖沓。
 */
export const SPRING_VELVET_HERO: Transition = {
  type: 'spring',
  stiffness: 235,
  damping: 29,
  mass: 0.95,
};

/**
 * 左侧 Sidebar、右侧实况看板/RightSide、Sheet 悬浮展开、安全走廊 1:1 让位及详情卡展开唯一丝绒弹簧（`spec/0020` 条款 3）。
 * 阻尼比 ζ = 0.983，自然收敛约 `400ms`，丝绒顺滑又跟手。
 */
export const SPRING_VELVET_PANEL: Transition = {
  type: 'spring',
  stiffness: 245,
  damping: 30,
  mass: 0.95,
};

/**
 * 欢迎舞台居中浮空输入舱与居中大卡片柔顺浮起弹簧（`spec/0020` 条款 3）。
 * 阻尼比 ζ = 0.993，自然收敛约 `410ms`。
 */
export const SPRING_VELVET_COMPOSER: Transition = {
  type: 'spring',
  stiffness: 240,
  damping: 30,
  mass: 0.95,
};

/**
 * 首条消息提交时输入舱 FLIP 沉底停靠与大跨度布局重排弹簧（`spec/0020` 条款 3）。
 * 阻尼比 ζ = 0.986，自然收敛约 `390ms`，零硬刹感。
 */
export const SPRING_VELVET_DOCK: Transition = {
  type: 'spring',
  stiffness: 260,
  damping: 31,
  mass: 0.95,
};

/**
 * 侧栏分区、实况看板内部卡片、起手胶囊与时间轴步骤错拍浮现弹簧（`spec/0020` 条款 3）。
 * 阻尼比 ζ = 0.985，自然收敛约 `360ms`。
 */
export const SPRING_VELVET_CARD: Transition = {
  type: 'spring',
  stiffness: 275,
  damping: 31,
  mass: 0.9,
};

/**
 * 面板、抽屉、Sheet 与详情卡收起/退场专用轻过阻尼弹簧（`spec/0020` 条款 3）。
 * 阻尼比 ζ = 1.075，自然收敛约 `255ms`，收起干脆利落、无拖尾。
 */
export const SPRING_VELVET_DISMISS: Transition = {
  type: 'spring',
  stiffness: 330,
  damping: 36,
  mass: 0.85,
};

/**
 * 每次换行独立贡献一段有限位移。三角速度窗首尾速度为零，间隔半窗的等高增量叠加后速度恒定。
 */
export const STREAM_SCROLL_WINDOW = {
  durationMs: 200,
  progress: (t: number) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2),
} as const;

/** 面板/抽屉专用丝绒弹簧兼容别名，指向唯一真源 {@link SPRING_VELVET_PANEL}。 */
export const SPRING_PANEL: Transition = SPRING_VELVET_PANEL;

/**
 * 物理标签拖拽跟手弹簧配置（`useSpring` 与 `m.*` 通用参数真源）。
 *
 * @remarks
 * 高响应轻质量弹簧（`stiffness: 520, damping: 36, mass: 0.55`），保留极轻微的纸签惯性呼吸感而不拖尾掉队。
 */
export const SPRING_LABEL_DRAG_FOLLOW = {
  stiffness: 520,
  damping: 36,
  mass: 0.55,
} as const;

/**
 * 物理标签拖拽「随风摇曳」复摆阻尼弹簧配置（唯一参数真源）。
 *
 * @remarks
 * 轻阻尼复摆参数（`stiffness: 170, damping: 14, mass: 0.85`），在横向拖动、转向或急停时产生自然风阻摆动并温柔回正。
 */
export const SPRING_LABEL_DRAG_SWAY = {
  stiffness: 170,
  damping: 14,
  mass: 0.85,
} as const;

/**
 * 物理标签拖拽抬升与悬停投放区缩放弹簧配置（唯一参数真源）。
 */
export const SPRING_LABEL_DRAG_SCALE = {
  stiffness: 320,
  damping: 28,
  mass: 0.7,
} as const;

/** 物理标签取消拖拽时的原位回弹弹簧（复用 {@link SPRING_VELVET_PANEL}）。 */
export const SPRING_LABEL_DRAG_RETURN: Transition = SPRING_VELVET_PANEL;

/** 物理标签落入对话区时的吸入收敛弹簧（复用 {@link SPRING_VELVET_DISMISS}）。 */
export const SPRING_LABEL_DRAG_ABSORB: Transition = SPRING_VELVET_DISMISS;

/** 启卷冷启动满轨礼仪停顿时长（`ms`，`full` 档，对齐 `spec/0020` 条款 5–6）。 */
export const CHOREO_SPLASH_SETTLE_HOLD_MS = 160;
/** 启卷冷启动满轨礼仪停顿时长（`ms`，`reduced` 减弱动效档）。 */
export const CHOREO_SPLASH_SETTLE_HOLD_REDUCED_MS = 80;
/** 启卷冷启动满轨礼仪停顿结束后，文案、光环与进度轨柔和上隐淡出时长（`ms`），确保仅留品牌印记一镜到底交接至工作台。 */
export const CHOREO_SPLASH_EXIT_FADE_MS = 150;
/** 欢迎舞台抬头文字相对展卷起点的入场延迟（秒）。 */
export const CHOREO_DELAY_WELCOME_HERO_SEC = 0.14;
/** 欢迎舞台底部输入舱相对展卷起点的入场延迟（秒）。 */
export const CHOREO_DELAY_COMPOSER_SEC = 0.19;
/** 两段式展卷编排：先在全屏正中完成垂直落印与展卷，T+560ms 再推入左侧导航并带动整个舞台刚体同步右移。 */
export const CHOREO_DELAY_SIDEBAR_SEC = 0.56;
/** `'reduced'` 减弱动效档下左侧导航推入延迟（`ms`）。 */
export const CHOREO_DELAY_SIDEBAR_REDUCED_MS = 90;
/**
 * Act III 新建会话 `MagicSendGenie` 落稳与单段面板展开参考窗口（单位：`ms`，`full` 档，对齐 `spec/0020` 条款 6）。
 * 现行编排由 `conversationEntranceGate` 在首条消息与 Genie 飞行落稳后动态触发右侧栏与实况看板展开，
 * 本常量继续作为 Act III 节拍参考与向后兼容窗口导出。
 */
export const CHOREO_BOARD_FULL_EXPAND_WAIT_MS = 460;
/** `'reduced'` 减弱动效档下 Act III 入场落稳参考窗口（单位：`ms`）。 */
export const CHOREO_BOARD_FULL_EXPAND_WAIT_REDUCED_MS = 120;
/** 向后兼容保留：看板与初始化折叠同步展开后不再额外叠延迟（`0s`）。 */
export const CHOREO_DELAY_BOARD_AUTO_REVEAL_SEC = 0;
/** 向后兼容保留：`'reduced'` 档看板同步展开附加延迟（`0ms`）。 */
export const CHOREO_DELAY_BOARD_AUTO_REVEAL_REDUCED_MS = 0;
/** 欢迎舞台快捷起步胶囊子项间错拍步长（秒）。 */
export const CHOREO_STAGGER_WELCOME_PILL_SEC = 0.024;
/** 通用列表子项入场错拍步长（秒）。 */
export const CHOREO_STAGGER_ITEM_SEC = 0.036;
/** 实况看板光学分卡入场错拍步长（秒）。 */
export const CHOREO_STAGGER_BOARD_CARD_SEC = 0.045;
/** 任意组内错拍动画累计最大总跨度上限（秒，防止长列表拖尾过长）。 */
export const CHOREO_STAGGER_MAX_SPAN_SEC = 0.22;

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

/** `'reduced'` 减弱动效档统一的 `<= 120ms` 纯淡入淡出过渡参数。 */
export const TRANSITION_REDUCED_FADE: Transition = {
  duration: REDUCED_FADE_MAX_MS / 1000,
  ease: 'easeOut',
};

/** `'off'` 档或拖拽期间使用的零耗时瞬时切换参数。 */
export const TRANSITION_INSTANT: Transition = {
  duration: 0,
};

/**
 * {@link resolveVelvetTransition} 的可选解析参数。
 */
export interface VelvetTransitionOptions {
  /** 是否处于直接拖拽调宽/调高期间；为 `true` 时强制返回 `0ms` 瞬时过渡。 */
  readonly dragging?: boolean;
  /** 可选编排延迟（单位：秒），仅在 `'full'` 档位生效，`'reduced'` / `'off'` 自动归零。 */
  readonly delaySec?: number;
  /** 当前窗口是否可见，默认 `true`。 */
  readonly isWindowVisible?: boolean;
}

/**
 * 根据动效档位、拖拽态与窗口可见性解析最终 `motion/react` `Transition` 对象（`spec/0020` 条款 8）。
 *
 * @param mode - Store 中解析后的动效档位（`'full' | 'reduced' | 'off'`）
 * @param spring - `'full'` 档使用的唯一丝绒弹簧常量
 * @param options - 拖拽态、延迟秒数与窗口可见性选项
 * @returns 可直接传入 `m.*` 的 `Transition` 配置
 */
export function resolveVelvetTransition(
  mode: ResolvedMotionMode,
  spring: Transition,
  options?: VelvetTransitionOptions,
): Transition {
  if (options?.dragging) {
    return TRANSITION_INSTANT;
  }
  const effectiveMode = resolveEffectiveMotionMode(mode, options?.isWindowVisible ?? true);
  if (effectiveMode === 'off') {
    return TRANSITION_INSTANT;
  }
  if (effectiveMode === 'reduced') {
    return TRANSITION_REDUCED_FADE;
  }
  const delay =
    options?.delaySec && Number.isFinite(options.delaySec) && options.delaySec > 0
      ? options.delaySec
      : undefined;
  return delay !== undefined ? { ...spring, delay } : spring;
}

/**
 * 解析流式输出平滑追底所使用的位移窗（`spec/0020` 条款 3、条款 8）。
 *
 * @remarks
 * 仅在有效动效模式为 `'full'`（且窗口可见）时返回 {@link STREAM_SCROLL_WINDOW}；
 * `'reduced'`（禁位移类动画）与 `'off'`（含窗口离屏节能）统一返回 `null`，
 * 指示调用方直接走零延迟同步贴底。
 *
 * @param mode - Store 中解析后的动效档位
 * @param isWindowVisible - 当前宿主窗口是否可见，默认 `true`
 * @returns `'full'` 档返回 {@link STREAM_SCROLL_WINDOW}，其余降级档返回 `null`
 */
export function resolveStreamScrollTransition(
  mode: ResolvedMotionMode,
  isWindowVisible = true,
): typeof STREAM_SCROLL_WINDOW | null {
  if (resolveEffectiveMotionMode(mode, isWindowVisible) !== 'full') {
    return null;
  }
  return STREAM_SCROLL_WINDOW;
}

/**
 * 计算受 `spec/0020` 条款 6 上限保护的错拍延迟秒数，避免长列表尾部过度延迟。
 *
 * @param index - 条目在当前组中的 0-based 序号
 * @param stepSec - 单项错拍间隔（秒），默认 {@link CHOREO_STAGGER_ITEM_SEC}
 * @param maxSpanSec - 整组错拍延迟总跨度上限（秒），默认 {@link CHOREO_STAGGER_MAX_SPAN_SEC}
 * @returns 钳制后的非负延迟秒数
 */
export function computeStaggerDelaySec(
  index: number,
  stepSec = CHOREO_STAGGER_ITEM_SEC,
  maxSpanSec = CHOREO_STAGGER_MAX_SPAN_SEC,
): number {
  if (!Number.isFinite(index) || index <= 0 || !Number.isFinite(stepSec) || stepSec <= 0) {
    return 0;
  }
  const ceiling = Number.isFinite(maxSpanSec) && maxSpanSec > 0 ? maxSpanSec : CHOREO_STAGGER_MAX_SPAN_SEC;
  return Math.min(index * stepSec, ceiling);
}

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

/** 全局 Toast 视口停泊轴向（`'bottom'` 向上入场；`'top'` 移动窄屏向下入场）。 */
export type ToastMotionPlacementMode = 'bottom' | 'top';

/**
 * 构造全局 Toast 通知条入/离场动效 Preset（`design/0099` · `spec/0020`）。
 *
 * @remarks
 * - `'full'`：入场复用 {@link SPRING_VELVET_CARD} 临界阻尼弹簧，退场走轻过阻尼收口位移；
 *   桌面 `L-Above`（`'bottom'`）自下轻浮入场（`y: +14 → 0`），移动窄屏顶沿（`'top'`）自动翻转为自上轻落（`y: -14 → 0`）；
 * - `'reduced'`：统一收敛为 `<= 120ms` 纯淡入淡出；
 * - `'off'`（含窗口离屏）：零时长瞬态切态，终态严格保持 `filter: 'none'`。
 *
 * @param mode - 当前解析后的动效模式
 * @param isWindowVisible - 当前宿主窗口是否可见，默认 `true`
 * @param placementMode - Toast 停泊轴向（`'bottom'` 桌面左下 / `'top'` 移动顶沿），默认 `'bottom'`
 * @returns Toast 动效 Preset
 */
export function createToastMotionPreset(
  mode: ResolvedMotionMode,
  isWindowVisible = true,
  placementMode: ToastMotionPlacementMode = 'bottom',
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

  const enterY = placementMode === 'top' ? -14 : 14;
  const exitY = placementMode === 'top' ? -10 : 8;

  return {
    initial: { opacity: 0, y: enterY, scale: 0.96 },
    animate: { opacity: 1, y: 0, scale: 1, filter: 'none' },
    exit: { opacity: 0, y: exitY, scale: 0.96 },
    transition: SPRING_VELVET_CARD,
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
// 时间轴高斯模糊入场、吸入折叠退场与富块揭示 Preset（spec/0020 条款 6）
// ==============================

/** 时间轴实时新节点自下而上高斯模糊入场半径（px，严守 <= 3.5px）。 */
export const TIMELINE_ENTER_BLUR_PX = 3;

/** 时间轴实时新节点自下而上入场位移（px）。 */
export const TIMELINE_ENTER_Y_PX = 12;

/** 时间轴实时新节点入场时长（ms，严守 <= 300ms）。 */
export const TIMELINE_ENTER_DURATION_MS = 220;

/** 时间轴部分折叠向上吸入退场模糊半径（px，严守 <= 3.5px）。 */
export const TIMELINE_SUCTION_BLUR_PX = 2.8;

/** 时间轴部分折叠向上吸入退场位移（px，负值代表向上收束进折叠栏）。 */
export const TIMELINE_SUCTION_Y_PX = -16;

/** 时间轴部分折叠吸入退场模糊与透明度收束时长（ms，严守 <= 300ms）。 */
export const TIMELINE_SUCTION_FADE_MS = 190;

/** Markdown 结构化富块（表格 / 代码块 / 提示块 / 图片）快速自下而上入场模糊半径（px）。 */
export const MARKDOWN_BLOCK_REVEAL_BLUR_PX = 2;

/** Markdown 结构化富块快速自下而上入场位移（px）。 */
export const MARKDOWN_BLOCK_REVEAL_Y_PX = 12;

/** Markdown 结构化富块快速自下而上入场时长（ms）。 */
export const MARKDOWN_BLOCK_REVEAL_DURATION_MS = 190;

/**
 * {@link createTimelineNodeMotionPreset} 的可选配置。
 */
export interface TimelineNodeMotionOptions {
  /** 是否触发新节点自下而上入场动画；历史快照、虚拟滚动回挂与展开历史时须为 `false`。 */
  readonly animateEnter?: boolean;
  /** 是否启用部分折叠「向上吸入」退场动画（`timelineDisplayMode === 'recent' | 'collapsed'`）。 */
  readonly suctionExit?: boolean;
  /** 新节点错拍入场延迟（ms），默认 `0`。 */
  readonly delayMs?: number;
  /** 当前宿主窗口是否可见，默认 `true`。 */
  readonly isWindowVisible?: boolean;
}

/**
 * 时间轴单行节点入场 + 吸入折叠退场 Preset。
 */
export interface TimelineNodeMotionPreset {
  /** 入场初始关键帧；历史静默挂载或 `'off'` 档为 `false`。 */
  readonly initial: TargetAndTransition | false;
  /** 稳态关键帧（始终显式声明 `filter: 'none'`）。 */
  readonly animate: TargetAndTransition;
  /** 退场关键帧（启用吸入折叠时向上收束并归零高度）。 */
  readonly exit?: TargetAndTransition;
  /** 入场与稳态过渡参数。 */
  readonly transition: Transition;
  /** 吸入退场时需附着的几何原点样式。 */
  readonly style?: React.CSSProperties;
  /** 当前是否允许执行动效。 */
  readonly enabled: boolean;
  /** 解析后的有效动效档位。 */
  readonly effectiveMode: ResolvedMotionMode;
}

/**
 * 语义轨道 4 步因果入链与零弹跳丝绒折叠的权威时序常量（`design/0052` · `spec/0020`）。
 *
 * @remarks
 * - 孤立前驱块首次迎来后继节点时，严格按 `slideMs → dotMs → lineMs → revealMs` 顺序执行；
 * - 链内连续追加跳过前两步，直接执行 `chainAppendLineMs` 与 `chainAppendRevealMs`；
 * - 组内子步骤展开仅对前 `subStepStaggerCap` 项施加 `subStepStaggerMs` 微错拍。
 */
export const CAUSAL_RAIL_TIMING = {
  /** Step 1：孤立前驱块平滑右滑让出 `x = 12px` 主轴的起始偏移（ms）。 */
  slideStartMs: 0,
  /** Step 2：前驱块弹出语义圆点延迟（ms）。 */
  dotDelayMs: 180,
  /** Step 3：前驱块向下绘出 `2px` 语义竖线延迟（ms）。 */
  lineDelayMs: 300,
  /** Step 3 竖线绘制时长（ms）。 */
  lineDurationMs: 210,
  /** Step 4：连线抵达后后继节点弹出圆点并柔焦浮现的延迟（ms）。 */
  revealDelayMs: 460,
  /** Step 4 后继节点柔焦浮现时长（ms）。 */
  revealDurationMs: 240,
  /** 链内连续追加时的下出线绘制时长（ms）。 */
  chainAppendLineMs: 195,
  /** 链内连续追加时的后继显形时长（ms）。 */
  chainAppendRevealMs: 220,
  /** 过程组展开时子步骤单片错拍间隔（ms）。 */
  subStepStaggerMs: 32,
  /** 过程组展开时参与错拍的最大前导子步数量。 */
  subStepStaggerCap: 6,
  /** `22px` 大圆动态 SVG 尾徽章阶段切换交叉变形时长（ms）。 */
  tailOrbMorphMs: 240,
} as const;

/**
 * 零弹跳 CSS Grid `0fr ↔ 1fr` 丝绒折叠器（{@link VelvetCollapse}）的物理时序与降级配置。
 */
export interface VelvetCollapsePreset {
  /** 展开耗时（ms），对应 `grid-template-rows: 0fr → 1fr`。 */
  readonly openDurationMs: number;
  /** 收起耗时（ms），对应 `grid-template-rows: 1fr → 0fr`。 */
  readonly closeDurationMs: number;
  /** 展开单调临界阻尼缓动曲线（零过冲）。 */
  readonly openEase: string;
  /** 收起单调缓动曲线（零过冲）。 */
  readonly closeEase: string;
  /** 当前是否启用过渡动画。 */
  readonly enabled: boolean;
  /** 解析后的有效动效档位。 */
  readonly effectiveMode: ResolvedMotionMode;
}

/**
 * 构造零弹跳一次成型丝绒折叠器（CSS Grid `0fr ↔ 1fr` + `display: flow-root`）的权威 Preset（`design/0052` · `spec/0020`）。
 *
 * @param mode - 当前全局解析后的动效档位
 * @param isWindowVisible - 当前宿主窗口是否可见，默认 `true`
 * @returns 零过冲单调折叠时序配置
 */
export function createVelvetCollapsePreset(
  mode: ResolvedMotionMode,
  isWindowVisible = true,
): VelvetCollapsePreset {
  const effectiveMode = resolveEffectiveMotionMode(mode, isWindowVisible);
  if (effectiveMode === 'off') {
    return {
      openDurationMs: 0,
      closeDurationMs: 0,
      openEase: 'linear',
      closeEase: 'linear',
      enabled: false,
      effectiveMode,
    };
  }
  if (effectiveMode === 'reduced') {
    return {
      openDurationMs: 110,
      closeDurationMs: 110,
      openEase: 'ease-out',
      closeEase: 'ease-out',
      enabled: true,
      effectiveMode,
    };
  }
  return {
    openDurationMs: 340,
    closeDurationMs: 250,
    openEase: 'cubic-bezier(0.22, 1, 0.36, 1)',
    closeEase: 'cubic-bezier(0.25, 0.85, 0.35, 1)',
    enabled: true,
    effectiveMode,
  };
}

/**
 * 构造对话时间轴单节点的「自下而上高斯模糊淡入 + 真实高度丝绒退场」统一 Preset（`design/0052` · `spec/0020`）。
 *
 * @remarks
 * 已依据 `design/0052`（ADR）彻底移除旧版 `scaleY: 0.62` / `scaleX: 0.94` 压扁变形参数，
 * 退场仅驱动真实物理高度与轻位移柔焦淡出，杜绝字形扁塌与左轨错位。
 */
export function createTimelineNodeMotionPreset(
  mode: ResolvedMotionMode,
  options?: TimelineNodeMotionOptions,
): TimelineNodeMotionPreset {
  const animateEnter = options?.animateEnter ?? false;
  const suctionExit = options?.suctionExit ?? false;
  const isWindowVisible = options?.isWindowVisible ?? true;
  const effectiveMode = resolveEffectiveMotionMode(mode, isWindowVisible);

  if (effectiveMode === 'off') {
    return {
      initial: false,
      animate: { opacity: 1, y: 0, filter: 'none' },
      transition: TRANSITION_INSTANT,
      enabled: false,
      effectiveMode,
    };
  }

  if (effectiveMode === 'reduced') {
    return {
      initial: animateEnter ? { opacity: 0 } : false,
      animate: { opacity: 1, filter: 'none' },
      exit: suctionExit
        ? {
            opacity: 0,
            height: 0,
            overflow: 'hidden',
            transition: TRANSITION_REDUCED_FADE,
          }
        : undefined,
      transition: TRANSITION_REDUCED_FADE,
      enabled: true,
      effectiveMode,
    };
  }

  const enterBlur = clampTransientBlurPx(TIMELINE_ENTER_BLUR_PX);
  const enterDurationSec = clampTransientDurationMs(TIMELINE_ENTER_DURATION_MS) / 1000;
  const suctionBlur = clampTransientBlurPx(TIMELINE_SUCTION_BLUR_PX);
  const suctionFadeSec = clampTransientDurationMs(TIMELINE_SUCTION_FADE_MS) / 1000;
  const delaySec = clampDelaySec(options?.delayMs);

  return {
    initial: animateEnter
      ? {
          opacity: 0,
          y: TIMELINE_ENTER_Y_PX,
          filter: `blur(${enterBlur}px)`,
        }
      : false,
    animate: {
      opacity: 1,
      y: 0,
      filter: 'none',
    },
    exit: suctionExit
      ? {
          opacity: 0,
          y: TIMELINE_SUCTION_Y_PX,
          height: 0,
          marginTop: 0,
          marginBottom: 0,
          overflow: 'hidden',
          filter: `blur(${suctionBlur}px)`,
          transition: {
            y: SPRING_VELVET_DISMISS,
            height: SPRING_VELVET_DISMISS,
            opacity: { duration: suctionFadeSec, ease: EASE_OUT_EXPO },
            filter: { duration: suctionFadeSec, ease: EASE_OUT_EXPO },
          },
        }
      : undefined,
    transition: {
      duration: enterDurationSec,
      delay: delaySec,
      ease: EASE_OUT_EXPO,
    },
    style: suctionExit ? { transformOrigin: 'top center' } : undefined,
    enabled: true,
    effectiveMode,
  };
}

/**
 * 构造可折叠过程组 / 过程段容器的真实物理高度丝绒折叠 Preset（`design/0052` · `spec/0020`）。
 *
 * @remarks
 * 已废除旧版 `scaleY: 0.9 / 0.78` 与 `scaleX: 0.97` 压扁缩放参数；
 * 新组件应优先使用基于 CSS Grid `0fr ↔ 1fr` 的 `VelvetCollapse` 与 {@link createVelvetCollapsePreset}。
 */
export function createTimelineSuctionCollapsePreset(
  mode: ResolvedMotionMode,
  isWindowVisible = true,
): MotionPresencePreset & { readonly style?: React.CSSProperties } {
  const effectiveMode = resolveEffectiveMotionMode(mode, isWindowVisible);

  if (effectiveMode === 'off') {
    return {
      initial: false,
      animate: { opacity: 1, height: 'auto', y: 0, filter: 'none' },
      exit: { opacity: 1, height: 'auto', y: 0, filter: 'none' },
      transition: TRANSITION_INSTANT,
      enabled: false,
      effectiveMode,
    };
  }

  if (effectiveMode === 'reduced') {
    return {
      initial: { opacity: 0, height: 0, overflow: 'hidden' },
      animate: { opacity: 1, height: 'auto', filter: 'none', transitionEnd: { overflow: 'visible' } },
      exit: { opacity: 0, height: 0, overflow: 'hidden', transition: TRANSITION_REDUCED_FADE },
      transition: TRANSITION_REDUCED_FADE,
      enabled: true,
      effectiveMode,
    };
  }

  const blurPx = clampTransientBlurPx(2.4);
  const fadeSec = clampTransientDurationMs(TIMELINE_SUCTION_FADE_MS) / 1000;

  return {
    initial: {
      opacity: 0,
      height: 0,
      y: -6,
      overflow: 'hidden',
      filter: `blur(${blurPx}px)`,
    },
    animate: {
      opacity: 1,
      height: 'auto',
      y: 0,
      filter: 'none',
      transitionEnd: { overflow: 'visible' },
    },
    exit: {
      opacity: 0,
      height: 0,
      y: -8,
      overflow: 'hidden',
      filter: `blur(${blurPx}px)`,
      transition: {
        height: SPRING_VELVET_DISMISS,
        y: SPRING_VELVET_DISMISS,
        opacity: { duration: fadeSec, ease: EASE_OUT_EXPO },
        filter: { duration: fadeSec, ease: EASE_OUT_EXPO },
      },
    },
    transition: {
      height: SPRING_VELVET_CARD,
      y: SPRING_VELVET_CARD,
      opacity: { duration: fadeSec, ease: EASE_OUT_EXPO },
      filter: { duration: fadeSec, ease: EASE_OUT_EXPO },
    },
    style: { transformOrigin: 'top center' },
    enabled: true,
    effectiveMode,
  };
}

/**
 * 构造 Markdown 结构化富块组件（表格、围栏代码块/Diff/Mermaid、语义提示块、图片）
 * 流式挂载时的独立快速自下而上渐入 Preset（`spec/0020` 条款 6）。
 *
 * @remarks
 * - 仅在流式挂载（`shouldAnimate === true`）时启用；历史静态消息传入 `shouldAnimate = false` 零开销直出；
 * - 终态显式声明 `filter: 'none'`，调用方配合 {@link clearInlineMotionFilter} 即时释放合成层。
 */
export function createMarkdownBlockRevealPreset(
  mode: ResolvedMotionMode,
  shouldAnimate: boolean,
  isWindowVisible = true,
): TransientBlurPreset {
  if (!shouldAnimate) {
    return {
      initial: false,
      animate: { opacity: 1, y: 0, filter: 'none' },
      transition: TRANSITION_INSTANT,
      enabled: false,
      effectiveMode: resolveEffectiveMotionMode(mode, isWindowVisible),
    };
  }

  return createTransientBlurPreset(mode, {
    radiusPx: MARKDOWN_BLOCK_REVEAL_BLUR_PX,
    yPx: MARKDOWN_BLOCK_REVEAL_Y_PX,
    durationMs: MARKDOWN_BLOCK_REVEAL_DURATION_MS,
    isWindowVisible,
  });
}

// ==============================
// 会话与面板切换三段式过渡 Preset（BUG 0166 · spec/0008 · spec/0020）
// ==============================

/** 切换对话/面板时旧视图快速退场时长（`full` 档，单位：`ms`）。 */
export const VIEW_SWITCH_EXIT_DURATION_MS = 110;

/** `'reduced'` 减弱动效档下旧视图纯淡出退场时长（单位：`ms`，`<= 120ms`）。 */
export const VIEW_SWITCH_EXIT_REDUCED_MS = 80;

/** 切换对话/面板时新视图丝绒入场时长（`full` 档，单位：`ms`）。 */
export const VIEW_SWITCH_ENTER_DURATION_MS = 180;

/** `'reduced'` 减弱动效档下新视图纯淡入时长（单位：`ms`，`<= 120ms`）。 */
export const VIEW_SWITCH_ENTER_REDUCED_MS = 110;

/** 切换等待期保持静默空白、满阈值后才柔和显现无转圈骨架屏的延迟阈值（单位：`ms`）。 */
export const VIEW_SWITCH_SKELETON_DELAY_MS = 1000;

/** 延迟骨架屏柔顺淡入时长（`full` 档，单位：`ms`）。 */
export const VIEW_SWITCH_SKELETON_FADE_MS = 180;

/**
 * {@link createViewSwitchMotionPreset} 返回的统一视图切换动效配置。
 */
export interface ViewSwitchMotionPreset {
  /** 旧视图退场动画关键帧与过渡（纯合成层 `opacity` + 轻微上移）。 */
  readonly exit: {
    readonly animate: TargetAndTransition;
    readonly transition: Transition;
  };
  /** 新视图入场动画关键帧与过渡（强减速 `EASE_OUT_EXPO`，零入场 `ease-in`）。 */
  readonly enter: {
    readonly initial: TargetAndTransition | false;
    readonly animate: TargetAndTransition;
    readonly transition: Transition;
  };
  /** 满 `1s` 等待阈值后显现的结构化骨架屏进/退场 Preset。 */
  readonly skeleton: MotionPresencePreset;
  /** 当前档位对应的退场等待时长（ms，`off` 档为 `0`）。 */
  readonly exitDurationMs: number;
  /** 当前档位对应的入场收敛时长（ms，`off` 档为 `0`）。 */
  readonly enterDurationMs: number;
  /** 当前是否启用切换过渡动效。 */
  readonly enabled: boolean;
  /** 结合窗口可见性解析后的有效动效档位。 */
  readonly effectiveMode: ResolvedMotionMode;
}

/**
 * 构造对话时间线与右侧面板切换共享的「退场 → 延迟骨架屏 → 入场」统一动效 Preset（`BUG 0166`）。
 *
 * @remarks
 * 严格遵循 `spec/0008` 与 `spec/0020` 三档降级红线：
 * - `'full'`：纯合成层 `opacity` + 轻微纵向位移（退场 `-6px / 110ms`，入场 `+8px → 0 / 180ms`）；
 * - `'reduced'`：移除全部位移，收敛为 `<= 120ms` 纯透明度淡入淡出（骨架屏亦无位移、无脉冲）；
 * - `'off'`（或窗口不可见）：全部退化为 `0ms` 瞬态切态（业务层仍保留 `1000ms` 延迟静态骨架防闪屏）。
 *
 * @param mode - Store 中解析后的动效档位
 * @param isWindowVisible - 当前宿主窗口是否可见，默认 `true`
 * @returns 视图切换三段式动效 Preset
 */
export function createViewSwitchMotionPreset(
  mode: ResolvedMotionMode,
  isWindowVisible = true,
): ViewSwitchMotionPreset {
  const effectiveMode = resolveEffectiveMotionMode(mode, isWindowVisible);

  if (effectiveMode === 'off') {
    return {
      exit: {
        animate: { opacity: 1, y: 0 },
        transition: TRANSITION_INSTANT,
      },
      enter: {
        initial: false,
        animate: { opacity: 1, y: 0 },
        transition: TRANSITION_INSTANT,
      },
      skeleton: {
        initial: false,
        animate: { opacity: 1, y: 0, filter: 'none' },
        exit: { opacity: 1, y: 0, filter: 'none' },
        transition: TRANSITION_INSTANT,
        enabled: false,
        effectiveMode,
      },
      exitDurationMs: 0,
      enterDurationMs: 0,
      enabled: false,
      effectiveMode,
    };
  }

  if (effectiveMode === 'reduced') {
    const exitSec = VIEW_SWITCH_EXIT_REDUCED_MS / 1000;
    const enterSec = VIEW_SWITCH_ENTER_REDUCED_MS / 1000;
    const skelSec = Math.min(REDUCED_FADE_MAX_MS, 100) / 1000;
    return {
      exit: {
        animate: { opacity: 0 },
        transition: { duration: exitSec, ease: 'easeOut' },
      },
      enter: {
        initial: { opacity: 0 },
        animate: { opacity: 1 },
        transition: { duration: enterSec, ease: 'easeOut' },
      },
      skeleton: {
        initial: { opacity: 0 },
        animate: { opacity: 1, filter: 'none' },
        exit: { opacity: 0 },
        transition: { duration: skelSec, ease: 'easeOut' },
        enabled: true,
        effectiveMode,
      },
      exitDurationMs: VIEW_SWITCH_EXIT_REDUCED_MS,
      enterDurationMs: VIEW_SWITCH_ENTER_REDUCED_MS,
      enabled: true,
      effectiveMode,
    };
  }

  return {
    exit: {
      animate: { opacity: 0, y: -6 },
      transition: { duration: VIEW_SWITCH_EXIT_DURATION_MS / 1000, ease: EASE_MICRO },
    },
    enter: {
      initial: { opacity: 0, y: 8 },
      animate: { opacity: 1, y: 0 },
      transition: { duration: VIEW_SWITCH_ENTER_DURATION_MS / 1000, ease: EASE_OUT_EXPO },
    },
    skeleton: {
      initial: { opacity: 0, y: 4 },
      animate: { opacity: 1, y: 0, filter: 'none' },
      exit: { opacity: 0, transition: { duration: 0.12, ease: EASE_MICRO } },
      transition: { duration: VIEW_SWITCH_SKELETON_FADE_MS / 1000, ease: EASE_OUT_EXPO },
      enabled: true,
      effectiveMode,
    },
    exitDurationMs: VIEW_SWITCH_EXIT_DURATION_MS,
    enterDurationMs: VIEW_SWITCH_ENTER_DURATION_MS,
    enabled: true,
    effectiveMode,
  };
}

/**
 * 构造右侧协作面板（RSide）专属的「原地瞬态高斯模糊」视图切换动效 Preset（零位移）。
 *
 * @remarks
 * 严格遵循 `spec/0008` 与 `spec/0020` 瞬态模糊预算与三档降级红线：
 * - `'full'`：全程原地 `opacity` + `filter: blur(<= 3.5px)` 柔焦切换（退场 `blur(3px) / 110ms`，入场 `blur(3.5px) → blur(0px) / 180ms`），零 `x` / `y` 位移；调用方需在动画落稳后回收内联 `filter`；
 * - `'reduced'`：移除全部高斯模糊与位移，收敛为 `<= 120ms` 纯透明度淡入淡出；
 * - `'off'`（或窗口不可见）：退化为 `0ms` 瞬态切态，仍保留 `1000ms` 延迟静态骨架防闪屏。
 *
 * @param mode - Store 中解析后的动效档位
 * @param isWindowVisible - 当前宿主窗口是否可见，默认 `true`
 * @returns 右侧面板原地高斯模糊视图切换 Preset
 */
export function createBlurViewSwitchMotionPreset(
  mode: ResolvedMotionMode,
  isWindowVisible = true,
): ViewSwitchMotionPreset {
  const effectiveMode = resolveEffectiveMotionMode(mode, isWindowVisible);

  if (effectiveMode === 'off') {
    return {
      exit: {
        animate: { opacity: 1, filter: 'none' },
        transition: TRANSITION_INSTANT,
      },
      enter: {
        initial: false,
        animate: { opacity: 1, filter: 'none' },
        transition: TRANSITION_INSTANT,
      },
      skeleton: {
        initial: false,
        animate: { opacity: 1, filter: 'none' },
        exit: { opacity: 1, filter: 'none' },
        transition: TRANSITION_INSTANT,
        enabled: false,
        effectiveMode,
      },
      exitDurationMs: 0,
      enterDurationMs: 0,
      enabled: false,
      effectiveMode,
    };
  }

  if (effectiveMode === 'reduced') {
    const exitSec = VIEW_SWITCH_EXIT_REDUCED_MS / 1000;
    const enterSec = VIEW_SWITCH_ENTER_REDUCED_MS / 1000;
    const skelSec = Math.min(REDUCED_FADE_MAX_MS, 100) / 1000;
    return {
      exit: {
        animate: { opacity: 0 },
        transition: { duration: exitSec, ease: 'easeOut' },
      },
      enter: {
        initial: { opacity: 0 },
        animate: { opacity: 1 },
        transition: { duration: enterSec, ease: 'easeOut' },
      },
      skeleton: {
        initial: { opacity: 0 },
        animate: { opacity: 1, filter: 'none' },
        exit: { opacity: 0 },
        transition: { duration: skelSec, ease: 'easeOut' },
        enabled: true,
        effectiveMode,
      },
      exitDurationMs: VIEW_SWITCH_EXIT_REDUCED_MS,
      enterDurationMs: VIEW_SWITCH_ENTER_REDUCED_MS,
      enabled: true,
      effectiveMode,
    };
  }

  const exitBlurPx = clampTransientBlurPx(3.0);
  const enterBlurPx = clampTransientBlurPx(3.5);
  const skeletonBlurPx = clampTransientBlurPx(2.4);

  return {
    exit: {
      animate: { opacity: 0, filter: `blur(${exitBlurPx}px)` },
      transition: { duration: VIEW_SWITCH_EXIT_DURATION_MS / 1000, ease: EASE_MICRO },
    },
    enter: {
      initial: { opacity: 0, filter: `blur(${enterBlurPx}px)` },
      animate: { opacity: 1, filter: 'blur(0px)' },
      transition: { duration: VIEW_SWITCH_ENTER_DURATION_MS / 1000, ease: EASE_OUT_EXPO },
    },
    skeleton: {
      initial: { opacity: 0, filter: `blur(${skeletonBlurPx}px)` },
      animate: { opacity: 1, filter: 'none' },
      exit: { opacity: 0, filter: 'blur(2px)', transition: { duration: 0.12, ease: EASE_MICRO } },
      transition: { duration: VIEW_SWITCH_SKELETON_FADE_MS / 1000, ease: EASE_OUT_EXPO },
      enabled: true,
      effectiveMode,
    },
    exitDurationMs: VIEW_SWITCH_EXIT_DURATION_MS,
    enterDurationMs: VIEW_SWITCH_ENTER_DURATION_MS,
    enabled: true,
    effectiveMode,
  };
}

// ==============================
// 实况看板模块级差量演进编排常量与纯计算函数（design/0011 · spec/0020 · plan/0107）
// ==============================

/** 会话切换 `deferred` 门禁期超过该阈值（ms）才对卡片内部内容施加轻柔待同步态（快切零闪烁）。 */
export const CHOREO_BOARD_DEFERRED_SOFT_SYNC_MS = 180;

/** 实况看板同模块原地交叉高斯模糊半径（px，严格受 `MAX_TRANSIENT_BLUR_PX` = `3.5px` 钳制）。 */
export const CHOREO_BOARD_DIFF_BLUR_PX = 3.0;

/** 实况看板同模块交叉高斯模糊旧层虚隐时长（ms，严格 `<= 300ms`）。 */
export const CHOREO_BOARD_DIFF_BLUR_OUT_MS = 155;

/** 实况看板同模块交叉高斯模糊新层聚焦显影时长（ms，严格 `<= 300ms`）。 */
export const CHOREO_BOARD_DIFF_BLUR_IN_MS = 245;

/** 实况看板差量演进 Beat 0 → Beat 1 退场卡滑出主体离场后的空间重塑接力时刻（ms）。 */
export const CHOREO_BOARD_DIFF_EXIT_SLIDE_MS = 165;

/** 实况看板多张退场卡逆序滑出单步错拍间隔（ms）。 */
export const CHOREO_BOARD_DIFF_EXIT_STAGGER_MS = 30;

/** 实况看板退场卡错拍累计总跨度上限（ms）。 */
export const CHOREO_BOARD_DIFF_EXIT_STAGGER_CAP_MS = 90;

/** 实况看板 Beat 1 → Beat 2 中间插入新卡等待占位撑开的接力时长（ms）。 */
export const CHOREO_BOARD_DIFF_MID_INSERT_WAIT_MS = 170;

/** 实况看板 Beat 1 → Beat 2 既有退场又在末尾新增时的接力时长（ms）。 */
export const CHOREO_BOARD_DIFF_SWAP_WAIT_MS = 120;

/** 实况看板 Beat 1 → Beat 2 无退场且仅末尾追加新卡时的轻呼吸接力时长（ms）。 */
export const CHOREO_BOARD_DIFF_TAIL_WAIT_MS = 65;

/** {@link computeBoardDiffSchedule} 的输入选项。 */
export interface BoardDiffScheduleInput {
  /** 当前有效动效档位（已结合窗口可见性）。 */
  readonly mode: ResolvedMotionMode;
  /** 本次差量是否存在需要退场的模块。 */
  readonly hasExiting: boolean;
  /** 本次差量是否存在需要入场的新模块。 */
  readonly hasEntering: boolean;
  /** 本次新增模块中是否存在位于其他保留模块上方的「中间插入」模块。 */
  readonly hasMidInsert: boolean;
}

/** 实况看板三拍差量演进的毫秒级时序计划。 */
export interface BoardDiffSchedule {
  /** 多张退场卡单步错拍步长（ms）。 */
  readonly exitStaggerMs: number;
  /** 退场卡错拍累计上限（ms）。 */
  readonly exitStaggerCapMs: number;
  /** Beat 1 空间重塑（退场槽收缝 ∥ 入场槽撑开）启动延迟（ms）。 */
  readonly layoutDelayMs: number;
  /** Beat 2 新增卡自右缘滑入启动延迟（ms）。 */
  readonly enterDelayMs: number;
  /** 多张新增卡自上而下错拍步长（ms）。 */
  readonly enterStaggerMs: number;
}

/**
 * 计算实况看板「模块级差量演进」的三拍接力时序（严格遵守 `spec/0020` 条款 6 与条款 8 三级降级）。
 */
export function computeBoardDiffSchedule(input: BoardDiffScheduleInput): BoardDiffSchedule {
  if (input.mode === 'off') {
    return {
      exitStaggerMs: 0,
      exitStaggerCapMs: 0,
      layoutDelayMs: 0,
      enterDelayMs: 0,
      enterStaggerMs: 0,
    };
  }
  if (input.mode === 'reduced') {
    const reducedLayoutMs = input.hasExiting ? 80 : 0;
    return {
      exitStaggerMs: 0,
      exitStaggerCapMs: 0,
      layoutDelayMs: reducedLayoutMs,
      enterDelayMs: input.hasEntering ? reducedLayoutMs : 0,
      enterStaggerMs: 0,
    };
  }
  const layoutDelayMs = input.hasExiting ? CHOREO_BOARD_DIFF_EXIT_SLIDE_MS : 0;
  const enterOffsetMs = input.hasMidInsert
    ? CHOREO_BOARD_DIFF_MID_INSERT_WAIT_MS
    : input.hasExiting
      ? CHOREO_BOARD_DIFF_SWAP_WAIT_MS
      : CHOREO_BOARD_DIFF_TAIL_WAIT_MS;
  return {
    exitStaggerMs: CHOREO_BOARD_DIFF_EXIT_STAGGER_MS,
    exitStaggerCapMs: CHOREO_BOARD_DIFF_EXIT_STAGGER_CAP_MS,
    layoutDelayMs,
    enterDelayMs: input.hasEntering ? layoutDelayMs + enterOffsetMs : 0,
    enterStaggerMs: Math.round(CHOREO_STAGGER_BOARD_CARD_SEC * 1000),
  };
}

/** 实况看板保留模块原地交叉高斯模糊 WAAPI 关键帧配置。 */
export interface BoardCrossBlurKeyframes {
  readonly outgoingKeyframes: Keyframe[];
  readonly outgoingDurationMs: number;
  readonly incomingKeyframes: Keyframe[];
  readonly incomingDurationMs: number;
  readonly easing: string;
}

/**
 * 构造实况看板保留模块内部交叉高斯模糊的 WAAPI 关键帧（`off` 档返回 `null`，`reduced` 档无模糊纯淡变）。
 */
export function createBoardCrossBlurKeyframes(
  mode: ResolvedMotionMode,
): BoardCrossBlurKeyframes | null {
  if (mode === 'off') {
    return null;
  }
  const easing = `cubic-bezier(${EASE_OUT_EXPO.join(',')})`;
  if (mode === 'reduced') {
    return {
      outgoingKeyframes: [{ opacity: 1 }, { opacity: 0 }],
      outgoingDurationMs: Math.min(95, REDUCED_FADE_MAX_MS),
      incomingKeyframes: [{ opacity: 0.16 }, { opacity: 1 }],
      incomingDurationMs: Math.min(115, REDUCED_FADE_MAX_MS),
      easing,
    };
  }
  const blurPx = clampTransientBlurPx(CHOREO_BOARD_DIFF_BLUR_PX);
  return {
    outgoingKeyframes: [
      { opacity: 1, filter: 'blur(0px)', transform: 'translate3d(0, 0, 0)' },
      { opacity: 0, filter: `blur(${blurPx}px)`, transform: 'translate3d(0, -1.5px, 0)' },
    ],
    outgoingDurationMs: clampTransientDurationMs(CHOREO_BOARD_DIFF_BLUR_OUT_MS),
    incomingKeyframes: [
      { opacity: 0.08, filter: `blur(${blurPx}px)`, transform: 'translate3d(0, 2px, 0)' },
      { opacity: 1, filter: 'blur(0px)', transform: 'translate3d(0, 0, 0)' },
    ],
    incomingDurationMs: clampTransientDurationMs(CHOREO_BOARD_DIFF_BLUR_IN_MS),
    easing,
  };
}

// ==============================
// 会话回顾区入场与向左轻拂退场 Preset（design/0067 · spec/0020）
// ==============================

/** 对话回顾区生成入场纵向浮现位移（px，自下而上轻浮）。 */
export const SESSION_RECAP_ENTER_Y_PX = 8;

/** 对话回顾区退场向左轻拂位移（px，负值向左退让，避开右侧自下而上的魔术发送轨迹）。 */
export const SESSION_RECAP_EXIT_X_PX = -18;

/** 对话回顾区退场柔焦模糊半径（px，严格受 `MAX_TRANSIENT_BLUR_PX` = `3.5px` 钳制）。 */
export const SESSION_RECAP_EXIT_BLUR_PX = 2.4;

/** 对话回顾区退场透明度与柔焦淡出时长（ms，严格 `<= 300ms`）。 */
export const SESSION_RECAP_EXIT_FADE_MS = 190;

/** 对话回顾区 `full` 档完整退场与外层高度收拢收敛窗口（ms，与 `SPRING_VELVET_DISMISS` 对齐）。 */
export const SESSION_RECAP_EXIT_SETTLE_MS = 260;

/** 对话回顾区 `reduced` 减弱动效档纯淡出收敛窗口（ms，严格 `<= 120ms`）。 */
export const SESSION_RECAP_EXIT_REDUCED_SETTLE_MS = 120;

/** {@link createSessionRecapMotionPreset} 的可选配置参数。 */
export interface SessionRecapMotionOptions {
  /** 外层时间线正在统一执行顺序入场编排时抑制自身独立入场位移，默认 `false`。 */
  readonly suppressEnter?: boolean;
  /** 当前宿主窗口是否可见，默认 `true`。 */
  readonly isWindowVisible?: boolean;
}

/**
 * 会话回顾模块（单栏虚线回顾框、标签轻反馈与下一步推荐）统一入/退场动效 Preset。
 */
export interface SessionRecapMotionPreset {
  /** 入场初始关键帧；被抑制或 `'off'` 档为 `false`。 */
  readonly enterInitial: TargetAndTransition | false;
  /** 稳态显示关键帧（显式声明 `filter: 'none'` 与终态样式回收）。 */
  readonly enterAnimate: TargetAndTransition;
  /** 入场与稳态过渡配置（复用 {@link SPRING_VELVET_CARD}）。 */
  readonly enterTransition: Transition;
  /** 退场目标关键帧（`'full'` 档向左轻拂 + 柔焦淡出；`'reduced'` 档原地纯淡出）。 */
  readonly exitAnimate: TargetAndTransition;
  /** 退场过渡配置（复用 {@link SPRING_VELVET_DISMISS} + `EASE_OUT_EXPO`）。 */
  readonly exitTransition: Transition;
  /** 外层收拢槽高度与外边距归零过渡配置（复用 {@link SPRING_VELVET_DISMISS}）。 */
  readonly exitHeightTransition: Transition;
  /** 退场收敛参考时长（ms，`'off'` 档为 `0`）。 */
  readonly exitSettleMs: number;
  /** 当前是否启用入/退场动画过渡。 */
  readonly enabled: boolean;
  /** 结合窗口可见性解析后的有效动效档位。 */
  readonly effectiveMode: ResolvedMotionMode;
}

/**
 * 构造时间轴底部会话回顾模块（虚线框 + 标签变更轻反馈 + 下一步推荐）的统一入/退场动效 Preset（`spec/0020`）。
 *
 * @remarks
 * - **生成入场**：`'full'` 档自下而上（`y: +8px → 0`）配合 {@link SPRING_VELVET_CARD} 轻浮显影；
 * - **发消息 / 清除退场**：`'full'` 档**向左轻拂（`x: 0 → -18px`）+ 瞬态柔焦（`blur(2.4px)`）+ 淡出**，
 *   配合外层 {@link SPRING_VELVET_DISMISS} 真实高度收拢，主动让出右侧空间给从底部发送按钮弧线升起的
 *   `MagicSendGenie` 魔术发送与右对齐新消息气泡，避免纵向反冲撞轨；
 * - **三档无障碍与离屏节能**：`'reduced'` 档收敛为 `<= 120ms` 原地纯透明度淡入淡出，`'off'` 或窗口不可见时
 *   全部 `0ms` 瞬态切态，终态严格保持 `filter: 'none'`。
 *
 * @param mode - 当前全局解析后的动效档位
 * @param options - 入场抑制与窗口可见性选项
 * @returns 会话回顾模块入/退场动效 Preset
 */
export function createSessionRecapMotionPreset(
  mode: ResolvedMotionMode,
  options?: SessionRecapMotionOptions,
): SessionRecapMotionPreset {
  const suppressEnter = options?.suppressEnter ?? false;
  const effectiveMode = resolveEffectiveMotionMode(mode, options?.isWindowVisible ?? true);

  if (effectiveMode === 'off') {
    return {
      enterInitial: false,
      enterAnimate: { opacity: 1, x: 0, y: 0, filter: 'none' },
      enterTransition: TRANSITION_INSTANT,
      exitAnimate: { opacity: 0, x: 0, y: 0, filter: 'none' },
      exitTransition: TRANSITION_INSTANT,
      exitHeightTransition: TRANSITION_INSTANT,
      exitSettleMs: 0,
      enabled: false,
      effectiveMode,
    };
  }

  if (effectiveMode === 'reduced') {
    return {
      enterInitial: suppressEnter ? false : { opacity: 0 },
      enterAnimate: {
        opacity: 1,
        filter: 'none',
        transitionEnd: {
          filter: 'none',
          willChange: 'auto',
        },
      },
      enterTransition: suppressEnter ? TRANSITION_INSTANT : TRANSITION_REDUCED_FADE,
      exitAnimate: { opacity: 0 },
      exitTransition: TRANSITION_REDUCED_FADE,
      exitHeightTransition: TRANSITION_INSTANT,
      exitSettleMs: SESSION_RECAP_EXIT_REDUCED_SETTLE_MS,
      enabled: true,
      effectiveMode,
    };
  }

  const exitBlurPx = clampTransientBlurPx(SESSION_RECAP_EXIT_BLUR_PX);
  const exitFadeSec = clampTransientDurationMs(SESSION_RECAP_EXIT_FADE_MS) / 1000;

  return {
    enterInitial: suppressEnter ? false : { opacity: 0, y: SESSION_RECAP_ENTER_Y_PX },
    enterAnimate: {
      opacity: 1,
      x: 0,
      y: 0,
      filter: 'none',
      transitionEnd: {
        filter: 'none',
        willChange: 'auto',
      },
    },
    enterTransition: suppressEnter ? TRANSITION_INSTANT : SPRING_VELVET_CARD,
    exitAnimate: {
      opacity: 0,
      x: SESSION_RECAP_EXIT_X_PX,
      y: 0,
      filter: `blur(${exitBlurPx}px)`,
    },
    exitTransition: {
      x: SPRING_VELVET_DISMISS,
      opacity: { duration: exitFadeSec, ease: EASE_OUT_EXPO },
      filter: { duration: exitFadeSec, ease: EASE_OUT_EXPO },
    },
    exitHeightTransition: SPRING_VELVET_DISMISS,
    exitSettleMs: SESSION_RECAP_EXIT_SETTLE_MS,
    enabled: true,
    effectiveMode,
  };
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

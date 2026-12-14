/**
 * `[Renderer]` 物理随风摇曳 Label 拖拽纯数学物理引擎（零 DOM / React 依赖，可独立单测）。
 *
 * @remarks
 * 基于悬挂签牌（Hanging Tag）与空气阻力摆动模型，将拖拽指针的实时速度、抓握偏心力臂与
 * 极克制的双频自然微风合成为平滑连续的目标倾斜角（`rotateDeg`）、风压剪切角（`skewXDeg`）
 * 及抬升缩放（`scale`），交由 `motion/react` 唯一弹簧真源（`SPRING_LABEL_DRAG_SWAY`）积分渲染。
 * 在 `'reduced'` 与 `'off'` 动效档位下自动将摇曳幅度收敛为零，严格遵守 `spec/0020` 条款 8。
 *
 * @packageDocumentation
 */

import type { ResolvedMotionMode } from '@/stores/ui.store';
import type { DragPoint, DragRect } from './types';

// ==============================
// 导出物理常量与输入输出契约
// ==============================

/** 从按下指针到激活物理标签拖拽的最小位移阈值（px），兼顾精准点击与丝滑起拖。 */
export const LABEL_DRAG_THRESHOLD_PX = 5;

/** 随风摇曳最大允许倾角绝对值（度），防止急甩时过度翻转导致辨识困难。 */
export const MAX_WIND_SWAY_ROTATE_DEG = 26;

/** 空气阻力水平剪切倾角上限（度）。 */
export const MAX_WIND_SKEW_X_DEG = 4;

/** 空中拖拽时的轻盈抬升缩放比例。 */
export const DRAG_LIFT_SCALE = 1.06;

/** 悬停于有效对话投放区上方时的微收敛预备缩放比例。 */
export const DRAG_OVER_TARGET_SCALE = 1.02;

/**
 * {@link computeWindSwayState} 的瞬时物理状态输入。
 */
export interface WindSwayInput {
  /** 当前拖拽水平速度（`px/s`，向右为正）。 */
  readonly velocityX: number;
  /** 当前拖拽垂直速度（`px/s`，向下为正）。 */
  readonly velocityY: number;
  /** 抓握点在标签宽度方向上的归一化比例（`0` 为最左、`0.5` 为居中、`1` 为最右）。 */
  readonly grabRatioX: number;
  /** 自拖拽激活起经过的连续秒数（用于生成自然微风摇曳相位）。 */
  readonly elapsedSec: number;
  /** 当前是否悬停在有效投放区（如对话输入框）上方。 */
  readonly isOverDropZone: boolean;
  /** 当前生效的动效档位（`'full' | 'reduced' | 'off'`）。 */
  readonly effectiveMode: ResolvedMotionMode;
}

/**
 * 单帧计算出的目标物理姿态（随后由 `motion/react` `useSpring` 阻尼积分平滑驱动）。
 */
export interface WindSwayOutput {
  /** 目标悬挂摇曳倾角（单位：度；正值顺时针，负值逆时针）。 */
  readonly rotateDeg: number;
  /** 目标空气阻力水平微剪切角（单位：度）。 */
  readonly skewXDeg: number;
  /** 目标缩放比例。 */
  readonly scale: number;
  /** 悬空高度强度 `[0, 1]`（用于柔和调制阴影纵深与纸签立体感）。 */
  readonly liftIntensity: number;
}

// ==============================
// 私有数学钳制辅助
// ==============================

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(min, Math.min(max, value));
}

// ==============================
// 导出纯函数物理计算接口
// ==============================

/**
 * 判断两次指针坐标之间的欧几里得距离是否达到物理拖拽激活阈值。
 */
export function hasExceededDragThreshold(
  start: DragPoint,
  current: DragPoint,
  thresholdPx = LABEL_DRAG_THRESHOLD_PX,
): boolean {
  const dx = current.x - start.x;
  const dy = current.y - start.y;
  return Math.hypot(dx, dy) >= thresholdPx;
}

/**
 * 根据抓握点相对原始标签边界盒的位置，计算用于悬挂摇曳的 `transformOrigin` 百分比与归一化横向比例。
 *
 * @remarks
 * 横向支点钳制在 `[18%, 82%]`，纵向锚定于上沿 `22%` 处，使整个标签像指尖拎起的纸签一般，
 * 顶部随指尖稳定牵引，下半身随运动风阻与自然微风柔和摆动。
 */
export function computeSwayTransformOrigin(
  grabOffset: DragPoint,
  sourceRect: Pick<DragRect, 'width' | 'height'>,
): {
  readonly grabRatioX: number;
  readonly originXPercent: number;
  readonly originYPercent: number;
  readonly transformOrigin: string;
} {
  const safeWidth = Number.isFinite(sourceRect.width) && sourceRect.width > 0 ? sourceRect.width : 1;
  const grabRatioX = clampNumber(grabOffset.x / safeWidth, 0, 1);
  const originXPercent = Math.round(clampNumber(grabRatioX * 100, 18, 82));
  const originYPercent = 22;

  return {
    grabRatioX,
    originXPercent,
    originYPercent,
    transformOrigin: `${originXPercent}% ${originYPercent}%`,
  };
}

/**
 * 计算拖拽标签的「物理惯性 + 空气阻力 + 随风摇曳」目标姿态。
 *
 * @remarks
 * - **向右拖动（`velocityX > 0`）**：受空气阻力牵拉，标签底部向左侧滞后飘扬（正顺时针倾角？
 *   注意支点在顶部：若标签向右移动，底部相对顶部向左拖曳，绕顶部支点呈**顺时针**偏转即正角 `rotate > 0`；
 *   向左移动 `velocityX < 0` 时底部相对向右拖曳，呈**逆时针**偏转即负角 `rotate < 0`！）；
 * - **纵向力矩**：当抓握点偏左或偏右时，快速上下拉动也会因重力偏心力臂激发自然的侧倾；
 * - **自然微风摇曳**：叠加两组互质频率的正弦复合微风（`3.1 rad/s` 主摆 + `5.3 rad/s` 轻谐波），
 *   即使短暂停顿在空中也呈现温润如竹叶轻摇的呼吸感；进入对话区准备松手时幅度柔和收敛，便于精准对准；
 * - **无障碍降级**：`'reduced'` 与 `'off'` 档强制零倾角、零剪切，仅保留基础平移跟手。
 */
export function computeWindSwayState(input: WindSwayInput): WindSwayOutput {
  if (input.effectiveMode !== 'full') {
    return {
      rotateDeg: 0,
      skewXDeg: 0,
      scale: 1,
      liftIntensity: input.effectiveMode === 'reduced' ? 0.35 : 0,
    };
  }

  const vx = Number.isFinite(input.velocityX) ? input.velocityX : 0;
  const vy = Number.isFinite(input.velocityY) ? input.velocityY : 0;
  const grabRatioX = clampNumber(input.grabRatioX, 0, 1);
  const elapsedSec = Number.isFinite(input.elapsedSec) && input.elapsedSec > 0 ? input.elapsedSec : 0;

  // 1. 空气阻力摆角：支点位于上沿，向右拖动时下沿向左拖曳形成顺时针正倾角（+deg）
  const dragAngle = clampNumber(vx * 0.0175, -22, 22);

  // 2. 抓握偏心力臂引起的纵向惯性力矩（偏右捏起往下拽时底部略微向左偏摆）
  const leverArm = grabRatioX - 0.5;
  const leverAngle = clampNumber(vy * leverArm * 0.014, -7.5, 7.5);

  // 3. 双频微风自然摇曳（空中 100% 轻摇，靠近投放区收敛至 42% 呈现稳定吸纳感）
  const breezeWeight = input.isOverDropZone ? 0.42 : 1;
  const breezeAngle =
    (Math.sin(elapsedSec * 3.1) * 1.85 + Math.sin(elapsedSec * 5.3 + 0.85) * 0.72) * breezeWeight;

  // 4. 水平移动引起的极克制风压微剪切（与拖动方向协调）
  const skewXDeg = clampNumber(-vx * 0.0022, -MAX_WIND_SKEW_X_DEG, MAX_WIND_SKEW_X_DEG);

  // 5. 合成总目标倾角并钳制在优雅可读区间
  const rotateDeg = clampNumber(
    dragAngle + leverAngle + breezeAngle,
    -MAX_WIND_SWAY_ROTATE_DEG,
    MAX_WIND_SWAY_ROTATE_DEG,
  );

  const speedNorm = clampNumber(Math.hypot(vx, vy) / 1400, 0, 1);
  const scale = input.isOverDropZone ? DRAG_OVER_TARGET_SCALE : DRAG_LIFT_SCALE;
  const liftIntensity = clampNumber((input.isOverDropZone ? 0.68 : 0.86) + speedNorm * 0.14, 0, 1);

  return {
    rotateDeg,
    skewXDeg,
    scale,
    liftIntensity,
  };
}

/**
 * 视口矩形命中检测（含可选边缘容差扩展，让拖到输入框边沿也能顺畅吸附）。
 */
export function isPointInsideRect(
  point: DragPoint,
  rect: Pick<DragRect, 'left' | 'top' | 'width' | 'height'>,
  paddingPx = 6,
): boolean {
  return (
    point.x >= rect.left - paddingPx &&
    point.x <= rect.left + rect.width + paddingPx &&
    point.y >= rect.top - paddingPx &&
    point.y <= rect.top + rect.height + paddingPx
  );
}

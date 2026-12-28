/**
 * `[Renderer]` 对话时间轴滚轮浏览与输入舱顶沿托盘（`DockedRim`）自动折叠 / 避让策略。
 *
 * @remarks
 * 承接主对话区体验优化：
 * - **滚轮浏览自动折叠**：当用户在 `ChatTimeline` 上发起纵向滚轮滚动浏览历史或窥看被遮挡尾部时，
 *   自动将默认展开的悬浮托盘（Ask / 待发队列及手动展开的计划轨）收敛为单行摘要条，释放主阅读视口；
 * - **纯横向滚动与底沿误触保护**：忽略代码块/宽表格上的纯横向滚动与微小触控板抖动，且已在最底部向下轻碰时不误折叠；
 * - **「回到底部」高度避让**：结合 `ComposerBar` 实测的悬浮托盘向上探出像素与首帧回退估算，确保折叠态与展开态托盘均绝不遮挡「回到底部」按钮。
 */

// ==============================
// 导出常量与策略输入类型
// ==============================

/** 判定为有效纵向滚轮浏览意图的最小 `deltaY` 绝对值阈值（像素，过滤触控板微小抖动）。 */
export const RIM_AUTO_COLLAPSE_MIN_WHEEL_DELTA_PX = 4;

/** 判定视口已紧贴最底部的容差像素（已在底沿时向下继续滚动不误折叠托盘）。 */
export const RIM_WHEEL_BOTTOM_TOLERANCE_PX = 2;

/** Ask 交互托盘刚激活弹出后的入场弹簧防误触冷却窗口（毫秒，避免 macOS 触控板残余惯性滚轮首帧将其秒缩，BUG 0204 N4）。 */
export const ASK_RIM_ENTRANCE_WHEEL_GRACE_MS = 320;

/** 单层折叠态悬浮托盘（Ask 或队列单行摘要条）在未完成 DOM 测量时的回退探出高度（像素）。 */
export const FALLBACK_SINGLE_COLLAPSED_RIM_OVERHANG_PX = 32;

/** 双层叠放折叠态悬浮托盘（Ask 收起条 + 队列收起条）未完成 DOM 测量时的回退探出高度（像素）。 */
export const FALLBACK_STACKED_COLLAPSED_RIM_OVERHANG_PX = 64;

/** 展开态待发队列悬浮托盘未完成 DOM 测量时的回退探出高度（像素）。 */
export const FALLBACK_EXPANDED_QUEUE_RIM_OVERHANG_PX = 112;

/** 「回到底部」按钮向上避让悬浮托盘的最大安全位移上限（像素，避免极端小窗下按钮顶出视口）。 */
export const MAX_SCROLL_TO_BOTTOM_RIM_OFFSET_PX = 320;

/**
 * 滚轮自动折叠判定的输入载荷。
 */
export interface RimWheelCollapseInput {
  /** 本次 `wheel` 事件的纵向位移（负值向上滚、正值向下滚）。 */
  readonly deltaY: number;
  /** 本次 `wheel` 事件的横向位移（用于过滤横向滚代码块/宽表）。 */
  readonly deltaX: number;
  /** 当前时间轴视口距底部的剩余距离（`scrollHeight - scrollTop - clientHeight`），无法测得时省略。 */
  readonly distanceToBottomPx?: number;
}

/**
 * 当前会话顶沿悬浮托盘（`floating-glass`）的声明态摘要，用于未测得实测 DOM 高度时的回退估算。
 */
export interface FloatingRimPresenceSummary {
  /** Ask 交互确认托盘当前是否处于收起摘要态。 */
  readonly hasCollapsedAsk: boolean;
  /** 待发队列悬浮托盘当前所处状态（无 / 已折叠 / 已展开）。 */
  readonly queueState: 'none' | 'collapsed' | 'expanded';
  /** 是否存在最小单行紧凑悬浮条（如收起计划轨、浏览器/电脑单行状态条、子会话审批跳转条）。 */
  readonly hasCompactRim?: boolean;
  /** 是否存在展开态悬浮交互卡（如项目挂载/工具审批、插件审批、展开计划轨、电脑确认卡）或多段并发。 */
  readonly hasExpandedFloatingRim?: boolean;
}

// ==============================
// 导出纯策略判定与高度计算函数
// ==============================

/**
 * 判断一次时间轴滚轮事件是否落在 Ask 托盘刚弹出后的入场防误触冷却窗口内（`BUG 0204` N4）。
 */
export function isWithinAskRimEntranceWheelGrace(
  activatedAtMs: number,
  nowMs: number,
  graceMs = ASK_RIM_ENTRANCE_WHEEL_GRACE_MS,
): boolean {
  if (!Number.isFinite(activatedAtMs) || activatedAtMs <= 0 || !Number.isFinite(nowMs)) {
    return false;
  }
  const elapsed = nowMs - activatedAtMs;
  return elapsed >= 0 && elapsed < graceMs;
}

/**
 * 判断一次时间轴滚轮事件是否应触发默认展开的顶沿托盘自动折叠。
 *
 * @remarks
 * - 仅响应明显以纵向为主的滚轮意图（`|deltaY| >= 4` 且 `|deltaY| >= |deltaX|`）；
 * - 向上滚动（`deltaY < 0`）一律触发折叠（即使短对话尚未产生滚动条，也便于用户直接查看被悬浮托盘遮住的最新回复）；
 * - 向下滚动（`deltaY > 0`）仅在尚未紧贴最底部（`distanceToBottomPx > 2`）时触发，避免在底部继续轻滑向下时误收起托盘。
 */
export function shouldAutoCollapseRimOnWheel(input: RimWheelCollapseInput): boolean {
  const { deltaY, deltaX, distanceToBottomPx } = input;
  if (!Number.isFinite(deltaY) || !Number.isFinite(deltaX)) {
    return false;
  }
  const absY = Math.abs(deltaY);
  const absX = Math.abs(deltaX);
  if (absY < RIM_AUTO_COLLAPSE_MIN_WHEEL_DELTA_PX || absY < absX) {
    return false;
  }
  if (deltaY < 0) {
    return true;
  }
  if (distanceToBottomPx !== undefined && Number.isFinite(distanceToBottomPx)) {
    return distanceToBottomPx > RIM_WHEEL_BOTTOM_TOLERANCE_PX;
  }
  return true;
}

/**
 * 根据当前激活的悬浮托盘声明状态估算回退探出高度（用于 SSR 或首个 `ResizeObserver` 测量前）。
 */
export function estimateFallbackFloatingRimOverhangPx(
  summary: FloatingRimPresenceSummary,
): number {
  if (summary.queueState === 'expanded' || summary.hasExpandedFloatingRim) {
    return FALLBACK_EXPANDED_QUEUE_RIM_OVERHANG_PX;
  }
  if (summary.hasCollapsedAsk && summary.queueState === 'collapsed') {
    return FALLBACK_STACKED_COLLAPSED_RIM_OVERHANG_PX;
  }
  if (summary.hasCollapsedAsk || summary.queueState === 'collapsed' || summary.hasCompactRim) {
    return FALLBACK_SINGLE_COLLAPSED_RIM_OVERHANG_PX;
  }
  return 0;
}

/**
 * 汇总实测探出高度与声明态回退估算，输出「回到底部」按钮最终应向上避让的像素偏移。
 *
 * @remarks
 * - 当当前不存在任何可能探出时间轴的悬浮托盘时直接归零，避免残留偏移；
 * - 只要 DOM 已完成实测（`measuredOverhangPx !== null`），严格以实测值为准并做安全上限钳制。
 */
export function resolveEffectiveRimBottomOffsetPx(
  measuredOverhangPx: number | null,
  summary: FloatingRimPresenceSummary,
): number {
  const fallback = estimateFallbackFloatingRimOverhangPx(summary);
  if (fallback === 0 && (measuredOverhangPx === null || measuredOverhangPx <= 0)) {
    return 0;
  }
  const raw = measuredOverhangPx !== null && Number.isFinite(measuredOverhangPx)
    ? measuredOverhangPx
    : fallback;
  return Math.max(0, Math.min(MAX_SCROLL_TO_BOTTOM_RIM_OFFSET_PX, Math.round(raw)));
}

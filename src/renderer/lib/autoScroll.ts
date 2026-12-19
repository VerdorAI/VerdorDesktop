/**
 * `[Renderer]` 对话时间轴与虚拟列表共用的自动吸底判定纯逻辑模块。
 *
 * @remarks
 * 对应故障修复见 `bugs/0118`。本模块将「距底容差判定」与「用户主动上滑 vs 内容撑高/容器缩矮」的
 * 状态转移规则收口为无 DOM/React 副作用的纯函数，避免新消息插入、流式内容增长或输入框高度变化在单帧内
 * 将 `atBottom` 误判为 `false` 导致自动滚动提前中断。
 */

// ==============================
// 导出常量与视口度量契约
// ==============================

/** 对话时间轴认定滚动视口处于底部跟随态的像素容差阈值（覆盖多行换行与底部卡片波动）。 */
export const CHAT_TIMELINE_BOTTOM_THRESHOLD_PX = 160;

/** 滚动容器视口度量快照。 */
export interface ScrollViewportMetrics {
  /** 当前滚动条纵向偏移量（px）。 */
  readonly scrollTop: number;
  /** 滚动内容总高度（px）。 */
  readonly scrollHeight: number;
  /** 滚动视口可见高度（px）。 */
  readonly clientHeight: number;
}

/**
 * {@link evaluateAtBottomTransition} 的状态转移输入参数。
 */
export interface EvaluateAtBottomParams {
  /** 上一帧是否处于吸底跟随态。 */
  readonly prevAtBottom: boolean;
  /** 上一次记录的视口度量快照；首次观测时可为 `null`。 */
  readonly prevMetrics: ScrollViewportMetrics | null;
  /** 当前最新视口度量快照。 */
  readonly nextMetrics: ScrollViewportMetrics;
  /** 认定处于底部的像素容差阈值；默认取 {@link CHAT_TIMELINE_BOTTOM_THRESHOLD_PX}。 */
  readonly thresholdPx?: number;
  /** 当前滚动事件是否处于用户显式向上滚轮/触控拖拽意图窗口内。 */
  readonly userScrollUpIntent?: boolean;
  /**
   * 当前是否处于轮次结算等短暂布局过渡窗口内（如活跃尾部卸载移交历史块、步骤自动折叠或底部卡片挂载）。
   * 仅在 `prevAtBottom` 为真且无 `userScrollUpIntent` 时生效，避免浏览器因单帧 DOM 缩水被动 clamp `scrollTop`
   * 而被误判为用户主动上滑。
   */
  readonly isLayoutTransitioning?: boolean;
}

/**
 * 吸底状态转移计算结果。
 */
export interface AtBottomTransitionResult {
  /** 本帧结算后的最新吸底跟随态。 */
  readonly atBottom: boolean;
  /** 为 `true` 表示距离增大纯粹源于内容撑高或视口变矮且用户未主动上滑，调用方应自动补齐滚动到底部。 */
  readonly shouldReassertBottom: boolean;
  /** 当前滚动视口距底部的非负像素距离。 */
  readonly distancePx: number;
}

// ==============================
// 导出纯判定函数
// ==============================

/**
 * 从真实滚动容器节点读取标准化的 {@link ScrollViewportMetrics} 快照。
 */
export function readScrollViewportMetrics(
  el: Pick<HTMLElement, 'scrollTop' | 'scrollHeight' | 'clientHeight'>,
): ScrollViewportMetrics {
  return {
    scrollTop: el.scrollTop,
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
  };
}

/**
 * 计算滚动视口底部到内容最末端的非负像素距离。
 */
export function distanceFromBottom(metrics: ScrollViewportMetrics): number {
  return Math.max(0, metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight);
}

/**
 * 根据前后视口度量与用户向上交互意图，计算滚动容器是否维持吸底跟随态。
 *
 * @remarks
 * 判定准则：
 * 1. 当 `distancePx <= thresholdPx` 时，视口位于底部容差内，维持 `atBottom = true`；
 * 2. 当 `distancePx > thresholdPx` 且此前已脱离底部时，继续保持 `atBottom = false`；
 * 3. 当 `distancePx > thresholdPx` 且此前处于吸底态时：
 *    - 若检测到用户显式向上滚轮/触控意图（`userScrollUpIntent`），立即切为 `atBottom = false`；
 *    - 若无 `userScrollUpIntent` 且正处于 `isLayoutTransitioning` 轮次结算布局过渡窗口内，
 *      则视作单帧 DOM 收缩-回弹引起的浏览器被动 `scrollTop` 钳制，保持 `atBottom = true` 并请求补齐滚底；
 *    - 其余常规帧中，若 `scrollTop` 较上帧减小超过 `2px` 或内容/视口尺寸未扩展，
 *      则判定为用户主动回看历史，立刻切为 `atBottom = false`；
 *    - 若 `scrollTop` 未向上回退且仅因 `scrollHeight` 增高或 `clientHeight` 变矮导致距底变大，
 *      则保持 `atBottom = true` 并返回 `shouldReassertBottom = true`，提醒容器补齐滚到底部。
 */
export function evaluateAtBottomTransition({
  prevAtBottom,
  prevMetrics,
  nextMetrics,
  thresholdPx = CHAT_TIMELINE_BOTTOM_THRESHOLD_PX,
  userScrollUpIntent = false,
  isLayoutTransitioning = false,
}: EvaluateAtBottomParams): AtBottomTransitionResult {
  const distancePx = distanceFromBottom(nextMetrics);
  if (distancePx <= thresholdPx) {
    return {
      atBottom: true,
      shouldReassertBottom: false,
      distancePx,
    };
  }

  if (!prevAtBottom) {
    return {
      atBottom: false,
      shouldReassertBottom: false,
      distancePx,
    };
  }

  if (userScrollUpIntent) {
    return {
      atBottom: false,
      shouldReassertBottom: false,
      distancePx,
    };
  }

  if (isLayoutTransitioning) {
    return {
      atBottom: true,
      shouldReassertBottom: true,
      distancePx,
    };
  }

  const scrolledUp =
    prevMetrics !== null && nextMetrics.scrollTop < prevMetrics.scrollTop - SCROLL_UP_JITTER_PX;
  const layoutExpanded =
    prevMetrics !== null &&
    (nextMetrics.scrollHeight > prevMetrics.scrollHeight + LAYOUT_DELTA_EPSILON_PX ||
      nextMetrics.clientHeight < prevMetrics.clientHeight - LAYOUT_DELTA_EPSILON_PX);

  if (scrolledUp || !layoutExpanded) {
    return {
      atBottom: false,
      shouldReassertBottom: false,
      distancePx,
    };
  }

  return {
    atBottom: true,
    shouldReassertBottom: true,
    distancePx,
  };
}

// ==============================
// 私有容差常量
// ==============================

const SCROLL_UP_JITTER_PX = 2; // 忽略亚像素与惯性微抖动的最小上滑位移（px）
const LAYOUT_DELTA_EPSILON_PX = 1; // 识别内容增高或视口缩矮的最小布局变化（px）

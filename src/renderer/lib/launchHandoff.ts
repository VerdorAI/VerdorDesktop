/**
 * `[Renderer]` 启卷冷启动（Act I）至工作台欢迎舞台（Act II）的一镜到底交接协调器。
 *
 * @remarks
 * 对应 `spec/0020` 两段式一镜到底编排：
 * - **一次性精确 FLIP 信道**：在 `LaunchSplash` 退场切换路由前的同一调用栈内，同步捕获品牌徽标的
 *   真实视口矩形（`getBoundingClientRect`），由 `WelcomeStage` 首帧 `useLayoutEffect` 一次性消费并
 *   以 `SPRING_VELVET_HERO` 完成单段合成层归位；动画收敛后立即释放内联变换，彻底杜绝永久 `layoutId`
 *   在侧栏展开或 `CorridorMotion` 安全走廊平移时触发二次测量叠加闪跳；
 * - **单一启卷退场门控**：由当前挂载的 `LaunchSplash` 宿主唯一驱动 `settling → exiting` 节拍，
 *   `AppRouterHost` 在启卷屏活跃期间仅注册待执行的首跳导航回调，不再另起竞争定时器，
 *   同时覆盖「本机自动连接」「本机常驻秒连水合」与「随包本机服务同步更新」全部入口路径。
 *
 * @packageDocumentation
 */

// ==============================
// 导出类型契约与几何计算纯函数
// ==============================

/**
 * 启卷屏品牌徽标在交接瞬间的视口几何快照（单位：`px`）。
 */
export interface LaunchEmblemSnapshot {
  /** 元素左边界相对视口左侧的距离（`px`）。 */
  readonly left: number;
  /** 元素上边界相对视口顶部的距离（`px`）。 */
  readonly top: number;
  /** 元素渲染宽度（`px`）。 */
  readonly width: number;
  /** 元素渲染高度（`px`）。 */
  readonly height: number;
  /** 捕获时刻的毫秒时间戳，用于过期防误播。 */
  readonly capturedAtMs: number;
}

/**
 * 一次性 FLIP 归位所需的初始中心位移与等比缩放量。
 */
export interface LaunchEmblemFlipDelta {
  /** 初始水平偏移量（`fromCenterX - toCenterX`，单位：`px`）。 */
  readonly deltaX: number;
  /** 初始垂直偏移量（`fromCenterY - toCenterY`，单位：`px`）。 */
  readonly deltaY: number;
  /** 初始等比缩放系数（`from.width / to.width`）。 */
  readonly scale: number;
}

/** 品牌徽标交接快照的有效时间窗口（`ms`），超时视为已过期的历史冷启动快照自动丢弃。 */
export const LAUNCH_EMBLEM_SNAPSHOT_TTL_MS = 1500;

/**
 * 计算从启卷屏品牌徽标（`from`）到工作台欢迎舞台品牌徽标（`to`）的中心对齐 FLIP 偏移与缩放量。
 *
 * @param from - `LaunchSplash` 退场瞬间捕获的品牌徽标视口矩形
 * @param to - `WelcomeStage` 目标最终位品牌徽标的视口矩形
 * @returns 可直接施加于 `transform-origin: center` 目标节点首帧的位移与缩放参数
 */
export function computeLaunchEmblemFlipDelta(
  from: Pick<LaunchEmblemSnapshot, 'left' | 'top' | 'width' | 'height'>,
  to: Pick<DOMRectReadOnly, 'left' | 'top' | 'width' | 'height'>,
): LaunchEmblemFlipDelta {
  const fromCenterX = from.left + from.width / 2;
  const fromCenterY = from.top + from.height / 2;
  const toCenterX = to.left + to.width / 2;
  const toCenterY = to.top + to.height / 2;
  const scale = to.width > 0 && from.width > 0 ? from.width / to.width : 1;
  return {
    deltaX: fromCenterX - toCenterX,
    deltaY: fromCenterY - toCenterY,
    scale,
  };
}

// ==============================
// 私有模块级一次性交接状态
// ==============================

let pendingEmblemSnapshot: LaunchEmblemSnapshot | null = null;
let activeSplashHostCount = 0;
let pendingSplashExitNavigate: (() => void) | null = null;

function isSnapshotValid(snapshot: LaunchEmblemSnapshot | null, nowMs: number): snapshot is LaunchEmblemSnapshot {
  if (!snapshot) return false;
  if (snapshot.width <= 0 || snapshot.height <= 0) return false;
  return nowMs - snapshot.capturedAtMs <= LAUNCH_EMBLEM_SNAPSHOT_TTL_MS;
}

// ==============================
// 导出品牌印记快照与单一启卷门控操作
// ==============================

/**
 * 同步测量并记录启卷屏品牌徽标当前的视口矩形，供紧随其后的欢迎舞台首帧做一次性 FLIP 归位。
 *
 * @param el - `LaunchSplash` 品牌徽标 DOM 节点
 * @param nowMs - 可选当前毫秒时间戳（默认 `Date.now()`，便于单元测试确定性注入）
 * @returns 捕获成功时返回快照；节点不可见或尺寸无效时返回 `null`
 */
export function captureLaunchEmblemSnapshot(
  el: Element | null,
  nowMs = Date.now(),
): LaunchEmblemSnapshot | null {
  if (!el || typeof el.getBoundingClientRect !== 'function') {
    pendingEmblemSnapshot = null;
    return null;
  }
  const rect = el.getBoundingClientRect();
  if (!Number.isFinite(rect.width) || !Number.isFinite(rect.height) || rect.width <= 0 || rect.height <= 0) {
    pendingEmblemSnapshot = null;
    return null;
  }
  const snapshot: LaunchEmblemSnapshot = {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
    capturedAtMs: nowMs,
  };
  pendingEmblemSnapshot = snapshot;
  return snapshot;
}

/**
 * 一次性读取并清空待交接的品牌徽标几何快照；若快照不存在或已超时过期则返回 `null`。
 *
 * @param nowMs - 可选当前毫秒时间戳（默认 `Date.now()`）
 * @returns 有效的一次性快照或 `null`
 */
export function consumeLaunchEmblemSnapshot(nowMs = Date.now()): LaunchEmblemSnapshot | null {
  const current = pendingEmblemSnapshot;
  pendingEmblemSnapshot = null;
  return isSnapshotValid(current, nowMs) ? current : null;
}

/**
 * 只读探测当前是否存在尚未过期的一次性品牌徽标快照（不消费）。
 */
export function peekLaunchEmblemSnapshot(nowMs = Date.now()): LaunchEmblemSnapshot | null {
  return isSnapshotValid(pendingEmblemSnapshot, nowMs) ? pendingEmblemSnapshot : null;
}

/**
 * 主动清空尚未消费的品牌徽标快照（例如首跳进入历史会话、深链页面或开场编排收官后清理）。
 */
export function clearLaunchEmblemSnapshot(): void {
  pendingEmblemSnapshot = null;
}

/**
 * 注册当前活跃的启卷屏（`LaunchSplash`）宿主；返回幂等注销函数（兼容 `React.StrictMode` 双次挂载）。
 */
export function registerStartupSplashHost(): () => void {
  activeSplashHostCount += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeSplashHostCount = Math.max(0, activeSplashHostCount - 1);
  };
}

/**
 * 查询当前是否存在正在主持启卷礼仪与退场的 `LaunchSplash` 宿主。
 */
export function isStartupSplashActive(): boolean {
  return activeSplashHostCount > 0;
}

/**
 * 在启卷屏活跃期间将路由首跳回调挂起至退场完成瞬间执行，杜绝多处定时器竞态。
 *
 * @param navigateFn - 目标路由跳转函数
 * @returns 若当前存在活跃启卷屏且已接管回调，返回对应的取消函数；否则返回 `null`（调用方应立即导航）
 */
export function deferNavigationUntilSplashExit(navigateFn: () => void): (() => void) | null {
  if (activeSplashHostCount <= 0) {
    return null;
  }
  pendingSplashExitNavigate = navigateFn;
  return () => {
    if (pendingSplashExitNavigate === navigateFn) {
      pendingSplashExitNavigate = null;
    }
  };
}

/**
 * 结束启卷屏退场阶段：在同一同步批次内先捕获品牌徽标坐标，再触发唯一一次路由跳转交接。
 *
 * @param emblemEl - `LaunchSplash` 品牌徽标 DOM 节点
 * @param fallbackNavigate - 当根路由器未挂起接管回调时的兜底跳转（如手动重连触发随包更新后的收束）
 */
export function completeStartupSplashHandoff(
  emblemEl: Element | null,
  fallbackNavigate?: () => void,
): void {
  captureLaunchEmblemSnapshot(emblemEl);
  const nextNavigate = pendingSplashExitNavigate;
  pendingSplashExitNavigate = null;
  if (nextNavigate) {
    nextNavigate();
    return;
  }
  fallbackNavigate?.();
}

/**
 * 用户主动退出启卷屏（例如点击「切换其他设备」）时清除挂起的首跳回调与徽标快照。
 */
export function cancelStartupSplashHandoff(): void {
  pendingSplashExitNavigate = null;
  pendingEmblemSnapshot = null;
}

/**
 * 重置模块级启卷交接状态（仅限单元测试 `afterEach` / `beforeEach` 清理隔离使用）。
 */
export function resetLaunchHandoffForTests(): void {
  pendingEmblemSnapshot = null;
  activeSplashHostCount = 0;
  pendingSplashExitNavigate = null;
}

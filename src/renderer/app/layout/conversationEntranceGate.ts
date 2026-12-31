/**
 * `[Renderer]` 会话「对话优先加载与入场动画先行 → RightSide / 悬浮看板后行加载」统一编排门禁（`spec/0020`）。
 *
 * @remarks
 * 用于协调所有进入对话舞台的场景（非对话页进入已有会话、会话 `A → B` 切换、欢迎页/输入舱新建对话）：
 * - **零帧重渲染开销**：60/120fps 对话入场动画推进期间不写入任何 React 状态，仅在门禁激活态、
 *   目标会话或模式跃迁时通知订阅者；
 * - **三态精准区分**：
 *   - `'route-enter'` / `'new-session'`：从非对话页（欢迎/市场/用量/项目/归档等）进入会话或新建会话，
 *     右侧栏保持隐藏（`RightSideStack visible={false}`）、悬浮看板暂不挂载且占列归零，
 *     待对话内容与入场动画（或 `MagicSendGenie` 飞行）落稳后再丝绒展开并拉取右侧数据；
 *   - `'session-switch'`：已在活跃会话舞台上切换 `A → B`，保持已展开的右侧壳体与悬浮看板占列宽度不动
 *     （杜绝走廊来回抖动），收起旧瞬态 Sheet/文件标签、原地轻隐看板并暂停全部右侧/看板投影与 RPC，
 *     待对话 `B` 顺序滑入完毕后再一次性原子投影并加载；
 * - **单调 `epoch` 竞态免疫**：快速连切 `A → B → C` 自动作废旧会话未执行的挂起动作；
 *   同一会话内热缓存与冷快照共享 `'right-side-projection'` 键覆盖合并，门禁释放时原子冲刷单次生效；
 * - **分阶段安全兜底与用户逃生舱**：慢网加载期间绝不提前误放行；仅在已挂载对话视图上报数据就绪后启动
 *   安全上限兜底定时器；用户主动点击顶栏右侧栏/看板按钮、`⌘.` 或文件链接时立即先冲刷挂起投影并放行；
 * - **SSR / Node 单测安全**：默认仅在真实浏览器运行时启用门禁（保护既有 Node 单测零侵入），
 *   同时支持通过 `forceInNonBrowser` 显式开启以便单元测试精确验证状态机与竞态契约。
 */

import * as React from 'react';
import { isBrowserAsyncRenderRuntime } from '@/lib/asyncRender';

// ==============================
// 导出类型契约与安全上限常量
// ==============================

/** 会话入场编排模式（`'welcome-handoff'` 用于欢迎态右侧栏零重载无缝接力，`design/0102`）。 */
export type ConversationEntranceMode =
  | 'route-enter'
  | 'session-switch'
  | 'new-session'
  | 'welcome-handoff';

/** {@link beginConversationEntrance} 可选配置。 */
export interface BeginConversationEntranceOptions {
  /** 本次进入对话舞台的模式分类。 */
  readonly mode: ConversationEntranceMode;
  /**
   * 若同一会话已处于 `'new-session'` 门禁中，是否保留 `'new-session'` 模式及已登记的挂起动作不降级。
   *
   * @defaultValue true
   */
  readonly preserveExistingNewSession?: boolean;
  /** 是否在非浏览器测试环境中强制启用门禁（仅供单元测试）。 */
  readonly forceInNonBrowser?: boolean;
}

/** {@link notifyConversationDataReady} 可选配置。 */
export interface NotifyConversationDataReadyOptions {
  /** 数据就绪后等待对话动画落稳的安全兜底上限（毫秒）。 */
  readonly maxSettleMs?: number;
}

/** 供组件订阅的只读门禁快照（仅在字段变化时创建新引用）。 */
export interface ConversationEntranceSnapshot {
  /** 当前是否存在尚未结束的对话优先入场门禁。 */
  readonly active: boolean;
  /** 单调递增门禁代次（用于识别快速连切与异步陈旧回调）。 */
  readonly epoch: number;
  /** 当前被门控的目标会话 ID。 */
  readonly sessionId: string | null;
  /** 当前门禁编排模式。 */
  readonly mode: ConversationEntranceMode | null;
  /** 已挂载对话视图是否已上报内容就绪。 */
  readonly dataReady: boolean;
  /** 最近一次已完成对话入场放行的会话 ID。 */
  readonly settledSessionId: string | null;
}

/** 常规 `full` 档对话顺序滑入动画落稳安全兜底上限（毫秒）。 */
export const DEFAULT_CONVERSATION_SETTLE_CAP_MS = 650;

/** `reduced` 档纯透明淡入落稳安全兜底上限（毫秒）。 */
export const REDUCED_CONVERSATION_SETTLE_CAP_MS = 220;

/** 新建会话携带 `MagicSendGenie` 飞行动画落稳安全兜底上限（毫秒）。 */
export const GENIE_CONVERSATION_SETTLE_CAP_MS = 900;

/**
 * 门禁释放时挂起右侧动作的固定优先级顺序（未列出的自定义键按登记顺序追加执行）。
 *
 * @remarks
 * 必须保证 `right-side-projection` 与 `session-start-board` 先于 `providers-session-focus-sync`、
 * `load-subsessions` 与 `reveal-subagent-board` 执行，避免后置状态同步或子代理弹板读到过期 UI 状态。
 */
const DEFERRED_ACTION_PRIORITY: readonly string[] = [
  'right-side-projection',
  'session-start-board',
  'workspace-root-sync',
  'providers-session-focus-sync',
  'load-subsessions',
  'reveal-subagent-board',
];

// ==============================
// 私有状态存储与订阅分发
// ==============================

let snapshot: ConversationEntranceSnapshot = {
  active: false,
  epoch: 0,
  sessionId: null,
  mode: null,
  dataReady: false,
  settledSessionId: null,
};

let rightSideStageMounted = false;
let settleTimer: ReturnType<typeof setTimeout> | null = null;
let settleTimerCapMs = 0;
let escapeSuppressionDepth = 0;

const deferredActions = new Map<string, () => void>();
const listeners = new Set<() => void>();

function clearSettleTimer(): void {
  if (settleTimer !== null) {
    clearTimeout(settleTimer);
    settleTimer = null;
  }
  settleTimerCapMs = 0;
}

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function commitSnapshot(next: ConversationEntranceSnapshot): void {
  if (
    next.active === snapshot.active &&
    next.epoch === snapshot.epoch &&
    next.sessionId === snapshot.sessionId &&
    next.mode === snapshot.mode &&
    next.dataReady === snapshot.dataReady &&
    next.settledSessionId === snapshot.settledSessionId
  ) {
    return;
  }
  snapshot = next;
  notifyListeners();
}

function drainDeferredActionsOrdered(): Array<() => void> {
  if (deferredActions.size === 0) return [];
  const ordered: Array<() => void> = [];
  for (const key of DEFERRED_ACTION_PRIORITY) {
    const fn = deferredActions.get(key);
    if (fn) {
      ordered.push(fn);
      deferredActions.delete(key);
    }
  }
  for (const fn of deferredActions.values()) {
    ordered.push(fn);
  }
  deferredActions.clear();
  return ordered;
}

// ==============================
// 导出舞台探针与内部静默抑制工具
// ==============================

/**
 * 由 `WorkbenchShell` 同步当前是否正处于可挂载右侧栏的活跃对话舞台（`rightSideRouteVisible`）。
 *
 * @remarks
 * 用于在 `selectSession` 时精确区分「已在活跃会话页切会话（`'session-switch'`）」与
 * 「从欢迎/市场/用量/项目/归档等非对话页进入会话（`'route-enter'`）」，避免依赖 `activeSessionId !== null` 误判。
 */
export function setRightSideStageMounted(mounted: boolean): void {
  rightSideStageMounted = Boolean(mounted);
}

/** 读取当前是否处于可展示右侧栏的活跃对话舞台。 */
export function isRightSideStageMounted(): boolean {
  return rightSideStageMounted;
}

/**
 * 在协调器内部静默投影或冲刷挂起动作期间抑制逃生舱自动触发，避免内部 `setState` 反向触发用户点击逃生舱。
 */
export function runWithEntranceEscapeSuppressed<T>(fn: () => T): T {
  escapeSuppressionDepth += 1;
  try {
    return fn();
  } finally {
    escapeSuppressionDepth = Math.max(0, escapeSuppressionDepth - 1);
  }
}

/** 查询当前是否处于协调器内部静默投影窗口（逃生舱抑制态）。 */
export function isEntranceEscapeSuppressed(): boolean {
  return escapeSuppressionDepth > 0;
}

// ==============================
// 导出门禁编排生命周期 API
// ==============================

/**
 * 为目标会话开启一轮「对话优先加载与入场动画先行」编排门禁。
 *
 * @param sessionId - 即将进入或切换的目标会话 ID
 * @param options - 门禁模式与保留策略配置
 * @returns 本轮单调递增门禁 `epoch`；若跳过门禁则返回当前 `epoch`
 */
export function beginConversationEntrance(
  sessionId: string | null | undefined,
  options: BeginConversationEntranceOptions,
): number {
  const cleanId = (sessionId ?? '').trim();
  if (!cleanId) return snapshot.epoch;
  if (!options.forceInNonBrowser && !isBrowserAsyncRenderRuntime()) {
    return snapshot.epoch;
  }

  // 若同一会话已处于 'new-session' 或 'welcome-handoff' 门禁中，不得被后续常规进入降级，
  // 但显式允许 'new-session' -> 'welcome-handoff' 升级以支持欢迎态右侧栏无缝接力（design/0102）。
  if (
    options.preserveExistingNewSession !== false &&
    snapshot.active &&
    snapshot.sessionId === cleanId &&
    (snapshot.mode === 'welcome-handoff' ||
      (snapshot.mode === 'new-session' && options.mode !== 'welcome-handoff'))
  ) {
    return snapshot.epoch;
  }

  clearSettleTimer();
  deferredActions.clear();

  const nextEpoch = snapshot.epoch + 1;
  commitSnapshot({
    active: true,
    epoch: nextEpoch,
    sessionId: cleanId,
    mode: options.mode,
    dataReady: false,
    settledSessionId: snapshot.settledSessionId,
  });
  return nextEpoch;
}

/**
 * 为指定会话登记一个待对话入场动画完毕后原子执行的右侧投影/加载动作（同 `key` 以最新覆盖）。
 *
 * @remarks
 * - 若目标会话正处于门禁阻塞态，则排入有序挂起队列并返回 `true`；
 * - 若目标会话当前未被门禁阻塞（例如非浏览器测试或门禁已提前释放），则立即同步执行 `action()` 并返回 `false`。
 */
export function registerDeferredRightSideAction(
  sessionId: string | null | undefined,
  key: string,
  action: () => void,
): boolean {
  const cleanId = (sessionId ?? '').trim();
  if (cleanId && snapshot.active && snapshot.sessionId === cleanId) {
    deferredActions.set(key, action);
    return true;
  }
  action();
  return false;
}

/**
 * 若当前存在任意活跃的对话入场门禁，则将非用户主动触发的右侧被动动作（如子代理出现自动弹看板）
 * 延后至门禁释放后执行；若无门禁则立即执行。
 */
export function deferRightSideActionIfBlocked(key: string, action: () => void): boolean {
  if (snapshot.active && snapshot.sessionId) {
    deferredActions.set(key, action);
    return true;
  }
  action();
  return false;
}

/**
 * 由已挂载的对话视图（`ChatTimeline` / `SubagentConversationView`）在内容数据就绪后上报，
 * 启动动画落稳安全兜底定时器，防止异常回调缺失导致右侧永久锁死。
 *
 * @remarks
 * 慢网加载快照期间（`loadingSnapshot === true`）严禁调用本函数，以免在对话内容尚未到达前误放行右侧。
 */
export function notifyConversationDataReady(
  sessionId: string | null | undefined,
  options?: NotifyConversationDataReadyOptions,
): void {
  const cleanId = (sessionId ?? '').trim();
  if (!cleanId || !snapshot.active || snapshot.sessionId !== cleanId) return;

  const requestedCapMs = Math.max(
    16,
    Math.min(
      2000,
      Math.round(
        options?.maxSettleMs ??
          (snapshot.mode === 'new-session' || snapshot.mode === 'welcome-handoff'
            ? GENIE_CONVERSATION_SETTLE_CAP_MS
            : DEFAULT_CONVERSATION_SETTLE_CAP_MS),
      ),
    ),
  );

  if (!snapshot.dataReady) {
    commitSnapshot({
      ...snapshot,
      dataReady: true,
    });
  }

  // 若尚未设置兜底计时器，或新阶段需要更长兜底窗（如检测到 Genie 飞行），则（重新）设置兜底定时器。
  if (settleTimer === null || requestedCapMs > settleTimerCapMs) {
    clearSettleTimer();
    settleTimerCapMs = requestedCapMs;
    const expectedEpoch = snapshot.epoch;
    if (typeof setTimeout === 'function') {
      settleTimer = setTimeout(() => {
        settleTimer = null;
        settleTimerCapMs = 0;
        if (snapshot.active && snapshot.epoch === expectedEpoch && snapshot.sessionId === cleanId) {
          completeConversationEntrance(cleanId);
        }
      }, requestedCapMs);
    }
  }
}

/**
 * 标记指定会话的对话内容加载与入场动画（或 `MagicSendGenie` 飞行）全部落稳：
 * 1. 先原子翻转内部门禁为非活跃并更新 `settledSessionId`；
 * 2. 在逃生舱抑制窗口内按优先级顺序冲刷全部挂起右侧投影/同步动作；
 * 3. 通知全部 React 订阅者，确保首帧即以最终权威 UI 状态展开/加载右侧栏与悬浮看板。
 */
export function completeConversationEntrance(sessionId: string | null | undefined): void {
  const cleanId = (sessionId ?? '').trim();
  if (!cleanId || !snapshot.active || snapshot.sessionId !== cleanId) return;

  clearSettleTimer();
  const actionsToRun = drainDeferredActionsOrdered();

  snapshot = {
    active: false,
    epoch: snapshot.epoch,
    sessionId: null,
    mode: null,
    dataReady: false,
    settledSessionId: cleanId,
  };

  if (actionsToRun.length > 0) {
    runWithEntranceEscapeSuppressed(() => {
      for (const action of actionsToRun) {
        try {
          action();
        } catch {
          // 单个挂起动作异常绝不阻断其余动作冲刷与右侧门禁释放
        }
      }
    });
  }

  notifyListeners();
}

/**
 * 用户主动交互逃生舱：当用户在对话加载/动画期间主动点击右侧栏/看板按钮、触发快捷键或打开文件/Diff 时，
 * 立即提前冲刷当前会话全部挂起投影并释放门禁，确保用户显式操作 0 延迟响应且不被迟到投影覆盖。
 *
 * @remarks
 * 协调器内部静默投影窗口（{@link isEntranceEscapeSuppressed}）内调用自动空转。
 */
export function releaseConversationEntranceImmediately(): void {
  if (escapeSuppressionDepth > 0) return;
  if (!snapshot.active || !snapshot.sessionId) return;
  completeConversationEntrance(snapshot.sessionId);
}

/**
 * 取消当前（或指定会话的）入场门禁并直接丢弃尚未执行的挂起动作（用于切离对话路由、会话删除、建会取消或重置）。
 */
export function cancelConversationEntrance(sessionId?: string | null): void {
  if (sessionId !== undefined && sessionId !== null) {
    const cleanId = sessionId.trim();
    if (!cleanId || snapshot.sessionId !== cleanId) return;
  }
  clearSettleTimer();
  deferredActions.clear();
  if (!snapshot.active && snapshot.sessionId === null && snapshot.mode === null) {
    return;
  }
  commitSnapshot({
    active: false,
    epoch: snapshot.epoch + 1,
    sessionId: null,
    mode: null,
    dataReady: false,
    settledSessionId: snapshot.settledSessionId,
  });
}

// ==============================
// 导出查询与轻量 React Hook
// ==============================

/** 同步读取当前只读门禁快照。 */
export function getConversationEntranceSnapshot(): ConversationEntranceSnapshot {
  return snapshot;
}

/**
 * 同步查询指定会话（或当前任意活跃会话）的右侧面板与悬浮看板是否正处于对话优先门禁延后态。
 */
export function isRightSideDeferredForSession(sessionId?: string | null): boolean {
  if (!snapshot.active || snapshot.mode === 'welcome-handoff') return false;
  if (sessionId === undefined) return true;
  const cleanId = (sessionId ?? '').trim();
  return Boolean(cleanId) && snapshot.sessionId === cleanId;
}

/**
 * 订阅对话优先入场门禁快照变化，返回取消订阅函数。
 */
export function subscribeConversationEntrance(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * `[Renderer]` 订阅对话优先入场门禁状态窄切片的轻量 Hook（BUG 0207 · 消除 `dataReady` 噪声重渲染）。
 *
 * @remarks
 * 仅当 `selector(snapshot)` 的返回值按 `isEqual`（默认 `Object.is`）实际发生变化时触发重渲染；
 * 仅依赖 `useState` / `useRef` / `useEffect`，完全兼容真实 React DOM、`<StrictMode>` 与轻量 Hook 测试沙箱。
 */
export function useConversationEntranceGateSelector<T>(
  selector: (snap: ConversationEntranceSnapshot) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T {
  const selected = selector(snapshot);
  const selectorRef = React.useRef(selector);
  const isEqualRef = React.useRef(isEqual);
  const committedSelectedRef = React.useRef(selected);

  const [, bump] = React.useState(0);

  // BUG 0207 (P2-2): 仅在 commit 期同步 ref 并校验 Render->Effect 间隙跳变，避免 React 19 并发中断污染已提交快照。
  React.useEffect(() => {
    selectorRef.current = selector;
    isEqualRef.current = isEqual;
    committedSelectedRef.current = selected;
    const latest = selector(snapshot);
    if (!isEqual(selected, latest)) {
      committedSelectedRef.current = latest;
      bump((v) => v + 1);
    }
  });

  React.useEffect(() => {
    const checkAndBump = () => {
      const next = selectorRef.current(snapshot);
      if (!isEqualRef.current(committedSelectedRef.current, next)) {
        committedSelectedRef.current = next;
        bump((v) => v + 1);
      }
    };
    const unsubscribe = subscribeConversationEntrance(checkAndBump);
    // 兜底捕获 Render 与父组件 useEffect 挂载之间发生的子组件同步释放（如 'off' 档），防止永久停留在隐藏态（P0-1）。
    checkAndBump();
    return unsubscribe;
  }, []);

  return selected;
}

/**
 * `[Renderer]` 订阅对话优先入场门禁状态的轻量 Hook。
 *
 * @remarks
 * 仅在门禁 `active / epoch / sessionId / mode / dataReady` 跃迁时触发重渲染，
 * 60/120fps 动画推进期间 0 重渲染开销；仅依赖 `useState` / `useEffect`，
 * 兼容真实 React DOM 与仓库内轻量 Hook 测试沙箱。
 */
export function useConversationEntranceGate(): ConversationEntranceSnapshot {
  return useConversationEntranceGateSelector((snap) => snap);
}

/**
 * 清空全局门禁状态、舞台探针、挂起队列与定时器（仅供单元测试隔离）。
 *
 * @internal
 */
export function resetConversationEntranceGateForTests(): void {
  clearSettleTimer();
  deferredActions.clear();
  rightSideStageMounted = false;
  escapeSuppressionDepth = 0;
  snapshot = {
    active: false,
    epoch: 0,
    sessionId: null,
    mode: null,
    dataReady: false,
    settledSessionId: null,
  };
  notifyListeners();
}

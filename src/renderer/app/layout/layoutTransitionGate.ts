/**
 * `[Renderer]` 工作台布局过渡动画轻量门禁（右侧协作面板、安全走廊与悬浮看板）。
 *
 * @remarks
 * 用于协调会话切换期间「壳层几何动画（RightSide / 悬浮看板）→ 时间线消息替换与有序滑入」的严格先后顺序：
 * - **零帧重渲染开销**：60/120fps 动画推进期间不写入任何 React 状态，仅在「无动画 ↔ 有动画」布尔跃迁时通知订阅者；
 * - **零抢跑首帧探测**：切会话或水合改变面板/看板可见性瞬间可通过 {@link armPendingLayoutTransition}
 *   举起 1 帧待探测旗帜，确保 `RightSideStack`、`CorridorMotion` 与 `BoardCardsStack` 的 `useLayoutEffect`
 *   先于 `ChatTimeline` 放行完成动画句柄登记；
 * - **兜底防卡死**：所有登记句柄与待探测旗帜均内置安全上限定时器，即使动画被异常打断、离屏隐藏或未触发
 *   `onComplete`，门禁也必在上限内自动释放，绝不阻塞时间线展示；
 * - **SSR / Node 单测安全**：`armPendingLayoutTransition` 仅在真实浏览器运行时启用探测帧，
 *   显式 {@link beginLayoutTransition} 在任意运行时均生效以便单元测试精确断言门禁行为。
 */

import * as React from 'react';
import { isBrowserAsyncRenderRuntime } from '@/lib/asyncRender';

// ==============================
// 导出类型契约与安全上限常量
// ==============================

/** 登记到工作台布局动画门禁的过渡源分类。 */
export type LayoutTransitionSource =
  | 'corridor-right'
  | 'corridor-column'
  | 'right-side-panel'
  | 'floating-board';

/** {@link beginLayoutTransition} 可选配置。 */
export interface BeginLayoutTransitionOptions {
  /** 单次布局动画的安全兜底超时上限（毫秒，默认 `700ms`），防止回调缺失导致门禁滞留。 */
  readonly maxDurationMs?: number;
}

/** {@link armPendingLayoutTransition} 可选配置。 */
export interface ArmPendingLayoutTransitionOptions {
  /** 等待同帧布局副作用登记动画的绘制帧数（默认 `1` 帧）。 */
  readonly frames?: number;
  /** 兜底自动解除待探测旗帜的最大毫秒数（默认 `64ms`）。 */
  readonly maxWaitMs?: number;
}

/** 单次布局过渡句柄默认安全兜底时长（毫秒）。 */
export const DEFAULT_LAYOUT_TRANSITION_CAP_MS = 700;

/** 首帧布局过渡探测默认最大等待时长（毫秒）。 */
export const DEFAULT_PENDING_LAYOUT_PROBE_MS = 64;

// ==============================
// 私有状态存储与订阅分发
// ==============================

interface ActiveTokenEntry {
  readonly source: LayoutTransitionSource;
  readonly timer: ReturnType<typeof setTimeout> | null;
}

let nextTokenId = 1;
const activeTokens = new Map<number, ActiveTokenEntry>();
const listeners = new Set<(active: boolean) => void>();

let pendingArmed = false;
let pendingRafId: number | null = null;
let pendingFallbackTimer: ReturnType<typeof setTimeout> | null = null;
let lastNotifiedActive = false;

function computeActive(): boolean {
  return activeTokens.size > 0 || pendingArmed;
}

function notifyIfChanged(): void {
  const nextActive = computeActive();
  if (nextActive === lastNotifiedActive) return;
  lastNotifiedActive = nextActive;
  for (const listener of listeners) {
    listener(nextActive);
  }
}

function clearPendingProbeHandles(): void {
  if (
    pendingRafId !== null &&
    typeof window !== 'undefined' &&
    typeof window.cancelAnimationFrame === 'function'
  ) {
    window.cancelAnimationFrame(pendingRafId);
  }
  pendingRafId = null;
  if (pendingFallbackTimer !== null) {
    clearTimeout(pendingFallbackTimer);
    pendingFallbackTimer = null;
  }
}

function disarmPendingProbe(): void {
  clearPendingProbeHandles();
  if (!pendingArmed) return;
  pendingArmed = false;
  notifyIfChanged();
}

// ==============================
// 导出门禁登记、探测与订阅 API
// ==============================

/**
 * 登记一个正在执行的工作台布局动画句柄，返回幂等释放函数。
 *
 * @param source - 触发布局动画的组件来源标识
 * @param options - 可选安全兜底上限配置
 * @returns 幂等释放函数；调用一次或超时后自动从门禁中移除
 */
export function beginLayoutTransition(
  source: LayoutTransitionSource,
  options?: BeginLayoutTransitionOptions,
): () => void {
  const id = nextTokenId++;
  const capMs = Math.max(
    16,
    Math.min(1200, Math.round(options?.maxDurationMs ?? DEFAULT_LAYOUT_TRANSITION_CAP_MS)),
  );
  let released = false;

  const release = () => {
    if (released) return;
    released = true;
    const entry = activeTokens.get(id);
    if (!entry) return;
    if (entry.timer !== null) {
      clearTimeout(entry.timer);
    }
    activeTokens.delete(id);
    notifyIfChanged();
  };

  const timer =
    typeof setTimeout === 'function'
      ? setTimeout(() => {
          release();
        }, capMs)
      : null;

  activeTokens.set(id, { source, timer });
  notifyIfChanged();
  return release;
}

/**
 * 在切换会话或同步投影 RightSide / 悬浮看板几何状态瞬间举起 1 帧待探测旗帜，
 * 防止时间线在同帧布局副作用登记弹簧动画之前抢跑挂载。
 *
 * @remarks
 * - 若 1 帧内有真实动画调用 {@link beginLayoutTransition}，门禁会无缝维持活跃直至全部动画完成；
 * - 若 1 帧内没有任何布局几何动画启动（如目标会话与上一会话的右侧栏/悬浮看板状态一致），
 *   旗帜在下一绘制帧自动落下，零多余停顿。
 */
export function armPendingLayoutTransition(
  options?: ArmPendingLayoutTransitionOptions,
): () => void {
  if (!isBrowserAsyncRenderRuntime()) {
    return () => {};
  }

  clearPendingProbeHandles();
  const frames = Math.max(1, Math.floor(options?.frames ?? 1));
  const maxWaitMs = Math.max(16, Math.round(options?.maxWaitMs ?? DEFAULT_PENDING_LAYOUT_PROBE_MS));

  pendingArmed = true;
  notifyIfChanged();

  let remaining = frames;
  const step = () => {
    pendingRafId = null;
    if (!pendingArmed) return;
    remaining -= 1;
    if (remaining > 0) {
      pendingRafId = window.requestAnimationFrame(step);
      return;
    }
    disarmPendingProbe();
  };

  pendingRafId = window.requestAnimationFrame(step);
  pendingFallbackTimer = setTimeout(() => {
    disarmPendingProbe();
  }, maxWaitMs);

  return disarmPendingProbe;
}

/**
 * 同步查询当前是否存在尚未结束的工作台右侧布局 / 悬浮看板动画（或待探测期）。
 */
export function isLayoutTransitionActive(): boolean {
  return computeActive();
}

/**
 * 订阅工作台布局动画门禁的活跃态跃迁（仅在 `true ↔ false` 切换时回调）。
 */
export function subscribeLayoutTransition(listener: (active: boolean) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * `[Renderer]` 订阅工作台布局过渡门禁活跃状态的轻量 Hook。
 *
 * @remarks
 * 渲染期同步读取最新状态、仅在活跃布尔值翻转时触发单次重渲染，
 * 且仅依赖 `useState` / `useEffect`，兼容真实 React DOM 与轻量 Hook 测试沙箱。
 */
export function useLayoutTransitionActive(): boolean {
  const [, bump] = React.useState(0);
  React.useEffect(() => {
    return subscribeLayoutTransition(() => {
      bump((v) => v + 1);
    });
  }, []);
  return isLayoutTransitionActive();
}

/**
 * 清空全局布局动画门禁状态与定时器（仅用于测试隔离）。
 *
 * @internal
 */
export function resetLayoutTransitionGateForTests(): void {
  clearPendingProbeHandles();
  pendingArmed = false;
  for (const entry of activeTokens.values()) {
    if (entry.timer !== null) {
      clearTimeout(entry.timer);
    }
  }
  activeTokens.clear();
  notifyIfChanged();
}

/**
 * `[Renderer]` 活跃原生 Electron 浏览器（`WebContentsView`）客户区视口矩形注册表与几何避让/碰撞纯函数（`bugs/0156`）。
 *
 * @remarks
 * - 仅在 Electron 原生浏览器桥接可用、表面未遮挡且已挂载真实页面时登记当前可见的客户区矩形；
 * - 独立于 `useBrowserStore` 以外部快照订阅（`useSyncExternalStore`）对外暴露，确保高频 `ResizeObserver`
 *   边界更新绝不触发无关业务组件重渲染；
 * - 提供 HoverCard 所需的右侧动态 `collisionPadding` 避让计算与 AABB 外扩碰撞判定。
 */

import * as React from 'react';
import type { BrowserPaneKey } from '@shared/types/browser';

// ==============================
// 导出客户区矩形模型与几何避让纯函数
// ==============================

/** 相对主窗口客户区坐标系的二维矩形（CSS 像素）。 */
export interface ClientRectBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

/** 供 Floating UI / Base UI `Positioner` 消费的四向碰撞安全边距。 */
export interface CollisionPaddingBox {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

/** 默认 HoverCard 与活跃浏览器碰撞检测的边缘外扩容差（CSS 像素）。 */
export const BROWSER_AABB_TOLERANCE_PX = 4;

/** 为 HoverCard 收紧右侧碰撞边距以避让原生浏览器时，浏览器左侧所需保留的最小可用走廊宽度（CSS 像素）。 */
export const DEFAULT_BROWSER_AVOIDANCE_MIN_CORRIDOR_PX = 380;

/**
 * 判定两个客户区矩形在给定容差（默认 `4px`）外扩下是否相交（AABB 碰撞检测）。
 */
export function rectsIntersect(
  a: ClientRectBox,
  b: ClientRectBox,
  marginPx: number = BROWSER_AABB_TOLERANCE_PX,
): boolean {
  if (a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) {
    return false;
  }
  const margin = Number.isFinite(marginPx) ? Math.max(0, marginPx) : 0;
  return (
    a.left < b.right + margin &&
    a.right > b.left - margin &&
    a.top < b.bottom + margin &&
    a.bottom > b.top - margin
  );
}

/**
 * 判定目标浮层矩形是否与任一活跃原生浏览器视口矩形相交。
 */
export function intersectsAnyRect(
  target: ClientRectBox,
  rects: readonly ClientRectBox[],
  marginPx: number = BROWSER_AABB_TOLERANCE_PX,
): boolean {
  if (rects.length === 0) return false;
  for (const rect of rects) {
    if (rectsIntersect(target, rect, marginPx)) {
      return true;
    }
  }
  return false;
}

/**
 * 计算避让右侧活跃原生浏览器视口的动态 `collisionPadding`。
 *
 * @remarks
 * - 当触发锚点位于右侧活跃浏览器左边界之左，且浏览器左侧对话/侧栏走廊宽度足以完整容纳卡片
 *   （`browserLeft - basePadding >= minCorridorWidthPx`）时，收紧 `right` 碰撞边距使 Floating UI
 *   优先在左侧走廊内翻转/左移落位，尽量零开销留在主窗口 DOM；
 * - 若窄屏或 3/4 屏 Sheet 导致左侧走廊不足以放下卡片，保持标准四向 `basePadding`，不挤压卡片宽度，
 *   后续由 AABB 检测无缝分流至同进程透明子窗口 Portal 浮于活浏览器之上。
 */
export function computeBrowserAvoidanceCollisionPadding(params: {
  readonly triggerRect: Pick<ClientRectBox, 'left' | 'right'> | null | undefined;
  readonly browserRects: readonly ClientRectBox[];
  readonly viewportWidth: number;
  readonly basePadding?: number;
  readonly gapPx?: number;
  readonly minCorridorWidthPx?: number;
}): CollisionPaddingBox {
  const basePadding = params.basePadding ?? 12;
  const gapPx = params.gapPx ?? 8;
  const minCorridorWidthPx =
    params.minCorridorWidthPx ?? DEFAULT_BROWSER_AVOIDANCE_MIN_CORRIDOR_PX;

  const fallback: CollisionPaddingBox = {
    top: basePadding,
    right: basePadding,
    bottom: basePadding,
    left: basePadding,
  };

  if (
    !params.triggerRect ||
    params.browserRects.length === 0 ||
    !Number.isFinite(params.viewportWidth) ||
    params.viewportWidth <= 0
  ) {
    return fallback;
  }

  let blockingBrowserLeft = Number.POSITIVE_INFINITY;
  for (const rect of params.browserRects) {
    if (rect.width <= 0 || rect.height <= 0) continue;
    // 仅当触发锚点位于该浏览器视口左侧时尝试向右界避让
    if (params.triggerRect.right <= rect.left + 2) {
      blockingBrowserLeft = Math.min(blockingBrowserLeft, rect.left);
    }
  }

  if (!Number.isFinite(blockingBrowserLeft)) {
    return fallback;
  }

  const availableLeftCorridor = blockingBrowserLeft - basePadding - gapPx;
  if (availableLeftCorridor < minCorridorWidthPx) {
    return fallback;
  }

  const avoidRightPadding = Math.max(
    basePadding,
    Math.ceil(params.viewportWidth - blockingBrowserLeft + gapPx),
  );
  return {
    top: basePadding,
    right: avoidRightPadding,
    bottom: basePadding,
    left: basePadding,
  };
}

// ==============================
// 导出活跃原生浏览器矩形外部 Store 与 Hook
// ==============================

const activeRectsByPane = new Map<BrowserPaneKey, ClientRectBox>();
const listeners = new Set<() => void>();
let cachedSnapshot: readonly ClientRectBox[] = [];

function rebuildSnapshot(): void {
  cachedSnapshot = Array.from(activeRectsByPane.values());
  for (const listener of listeners) {
    listener();
  }
}

function rectsEqual(a: ClientRectBox | undefined, b: ClientRectBox): boolean {
  if (!a) return false;
  return (
    a.left === b.left &&
    a.top === b.top &&
    a.right === b.right &&
    a.bottom === b.bottom &&
    a.width === b.width &&
    a.height === b.height
  );
}

/**
 * 登记或清除指定右侧分栏当前可见的原生 `WebContentsView` 客户区矩形。
 */
export function setActiveNativeBrowserRect(
  paneKey: BrowserPaneKey,
  rect: ClientRectBox | null,
): void {
  if (!rect || rect.width <= 0 || rect.height <= 0) {
    if (!activeRectsByPane.has(paneKey)) return;
    activeRectsByPane.delete(paneKey);
    rebuildSnapshot();
    return;
  }
  const normalized: ClientRectBox = {
    left: Math.round(rect.left),
    top: Math.round(rect.top),
    right: Math.round(rect.right),
    bottom: Math.round(rect.bottom),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };
  if (rectsEqual(activeRectsByPane.get(paneKey), normalized)) {
    return;
  }
  activeRectsByPane.set(paneKey, normalized);
  rebuildSnapshot();
}

/** 返回当前所有可见活跃原生浏览器的客户区矩形快照。 */
export function getActiveNativeBrowserRects(): readonly ClientRectBox[] {
  return cachedSnapshot;
}

/** 订阅活跃原生浏览器视口矩形列表变化，返回幂等注销函数。 */
export function subscribeActiveNativeBrowserRects(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** React Hook：响应式订阅当前所有活跃可见原生浏览器的客户区矩形列表。 */
export function useActiveNativeBrowserRects(): readonly ClientRectBox[] {
  return React.useSyncExternalStore(
    subscribeActiveNativeBrowserRects,
    getActiveNativeBrowserRects,
    getEmptyRectsSnapshot,
  );
}

/**
 * 清空活跃原生浏览器矩形注册表（仅限单元测试清理）。
 *
 * @internal
 */
export function resetActiveNativeBrowserRectsForTests(): void {
  if (activeRectsByPane.size === 0) return;
  activeRectsByPane.clear();
  rebuildSnapshot();
}

// ==============================
// 私有常量快照
// ==============================

const EMPTY_RECTS: readonly ClientRectBox[] = [];

function getEmptyRectsSnapshot(): readonly ClientRectBox[] {
  return EMPTY_RECTS;
}

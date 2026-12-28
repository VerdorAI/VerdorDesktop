/**
 * `[Renderer]` 实况看板布局形态判定（内嵌 / 独立占列 / 窄屏覆层）与列宽钳制纯计算模块。
 *
 * @remarks
 * 对应设计见 `design/0011` 与 `design/0008`；统一管理桌面媒体查询订阅、悬浮看板宽度范围（`300–520px`）
 * 以及对话主区右侧所需让出的独立占列宽度。
 */

import { useSyncExternalStore } from 'react';

// ==============================
// 私有桌面断点查询
// ==============================

const desktopQuery = '(min-width: 768px)';

// ==============================
// 导出布局常量
// ==============================

/** 主画布滚动条与右侧悬浮面板（`RSide`）或窗口右缘之间的呼吸间距（像素）。 */
export const FLOATING_SCROLLBAR_EDGE_INSET_PX = 8;

/** 悬浮实况看板卡片右缘距 `Left Side` 右边界的总留白（8px 外隙 + 6px 滚动条 + 10px 内隙 = 24px）。 */
export const FLOATING_BOARD_RIGHT_GUTTER_PX = 24;

// ==============================
// 私有媒体查询订阅器
// ==============================

function subscribeDesktop(onChange: () => void) {
  const query = window.matchMedia(desktopQuery);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

// ==============================
// 导出断点 Hook 与布局度量计算
// ==============================

/**
 * `[Renderer]` 订阅视口宽度是否达到桌面端悬浮看板最低门槛（`min-width: 768px`）。
 *
 * @returns 达到桌面断点时返回 `true`，窄屏或 SSR 服务端快照返回 `false`
 */
export function useDesktopBoardLayout(): boolean {
  return useSyncExternalStore(subscribeDesktop, () => window.matchMedia(desktopQuery).matches, () => false);
}

/** 钳制悬浮实况看板列宽（`300–520px`，覆盖态封顶 `460px`）。 */
export function clampFloatingBoardWidth(value: number, maxWidth: number): number {
  return Math.round(Math.max(300, Math.min(maxWidth, value)));
}

/** 以窗口宽度约束悬浮能力，以对话可用宽度决定悬浮布局。 */
export function resolveBoardLayout(
  placement: 'embedded' | 'floating',
  chatAvailWidth: number,
  desktop: boolean,
): 'embedded' | 'column' | 'overlay' {
  if (placement === 'embedded' || !desktop) return 'embedded';
  return chatAvailWidth >= 960 ? 'column' : 'overlay';
}

/** 悬浮实况看板当前生效的布局形态、列宽与主画布右侧占列保留宽度。 */
export interface FloatingBoardMetrics {
  /** 解析出的布局形态：`'embedded'` 内嵌右栏、`'column'` 宽屏独立占列、`'overlay'` 窄屏覆盖悬浮。 */
  readonly layout: 'embedded' | 'column' | 'overlay';
  /** 经范围钳制后的有效悬浮看板宽度（像素）。 */
  readonly activeWidthPx: number;
  /** 对话主画布在右侧需要让出的独立占列总像素宽（仅 `'column'` 态非零）。 */
  readonly columnReservePx: number;
}

/**
 * 统一解析悬浮看板的当前布局形态、钳制列宽及独立占列态在对话主区右侧所需让出的占位宽度。
 */
export function resolveFloatingBoardMetrics(params: {
  placement: 'embedded' | 'floating';
  chatAvailWidth: number;
  desktop: boolean;
  widthPx: number;
  draftWidthPx?: number | null;
  rightSideRouteVisible?: boolean;
}): FloatingBoardMetrics {
  const activeRoute = params.rightSideRouteVisible ?? true;
  const layout = activeRoute
    ? resolveBoardLayout(params.placement, params.chatAvailWidth, params.desktop)
    : 'embedded';
  const maxWidth = layout === 'overlay' ? 460 : 520;
  const activeWidthPx = clampFloatingBoardWidth(params.draftWidthPx ?? params.widthPx, maxWidth);
  const columnReservePx =
    layout === 'column' ? activeWidthPx + FLOATING_BOARD_RIGHT_GUTTER_PX : 0;
  return { layout, activeWidthPx, columnReservePx };
}

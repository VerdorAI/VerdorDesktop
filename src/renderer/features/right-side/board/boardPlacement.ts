import { useSyncExternalStore } from 'react';

const desktopQuery = '(min-width: 768px)';

/** 主画布滚动条与右侧悬浮面板（`RSide`）或窗口右缘之间的呼吸间距（像素）。 */
export const FLOATING_SCROLLBAR_EDGE_INSET_PX = 8;

/** 悬浮实况看板卡片右缘距 `Left Side` 右边界的总留白（8px 外隙 + 6px 滚动条 + 10px 内隙 = 24px）。 */
export const FLOATING_BOARD_RIGHT_GUTTER_PX = 24;

function subscribeDesktop(onChange: () => void) {
  const query = window.matchMedia(desktopQuery);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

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

export interface FloatingBoardMetrics {
  readonly layout: 'embedded' | 'column' | 'overlay';
  readonly activeWidthPx: number;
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

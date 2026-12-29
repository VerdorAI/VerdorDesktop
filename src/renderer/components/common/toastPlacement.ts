/**
 * `[Renderer]` 全局统一 Toast 视口（`L-Above` 左下·浮底栏上）纯几何定位与原生浏览器避让计算模块（`design/0099`）。
 *
 * @remarks
 * 保持零 DOM / 零 React 依赖，便于毫秒级单元测试与实机渲染共源校验：
 * - 桌面展开侧栏默认基线对齐真实 `ACTIVITY_BAR_WIDTH (52) + SIDEBAR_WIDTH_DEFAULT (240) = 292px`，
 *   左右各留对称 `10px` 呼吸缝（默认宽 `272px`，拉宽侧栏至 `264..340px` 时舒展至 `296..304px`），零跨缝零侵入主画布；
 * - 完整覆盖全页设置（含 `#/connect` 无活动栏态与 `<768px` 移动端双步抽屉断点）、侧栏收起态（含 `SidebarHoverPeek` 抬升避让）、
 *   窄屏抽屉态（`<1024px`）、移动窄屏顶沿翻转态（`<640px`）以及右侧原生 `WebContentsView` 走廊收口/透明子窗提层判定。
 */

import {
  ACTIVITY_BAR_WIDTH,
  SIDEBAR_WIDTH_DEFAULT,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
} from '@/stores/ui/constants';

// ==============================
// 导出常量、输入与输出几何契约
// ==============================

/** 移动窄屏切顶沿紧凑条的视口宽度阈值（像素）。 */
export const TOAST_MOBILE_TOP_BREAKPOINT_PX = 640;

/** `SettingsModal` 切换为移动端双步抽屉的视口宽度阈值（与 `SettingsModal.tsx` `max-width: 767px` 对齐）。 */
export const TOAST_SETTINGS_DESKTOP_BREAKPOINT_PX = 768;

/** 工作台窄屏侧栏抽屉断点（与 `WorkbenchShell.tsx` `NARROW_VIEWPORT_BREAKPOINT = 1024` 对齐）。 */
export const TOAST_NARROW_WORKBENCH_BREAKPOINT_PX = 1024;

/** 桌面全页设置左侧 `SettingsNav` 固定宽度（像素，与 `SettingsNav.tsx` `w-[240px]` 对齐）。 */
export const TOAST_SETTINGS_NAV_WIDTH_PX = 240;

/** Toast 停泊在侧栏底栏上方时的水平对称边距（像素）。 */
export const TOAST_NAV_EDGE_GAP_PX = 10;

/** Toast 在侧栏展开态下的底沿高度偏移（像素，留出底部 `NodeSwitcher` 与设置入口）。 */
export const TOAST_ABOVE_FOOTER_BOTTOM_PX = 58;

/** Toast 在侧栏收起且 `SidebarHoverPeek` 浮卡滑出时的底沿抬升高度（像素：完整露出底部 10px 外距 + `sidebar-footer` + `ArchiveToggle`）。 */
export const TOAST_ABOVE_PEEK_FOOTER_BOTTOM_PX = 104;

/** Toast 与右侧活跃原生浏览器矩形之间保持的最小物理呼吸间距（像素）。 */
export const TOAST_BROWSER_AVOIDANCE_GAP_PX = 8;

/** 为避让右侧活跃原生浏览器允许收窄 Toast 的最小可读宽度（像素）；低于此值时提升至透明子窗。 */
export const TOAST_MIN_READABLE_WIDTH_PX = 220;

/** Toast 视口停泊形态枚举。 */
export type ToastViewportPlacementMode =
  | 'left-above-footer'
  | 'left-settings-nav'
  | 'left-collapsed'
  | 'left-narrow'
  | 'mobile-top';

/** Toast 手势滑动消除方向。 */
export type ToastSwipeDirection = 'left' | 'up';

/** {@link computeToastViewportPlacement} 输入快照。 */
export interface ToastViewportPlacementInput {
  /** 当前窗口视口宽度（像素）。 */
  readonly viewportWidth: number;
  /** 桌面工作台左侧二级侧栏是否展开。 */
  readonly sidebarOpen: boolean;
  /** 桌面工作台左侧二级侧栏当前像素宽度（将自动钳位至 `[220, 340]`）。 */
  readonly sidebarWidth?: number;
  /** 左侧栏收起态下 `SidebarHoverPeek` 预览浮卡是否正处于展开态。 */
  readonly sidebarPeekOpen?: boolean;
  /** 当前路由是否挂载常驻 `52px` 左侧 `ActivityBar`（`/nodes/*` 为 `true`，`/connect` 为 `false`）。 */
  readonly hasActivityBar: boolean;
  /** 全局全页设置模态窗（`SettingsModal`）当前是否打开。 */
  readonly settingsModalOpen: boolean;
  /** 当前是否处于 `/connect` 连接引导路由。 */
  readonly isConnectRoute: boolean;
  /** 右侧活跃可见原生 `WebContentsView` 的最左边界像素值；无可见原生浏览器时传 `null` / `undefined`。 */
  readonly nativeBrowserLeftPx?: number | null;
}

/** {@link computeToastViewportPlacement} 返回的精确像素几何结果。 */
export interface ToastViewportPlacement {
  /** 解析后的停泊形态标识（用于 CSS/测试可观测性）。 */
  readonly mode: ToastViewportPlacementMode;
  /** 停泊锚边：`'bottom'` 向上生长叠层；`'top'`（`<640px` 移动态）翻转向下生长叠层。 */
  readonly anchorEdge: 'bottom' | 'top';
  /** 视口容器左偏移（像素）。 */
  readonly left: number;
  /** 视口容器右偏移（像素，仅 `mobile-top` 满宽模式提供）。 */
  readonly right?: number;
  /** 视口容器底偏移（像素，`anchorEdge === 'bottom'` 时提供）。 */
  readonly bottom?: number;
  /** 是否在 `bottom` 上叠加界面大字号自适应补偿（`L-Above` 停于 `NodeSwitcher` 上方时启用）。 */
  readonly applyFontScaleBottomOffset: boolean;
  /** 视口容器顶偏移（像素，`anchorEdge === 'top'` 时提供）。 */
  readonly top?: number;
  /** 视口容器计算宽度（像素；`mobile-top` 模式按 `viewportWidth - 24` 给出）。 */
  readonly width: number;
  /** 配套拖拽手势消除方向。 */
  readonly swipeDirection: ToastSwipeDirection;
  /** 是否因与右侧活跃原生 `WebContentsView` 碰撞且走廊 `< 220px` 需要提升至透明子窗口。 */
  readonly useOverlayPortal: boolean;
}

// ==============================
// 导出纯几何定位计算函数
// ==============================

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

/**
 * 计算全局统一 Toast 视口在任意路由、侧栏宽度、设置开合与原生浏览器场景下的精确几何定位（`design/0099`）。
 */
export function computeToastViewportPlacement(
  input: ToastViewportPlacementInput,
): ToastViewportPlacement {
  const vw = Number.isFinite(input.viewportWidth) && input.viewportWidth > 0
    ? Math.round(input.viewportWidth)
    : 1280;
  const clampedSidebarWidth = clampNumber(
    input.sidebarWidth ?? SIDEBAR_WIDTH_DEFAULT,
    SIDEBAR_WIDTH_MIN,
    SIDEBAR_WIDTH_MAX,
  );
  const browserLeft =
    typeof input.nativeBrowserLeftPx === 'number' &&
    Number.isFinite(input.nativeBrowserLeftPx) &&
    input.nativeBrowserLeftPx > 0
      ? Math.round(input.nativeBrowserLeftPx)
      : null;

  // 1. 移动窄屏（< 640px）：翻转至顶部紧凑条，避开底部虚拟键盘与输入舱
  if (vw < TOAST_MOBILE_TOP_BREAKPOINT_PX) {
    const mobileWidth = Math.max(200, vw - 24);
    return {
      mode: 'mobile-top',
      anchorEdge: 'top',
      left: 12,
      right: 12,
      top: 12,
      applyFontScaleBottomOffset: false,
      width: mobileWidth,
      swipeDirection: 'up',
      useOverlayPortal: false,
    };
  }

  let base: Omit<ToastViewportPlacement, 'useOverlayPortal'>;

  // 2. 全页设置桌面态（>= 768px）：严格对齐设置左导览轴线（工作台 52+240=292px -> 272px；#/connect 无活动栏 240px -> 220px）
  if (input.settingsModalOpen && vw >= TOAST_SETTINGS_DESKTOP_BREAKPOINT_PX) {
    const totalNavWidth =
      !input.isConnectRoute && input.hasActivityBar
        ? ACTIVITY_BAR_WIDTH + TOAST_SETTINGS_NAV_WIDTH_PX
        : TOAST_SETTINGS_NAV_WIDTH_PX;
    base = {
      mode: 'left-settings-nav',
      anchorEdge: 'bottom',
      left: TOAST_NAV_EDGE_GAP_PX,
      bottom: TOAST_ABOVE_FOOTER_BOTTOM_PX,
      applyFontScaleBottomOffset: true,
      width: Math.max(200, totalNavWidth - TOAST_NAV_EDGE_GAP_PX * 2),
      swipeDirection: 'left',
    };
  } else if (
    vw < TOAST_NARROW_WORKBENCH_BREAKPOINT_PX ||
    input.isConnectRoute ||
    !input.hasActivityBar
  ) {
    // 3. 窄屏抽屉态（640..1023px）或无常驻活动栏路由（#/connect）
    base = {
      mode: 'left-narrow',
      anchorEdge: 'bottom',
      left: 14,
      bottom: 14,
      applyFontScaleBottomOffset: false,
      width: Math.min(324, Math.max(220, vw - 28)),
      swipeDirection: 'left',
    };
  } else if (input.sidebarOpen) {
    // 4. 桌面工作台侧栏展开态（L-Above：对称嵌合 52 + sidebarWidth 导航列，露出底部 NodeSwitcher 与设置钮）
    const navColumnWidth = ACTIVITY_BAR_WIDTH + clampedSidebarWidth;
    const width = Math.round(clampNumber(navColumnWidth - TOAST_NAV_EDGE_GAP_PX * 2, 248, 304));
    base = {
      mode: 'left-above-footer',
      anchorEdge: 'bottom',
      left: TOAST_NAV_EDGE_GAP_PX,
      bottom: TOAST_ABOVE_FOOTER_BOTTOM_PX,
      applyFontScaleBottomOffset: true,
      width,
      swipeDirection: 'left',
    };
  } else if (input.sidebarPeekOpen) {
    // 5a. 桌面工作台侧栏收起且 Hover Peek 预览卡滑出：对称内嵌于预览浮卡（left=62, width=clampedSidebarWidth）内部且完整露出底部 ArchiveToggle 与 NodeSwitcher
    const peekCardLeft = ACTIVITY_BAR_WIDTH + TOAST_NAV_EDGE_GAP_PX;
    base = {
      mode: 'left-collapsed',
      anchorEdge: 'bottom',
      left: peekCardLeft + TOAST_NAV_EDGE_GAP_PX,
      bottom: TOAST_ABOVE_PEEK_FOOTER_BOTTOM_PX,
      applyFontScaleBottomOffset: true,
      width: Math.max(200, Math.round(clampedSidebarWidth - TOAST_NAV_EDGE_GAP_PX * 2)),
      swipeDirection: 'left',
    };
  } else {
    // 5b. 桌面工作台侧栏收起常态：紧贴 52px 活动栏右侧
    base = {
      mode: 'left-collapsed',
      anchorEdge: 'bottom',
      left: ACTIVITY_BAR_WIDTH + TOAST_NAV_EDGE_GAP_PX,
      bottom: 14,
      applyFontScaleBottomOffset: false,
      width: Math.min(324, Math.max(220, vw - (ACTIVITY_BAR_WIDTH + TOAST_NAV_EDGE_GAP_PX) - 16)),
      swipeDirection: 'left',
    };
  }

  // 原生 Electron WebContentsView 走廊避让与按需透明子窗提层判定（P1-6）
  if (browserLeft !== null && base.left + base.width > browserLeft - TOAST_BROWSER_AVOIDANCE_GAP_PX) {
    const availableCorridor = browserLeft - base.left - TOAST_BROWSER_AVOIDANCE_GAP_PX;
    if (availableCorridor >= TOAST_MIN_READABLE_WIDTH_PX) {
      return {
        ...base,
        width: Math.floor(availableCorridor),
        useOverlayPortal: false,
      };
    }
    return {
      ...base,
      useOverlayPortal: true,
    };
  }

  return {
    ...base,
    useOverlayPortal: false,
  };
}

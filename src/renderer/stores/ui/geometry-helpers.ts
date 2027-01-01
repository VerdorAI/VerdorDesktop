/**
 * `[Renderer]` 浮动壳层几何走廊计算、遮挡判定、会话状态指示与主题 DOM 同步辅助函数。
 */

import { syncSyntaxPalette } from '@/lib/syntax-palette';
import {
  CHAT_CONTENT_HORIZONTAL_GUTTER_PX,
  ACTIVITY_BAR_WIDTH,
  CHAT_CONTENT_WIDTH_DEFAULT,
  CHAT_CONTENT_WIDTH_MAX,
  CHAT_CONTENT_WIDTH_MIN,
  FLOATING_EDGE_GAP,
  MOBILE_BREAKPOINT_PX,
  PLUGIN_SHEET_WIDTH_RATIO_DEFAULT,
  PLUGIN_SHEET_WIDTH_RATIO_MAX,
  PLUGIN_SHEET_WIDTH_RATIO_MIN,
  RIGHT_BASE_CHAT_MIN_RESERVE,
  RIGHT_BASE_WIDTH_MAX,
  RIGHT_INLINE_DETAIL_MIN_WIDTH,
  RIGHT_MIN_WIDTH,
  SHEET_LEFT_RESERVE_MAX,
  SHEET_LEFT_RESERVE_MIN,
  SHEET_LEFT_RESERVE_RATIO,
  SIDEBAR_WIDTH_DEFAULT,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  SPLIT_RATIO_DEFAULT,
} from './constants';
import type {
  ColorPalette,
  MotionMode,
  OverlayOcclusionSnapshot,
  ResolvedMotionMode,
  ResolvedTheme,
  SidebarSessionIndicator,
  ThemeMode,
} from './types';

// ==============================
// 导出布局几何计算辅助函数
// ==============================

/**
 * 计算右侧 3/4 屏自适应 Sheet 展开时必须在视口左侧保留的 1/4 安全走廊宽度（`design/0008 §1`）。
 *
 * @remarks
 * 计算公式为 `clamp(round(viewportWidth * 0.25), 88, 560)`，且从不额外叠加左侧 Sidebar 宽度，
 * 以确保在各主流分辨率下都能提供约 75% 视口宽度的沉浸式审阅体验。
 *
 * @param viewportWidth - 当前视口总宽度（像素）
 * @returns 限幅在 `[88, 560]` 之间的左侧安全保留宽度（像素）
 */
export function computeSheetLeftReserve(viewportWidth: number): number {
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return SHEET_LEFT_RESERVE_MIN;
  }
  return clamp(
    Math.round(viewportWidth * SHEET_LEFT_RESERVE_RATIO),
    SHEET_LEFT_RESERVE_MIN,
    SHEET_LEFT_RESERVE_MAX,
  );
}

/**
 * 计算右侧 Sheet 左侧保留安全宽度的旧版函数。
 *
 * @deprecated 请直接调用 {@link computeSheetLeftReserve}。
 * @param viewportWidth - 当前视口总宽度（像素）
 * @returns 限幅后的左侧保留宽度（像素）
 */
export function computeAdaptiveReserve(viewportWidth: number): number {
  return computeSheetLeftReserve(viewportWidth);
}

/**
 * 计算右侧浮层在 Sheet 展开模式下允许达到的动态最大像素宽度。
 *
 * @remarks
 * 公式为 `max(RIGHT_MIN_WIDTH(340), vw - computeSheetLeftReserve(vw) - FLOATING_EDGE_GAP(10))`，
 * 保证左侧至少留出 `88px` 的点击空白收起安全走廊，且完全独立于 Sidebar 是否展开。
 *
 * @param viewportWidth - 当前视口总宽度（像素）
 * @param _sidebarOpen - 预留参数，不参与计算
 * @param _sidebarWidth - 预留参数，不参与计算
 * @returns 动态 Sheet 最大宽度（像素，恒不低于 `340`）
 */
export function computeSheetMaxWidth(
  viewportWidth: number,
  _sidebarOpen?: boolean,
  _sidebarWidth?: number,
): number {
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return RIGHT_MIN_WIDTH;
  }
  const reserve = computeSheetLeftReserve(viewportWidth);
  return Math.max(
    RIGHT_MIN_WIDTH,
    Math.round(viewportWidth - reserve - FLOATING_EDGE_GAP),
  );
}

/**
 * 根据插件声明的 `defaultWidthRatio`（先钳位到 `[0.45, 0.80]`）计算插件 Sheet 的默认像素宽度。
 *
 * @remarks
 * 最终结果严格约束在 `[RIGHT_MIN_WIDTH(340), sheetMax]` 之间，保证不侵占左侧 `>= 88px` 外部点击收起区。
 *
 * @param viewportWidth - 当前视口总宽度（像素）
 * @param defaultWidthRatio - 插件声明的理想视口宽比
 * @returns 限幅后的插件 Sheet 默认像素宽度
 */
export function computePluginDefaultSheetWidth(
  viewportWidth: number,
  defaultWidthRatio?: number | null,
): number {
  const sheetMax = computeSheetMaxWidth(viewportWidth);
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return RIGHT_MIN_WIDTH;
  }
  const clampedRatio = clampPluginSheetWidthRatioLocal(defaultWidthRatio);
  const desired = Math.round(viewportWidth * clampedRatio);
  return Math.max(RIGHT_MIN_WIDTH, Math.min(sheetMax, desired));
}

/** 图标栏始终驻留；只有二级导航计入可折叠宽度。仅用于非抽屉布局。 */
function desktopNavigationWidth(open: boolean, width: number): number {
  return ACTIVITY_BAR_WIDTH + (open ? clamp(width, SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_MAX) : 0);
}

/**
 * 计算右侧基础面板在当前视口下允许拖拽拉伸的动态最大宽度（像素）。
 *
 * @remarks
 * - 桌面宽屏（`>= 1024px`）同时受以下三项约束：
 *   1. 全局安全上限 {@link RIGHT_BASE_WIDTH_MAX}；
 *   2. 自适应 Sheet 上限 {@link computeSheetMaxWidth}；
 *   3. 扣除左侧边栏走廊与 {@link RIGHT_BASE_CHAT_MIN_RESERVE} 主对话最小留白后的剩余预算；
 * - 窄屏（`< 1024px`）下主对话安全走廊归零，上限与 `sheetMax` 对齐；
 * - 结果恒不低于 {@link RIGHT_MIN_WIDTH}（`340px`）。
 *
 * @param viewportWidth - 当前视口总宽度（像素）
 * @param sidebarOpen - 左侧导航栏是否处于桌面固定展开态
 * @param sidebarWidth - 左侧导航栏当前宽度（像素）
 * @returns 动态基础最大宽度（像素）
 */
export function computeRightBaseMaxWidth(
  viewportWidth: number,
  sidebarOpen = false,
  sidebarWidth = SIDEBAR_WIDTH_DEFAULT,
): number {
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return RIGHT_BASE_WIDTH_MAX;
  }
  const sheetMax = computeSheetMaxWidth(viewportWidth);
  if (viewportWidth < 1024) {
    return Math.max(RIGHT_MIN_WIDTH, Math.min(RIGHT_BASE_WIDTH_MAX, sheetMax));
  }
  const leftInset = desktopNavigationWidth(sidebarOpen, sidebarWidth);
  const chatBudgetMax = Math.round(
    viewportWidth - leftInset - RIGHT_BASE_CHAT_MIN_RESERVE - FLOATING_EDGE_GAP,
  );
  return Math.max(
    RIGHT_MIN_WIDTH,
    Math.min(RIGHT_BASE_WIDTH_MAX, sheetMax, chatBudgetMax),
  );
}

/**
 * 解析右侧基础面板在给定视口与侧栏状态下的实际生效宽度（像素）。
 *
 * @remarks
 * 当窗口从超宽屏缩小至较窄桌面视口时，自动将持久化的 `rightBaseWidth` 临时钳制至
 * {@link computeRightBaseMaxWidth}，确保主对话区不被挤压，同时不覆写用户偏好原值。
 */
export function resolveEffectiveRightBaseWidth(params: {
  readonly rightBaseWidth: number;
  readonly viewportWidth?: number;
  readonly sidebarOpen?: boolean;
  readonly sidebarWidth?: number;
}): number {
  const vw = params.viewportWidth;
  if (typeof vw === 'number' && Number.isFinite(vw) && vw > 0) {
    const maxBase = computeRightBaseMaxWidth(
      vw,
      vw < 1024 ? false : Boolean(params.sidebarOpen),
      params.sidebarWidth ?? SIDEBAR_WIDTH_DEFAULT,
    );
    return clamp(params.rightBaseWidth, RIGHT_MIN_WIDTH, maxBase);
  }
  return clamp(params.rightBaseWidth, RIGHT_MIN_WIDTH, RIGHT_BASE_WIDTH_MAX);
}

/**
 * 判断右侧基础面板当前有效宽度是否已达到宽屏内嵌直显阈值（列表 + 详情平铺双栏）。
 *
 * @remarks
 * 移动端视口（`< MOBILE_BREAKPOINT_PX`）恒返回 `false`，继续保留移动全屏推进式 Sheet。
 *
 * @param effectiveBaseWidth - 经视口约束后的右侧基础面板有效宽度（像素）
 * @param viewportWidth - 可选当前视口宽度（像素）
 * @returns 满足内嵌直显条件时返回 `true`
 */
export function isRightInlineDetailWidth(
  effectiveBaseWidth: number,
  viewportWidth?: number,
): boolean {
  if (
    typeof viewportWidth === 'number' &&
    Number.isFinite(viewportWidth) &&
    viewportWidth > 0 &&
    viewportWidth < MOBILE_BREAKPOINT_PX
  ) {
    return false;
  }
  return (
    Number.isFinite(effectiveBaseWidth) &&
    effectiveBaseWidth >= RIGHT_INLINE_DETAIL_MIN_WIDTH
  );
}

/**
 * 结合当前视口宽度、左侧边栏状态与右侧基础宽度，判定右侧面板是否处于宽屏内嵌直显态。
 *
 * @remarks
 * 作为 Store 动作、原生浏览器遮挡协同与文件监听刷新的单一事实源；
 * 省略 `viewportWidth` 时自动探测浏览器 `window.innerWidth`（无窗口测试环境按 `rightBaseWidth` 判定）。
 */
export function isRightBaseInlineDetail(
  state: {
    readonly rightBaseWidth: number;
    readonly sidebarOpen?: boolean;
    readonly sidebarWidth?: number;
  },
  viewportWidth?: number,
): boolean {
  const vw =
    viewportWidth !== undefined
      ? viewportWidth
      : typeof window !== 'undefined' &&
          Number.isFinite(window.innerWidth) &&
          window.innerWidth > 0
        ? window.innerWidth
        : undefined;
  const effectiveBaseWidth = resolveEffectiveRightBaseWidth({
    rightBaseWidth: state.rightBaseWidth,
    viewportWidth: vw,
    sidebarOpen: state.sidebarOpen,
    sidebarWidth: state.sidebarWidth,
  });
  return isRightInlineDetailWidth(effectiveBaseWidth, vw);
}

/**
 * 计算工作台布局：左侧固定导航占宽与右侧浮动面板基础占宽。
 *
 * @remarks
 * 右侧临时弹出的 Sheet 覆层或左侧 Hover Peek 预览不会挤压主画布走廊，避免产生对话流跳动；
 * 当视口宽度小于 `1024px` 窄屏断点时，两侧面板以浮层覆盖形式存在，安全走廊自动归零 `{ left: 0, right: 0 }`。
 *
 * @param params - 包含两侧开关、基础宽度与可选视口宽度（默认 `1440`）的计算输入
 * @returns 底层主画布的左右内边距像素值
 */
export function computeCorridorInsets(params: {
  sidebarOpen: boolean;
  sidebarWidth: number;
  rightOpen: boolean;
  rightBaseWidth: number;
  viewportWidth?: number;
}): { left: number; right: number } {
  const vw = params.viewportWidth ?? 1440;
  if (vw < 1024) {
    return { left: 0, right: 0 };
  }
  const left = desktopNavigationWidth(params.sidebarOpen, params.sidebarWidth);
  const effectiveRightBase = resolveEffectiveRightBaseWidth({
    rightBaseWidth: params.rightBaseWidth,
    viewportWidth: vw,
    sidebarOpen: params.sidebarOpen,
    sidebarWidth: params.sidebarWidth,
  });
  const right = params.rightOpen ? effectiveRightBase + FLOATING_EDGE_GAP : 0;
  return { left, right };
}

// ==============================
// 导出状态指示器与遮挡判定选择器
// ==============================

/**
 * 推导侧边栏单条对话行的唯一互斥状态小圆点优先级。
 *
 * @remarks
 * 严格遵循 `approval_needed` > `running` > `unread` > `idle` 的排他优先级；
 * 当前正在浏览的活跃会话不会展示 `'unread'` 状态点。
 *
 * @param params - 会话标识、待审批数、流式状态与已读序列快照
 * @returns 推导出的唯一状态指示灯类别
 */
export function deriveSidebarSessionIndicator(params: {
  sessionId: string;
  activeSessionId: string | null;
  pendingApprovalCount: number;
  pendingDecisionCount?: number;
  isStreaming: boolean;
  isFailed?: boolean;
  latestSeq: number;
  lastReadSeq: number;
}): SidebarSessionIndicator {
  if (params.pendingApprovalCount > 0 || (params.pendingDecisionCount ?? 0) > 0) {
    return 'approval_needed';
  }
  if (params.isStreaming) return 'running';
  if (params.isFailed) return 'failed';
  if (params.sessionId !== params.activeSessionId && params.latestSeq > params.lastReadSeq) {
    return 'unread';
  }
  return 'idle';
}

/**
 * 汇总判断当前是否存在任一全屏/重遮挡浮层正在遮挡底层原生 Electron `WebContentsView`（`design/0013` · `bugs/0156`）。
 *
 * @remarks
 * - 命令面板、设置悬浮大卡片、编辑会话弹窗、Popover、Modal 或边缘拖拽激活时返回 `true`，
 *   通知宿主执行双缓冲零闪静帧冻结；
 * - 轻量 HoverCard（`hoverCardOpen`）不再触发原生浏览器全局冻结：非重叠态留在主窗口 DOM，
 *   重叠态由同进程透明子窗口 Portal 直接覆盖于活浏览器之上，保持 120fps 连续浏览。
 *
 * @param state - 遮挡信号只读快照
 * @returns 若需要触发全局冻结遮挡则返回 `true`
 */
function isMaximizedPaneShowingBrowser(state: OverlayOcclusionSnapshot): boolean {
  if (state.filePreviewMaximizedPane == null) return false;
  const pane = state.panes[state.filePreviewMaximizedPane];
  return Boolean(pane && !pane.activePluginTabId && pane.activeTab === 'browser');
}

export function selectGlobalOverlayOccluded(state: OverlayOcclusionSnapshot): boolean {
  return (
    state.commandPaletteOpen ||
    Boolean(state.settingsModalOpen) ||
    Boolean(state.editSessionModalId) ||
    (state.filePreviewMaximizedPane != null && !isMaximizedPaneShowingBrowser(state)) ||
    state.popoverOpenCount > 0 ||
    state.modalOpenCount > 0 ||
    state.rightDragging
  );
}

/**
 * 判断右侧指定分栏内的原生嵌入式浏览器是否被全局浮层或兄弟分栏的 Z-25 全高 Sheet 遮挡。
 *
 * @param state - 遮挡信号只读快照
 * @param paneIdx - 目标判断的分栏索引（`0` 或 `1`）
 * @returns 若该分栏上的原生浏览表面被遮挡则返回 `true`
 */
export function selectPaneOccludedForBrowser(
  state: OverlayOcclusionSnapshot,
  paneIdx: 0 | 1,
): boolean {
  if (selectGlobalOverlayOccluded(state)) {
    return true;
  }
  if (state.filePreviewMaximizedPane != null) {
    return state.filePreviewMaximizedPane !== paneIdx;
  }
  if (!state.rightSplit) {
    return false;
  }
  const siblingIdx: 0 | 1 = paneIdx === 0 ? 1 : 0;
  return Boolean(state.panes[siblingIdx]?.sheetOpen);
}

// ==============================
// 导出主题与动效解析与 DOM 同步
// ==============================

/**
 * 解析主题模式配置为实际应用的明暗主题（`'system'` 时回退查询系统媒体特性）。
 *
 * @param theme - 用户配置主题模式
 * @returns 最终解析得到的 `'dark'` 或 `'light'`
 */
export function resolveTheme(theme: ThemeMode): ResolvedTheme {
  if (theme === 'dark' || theme === 'light') return theme;
  return querySystemPrefersDark() ? 'dark' : 'light';
}

/**
 * 解析动效偏好配置为最终应用的动效等级（`'system'` 时读取 `prefers-reduced-motion`）。
 *
 * @param motionMode - 用户配置动效模式
 * @returns 解析后的实际动效级别
 */
export function resolveMotionMode(motionMode: MotionMode): ResolvedMotionMode {
  if (motionMode === 'full' || motionMode === 'reduced' || motionMode === 'off') {
    return motionMode;
  }
  return querySystemPrefersReducedMotion() ? 'reduced' : 'full';
}

/**
 * 将解析后的主题、配色方案、动效等级与窗口离屏可见性同步写入 `document.documentElement` 属性。
 *
 * @remarks
 * - `html[data-palette]` 必须先于 `syncSyntaxPalette()` 写入：代码高亮色板读取的是计算后的
 *   CSS 变量，顺序颠倒会取到上一套配色的旧值；
 * - 当 `isWindowVisible` 为 `false` 时，强制将 `html[data-motion]` 设为 `'off'` 以暂停耗电 CSS 动画；
 * - 在无 DOM 的 Node / Vitest 环境中安全空操作。
 *
 * @param state - 包含有效主题、配色方案、动效等级与窗口可见性的对象
 */
export function syncDocumentThemeAndMotion(state: {
  resolvedTheme: ResolvedTheme;
  colorPalette: ColorPalette;
  resolvedMotionMode: ResolvedMotionMode;
  isWindowVisible: boolean;
}): void {
  if (typeof document === 'undefined' || !document.documentElement) return;
  const root = document.documentElement;
  root.classList.toggle('dark', state.resolvedTheme === 'dark');
  root.dataset.theme = state.resolvedTheme;
  root.dataset.palette = state.colorPalette;
  root.dataset.motion = state.isWindowVisible ? state.resolvedMotionMode : 'off';
  root.dataset.windowVisible = state.isWindowVisible ? 'true' : 'false';
  syncSyntaxPalette(state.resolvedTheme, root);
}

// ==============================
// 导出主对话容器宽度几何解析辅助
// ==============================

/**
 * 读取主对话容器的默认基础最大宽度（像素）。
 *
 * @returns 默认 `740px`
 */
export function getDefaultChatContentWidth(): number {
  return CHAT_CONTENT_WIDTH_DEFAULT;
}

/**
 * 钳制主对话容器宽度至 `[CHAT_CONTENT_WIDTH_MIN, maxWidth]`（像素，四舍五入）。
 *
 * @param value - 目标宽度像素值
 * @param maxWidth - 可选上限（默认 {@link CHAT_CONTENT_WIDTH_MAX}）
 * @returns 钳制后的整数像素值
 */
export function clampChatContentWidth(
  value: number,
  maxWidth: number = CHAT_CONTENT_WIDTH_MAX,
): number {
  const safeMax = Number.isFinite(maxWidth) && maxWidth > 0 ? Math.round(maxWidth) : CHAT_CONTENT_WIDTH_MAX;
  const effectiveMin = Math.min(CHAT_CONTENT_WIDTH_MIN, safeMax);
  if (!Number.isFinite(value)) return effectiveMin;
  return Math.max(effectiveMin, Math.min(safeMax, Math.round(value)));
}

/**
 * {@link resolveChatContentWidthBounds} 的返回结构。
 */
export interface ChatContentWidthBounds {
  /** 当前走廊下允许收缩的最小宽度（像素）。 */
  readonly minWidthPx: number;
  /** 当前走廊下允许扩展的最大宽度（像素，已扣除左右留白与独立占列悬浮看板占位）。 */
  readonly maxWidthPx: number;
  /** 当前走廊是否具备有效拖拽调节空间（至少 24px 可调余量）。 */
  readonly canResize: boolean;
}

/**
 * 基于工作台安全走廊实时计算主对话容器可安全占用的宽度区间，确保绝不与侧栏或悬浮看板重叠挤压。
 */
export function resolveChatContentWidthBounds(params: {
  chatAvailWidth: number;
  floatingBoardColumnReservePx?: number;
}): ChatContentWidthBounds {
  const { chatAvailWidth, floatingBoardColumnReservePx = 0 } = params;
  if (!Number.isFinite(chatAvailWidth) || chatAvailWidth <= 0) {
    return {
      minWidthPx: CHAT_CONTENT_WIDTH_MIN,
      maxWidthPx: CHAT_CONTENT_WIDTH_MAX,
      canResize: true,
    };
  }
  const reserve = Number.isFinite(floatingBoardColumnReservePx)
    ? Math.max(0, floatingBoardColumnReservePx)
    : 0;
  const corridorInnerPx = Math.max(
    0,
    Math.floor(chatAvailWidth - reserve - CHAT_CONTENT_HORIZONTAL_GUTTER_PX),
  );
  const maxWidthPx = Math.min(CHAT_CONTENT_WIDTH_MAX, corridorInnerPx);
  const minWidthPx = Math.min(CHAT_CONTENT_WIDTH_MIN, maxWidthPx);
  const canResize = maxWidthPx - minWidthPx >= 24;
  return { minWidthPx, maxWidthPx, canResize };
}

/**
 * {@link resolveEffectiveChatContentWidth} 的返回结构。
 */
export interface ResolvedChatContentWidth extends ChatContentWidthBounds {
  /** 当前风格默认基础宽度（未拖拽或双击复位基准）。 */
  readonly defaultWidthPx: number;
  /** 经当前安全走廊钳制后的最终生效最大宽度（像素）。 */
  readonly effectiveWidthPx: number;
  /** 当前是否处于拖拽调节中。 */
  readonly isDragging: boolean;
  /** 用户是否已设置自定义宽度（非 `null`）。 */
  readonly isCustomized: boolean;
}

/**
 * 综合默认基础宽度、持久化自定义宽度、实时拖拽草稿宽度与安全走廊边界，解析最终生效宽度。
 */
export function resolveEffectiveChatContentWidth(params: {
  persistedWidthPx: number | null;
  draftWidthPx?: number | null;
  chatAvailWidth?: number;
  floatingBoardColumnReservePx?: number;
}): ResolvedChatContentWidth {
  const defaultWidthPx = getDefaultChatContentWidth();
  const bounds = resolveChatContentWidthBounds({
    chatAvailWidth: params.chatAvailWidth ?? 0,
    floatingBoardColumnReservePx: params.floatingBoardColumnReservePx ?? 0,
  });
  const isDragging = params.draftWidthPx !== null && params.draftWidthPx !== undefined;
  const desiredWidthPx =
    isDragging && params.draftWidthPx !== null && params.draftWidthPx !== undefined
      ? params.draftWidthPx
      : (params.persistedWidthPx ?? defaultWidthPx);

  const effectiveWidthPx =
    bounds.maxWidthPx > 0
      ? Math.max(bounds.minWidthPx, Math.min(bounds.maxWidthPx, Math.round(desiredWidthPx)))
      : clampChatContentWidth(desiredWidthPx, CHAT_CONTENT_WIDTH_MAX);

  return {
    ...bounds,
    defaultWidthPx,
    effectiveWidthPx,
    isDragging,
    isCustomized: params.persistedWidthPx !== null,
  };
}

// ==============================
// 内部数值限幅工具（仅供 UI Store 子模块使用）
// ==============================

/**
 * 将数值四舍五入并限制在 `[min, max]` 闭区间内，非有限数值自动回退为 `min`。
 *
 * @internal
 */
export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

/**
 * 将比例数值保留三位小数并限制在 `[min, max]` 闭区间内，非有限数值自动回退为默认值 `0.52`。
 *
 * @internal
 */
export function clampRatio(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return SPLIT_RATIO_DEFAULT;
  return Math.max(min, Math.min(max, Math.round(value * 1000) / 1000));
}

// ==============================
// 私有环境探测与限幅辅助
// ==============================

// 在几何模块内就地限幅插件宽比，避免与 pane-helpers 产生交叉依赖。
function clampPluginSheetWidthRatioLocal(ratio: number | undefined | null): number {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio)) {
    return PLUGIN_SHEET_WIDTH_RATIO_DEFAULT;
  }
  const clamped = Math.max(
    PLUGIN_SHEET_WIDTH_RATIO_MIN,
    Math.min(PLUGIN_SHEET_WIDTH_RATIO_MAX, ratio),
  );
  return Math.round(clamped * 1000) / 1000;
}

// 探测当前操作系统或浏览器是否处于暗色外观偏好（无窗口环境默认按暗色回退）。
function querySystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return true;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

// 探测当前操作系统或浏览器是否开启了减弱动态效果偏好。
function querySystemPrefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * `[Renderer]` 提供幽篁桌面端悬浮双全高工作台（`WorkbenchShell`）右侧协作面板系统。
 *
 * @remarks
 * 本模块完全运行于 Electron `renderer` 进程或降级 Web 浏览器渲染环境，状态由 `@/stores/ui.store`
 * 驱动；禁止绕过本入口直接依赖内部子组件或辅助实现文件（如 `RightSideCardHeader`、`rightPaneUtils`）。
 * 对应设计与规范见 `design/0006`、`design/0007`、`design/0008`、`design/0009`、`design/0010`、
 * `design/0011`、`design/0012`、`design/0013`、`design/0061`、`design/0063`、`design/0070`、
 * `design/0071`、`design/0078`（v2.1）、`design/0081`、`design/0084`、`design/0090`、`spec/0007`、
 * `spec/0008`、`spec/0015` 及 `incidents/0017`、`incidents/0018`。
 *
 * ## 核心布局与自适应 Sheet 契约
 *
 * - **双全高悬浮与一分二模式**：桌面端悬浮定位在 `top-2.5 right-2.5 bottom-2.5`；开启 `rightSplit` 后渲染上下两张独立
 *   {@link RightSideCard}，容器保留可视溢出以便任一卡片展开 Sheet 时平滑覆写至全高（`zIndex: 25`）并向左拓展；
 * - **3/4 屏自适应 Sheet 宽度**：{@link computeRightCardWidth} 在展开 Sheet 时左侧保留 1/4 视口宽度（钳制于 `[88px, 560px]`）
 *   作为安全退避走廊；插件扩展槽位遵循 `[0.45, 0.80]` 比例钳制，用户手动拖拽记录的 `customSheetWidth` 拥有最高优先级；
 * - **会话级右栏持久化与标签拖曳**：按会话持久化打开标签、分栏与浏览上下文（`design/0063`），并通过
 *   {@link resolveRightTabDropTarget} 支持标签页重排与跨分栏拖曳；
 * - **移动端（`< 768px`）**：自动切换为全屏推进式 Sheet，禁用左缘拖拽调宽、分栏与外部点击收起；
 * - **指针外部自动收起**：{@link useOutsideSheetCollapse} 监听捕获阶段 `mousedown` 并豁免 {@link OUTSIDE_COLLAPSE_EXEMPT_SELECTORS}
 *   白名单浮层（拖拽手柄、命令面板、弹窗、菜单、Popover、HoverCard、Base UI Portal 与 Toast）；
 * - **Keep-Alive 与策略分流**：{@link computeKeepAliveKeys} 为 `terminal`、`browser` 与已打开插件标签维护离屏宿主保活；
 *   内置 `board` / `terminal` 及声明 `locked-compact` 的插件切入时强制缩回基础宽并禁止弹出 Sheet，而 `browser` 与
 *   `git` / `files` / `artifacts` 一样支持自适应宽屏 Sheet，并联动主进程原生 `WebContentsView` 裁切同步与临时让渡（`design/0090`）。
 *
 * ## 核心导出分组
 *
 * - 容器与卡片：{@link RightSideStack}、{@link RightSideCard}、{@link RightModuleLaunchpad}、{@link FloatingBoardOverlay}；
 * - 内置模块槽位：{@link RightGitPane}、{@link RightFilesPane}、{@link RightSideBoardTab}、{@link RightSideTerminalTab}、{@link RightSideBrowserTab}；
 * - 图标与骨架占位：{@link RightModuleIcon}、{@link RightPluginIcon}、{@link SheetContentLoading}；
 * - 展开阶段协同：{@link SheetExpandContext}、{@link useSheetExpandPhase}、{@link useSheetExpandPhaseContext}、
 *   {@link shouldDeferSheetContentOnExpand}、{@link resolveSheetExpandSettleTimeoutMs}、{@link isSheetGeometryTransitionProperty}；
 * - Hooks 与纯计算：{@link useOutsideSheetCollapse}、{@link isOutsideCollapseExemptTarget}、
 *   {@link shouldTriggerBlurTransition}、{@link shouldTriggerSheetItemContentBlur}、{@link splitSheetItemPath}、
 *   {@link computeRightCardWidth}、{@link computeKeepAliveKeys}、{@link computePaneVerticalGeometry}、
 *   {@link resolveRightTabDropTarget}。
 *
 * ## 典型用法
 *
 * ```tsx
 * import { RightSideStack, RIGHT_SIDE_OCCLUSION_EVENT } from '@/features/right-side';
 *
 * // 在 WorkbenchShell 根节点内挂载（需由外层控制路由可见性及实时视口宽度）
 * <RightSideStack
 *   visible={rightSideRouteVisible}
 *   viewportWidth={viewportWidth}
 *   isNarrowViewport={isNarrowViewport}
 *   isMobileViewport={isMobileViewport}
 * />
 * ```
 *
 * ## 错误降级与资源清理契约
 *
 * - 当 Daemon 尚未开启 `GetFileDiff` 或 `ReadWorkspaceFile` 按需接口、或宿主未同步某插件实时运行时实例时，
 *   对应面板自动降级展示已捕获会话快照及友好提示，不抛出未捕获渲染异常；
 * - 组件卸载时会自动清除全局 `mousemove`/`mouseup`/`blur` 拖拽监听、防抖定时器与 `mousedown` 捕获监听器，
 *   并在挂载 `+` 模块菜单的弹出层卸载时主动回退 `popoverOpenCount`，确保宿主 `WebContentsView` 遮挡信号始终配对归零。
 *
 * @packageDocumentation
 */

export {
  RightSideStack,
  RIGHT_SIDE_OCCLUSION_EVENT,
  type RightSideStackProps,
  type RightSideOcclusionEventDetail,
} from './RightSideStack';
export { RightSideCard, type RightSideCardProps } from './RightSideCard';
export { RightModuleLaunchpad, type RightModuleLaunchpadProps } from './RightModuleLaunchpad';
export {
  useOutsideSheetCollapse,
  OUTSIDE_COLLAPSE_EXEMPT_SELECTORS,
  isOutsideCollapseExemptTarget,
  type UseOutsideSheetCollapseOptions,
} from './useOutsideSheetCollapse';
export { RightGitPane, type RightGitPaneProps } from './RightGitPane';
export { RightFilesPane, type RightFilesPaneProps } from './RightFilesPane';
export { RightSideBoardTab } from './RightSideBoardTab';
export { FloatingBoardOverlay } from './FloatingBoardOverlay';
export { RightSideTerminalTab, type RightSideTerminalTabProps } from './RightSideTerminalTab';
export { RightSideBrowserTab } from './RightSideBrowserTab';
export {
  RightModuleIcon,
  RightPluginIcon,
  type RightModuleIconProps,
  type RightPluginIconProps,
} from './RightModuleIcon';
export {
  shouldTriggerBlurTransition,
  shouldTriggerSheetItemContentBlur,
  splitSheetItemPath,
  computeRightCardWidth,
  computeKeepAliveKeys,
  computePaneVerticalGeometry,
  resolveRightTabDropTarget,
  type RightBlurTransitionSnapshot,
  type ComputeRightCardWidthParams,
  type PaneVerticalGeometry,
  type RightTabDropTarget,
  type RightTabRectSnapshot,
  type RightBoxRect,
  type ResolveRightTabDropTargetParams,
} from './rightSideHelpers';
export {
  SHEET_EXPAND_TRANSITION_MS,
  SHEET_EXPAND_REDUCED_MS,
  SHEET_EXPAND_MOBILE_PAINT_MS,
  SHEET_EXPAND_SETTLE_BUFFER_MS,
  SheetExpandContext,
  useSheetExpandPhase,
  useSheetExpandPhaseContext,
  shouldDeferSheetContentOnExpand,
  resolveSheetExpandSettleTimeoutMs,
  isSheetGeometryTransitionProperty,
  type SheetExpandPhase,
  type SheetExpandContextValue,
  type UseSheetExpandPhaseParams,
} from './sheetExpandPhase';
export {
  SheetContentLoading,
  type SheetContentLoadingProps,
  type SheetLoadingVariant,
} from './SheetContentLoading';

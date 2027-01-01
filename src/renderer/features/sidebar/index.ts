/**
 * `[Renderer]` 提供幽篁桌面端悬浮双全高工作台（`WorkbenchShell`）左侧导航与对话管理模块。
 *
 * @remarks
 * 本模块运行于 Electron `renderer` 进程或纯 Web 降级环境，依赖 TanStack Router 路由上下文以及
 * `@/stores/ui.store`、`@/stores/session.store`、`@/stores/connection.store`、`@/stores/workspace.store`。
 * 外部模块请统一通过本入口导入，避免直接穿透内部文件（如 `projectTreeHelpers`、`AddWorkspaceDialog`）。
 * 对应设计与规范见 `design/0007`（§3.4 侧栏状态分组差异见对账说明）、`design/0016`、`design/0017`、
 * `design/0027`、`design/0082`、`design/0085`、`spec/0007`、`spec/0008`、`incidents/0011`、
 * `incidents/0014`、`incidents/0015` 与 `incidents/0016`。
 *
 * ## 核心布局与侧栏分组排序规则
 *
 * - **四段式固定悬浮结构**：{@link SidebarPanel} 固定悬浮于 `top-2.5 left-2.5 bottom-2.5`（窄屏下切换为左滑抽屉），
 *   顶栏包含 Electron macOS 红绿灯留白（`pl-[68px]`）、窗口拖拽区与右侧「新对话」图标按钮，仅中部 {@link ProjectTree} 使用隐藏滚动条（`no-scrollbar`）承载滚动；
 * - **折叠左缘悬停预览**：桌面端收起主侧栏后挂载 {@link SidebarHoverPeek}，仅在精确指针设备上激活 `10px` 触发热区
 *   （`120ms` 防抖滑入、`220ms` 宽限滑出），且在菜单/弹窗/节点切换器打开时自动锁定挂起收起；
 * - **五级状态流与置顶最高优先级**：{@link ProjectTree} 当前默认通过 {@link buildSidebarStatusSections} 按
 *   `pinned`（已置顶，无论会话处于任何状态均常驻最前）→ `attention`（需处理）→ `running`（进行中）→
 *   `completed_unread`（已完成待查看）→ 静默时间桶（`today` / `week` / `earlier`）组织全局会话并支持项目库过滤；
 *   同时保留按项目分组的纯函数 {@link filterProjectGroups} 与 {@link sortSessionsWithPins}，展示标题通过
 *   {@link resolveSessionDisplayTitle} 按「本地别名 ＞ 原始标题 ＞ 新对话」解析；
 * - **互斥状态圆点顺序**：每条会话按 `approval_needed > running > unread > idle` 渲染状态圆点，置顶 `Pin` 图标严格排在状态圆点之后。
 *
 * ## 核心导出分组
 *
 * - 侧栏容器与预览：{@link SidebarPanel}、{@link SidebarHoverPeek}；
 * - 项目对话树与上下文操作：{@link ProjectTree}、{@link SessionContextMenu}、
 *   {@link StatusColorLegendHoverCard}、{@link SessionDetailHoverCard}、{@link EditSessionModal}；
 * - 节点与工作树辅助：{@link NodeSwitcher}、{@link WorktreeList}；
 * - 状态分层与过滤排序纯函数：{@link buildSidebarStatusSections}、{@link deriveSidebarStatusGroup}、
 *   {@link filterProjectGroups}、{@link sortSessionsWithPins}、{@link resolveSessionDisplayTitle}。
 *
 * ## 典型用法
 *
 * ```tsx
 * import { SidebarPanel, SidebarHoverPeek } from '@/features/sidebar';
 *
 * // 展开态渲染悬浮主侧栏，折叠态渲染左缘悬停预览
 * {sidebarOpen ? (
 *   <SidebarPanel floating onCollapse={() => setSidebarOpen(false)} />
 * ) : (
 *   <SidebarHoverPeek enabled onPinSidebar={() => setSidebarOpen(true)} />
 * )}
 * ```
 *
 * ## 降级与资源清理契约
 *
 * - 纯 Web 模式下，{@link NodeSwitcher} 自动隐去本机 UDS 与临时边车入口，{@link ProjectTree} 在无法调用原生目录弹窗时降级展示手动输入路径对话框；
 * - 组件卸载时自动销毁侧栏宽度拖拽的 `mousemove`/`mouseup`/`blur` 监听、悬停进入/离开定时器、`matchMedia` 监听与右键菜单 Portal 全局捕获事件，并通知父级解除 `overlayLocked` 状态。
 *
 * @packageDocumentation
 */

export { ActivityBar, type ActivityBarProps } from './ActivityBar';
export { SidebarPanel, type SidebarPanelProps } from './SidebarPanel';
export { SidebarSearchInput, type SidebarSearchInputProps } from './SidebarSearchInput';
export { SidebarHoverPeek, type SidebarHoverPeekProps } from './SidebarHoverPeek';
export {
  SessionContextMenu,
  type SessionContextMenuAnchor,
  type SessionContextMenuProps,
} from './SessionContextMenu';
export {
  StatusColorLegendHoverCard,
  type StatusColorLegendHoverCardProps,
} from './StatusColorLegendHoverCard';
export {
  SessionDetailHoverCard,
  type SessionDetailHoverCardProps,
} from './SessionDetailHoverCard';
export { EditSessionModal } from './EditSessionModal';
export {
  ProjectTree,
  SIDEBAR_GROUP_HEADER_GAP_PX,
  SIDEBAR_GROUP_HEADER_HEIGHT_PX,
  SIDEBAR_LIST_PADDING_BOTTOM_PX,
  SIDEBAR_SECTION_GAP_PX,
  SIDEBAR_SESSION_ROW_GAP_PX,
  SIDEBAR_SESSION_ROW_HEIGHT_PX,
  SIDEBAR_ZONE_DIVIDER_GAP_PX,
  buildSidebarStatusSections,
  buildSidebarWorkspaceSections,
  computeStableNameHash,
  deriveSidebarStatusGroup,
  filterProjectGroups,
  flattenSidebarSectionsToVirtualRows,
  formatPrimaryWorkspaceBadgeLabel,
  formatSessionMountBadge,
  hasPendingTimelineDecision,
  matchSessionWorkspacePresets,
  matchesRepoFilter,
  resolveSessionDisplayTitle,
  resolveSessionRepoInfo,
  sortSessionsWithPins,
  type BuildSidebarStatusSectionsOptions,
  type FilterProjectGroupsOptions,
  type FlatSidebarVirtualItem,
  type FlattenedSidebarVirtualLayout,
  type ProjectTreeProps,
  type ResolvedSessionRepoInfo,
  type SessionWorkspaceMatch,
  type SidebarSectionId,
  type SidebarSectionKind,
  type SidebarStatusGroup,
  type SidebarStatusSection,
  type SidebarStatusSessionItem,
  type SidebarWorkspaceGroupId,
} from './ProjectTree';
export {
  classifySidebarCardMoves,
  indicatorToSpineTone,
  resolveSpineFadeTone,
  useSidebarActivePlate,
  useSidebarCardChoreography,
  type SidebarActivePlateHandle,
  type SidebarCardChoreographyResult,
  type SidebarCardLayoutSnapshot,
  type SidebarCardMotionPlan,
  type SidebarCardMotionRole,
  type SidebarHeaderLayoutSnapshot,
  type UseSidebarActivePlateOptions,
  type UseSidebarCardChoreographyOptions,
} from './useSidebarMotion';
export {
  SessionRowHoverActions,
  SidebarSessionRow,
  buildSidebarRowStaticStrings,
  type SessionRowHoverActionsProps,
  type SidebarRowStaticStrings,
  type SidebarSessionRowProps,
} from './SidebarSessionRow';
export {
  SIDEBAR_EDIT_DIFF_ENTER_HOLD_MS,
  SIDEBAR_EDIT_DIFF_EXIT_HOLD_MS,
  SIDEBAR_EDIT_DIFF_REDUCED_HOLD_MS,
  SIDEBAR_EDIT_DIFF_UPDATE_HOLD_MS,
  SidebarEditDiffBadge,
  diffSidebarEditDiffTransition,
  formatCompactDiffCount,
  resolveSidebarEditDiffHoldMs,
  type SidebarEditDiffBadgeProps,
  type SidebarEditDiffSnapshot,
  type SidebarEditDiffTransition,
  type SidebarEditDiffTransitionKind,
} from './SidebarEditDiffBadge';
export {
  SIDEBAR_TAG_ADD_HOLD_MS,
  SIDEBAR_TAG_MAX_BACK_LAYERS,
  SIDEBAR_TAG_REDUCED_HOLD_MS,
  SIDEBAR_TAG_REMOVE_HOLD_MS,
  SIDEBAR_TAG_STACK_MAX_WIDTH_PX,
  SidebarTagStack,
  computeSidebarTagsSignature,
  diffSidebarTagTransition,
  resolveSidebarTagHoldMs,
  toSidebarTagVisualItems,
  type SidebarTagStackProps,
  type SidebarTagTransition,
  type SidebarTagTransitionKind,
  type SidebarTagVisualItem,
} from './SidebarTagStack';
export {
  computeSidebarCardSwayState,
  computeStatusPinnedDropTarget,
  computeWorkspaceSectionPinnedDropTarget,
  computeWorkspaceSectionReorderTarget,
  extractBareWorkspaceSectionId,
  mergeVisiblePinnedOrder,
  mergeVisibleWorkspaceOrder,
  orderWorkspaceSectionsByCustomOrder,
  sanitizeSidebarDragClone,
  type OrderableWorkspaceSection,
  type SidebarDragKind,
  type SidebarPinnedDropTarget,
  type SidebarPinnedRowGeometry,
  type SidebarSectionGeometry,
  type SidebarSessionDragIntent,
} from './sidebarDragHelpers';
export {
  SidebarDragOverlay,
  type SidebarDragOverlayProps,
  type SidebarDragOverlaySession,
} from './SidebarDragOverlay';
export { NodeSwitcher, type NodeSwitcherProps } from './NodeSwitcher';
export { WorktreeList, type WorktreeListProps } from './WorktreeList';

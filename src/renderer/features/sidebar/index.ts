/**
 * `[Renderer]` 提供幽篁桌面端悬浮双全高工作台（`WorkbenchShell`）左侧导航与对话管理模块。
 *
 * @remarks
 * 本模块运行于 Electron `renderer` 进程或纯 Web 降级环境，依赖 TanStack Router 路由上下文以及
 * `@/stores/ui.store`、`@/stores/session.store`、`@/stores/connection.store`、`@/stores/workspace.store`。
 * 外部模块请统一通过本入口导入，避免直接穿透内部文件（如 `projectTreeHelpers`、`AddWorkspaceDialog`）。
 *
 * ## 核心布局与侧栏置顶排序规则
 *
 * - **五段式固定悬浮结构**：{@link SidebarPanel} 固定悬浮于 `top-2.5 left-2.5 bottom-2.5`（窄屏下切换为左滑抽屉），
 *   顶栏包含 Electron macOS 红绿灯留白（`pl-[68px]`）与窗口拖拽区，仅中部 {@link ProjectTree} 使用隐藏滚动条（`no-scrollbar`）承载滚动；
 * - **折叠左缘悬停预览**：桌面端收起主侧栏后挂载 {@link SidebarHoverPeek}，仅在精确指针设备上激活 `10px` 触发热区
 *   （`120ms` 防抖滑入、`220ms` 宽限滑出），且在菜单/弹窗/节点切换器打开时自动锁定挂起收起；
 * - **仅对话维度置顶红线**：{@link filterProjectGroups} 与 {@link sortSessionsWithPins} 严禁项目目录置顶或跨项目重排，
 *   置顶仅发生在项目分组内部（置顶会话按置顶顺序在前，其余会话按更新时间戳倒序排列），展示标题通过 {@link resolveSessionDisplayTitle}
 *   按「本地别名 ＞ 原始标题 ＞ 新对话」解析；
 * - **互斥状态圆点顺序**：每条会话按 `approval_needed > running > unread > idle` 渲染状态圆点，置顶 `Pin` 图标严格排在状态圆点之后。
 *
 * ## 核心导出分组
 *
 * - 侧栏容器与预览：{@link SidebarPanel}、{@link SidebarHoverPeek}；
 * - 项目对话树与上下文操作：{@link ProjectTree}、{@link SessionContextMenu}；
 * - 节点与工作树辅助：{@link NodeSwitcher}、{@link WorktreeList}；
 * - 过滤排序纯函数：{@link filterProjectGroups}、{@link sortSessionsWithPins}、{@link resolveSessionDisplayTitle}。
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

export { SidebarPanel, type SidebarPanelProps } from './SidebarPanel';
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
  buildSidebarStatusSections,
  computeStableNameHash,
  deriveSidebarStatusGroup,
  filterProjectGroups,
  formatSessionMountBadge,
  hasPendingTimelineDecision,
  matchesRepoFilter,
  resolveSessionDisplayTitle,
  sortSessionsWithPins,
  type BuildSidebarStatusSectionsOptions,
  type FilterProjectGroupsOptions,
  type ProjectTreeProps,
  type SidebarStatusGroup,
  type SidebarStatusSection,
  type SidebarStatusSessionItem,
} from './ProjectTree';
export { NodeSwitcher, type NodeSwitcherProps } from './NodeSwitcher';
export { WorktreeList, type WorktreeListProps } from './WorktreeList';

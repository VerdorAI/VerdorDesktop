/**
 * `[Renderer]` 「项目」独立板块与虚拟工作区管控画板（`/nodes/$nodeId/projects`）统一单入口导出模块。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，承载「全部项目」极简项目库与单项目详情页、
 * 全软件统一「标签管理」同屏双栏视图、虚拟工作区三视图管控画板及无 RightSide 原地直聊面板；
 * 外部模块请统一经本入口导入，严禁穿透内部视图或弹窗实现文件。
 * 对应设计与规范见 `design/0016`、`design/0051`、`design/0072`、`design/0076`、`design/0082`、
 * `design/0085`、`spec/0007` 与 `spec/0008`。
 *
 * ## 核心能力分组
 *
 * - **主画布与双栏/直聊视图**：{@link ProjectsCanvas}、{@link TagsSplitView}、
 *   {@link WorkspaceSidebarPanel}、{@link WorkspaceInlineChatPane}；
 * - **跨模块导航入口**：{@link useOpenProjectsHub}；
 * - **工作区聚合与会话归组纯函数**：{@link aggregateWorkspaceStats}、{@link groupWorkspaces}、
 *   {@link resolveWorkspaceMeta}、{@link resolveWorkspaceSessions}、{@link deriveWorkspaceActivityState}。
 *
 * @packageDocumentation
 */

export { ProjectsCanvas } from './ProjectsCanvas';
export { TagsSplitView, type TagsSplitViewProps } from './TagsSplitView';
export { WorkspaceSidebarPanel } from './WorkspaceSidebarPanel';
export { WorkspaceInlineChatPane } from './WorkspaceInlineChatPane';
export { useOpenProjectsHub, type OpenProjectsHubTarget } from './navigation';
export type {
  WorkspaceInlineChatPaneProps,
  WorkspaceSidebarPanelProps,
} from './types';
export {
  aggregateWorkspaceStats,
  buildDefaultChatScopeRepoIds,
  deriveWorkspaceActivityState,
  groupWorkspaces,
  resolveWorkspaceMeta,
  resolveWorkspaceSessions,
  type GroupedWorkspaces,
  type ResolvedWorkspaceMeta,
  type WorkspaceActivityState,
  type WorkspaceAggregatedDiffItem,
  type WorkspaceAggregatedStats,
} from './workspaceCanvasHelpers';

/**
 * `[Renderer]` 项目管理画板（`/nodes/$nodeId/projects`）统一单入口导出模块。
 *
 * @remarks
 * 对应设计与计划见 `design/0072` 与 `plan/0073`；外部模块请统一经本入口导入，
 * 严禁穿透内部视图或弹窗实现文件。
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

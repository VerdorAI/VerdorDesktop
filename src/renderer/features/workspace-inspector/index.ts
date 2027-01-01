/**
 * `[Renderer]` 提供工作区独立检查器（`变更 Diff` / `Worktree` / `检查点` 三标签页）与对应路由视图。
 *
 * @remarks
 * 本模块运行于 Electron `renderer` 进程或纯 Web 降级环境，依赖 TanStack Router 路由上下文与
 * `@/stores/workspace.store`、`@/stores/session.store`、`@/stores/connection.store`、`@/stores/ui.store`。
 * 对应设计与规范见 `design/0006`、`design/0007`、`design/0010`、`spec/0007` 与 `spec/0008`。
 *
 * ## 职责定位与布局边界
 *
 * - **独立路由定位**：主要服务 `/nodes/$nodeId/workspace` 独立全屏路由（{@link WorkspacePage}）以及需要嵌入三标签面板的场景；
 *   日常对话主界面的右侧悬浮协作栈由 `@/features/right-side` 的 `RightSideStack` 负责，`WorkbenchShell` 会在命中 `/workspace` 路由时自动隐藏右侧浮动栈；
 * - **工作区自动探测**：{@link InspectorPanel} 依据当前会话的 `effectiveCwd`（或回退到 `workspaceRoot`）自动触发
 *   `loadWorkspaceGit`，并通过本地 `Ref` 去重避免重复请求。
 *
 * ## 核心导出分组
 *
 * - 面板与页面容器：{@link InspectorPanel}、{@link WorkspacePage}；
 * - 功能标签页组件：{@link GitChangesTab}、{@link WorktreesTab}、{@link CheckpointsTab}。
 *
 * ## 典型用法
 *
 * ```tsx
 * import { WorkspacePage, InspectorPanel } from '@/features/workspace-inspector';
 *
 * // 1. 作为 `/nodes/$nodeId/workspace` 独立路由视图直接挂载
 * <WorkspacePage />
 *
 * // 2. 作为内嵌抽屉面板使用（开启关闭按钮并平铺填充容器）
 * <InspectorPanel surface="flush" onClose={() => setOpen(false)} />
 * ```
 *
 * ## 错误与能力降级契约
 *
 * - 若当前激活的 Harness 不支持 `worktreeIsolation` 或 `checkpointUndo`，{@link WorktreesTab} 与 {@link CheckpointsTab}
 *   均会诚实展示降级原因并禁用不可用按钮（如 `/undo`、`/redo`），避免静默失败；
 * - 异步操作（刷新 Git 状态、清理 Worktree、执行 `/undo` 与 `/redo`）均在组件内部捕获异常并渲染行内错误反馈。
 *
 * @packageDocumentation
 */

export {
  InspectorPanel,
  WorkspacePage,
  type InspectorPanelProps,
  type WorkspacePageProps,
} from './InspectorPanel';
export { GitChangesTab, type GitChangesTabProps } from './GitChangesTab';
export { WorktreesTab, type WorktreesTabProps } from './WorktreesTab';
export { CheckpointsTab, type CheckpointsTabProps } from './CheckpointsTab';
export {
  CheckpointDiffSheet,
  type CheckpointDiffSheetProps,
  type CheckpointDiffTarget,
} from './CheckpointDiffSheet';

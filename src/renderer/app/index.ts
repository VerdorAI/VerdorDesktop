/**
 * `[Renderer]` 幽篁桌面与 Web 渲染进程应用入口、全局运行时协调器与 Hash 路由器总出口。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，负责将顶层错误边界、跨进程/跨适配器状态协调器、
 * 集中式 TanStack Hash 路由树及工作台布局壳层装配为完整的单页应用。
 * 对应设计与规范见 `design/0001`、`design/0005`、`design/0006`、`design/0007`、`design/0008`、
 * `design/0022`、`spec/0007` 与 `spec/0008`。
 *
 * ## 核心模块与导出分组
 *
 * - 应用根组件与错误保护：
 *   - {@link App}：完整渲染进程根组件，内部固定按 `ErrorBoundary → TooltipProvider → Providers → RouterProvider` 装配；
 *   - {@link ErrorBoundary}（{@link ErrorBoundaryProps}）：捕获子树未处理异常，提供脱敏诊断报告复制与重置恢复能力；
 *   - {@link Providers}（{@link ProvidersProps}）：挂载偏好水合、`getVerdorClient()` 下行事件流桥接
 *     以及窗口回焦（`blur`/`focus`/`visibilitychange`）与系统媒体查询监听，卸载时幂等清理全部订阅。
 * - 集中式 Hash 路由树（`./routes`）：
 *   - {@link createVerdorRouter}、{@link router}、{@link DEFAULT_ROUTE_VIEWS}（{@link VerdorRouteViews}）：
 *     装配 `/`、`/connect`、`/nodes/$nodeId`（含 `/`、`sessions/$sessionId`、`workspace`、`settings` 与
 *     `settings/extensions`）等核心路由及能力/断连守卫；
 *   - Search 参数校验器：{@link validateConnectSearch}、{@link validateNodeLayoutSearch}、
 *     {@link validateWorkspaceSearch}、{@link validateSettingsSearch}。
 * - 工作台壳层组件（`./layout`）：
 *   - 重导出 {@link WorkbenchShell}、{@link TitleBar}、{@link WelcomeStage}、{@link StatusBar} 及其 Props；
 *   - {@link WorkbenchShell} 通过右侧 `RightSideStack` 维持 `terminal` 与已注册插件的离线 Keep-Alive
 *     槽位边界，确保页签切换与分栏折叠不销毁有状态终端和扩展实例。
 *
 * @packageDocumentation
 */

export { App } from './App';
export { ErrorBoundary, type ErrorBoundaryProps } from './ErrorBoundary';
export { Providers, type ProvidersProps } from './Providers';
export {
  DEFAULT_ROUTE_VIEWS,
  createVerdorRouter,
  router,
  validateConnectSearch,
  validateNodeLayoutSearch,
  validateProjectsSearch,
  validateSettingsSearch,
  validateWorkspaceSearch,
  type ConnectRouteMode,
  type ConnectSearch,
  type CreateVerdorRouterOptions,
  type NodeDrawerKind,
  type NodeLayoutSearch,
  type ProjectsCanvasMode,
  type ProjectsCanvasTab,
  type ProjectsSearch,
  type SettingsRouteSection,
  type SettingsSearch,
  type WorkspaceRouteTab,
  type WorkspaceSearch,
  type VerdorRouteViews,
  type VerdorRouter,
} from './routes';
export {
  StatusBar,
  TitleBar,
  WelcomeStage,
  WorkbenchShell,
  type StatusBarProps,
  type TitleBarProps,
  type WelcomeStageProps,
  type WorkbenchShellProps,
} from './layout';

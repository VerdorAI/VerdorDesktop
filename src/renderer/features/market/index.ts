/**
 * `[Renderer]` 幽篁「市场」（Market）独立双栏画布与扩展治理功能模块出口。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，承载 `/nodes/$nodeId/market` 路由下的发现目录、
 * 已安装插件/MCP/技能管理、市场源管理与右侧详情抽屉（含内置插件发布阶段与「恢复默认」生命周期、
 * 外部标准目录自动发现审批及凭据写入配置）。
 * 对应设计与规范见 `design/0014`、`design/0028`、`design/0037`、`design/0085`、`design/0087`、
 * `design/0088`、`spec/0005`、`spec/0007` 与 `spec/0008`。
 *
 * ## 核心能力分组
 *
 * - **主画布与侧栏导航**：{@link MarketCanvas}、{@link MarketSidebarPanel}；
 * - **三大主视图**：{@link MarketDiscoverView}、{@link MarketInstalledView}、{@link MarketSourcesView}；
 * - **右侧详情与权限/凭据抽屉**：{@link MarketRSide}。
 *
 * @packageDocumentation
 */

export { MarketCanvas } from './MarketCanvas';
export { MarketSidebarPanel, type MarketSidebarPanelProps } from './MarketSidebarPanel';
export { MarketDiscoverView, type MarketDiscoverViewProps } from './MarketDiscoverView';
export { MarketInstalledView, type MarketInstalledViewProps } from './MarketInstalledView';
export { MarketSourcesView, type MarketSourcesViewProps } from './MarketSourcesView';
export { MarketRSide, type MarketRSideProps } from './MarketRSide';

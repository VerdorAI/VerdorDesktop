/**
 * `[Renderer]` 幽篁「自动化管理」独立工作台画布导出入口。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，承载定时触发（Cron / Interval）、Webhook 触发及
 * 条件周期核对任务的列表管理、新建/编辑模态窗、Webhook 一次性密钥展示与运行历史明细。
 * 对应设计与规范见 `design/0065`、`design/0081`、`design/0085`、`spec/0007` 与 `spec/0008`。
 *
 * ## 核心能力分组
 *
 * - **主画布与侧栏导航**：{@link AutomationCanvas}、{@link AutomationSidebarPanel}；
 * - **配置表单与密钥/历史组件**：{@link AutomationFormModal}、{@link AutomationRunHistoryList}、
 *   {@link WebhookSecretModal}；
 * - **触发与状态格式化辅助**：`automationHelpers` 导出的触发标签映射与运行状态展示纯函数。
 *
 * @packageDocumentation
 */

export { AutomationCanvas } from './AutomationCanvas';
export {
  AutomationSidebarPanel,
  type AutomationSidebarPanelProps,
} from './AutomationSidebarPanel';
export { AutomationFormModal, type AutomationFormModalProps } from './AutomationFormModal';
export {
  AutomationRunHistoryList,
  type AutomationRunHistoryListProps,
} from './AutomationRunHistoryList';
export { WebhookSecretModal, type WebhookSecretModalProps } from './WebhookSecretModal';
export * from './automationHelpers';

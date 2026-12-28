/**
 * `[Renderer]` 幽篁桌面端系统偏好设置、多 Harness 能力矩阵、脱敏模型摘要与节点诊断模块。
 *
 * @remarks
 * 本模块运行于浏览器/渲染进程，承载引擎能力矩阵、沙盒隔离模式、节点诊断视图及向后兼容重定向入口。
 * 对应设计与规范见 `design/0006`、`design/0030`、`design/0038`、`design/0045` 与 `spec/0007`。
 * 依赖 `useUiStore`（按需诊断弹窗开关）、`useConnectionStore`（读取当前节点探测到的 Harness 列表与连接握手信息）
 * 以及统一运行时能力入口 `getVerdorClient` / `getPlatformCapabilities`。
 *
 * ## 核心导出分组
 *
 * - 遗留路由兼容跳转：{@link SettingsPage}、{@link SettingsPageProps}、{@link SettingsTabKey}
 *   （`design/0045` 体系已将设置主交互收口至 `SettingsModal`，此处作为深链兼容跳转壳保留）；
 * - 引擎沙盒隔离面板：{@link HarnessIsolationPanel}、{@link HARNESS_ISOLATION_MODE_OPTIONS}；
 * - 多 Harness 能力矩阵与抽屉：{@link HarnessMatrixView}、{@link HarnessMatrixViewProps}、
 *   {@link HarnessMatrixDrawer}、{@link HarnessMatrixDrawerProps}；
 * - 脱敏模型配置摘要（历史只读视图）：{@link ModelSummaryView}、{@link ModelSummaryViewProps}；
 * - 节点运行诊断与 L3 按需弹窗：{@link DiagnosticsView}、{@link DiagnosticsViewProps}、
 *   {@link DiagnosticsModal}、{@link DiagnosticsModalProps}。
 *
 * ## 安全红线与平台边界
 *
 * - {@link ModelSummaryView} 与 {@link DiagnosticsView} 严格遵守客户端只读脱敏原则，不暴露任何
 *   明文 API Key；Write-Only 模型凭据配置由全局设置中心 `ModelsProvidersSection` / `HarnessesModelsSection`（`design/0030`）承载；
 * - 全局桌面端与 Web SPA 统一提供由 `design/0045`、`design/0076`、`design/0087` 与 `design/0089` 演进收口的 15 个一级设置分类，按运行时能力动态裁剪。
 *
 * @packageDocumentation
 */

export { SettingsPage, type SettingsPageProps, type SettingsTabKey } from './SettingsPage';
export {
  HarnessIsolationPanel,
  HARNESS_ISOLATION_MODE_OPTIONS,
  isHarnessConfigUpdateUnimplemented,
  type HarnessIsolationPanelProps,
} from './HarnessIsolationPanel';
export {
  HarnessMatrixView,
  HarnessMatrixDrawer,
  type HarnessMatrixViewProps,
  type HarnessMatrixDrawerProps,
} from './HarnessMatrixDrawer';
export { ModelSummaryView, type ModelSummaryViewProps } from './ModelSummaryView';
export { DiagnosticsView, type DiagnosticsViewProps } from './DiagnosticsView';
export { DiagnosticsModal, type DiagnosticsModalProps } from './DiagnosticsModal';

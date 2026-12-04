/**
 * `[Renderer]` 幽篁桌面端系统偏好设置、多 Harness 能力矩阵、脱敏模型摘要与节点诊断模块。
 *
 * @remarks
 * 本模块运行于浏览器/渲染进程，承载应用的集中设置面板及引擎/节点可观测性视图。
 * 依赖 `useUiStore`（主题、动效档位、按需诊断弹窗开关）、`usePetStore`（幽篁灵停靠/浮窗切换）、
 * `useConnectionStore`（读取当前节点探测到的 Harness 列表与连接握手信息）以及统一运行时能力
 * 入口 `getVerdorClient` / `getPlatformCapabilities`。
 *
 * ## 核心导出分组
 *
 * - 偏好设置主页面：{@link SettingsPage}、{@link SettingsPageProps}、{@link SettingsTabKey}
 * - 多 Harness 能力矩阵与抽屉：{@link HarnessMatrixView}、{@link HarnessMatrixViewProps}、
 *   {@link HarnessMatrixDrawer}、{@link HarnessMatrixDrawerProps}
 * - 脱敏模型配置摘要：{@link ModelSummaryView}、{@link ModelSummaryViewProps}
 * - 节点运行诊断与 L3 按需弹窗：{@link DiagnosticsView}、{@link DiagnosticsViewProps}、
 *   {@link DiagnosticsModal}、{@link DiagnosticsModalProps}
 *
 * ## 安全红线与平台边界
 *
 * - {@link ModelSummaryView} 与 {@link DiagnosticsView} 严格遵守客户端只读脱敏原则，不提供任何
 *   明文 API Key 输入、展示或本地存储，模型凭据统一由宿主机 `verdor config` 管理；
 * - {@link SettingsPage} 在不支持桌面透明浮窗的环境下直接隐藏「独立桌面浮窗」选项，并依赖
 *   TanStack Router 上下文提供路由导航与 URL 查询参数同步。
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

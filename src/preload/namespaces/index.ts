/**
 * `[Preload]` Electron 预加载白名单 API 命名空间聚合入口。
 *
 * @remarks
 * 本目录运行于 Electron `preload` 受限上下文隔离层（Context Isolation），仅汇总向渲染进程
 * `window.verdor` 暴露的语义化方法集合。所有命名空间均严格受限于共享白名单通道
 * （`IPC_INVOKE` 与 `IPC_EVENTS`），严禁暴露裸 `ipcRenderer`、任意通道转发器或
 * `IpcRendererEvent` 原生对象。对应设计与规范见 `spec/0004`、`design/0001`、`design/0013`、
 * `design/0016`、`design/0030` 与 `design/0036`。
 *
 * ## 核心能力分组
 *
 * - 连接与通知（`./connection.api`）：{@link connectionApi}、{@link subscribeIpcEvent}（`invoke` + `on`，返回幂等注销函数）；
 * - 会话与流同步（`./session.api`）：{@link sessionApi}（`invoke` + `on`，返回幂等注销函数）；
 * - 后台任务与 PTY（`./background.api`）：{@link backgroundApi}（`invoke` + `on`，返回幂等注销函数）；
 * - 内置原生浏览器（`./browser.api`）：{@link browserApi}（挂载至 `window.verdor.browser`，管理原生视图与事件订阅）；
 * - 全局项目库（`./project.api`）：{@link projectApi}（挂载至 `window.verdor.project`，负责项目列表、注册与移除）；
 * - 桌面更新调度（`./updater.api`）：{@link updaterApi}（挂载至 `window.verdor.updater`，负责检查更新与频道同步）；
 * - 工作区查询（`./workspace.api`）：{@link workspaceApi}（纯 `invoke` 请求-响应）；
 * - 脱敏配置与 Write-Only 写入（`./config.api`）：{@link configApi}（请求-响应）；
 * - 链接预览与插件系统（`./plugin.api`）：{@link pluginApi}（纯 `invoke` 请求-响应）；
 * - VerdorHub 账号与零知识中继（`./hub.api`）：{@link hubApi}（挂载至 `window.verdor.hub`，纯 `invoke` 请求-响应）。
 *
 * ## 订阅与资源清理契约
 *
 * 凡通过 {@link subscribeIpcEvent} 建立的推送监听（连接状态、通知帧、会话帧、快照刷新、后台帧）
 * 均返回一个可重复调用的幂等 `Unsubscribe` (`() => void`) 回调函数；上层渲染进程必须在组件卸载或
 * `useEffect` 清理阶段调用该句柄，避免热重载或视图切换导致监听泄漏。
 *
 * @packageDocumentation
 */

export { artifactApi, createArtifactApi } from './artifact.api';
export { automationApi, createAutomationApi } from './automation.api';
export { browserApi } from './browser.api';
export {
  backgroundApi,
  createBackgroundApi,
  type BackgroundPreloadApi,
} from './background.api';
export { computerApi } from './computer.api';
export { configApi, createConfigApi, type ConfigPreloadApi } from './config.api';
export {
  connectionApi,
  createConnectionApi,
  defaultPreloadInvoke,
  subscribeIpcEvent,
  type ConnectionPreloadApi,
  type PreloadInvokeFn,
} from './connection.api';
export { deepLinkApi, type DeepLinkPreloadApi } from './deep-link.api';
export { devicesApi, type DevicesPreloadApi } from './devices.api';
export { createDiagnosticsApi, diagnosticsApi } from './diagnostics.api';
export { hubApi, type HubPreloadApi } from './hub.api';
export { notificationsApi } from './notifications.api';
export { createPluginApi, pluginApi, type PluginPreloadApi } from './plugin.api';
export { createProjectApi, projectApi } from './project.api';
export { proxyApi } from './proxy.api';
export { createSessionApi, sessionApi, type SessionPreloadApi } from './session.api';
export { createUpdaterApi, updaterApi } from './updater.api';
export { createUsageApi, usageApi } from './usage.api';
export { createWorkspaceApi, workspaceApi, type WorkspacePreloadApi } from './workspace.api';

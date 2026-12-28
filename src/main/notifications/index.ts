/**
 * `[Main]` 跨平台系统通知与 macOS 刘海灵动岛主进程子系统聚合导出（`design/0073`、`design/0085`）。
 *
 * @remarks
 * 本模块仅运行于 Electron `main` 主进程，编排操作系统原生通知通道（{@link SystemNotificationChannel}）、
 * 零权限 Swift 刘海辅助程序通道（{@link NotchIslandChannel} / {@link NotchHelperClient}）与
 * 多设备隔离的通知编排中枢（{@link NotificationOrchestrator}）。
 *
 * ## 核心能力分组
 *
 * - **编排中枢**：{@link NotificationOrchestrator}、{@link NotificationOrchestratorOptions}；
 * - **系统原生通知通道**：{@link SystemNotificationChannel}、{@link SystemNotificationChannelOptions}；
 * - **macOS 刘海灵动岛通道与辅助进程客户端**：{@link NotchIslandChannel}、{@link NotchHelperClient}、
 *   {@link isNotchHelperAvailable}、{@link resolveNotchHelperExecutable}；
 * - **类型与主进程策略**：全量导出自 `./types` 与 `./policy`。
 *
 * ## 资源清理契约
 *
 * 应用退出时必须调用 {@link NotificationOrchestrator.dispose} 清理定时器、销毁原生通知实例并终止辅助进程。
 *
 * @packageDocumentation
 */

export * from './types';
export * from './policy';
export { SystemNotificationChannel, type SystemNotificationChannelOptions } from './system-channel';
export {
  NotchHelperClient,
  isNotchHelperAvailable,
  resolveNotchHelperExecutable,
  type ResolveNotchHelperOptions,
  type ResolvedNotchHelperExecutable,
} from './notch-helper-client';
export {
  NotchIslandChannel,
  type NotchIslandChannelOptions,
  type NotchIslandSnapshot,
} from './notch-channel';
export {
  NotificationOrchestrator,
  type NotificationOrchestratorOptions,
} from './orchestrator';

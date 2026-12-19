/**
 * `[Main]` 跨平台系统通知与 macOS 刘海灵动岛主进程子系统聚合导出（`design/0073`）。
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

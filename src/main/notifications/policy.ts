/**
 * `[Main]` 主进程通知纯函数决策引擎薄重导出入口（权威实现位于 `src/shared/notifications-policy.ts`）。
 */

export {
  BACKGROUND_TASK_MIN_DURATION_MS,
  NOTIFICATION_BURST_LIMIT,
  NOTIFICATION_BURST_WINDOW_MS,
  NOTIFICATION_COALESCE_WINDOW_MS,
  NotificationFloodGuard,
  buildNotificationFromNotice,
  isQuickApprovalAllowed,
  shouldSuppressByFocus,
  type BuildNoticeContext,
  type FloodDecision,
  type NormalizedNotificationPayload,
  type NotificationActionButton,
  type NotificationPriority,
  type NotificationVisualLevel,
} from '../../shared/notifications-policy';

/**
 * `[Shared]` 跨平台系统通知与 macOS 灵动岛桌面桥接契约（`design/0073`）。
 */

import type {
  NotificationFocusContext,
  NotificationNavigateEvent,
  NotificationRuntimeStatus,
  SendTestNotificationInput,
  SendTestNotificationResult,
} from '../../types/notifications';

/**
 * 挂载于 `window.verdor.notifications` 与统一客户端的跨平台通知桥接接口。
 */
export interface DesktopNotificationsBridge {
  /** 获取当前运行平台通知支持度、macOS 灵动岛几何/存活状态与静音倒计时。 */
  getStatus(): Promise<NotificationRuntimeStatus>;
  /** 发起一条无副作用的本地测试通知或灵动岛预览提醒。 */
  sendTest(input?: SendTestNotificationInput): Promise<SendTestNotificationResult>;
  /** 引导打开系统通知权限设置页（macOS / Windows）。 */
  openOsSettings(): Promise<boolean>;
  /** 设置或取消临时勿扰截止时间戳（毫秒，`null` 表示立即恢复）。 */
  setMuteUntil(mutedUntilUnixMs: number | null): Promise<NotificationRuntimeStatus>;
  /** 向主进程上报当前聚焦会话与后台实况摘要（供防骚扰门控与灵动岛同步）。 */
  reportContext(context: NotificationFocusContext): Promise<void>;
  /** 仅纯 Web 端有效：在用户点击手势内请求浏览器 `Notification` 权限。 */
  requestWebPermission?(): Promise<NotificationRuntimeStatus>;
  /** 订阅通知运行态与屏幕刘海形态变更事件。 */
  onStatusChanged(cb: (status: NotificationRuntimeStatus) => void): () => void;
  /** 订阅用户点击系统通知或灵动岛条目触发的会话定位导航事件。 */
  onNavigate(cb: (event: NotificationNavigateEvent) => void): () => void;
}

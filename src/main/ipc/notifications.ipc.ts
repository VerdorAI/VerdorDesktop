import { ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type {
  NotificationFocusContext,
  SendTestNotificationInput,
} from '../../shared/types/notifications';
import type { NotificationOrchestrator } from '../notifications';

// ==============================
// 导出跨平台通知与灵动岛 IPC 注册函数
// ==============================

/**
 * `[Main]` 注册跨平台系统通知与 macOS 刘海灵动岛相关的 `ipcMain.handle` 处理器。
 */
export function registerNotificationsIpc(orchestrator: NotificationOrchestrator): string[] {
  ipcMain.handle(IPC_INVOKE.notificationsGetStatus, () => orchestrator.getStatus());
  ipcMain.handle(
    IPC_INVOKE.notificationsSendTest,
    (_evt, input?: SendTestNotificationInput) => orchestrator.sendTest(input),
  );
  ipcMain.handle(IPC_INVOKE.notificationsOpenOsSettings, () => orchestrator.openOsSettings());
  ipcMain.handle(
    IPC_INVOKE.notificationsSetMuteUntil,
    (_evt, mutedUntilUnixMs: number | null) => orchestrator.setMuteUntil(mutedUntilUnixMs),
  );
  ipcMain.handle(
    IPC_INVOKE.notificationsReportContext,
    (_evt, context: NotificationFocusContext) => {
      if (context && typeof context === 'object') {
        orchestrator.reportFocusContext(context);
      }
    },
  );

  return [
    IPC_INVOKE.notificationsGetStatus,
    IPC_INVOKE.notificationsSendTest,
    IPC_INVOKE.notificationsOpenOsSettings,
    IPC_INVOKE.notificationsSetMuteUntil,
    IPC_INVOKE.notificationsReportContext,
  ];
}

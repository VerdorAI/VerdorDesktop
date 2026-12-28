/**
 * `[Preload]` 跨平台系统通知与 macOS 刘海灵动岛（`window.verdor.notifications`）白名单预加载桥接模块（`design/0073`）。
 *
 * @remarks
 * 仅暴露白名单 `IPC_INVOKE` 方法与幂等 `IPC_EVENTS` 订阅，严禁泄露裸 `ipcRenderer`。
 */

import { ipcRenderer } from 'electron';
import type { DesktopNotificationsBridge } from '../../shared/contracts/apis/notifications';
import { IPC_EVENTS, IPC_INVOKE } from '../../shared/contracts/channels';
import { subscribeIpcEvent } from './connection.api';

// ==============================
// 导出跨平台通知与 macOS 灵动岛 Preload 桥接
// ==============================

/** `[Preload]` 挂载至 `window.verdor.notifications` 的白名单通知请求与事件订阅。 */
export const notificationsApi: DesktopNotificationsBridge = {
  getStatus: () => ipcRenderer.invoke(IPC_INVOKE.notificationsGetStatus),
  sendTest: (input) => ipcRenderer.invoke(IPC_INVOKE.notificationsSendTest, input),
  openOsSettings: () => ipcRenderer.invoke(IPC_INVOKE.notificationsOpenOsSettings),
  setMuteUntil: (mutedUntilUnixMs) =>
    ipcRenderer.invoke(IPC_INVOKE.notificationsSetMuteUntil, mutedUntilUnixMs),
  reportContext: (context) =>
    ipcRenderer.invoke(IPC_INVOKE.notificationsReportContext, context),
  onStatusChanged: (cb) => subscribeIpcEvent(IPC_EVENTS.notificationsStatusChanged, cb),
  onNavigate: (cb) => subscribeIpcEvent(IPC_EVENTS.notificationsNavigate, cb),
};

/**
 * `[Preload]` 本机电脑控制（`window.verdor.computer`）白名单预加载桥接模块（`design/0062`）。
 *
 * @remarks
 * 仅允许暴露受控的本机窗口选择、授权起跑、接管归还与状态事件订阅，绝不泄露裸 `ipcRenderer`。
 */

import { ipcRenderer } from 'electron';
import type { DesktopComputerBridge } from '../../shared/contracts/apis/computer';
import { IPC_EVENTS, IPC_INVOKE } from '../../shared/contracts/channels';
import { subscribeIpcEvent } from './connection.api';

// ==============================
// 导出本地电脑控制 Preload 桥接
// ==============================

/** `[Preload]` 挂载至 `window.verdor.computer` 的白名单请求与电脑控制状态订阅。 */
export const computerApi: DesktopComputerBridge = {
  getStatus: (sessionId) => ipcRenderer.invoke(IPC_INVOKE.computerGetStatus, sessionId),
  listWindows: () => ipcRenderer.invoke(IPC_INVOKE.computerListWindows),
  armWindowForTurn: (input) => ipcRenderer.invoke(IPC_INVOKE.computerArmWindow, input),
  clearArmedWindow: (sessionId) =>
    ipcRenderer.invoke(IPC_INVOKE.computerClearArmedWindow, sessionId),
  startTurnWithWindow: (input) => ipcRenderer.invoke(IPC_INVOKE.computerStartTurn, input),
  confirmHandback: (leaseId) =>
    ipcRenderer.invoke(IPC_INVOKE.computerConfirmHandback, leaseId),
  dismissHandback: (leaseId) =>
    ipcRenderer.invoke(IPC_INVOKE.computerDismissHandback, leaseId),
  takeover: (leaseId) => ipcRenderer.invoke(IPC_INVOKE.computerTakeover, leaseId),
  stop: (leaseId) => ipcRenderer.invoke(IPC_INVOKE.computerStop, leaseId),
  openSystemPermissionSettings: (kind) =>
    ipcRenderer.invoke(IPC_INVOKE.computerOpenPermissions, kind),
  respondConfirmation: (confirmId, decision) =>
    ipcRenderer.invoke(IPC_INVOKE.computerRespondConfirmation, confirmId, decision),
  onStateChanged: (cb) => subscribeIpcEvent(IPC_EVENTS.computerStateChanged, cb),
  onHandbackHintChanged: (cb) =>
    subscribeIpcEvent(IPC_EVENTS.computerHandbackHintChanged, cb),
};

/**
 * `[Preload]` 桌面端与外部/远端服务联合检查更新白名单桥接命名空间。
 */

import { ipcRenderer } from 'electron';
import type {
  DesktopUpdaterBridge,
  DesktopUpdaterSnapshot,
} from '../../shared/contracts/apis/updater';
import { IPC_EVENTS, IPC_INVOKE } from '../../shared/contracts/channels';
import { subscribeIpcEvent } from './connection.api';

// ==============================
// 导出更新服务预加载桥接对象
// ==============================

/** 挂载在 `window.verdor.updater` 上的受控白名单方法集合。 */
export const updaterApi: DesktopUpdaterBridge = {
  getUpdateState: () => ipcRenderer.invoke(IPC_INVOKE.updaterGetState) as Promise<DesktopUpdaterSnapshot>,
  checkForUpdates: () => ipcRenderer.invoke(IPC_INVOKE.updaterCheckAll) as Promise<DesktopUpdaterSnapshot>,
  downloadDesktopUpdate: () =>
    ipcRenderer.invoke(IPC_INVOKE.updaterDownloadDesktop) as Promise<DesktopUpdaterSnapshot>,
  quitAndInstallUpdate: () =>
    ipcRenderer.invoke(IPC_INVOKE.updaterQuitAndInstall) as Promise<boolean>,
  onUpdateStateChanged: (cb) => subscribeIpcEvent<DesktopUpdaterSnapshot>(IPC_EVENTS.updaterStateChanged, cb),
};

/**
 * `[Preload]` 桌面端与已连服务联合检查更新、频道持久化、服务升级与首次引导白名单桥接命名空间。
 */

import { ipcRenderer } from 'electron';
import type {
  BootstrapLocalDaemonRequest,
  DaemonBootstrapState,
  DesktopUpdaterBridge,
  DesktopUpdaterSnapshot,
  SelectLocalDaemonBinaryResult,
  UpdateChannel,
} from '../../shared/contracts/apis/updater';
import { IPC_EVENTS, IPC_INVOKE } from '../../shared/contracts/channels';
import { subscribeIpcEvent } from './connection.api';

// ==============================
// 导出更新服务预加载桥接对象
// ==============================

/** 挂载在 `window.verdor.updater` 上的受控白名单方法集合。 */
export const updaterApi: DesktopUpdaterBridge = {
  getUpdateState: () =>
    ipcRenderer.invoke(IPC_INVOKE.updaterGetState) as Promise<DesktopUpdaterSnapshot>,
  checkForUpdates: () =>
    ipcRenderer.invoke(IPC_INVOKE.updaterCheckAll) as Promise<DesktopUpdaterSnapshot>,
  setUpdateChannel: (channel: UpdateChannel) =>
    ipcRenderer.invoke(IPC_INVOKE.updaterSetChannel, channel) as Promise<DesktopUpdaterSnapshot>,
  downloadDesktopUpdate: () =>
    ipcRenderer.invoke(IPC_INVOKE.updaterDownloadDesktop) as Promise<DesktopUpdaterSnapshot>,
  quitAndInstallUpdate: (options?: { readonly forceWhenBusy?: boolean }) =>
    ipcRenderer.invoke(
      IPC_INVOKE.updaterQuitAndInstall,
      options ?? {},
    ) as Promise<boolean>,
  applyBundledDaemonUpdate: (options?: { readonly forceWhenBusy?: boolean }) =>
    ipcRenderer.invoke(
      IPC_INVOKE.updaterApplyBundledDaemon,
      options ?? {},
    ) as Promise<DesktopUpdaterSnapshot>,
  updateLinkedService: (options?: { readonly forceWhenBusy?: boolean }) =>
    ipcRenderer.invoke(
      IPC_INVOKE.updaterUpdateService,
      options ?? {},
    ) as Promise<DesktopUpdaterSnapshot>,
  bootstrapLocalDaemon: (options?: BootstrapLocalDaemonRequest) =>
    ipcRenderer.invoke(
      IPC_INVOKE.updaterBootstrapDaemon,
      options ?? {},
    ) as Promise<DaemonBootstrapState>,
  selectLocalDaemonBinary: () =>
    ipcRenderer.invoke(
      IPC_INVOKE.updaterSelectDaemonBinary,
    ) as Promise<SelectLocalDaemonBinaryResult>,
  onUpdateStateChanged: (cb) =>
    subscribeIpcEvent<DesktopUpdaterSnapshot>(IPC_EVENTS.updaterStateChanged, cb),
};

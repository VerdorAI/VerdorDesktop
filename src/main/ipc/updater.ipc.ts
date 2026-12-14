/**
 * `[Main]` 注册 `UpdaterService` IPC 处理器并向渲染窗口推送更新与首次引导状态快照。
 */

import { ipcMain } from 'electron';
import type {
  BootstrapLocalDaemonRequest,
  UpdateChannel,
} from '../../shared/contracts/apis/updater';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type { DesktopUpdaterService } from '../updater';

// ==============================
// 导出更新服务 IPC 注册器
// ==============================

/**
 * `[Main]` 注册联合检查更新、更新频道切换、设备服务升级与首次本地内核引导相关的 `ipcMain.handle` 通道。
 */
export function registerUpdaterIpc(updater: DesktopUpdaterService): string[] {
  ipcMain.handle(IPC_INVOKE.updaterGetState, () => updater.getState());
  ipcMain.handle(IPC_INVOKE.updaterCheckAll, () => updater.checkAll({ force: true }));
  ipcMain.handle(IPC_INVOKE.updaterSetChannel, (_event, channel: UpdateChannel) =>
    updater.setUpdateChannel(channel),
  );
  ipcMain.handle(IPC_INVOKE.updaterDownloadDesktop, () => updater.downloadDesktopUpdate());
  ipcMain.handle(
    IPC_INVOKE.updaterQuitAndInstall,
    (_event, options?: { readonly forceWhenBusy?: boolean }) =>
      updater.quitAndInstall(
        options && typeof options === 'object'
          ? { forceWhenBusy: Boolean(options.forceWhenBusy) }
          : undefined,
      ),
  );
  ipcMain.handle(
    IPC_INVOKE.updaterApplyBundledDaemon,
    (_event, options?: { readonly forceWhenBusy?: boolean }) =>
      updater.applyBundledDaemonUpdate(
        options && typeof options === 'object'
          ? { forceWhenBusy: Boolean(options.forceWhenBusy) }
          : undefined,
      ),
  );
  ipcMain.handle(
    IPC_INVOKE.updaterUpdateService,
    (_event, options?: { readonly forceWhenBusy?: boolean }) =>
      updater.updateLinkedService(options),
  );
  ipcMain.handle(
    IPC_INVOKE.updaterBootstrapDaemon,
    (_event, options?: BootstrapLocalDaemonRequest) =>
      updater.bootstrapLocalDaemon(
        options && typeof options === 'object' ? { force: Boolean(options.force) } : undefined,
      ),
  );
  ipcMain.handle(IPC_INVOKE.updaterSelectDaemonBinary, () => updater.selectLocalDaemonBinary());

  return [
    IPC_INVOKE.updaterGetState,
    IPC_INVOKE.updaterCheckAll,
    IPC_INVOKE.updaterSetChannel,
    IPC_INVOKE.updaterDownloadDesktop,
    IPC_INVOKE.updaterQuitAndInstall,
    IPC_INVOKE.updaterApplyBundledDaemon,
    IPC_INVOKE.updaterUpdateService,
    IPC_INVOKE.updaterBootstrapDaemon,
    IPC_INVOKE.updaterSelectDaemonBinary,
  ];
}

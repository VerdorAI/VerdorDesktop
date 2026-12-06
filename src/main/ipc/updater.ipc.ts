/**
 * `[Main]` 注册 `UpdaterService` IPC 处理器并向渲染窗口推送更新状态快照。
 */

import { ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type { DesktopUpdaterService } from '../updater';

// ==============================
// 导出更新服务 IPC 注册器
// ==============================

/**
 * `[Main]` 注册联合检查更新与安装包升级相关的 `ipcMain.handle` 通道。
 */
export function registerUpdaterIpc(updater: DesktopUpdaterService): string[] {
  ipcMain.handle(IPC_INVOKE.updaterGetState, () => updater.getState());
  ipcMain.handle(IPC_INVOKE.updaterCheckAll, () => updater.checkAll());
  ipcMain.handle(IPC_INVOKE.updaterDownloadDesktop, () => updater.downloadDesktopUpdate());
  ipcMain.handle(IPC_INVOKE.updaterQuitAndInstall, () => updater.quitAndInstall());

  return [
    IPC_INVOKE.updaterGetState,
    IPC_INVOKE.updaterCheckAll,
    IPC_INVOKE.updaterDownloadDesktop,
    IPC_INVOKE.updaterQuitAndInstall,
  ];
}

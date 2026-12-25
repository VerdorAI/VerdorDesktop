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
import { extractScopedIpcArgs } from './node-scope';

// ==============================
// 导出更新服务 IPC 注册器
// ==============================

/**
 * `[Main]` 注册联合检查更新、更新频道切换、设备服务升级与首次本地内核引导相关的 `ipcMain.handle` 通道。
 */
export function registerUpdaterIpc(updater: DesktopUpdaterService): string[] {
  ipcMain.handle(IPC_INVOKE.updaterGetState, () => updater.getState());
  ipcMain.handle(IPC_INVOKE.updaterCheckAll, (_event, ...rawArgs: unknown[]) => {
    const { nodeId, args } = extractScopedIpcArgs(rawArgs);
    const options =
      args[0] && typeof args[0] === 'object'
        ? (args[0] as { readonly force?: boolean; readonly targetNodeId?: string })
        : undefined;
    return updater.checkAll({
      force: options?.force ?? true,
      targetNodeId: options?.targetNodeId ?? nodeId,
    });
  });
  ipcMain.handle(IPC_INVOKE.updaterSetChannel, (_event, ...rawArgs: unknown[]) => {
    const { nodeId, args } = extractScopedIpcArgs(rawArgs);
    const channel = args[0] as UpdateChannel;
    const options =
      args[1] && typeof args[1] === 'object'
        ? (args[1] as { readonly targetNodeId?: string })
        : undefined;
    return updater.setUpdateChannel(channel, {
      targetNodeId: options?.targetNodeId ?? nodeId,
    });
  });
  ipcMain.handle(IPC_INVOKE.updaterDownloadDesktop, () => updater.downloadDesktopUpdate());
  ipcMain.handle(IPC_INVOKE.updaterQuitAndInstall, (_event, ...rawArgs: unknown[]) => {
    const { args } = extractScopedIpcArgs(rawArgs);
    const options =
      args[0] && typeof args[0] === 'object'
        ? (args[0] as { readonly forceWhenBusy?: boolean })
        : undefined;
    return updater.quitAndInstall(
      options ? { forceWhenBusy: Boolean(options.forceWhenBusy) } : undefined,
    );
  });
  ipcMain.handle(IPC_INVOKE.updaterApplyBundledDaemon, (_event, ...rawArgs: unknown[]) => {
    const { args } = extractScopedIpcArgs(rawArgs);
    const options =
      args[0] && typeof args[0] === 'object'
        ? (args[0] as { readonly forceWhenBusy?: boolean })
        : undefined;
    return updater.applyBundledDaemonUpdate(
      options ? { forceWhenBusy: Boolean(options.forceWhenBusy) } : undefined,
    );
  });
  ipcMain.handle(IPC_INVOKE.updaterUpdateService, (_event, ...rawArgs: unknown[]) => {
    const { nodeId, args } = extractScopedIpcArgs(rawArgs);
    const options =
      args[0] && typeof args[0] === 'object'
        ? (args[0] as { readonly forceWhenBusy?: boolean; readonly targetNodeId?: string })
        : undefined;
    return updater.updateLinkedService({
      forceWhenBusy: options ? Boolean(options.forceWhenBusy) : undefined,
      targetNodeId: options?.targetNodeId ?? nodeId,
    });
  });
  ipcMain.handle(IPC_INVOKE.updaterBootstrapDaemon, (_event, ...rawArgs: unknown[]) => {
    const { args } = extractScopedIpcArgs(rawArgs);
    const options =
      args[0] && typeof args[0] === 'object'
        ? (args[0] as BootstrapLocalDaemonRequest)
        : undefined;
    return updater.bootstrapLocalDaemon(
      options ? { force: Boolean(options.force) } : undefined,
    );
  });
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

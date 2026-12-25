/**
 * `[Preload]` 桌面端与已连服务联合检查更新、频道持久化、服务升级与首次引导白名单桥接命名空间。
 */

import type {
  BootstrapLocalDaemonRequest,
  DaemonBootstrapState,
  DesktopUpdaterBridge,
  DesktopUpdaterSnapshot,
  SelectLocalDaemonBinaryResult,
  UpdateChannel,
} from '../../shared/contracts/apis/updater';
import { IPC_EVENTS, IPC_INVOKE } from '../../shared/contracts/channels';
import {
  defaultPreloadInvoke,
  subscribeIpcEvent,
  type PreloadInvokeFn,
} from './connection.api';

// ==============================
// 导出更新服务预加载桥接对象
// ==============================

/** 构造挂在 `window.verdor.updater` 上的受控白名单更新方法集合（支持按节点注入受控 `invoke`）。 */
export function createUpdaterApi(
  invoke: PreloadInvokeFn = defaultPreloadInvoke,
): DesktopUpdaterBridge {
  return {
    getUpdateState: () => invoke<DesktopUpdaterSnapshot>(IPC_INVOKE.updaterGetState),
    checkForUpdates: (options) =>
      invoke<DesktopUpdaterSnapshot>(IPC_INVOKE.updaterCheckAll, options ?? {}),
    setUpdateChannel: (channel: UpdateChannel, options) =>
      invoke<DesktopUpdaterSnapshot>(IPC_INVOKE.updaterSetChannel, channel, options ?? {}),
    downloadDesktopUpdate: () =>
      invoke<DesktopUpdaterSnapshot>(IPC_INVOKE.updaterDownloadDesktop),
    quitAndInstallUpdate: (options?: { readonly forceWhenBusy?: boolean }) =>
      invoke<boolean>(IPC_INVOKE.updaterQuitAndInstall, options ?? {}),
    applyBundledDaemonUpdate: (options?: { readonly forceWhenBusy?: boolean }) =>
      invoke<DesktopUpdaterSnapshot>(IPC_INVOKE.updaterApplyBundledDaemon, options ?? {}),
    updateLinkedService: (options) =>
      invoke<DesktopUpdaterSnapshot>(IPC_INVOKE.updaterUpdateService, options ?? {}),
    bootstrapLocalDaemon: (options?: BootstrapLocalDaemonRequest) =>
      invoke<DaemonBootstrapState>(IPC_INVOKE.updaterBootstrapDaemon, options ?? {}),
    selectLocalDaemonBinary: () =>
      invoke<SelectLocalDaemonBinaryResult>(IPC_INVOKE.updaterSelectDaemonBinary),
    onUpdateStateChanged: (cb) =>
      subscribeIpcEvent<DesktopUpdaterSnapshot>(IPC_EVENTS.updaterStateChanged, cb),
  };
}

/** 挂载在 `window.verdor.updater` 上的受控白名单方法集合。 */
export const updaterApi: DesktopUpdaterBridge = createUpdaterApi();

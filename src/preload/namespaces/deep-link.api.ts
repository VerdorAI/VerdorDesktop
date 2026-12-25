/**
 * `[Preload]` `verdor://` 系统魔术地址白名单预加载命名空间桥接。
 *
 * @remarks
 * 本模块运行于 Electron `preload` 受限沙盒层（`contextIsolation: true`），
 * 仅暴露符合 {@link DesktopDeepLinkBridge} 契约的四项白名单接口，严禁暴露裸 `ipcRenderer`。
 */

import { ipcRenderer } from 'electron';
import type {
  DesktopDeepLinkBridge,
  VerdorDeepLinkEvent,
} from '../../shared/contracts/apis/deep-link';
import { IPC_EVENTS, IPC_INVOKE } from '../../shared/contracts/channels';
import { subscribeIpcEvent } from './connection.api';

// ==============================
// 导出 Deep Link 预加载命名空间契约与白名单实现
// ==============================

/**
 * `[Preload]` 挂载至 `window.verdor.deepLink` 的白名单魔术地址桥接接口类型。
 */
export type DeepLinkPreloadApi = DesktopDeepLinkBridge;

/**
 * `[Preload]` 挂载至 `window.verdor.deepLink` 的 `verdor://` 魔术地址白名单 IPC 桥接实例。
 */
export const deepLinkApi: DeepLinkPreloadApi = {
  takePending: () => ipcRenderer.invoke(IPC_INVOKE.deepLinkTakePending),

  confirmHubPair: (requestId: string, clientName?: string) =>
    ipcRenderer.invoke(IPC_INVOKE.deepLinkConfirmHubPair, { requestId, clientName }),

  confirmDirectPair: (requestId: string, alias?: string) =>
    ipcRenderer.invoke(IPC_INVOKE.deepLinkConfirmDirectPair, { requestId, alias }),

  dismiss: (requestId: string) =>
    ipcRenderer.invoke(IPC_INVOKE.deepLinkDismiss, { requestId }),

  onDeepLink: (cb: (event: VerdorDeepLinkEvent) => void) =>
    subscribeIpcEvent<VerdorDeepLinkEvent>(IPC_EVENTS.deepLinkReceived, cb),
};

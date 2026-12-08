/**
 * `[Preload]` VerdorHub（`verdor.hub.v1`）白名单预加载命名空间桥接。
 *
 * @remarks
 * 本模块运行于 Electron `preload` 受限沙盒层（`contextIsolation: true`），
 * 仅暴露符合 {@link HubApi} 契约的语义化白名单调用方法，通过 `ipcRenderer.invoke`
 * 转发至主进程 `verdor:hub:*` 处理器，严禁暴露裸 `ipcRenderer` 或动态通道转发能力。
 */

import { ipcRenderer } from 'electron';
import type { HubApi, HubConnectNodeOptions } from '../../shared/contracts/apis/hub';
import { IPC_INVOKE } from '../../shared/contracts/channels';

// ==============================
// 导出 Hub 预加载命名空间契约与白名单实现
// ==============================

/**
 * `[Preload]` 挂载至 `window.verdor.hub` 的白名单 Hub 桥接接口类型。
 */
export type HubPreloadApi = HubApi;

/**
 * `[Preload]` 挂载至 `window.verdor.hub` 的 VerdorHub 白名单 IPC 桥接实例。
 */
export const hubApi: HubPreloadApi = {
  getSession: () => ipcRenderer.invoke(IPC_INVOKE.hubGetSession),

  listSessions: () => ipcRenderer.invoke(IPC_INVOKE.hubListSessions),

  pairWithLink: (
    input: string,
    clientName?: string,
    fallbackHubUrl?: string,
    replaceHubUrl?: string,
  ) =>
    ipcRenderer.invoke(IPC_INVOKE.hubPairWithLink, {
      input,
      clientName,
      fallbackHubUrl,
      replaceHubUrl,
    }),

  loginWithOAuth: (hubUrl: string, deviceName?: string, replaceHubUrl?: string) =>
    ipcRenderer.invoke(IPC_INVOKE.hubLoginWithOAuth, { hubUrl, deviceName, replaceHubUrl }),

  unpair: (hubUrl?: string) => ipcRenderer.invoke(IPC_INVOKE.hubUnpair, { hubUrl }),

  listMyNodes: (hubUrl?: string) => ipcRenderer.invoke(IPC_INVOKE.hubListMyNodes, { hubUrl }),

  connectNode: (daemonId: string, options?: HubConnectNodeOptions) =>
    ipcRenderer.invoke(IPC_INVOKE.hubConnectNode, { daemonId, options }),

  getKnownDaemonTrust: (hubUrl: string, daemonId: string) =>
    ipcRenderer.invoke(IPC_INVOKE.hubGetKnownDaemonTrust, { hubUrl, daemonId }),

  trustDaemonPubKey: (hubUrl: string, daemonId: string, pubKeyB64: string) =>
    ipcRenderer.invoke(IPC_INVOKE.hubTrustDaemonPubKey, { hubUrl, daemonId, pubKeyB64 }),

  forgetDaemonTrust: (hubUrl: string, daemonId: string) =>
    ipcRenderer.invoke(IPC_INVOKE.hubForgetDaemonTrust, { hubUrl, daemonId }),
};

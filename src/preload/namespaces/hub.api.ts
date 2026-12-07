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

  getServerPolicy: (hubUrl: string) =>
    ipcRenderer.invoke(IPC_INVOKE.hubGetServerPolicy, hubUrl),

  login: (hubUrl: string, username: string, password: string) =>
    ipcRenderer.invoke(IPC_INVOKE.hubLogin, { hubUrl, username, password }),

  register: (hubUrl: string, username: string, password: string) =>
    ipcRenderer.invoke(IPC_INVOKE.hubRegister, { hubUrl, username, password }),

  logout: () => ipcRenderer.invoke(IPC_INVOKE.hubLogout),

  changePassword: (currentPassword: string, newPassword: string) =>
    ipcRenderer.invoke(IPC_INVOKE.hubChangePassword, { currentPassword, newPassword }),

  getMfaStatus: () => ipcRenderer.invoke(IPC_INVOKE.hubGetMfaStatus),

  beginTotpEnroll: () => ipcRenderer.invoke(IPC_INVOKE.hubBeginTotpEnroll),

  confirmTotpEnroll: (code: string) =>
    ipcRenderer.invoke(IPC_INVOKE.hubConfirmTotpEnroll, code),

  disableTotp: (currentPassword: string, totpCode: string) =>
    ipcRenderer.invoke(IPC_INVOKE.hubDisableTotp, { currentPassword, totpCode }),

  verifyTotp: (code: string) => ipcRenderer.invoke(IPC_INVOKE.hubVerifyTotp, code),

  verifyRecoveryCode: (code: string) =>
    ipcRenderer.invoke(IPC_INVOKE.hubVerifyRecoveryCode, code),

  regenerateRecoveryCodes: (currentPassword: string, totpCode: string) =>
    ipcRenderer.invoke(IPC_INVOKE.hubRegenerateRecoveryCodes, { currentPassword, totpCode }),

  beginPasskeyRegister: (label: string) =>
    ipcRenderer.invoke(IPC_INVOKE.hubBeginPasskeyRegister, label),

  finishPasskeyRegister: (challengeId: string, label: string, credentialJson: string) =>
    ipcRenderer.invoke(IPC_INVOKE.hubFinishPasskeyRegister, {
      challengeId,
      label,
      credentialJson,
    }),

  beginPasskeyLogin: () => ipcRenderer.invoke(IPC_INVOKE.hubBeginPasskeyLogin),

  finishPasskeyLogin: (challengeId: string, credentialJson: string) =>
    ipcRenderer.invoke(IPC_INVOKE.hubFinishPasskeyLogin, { challengeId, credentialJson }),

  deletePasskey: (passkeyId: string) =>
    ipcRenderer.invoke(IPC_INVOKE.hubDeletePasskey, passkeyId),

  listRelayTokens: () => ipcRenderer.invoke(IPC_INVOKE.hubListRelayTokens),

  createRelayToken: (label: string, expiresInSec?: number) =>
    ipcRenderer.invoke(IPC_INVOKE.hubCreateRelayToken, { label, expiresInSec }),

  revokeRelayToken: (tokenId: string) =>
    ipcRenderer.invoke(IPC_INVOKE.hubRevokeRelayToken, tokenId),

  listMyNodes: () => ipcRenderer.invoke(IPC_INVOKE.hubListMyNodes),

  removeMyNode: (daemonId: string) =>
    ipcRenderer.invoke(IPC_INVOKE.hubRemoveMyNode, daemonId),

  connectNode: (daemonId: string, options?: HubConnectNodeOptions) =>
    ipcRenderer.invoke(IPC_INVOKE.hubConnectNode, { daemonId, options }),

  getKnownDaemonTrust: (hubUrl: string, daemonId: string) =>
    ipcRenderer.invoke(IPC_INVOKE.hubGetKnownDaemonTrust, { hubUrl, daemonId }),

  trustDaemonPubKey: (hubUrl: string, daemonId: string, pubKeyB64: string) =>
    ipcRenderer.invoke(IPC_INVOKE.hubTrustDaemonPubKey, { hubUrl, daemonId, pubKeyB64 }),

  forgetDaemonTrust: (hubUrl: string, daemonId: string) =>
    ipcRenderer.invoke(IPC_INVOKE.hubForgetDaemonTrust, { hubUrl, daemonId }),

  getRuntimeHubConfig: () => ipcRenderer.invoke(IPC_INVOKE.hubGetRuntimeConfig),
};

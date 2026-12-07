/**
 * `[Main]` VerdorHub（`verdor.hub.v1`）账号认证、MFA、中继令牌、设备目录与零知识隧道 IPC 注册模块。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，对全部渲染层经 `window.verdor.hub` 发来的入参执行基础类型校验，
 * 并严格保持以下安全红线：
 * - 绝不通过任何 IPC 返回值向渲染层暴露明文 `refresh_token`、`access_token` 或受限 `mfa_token`；
 * - 绝不在错误消息中回显密码、动态码或恢复码原文；
 * - `hubConnectNode` 返回结构化结果对象，确保 TOFU `PubKeyMismatch` 详情可无损穿透 Electron IPC 边界。
 */

import { ipcMain } from 'electron';
import type { HubConnectNodeOptions } from '../../shared/contracts/apis/hub';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type { ConnectionManager } from '../connection-manager';

// ==============================
// 导出 Hub IPC 处理器注册函数
// ==============================

/**
 * `[Main]` 注册 VerdorHub 全量 `ipcMain.handle` 处理器并返回通道清单供生命周期清理使用。
 *
 * @param manager - 主进程 {@link ConnectionManager} 实例
 * @returns 本模块注册的全部 `verdor:hub:*` IPC 通道名列表
 */
export function registerHubIpc(manager: ConnectionManager): string[] {
  const hub = manager.getHubService();

  ipcMain.handle(IPC_INVOKE.hubGetSession, () => hub.getSession());

  ipcMain.handle(IPC_INVOKE.hubGetServerPolicy, (_evt, hubUrl: unknown) =>
    hub.getServerPolicy(requireString(hubUrl, 'hubUrl')),
  );

  ipcMain.handle(
    IPC_INVOKE.hubLogin,
    (_evt, req: unknown) => {
      const obj = requireRecord(req, 'login');
      return hub.login(
        requireString(obj.hubUrl, 'hubUrl'),
        requireString(obj.username, 'username'),
        requireString(obj.password, 'password'),
      );
    },
  );

  ipcMain.handle(
    IPC_INVOKE.hubRegister,
    (_evt, req: unknown) => {
      const obj = requireRecord(req, 'register');
      return hub.register(
        requireString(obj.hubUrl, 'hubUrl'),
        requireString(obj.username, 'username'),
        requireString(obj.password, 'password'),
      );
    },
  );

  ipcMain.handle(IPC_INVOKE.hubLogout, () => manager.logoutHub());

  ipcMain.handle(IPC_INVOKE.hubChangePassword, (_evt, req: unknown) => {
    const obj = requireRecord(req, 'changePassword');
    return hub.changePassword(
      requireString(obj.currentPassword, 'currentPassword'),
      requireString(obj.newPassword, 'newPassword'),
    );
  });

  ipcMain.handle(IPC_INVOKE.hubGetMfaStatus, () => hub.getMfaStatus());

  ipcMain.handle(IPC_INVOKE.hubBeginTotpEnroll, () => hub.beginTotpEnroll());

  ipcMain.handle(IPC_INVOKE.hubConfirmTotpEnroll, (_evt, code: unknown) =>
    hub.confirmTotpEnroll(requireString(code, 'code')),
  );

  ipcMain.handle(IPC_INVOKE.hubDisableTotp, (_evt, req: unknown) => {
    const obj = requireRecord(req, 'disableTotp');
    return hub.disableTotp(
      optionalString(obj.currentPassword),
      optionalString(obj.totpCode),
    );
  });

  ipcMain.handle(IPC_INVOKE.hubVerifyTotp, (_evt, code: unknown) =>
    hub.verifyTotp(requireString(code, 'code')),
  );

  ipcMain.handle(IPC_INVOKE.hubVerifyRecoveryCode, (_evt, code: unknown) =>
    hub.verifyRecoveryCode(requireString(code, 'code')),
  );

  ipcMain.handle(IPC_INVOKE.hubRegenerateRecoveryCodes, (_evt, req: unknown) => {
    const obj = requireRecord(req, 'regenerateRecoveryCodes');
    return hub.regenerateRecoveryCodes(
      optionalString(obj.currentPassword),
      optionalString(obj.totpCode),
    );
  });

  ipcMain.handle(IPC_INVOKE.hubBeginPasskeyRegister, (_evt, label: unknown) =>
    hub.beginPasskeyRegister(optionalString(label)),
  );

  ipcMain.handle(IPC_INVOKE.hubFinishPasskeyRegister, (_evt, req: unknown) => {
    const obj = requireRecord(req, 'finishPasskeyRegister');
    return hub.finishPasskeyRegister(
      requireString(obj.challengeId, 'challengeId'),
      optionalString(obj.label),
      requireString(obj.credentialJson, 'credentialJson'),
    );
  });

  ipcMain.handle(IPC_INVOKE.hubBeginPasskeyLogin, () => hub.beginPasskeyLogin());

  ipcMain.handle(IPC_INVOKE.hubFinishPasskeyLogin, (_evt, req: unknown) => {
    const obj = requireRecord(req, 'finishPasskeyLogin');
    return hub.finishPasskeyLogin(
      requireString(obj.challengeId, 'challengeId'),
      requireString(obj.credentialJson, 'credentialJson'),
    );
  });

  ipcMain.handle(IPC_INVOKE.hubDeletePasskey, (_evt, passkeyId: unknown) =>
    hub.deletePasskey(requireString(passkeyId, 'passkeyId')),
  );

  ipcMain.handle(IPC_INVOKE.hubListRelayTokens, () => hub.listRelayTokens());

  ipcMain.handle(IPC_INVOKE.hubCreateRelayToken, (_evt, req: unknown) => {
    const obj = requireRecord(req, 'createRelayToken');
    const expiresInSec =
      typeof obj.expiresInSec === 'number' && Number.isFinite(obj.expiresInSec)
        ? obj.expiresInSec
        : undefined;
    return hub.createRelayToken(requireString(obj.label, 'label'), expiresInSec);
  });

  ipcMain.handle(IPC_INVOKE.hubRevokeRelayToken, (_evt, tokenId: unknown) =>
    hub.revokeRelayToken(requireString(tokenId, 'tokenId')),
  );

  ipcMain.handle(IPC_INVOKE.hubListMyNodes, () => hub.listMyNodes());

  ipcMain.handle(IPC_INVOKE.hubRemoveMyNode, (_evt, daemonId: unknown) =>
    hub.removeMyNode(requireString(daemonId, 'daemonId')),
  );

  ipcMain.handle(IPC_INVOKE.hubConnectNode, (_evt, req: unknown) => {
    const obj = requireRecord(req, 'connectNode');
    const daemonId = requireString(obj.daemonId, 'daemonId');
    let options: HubConnectNodeOptions | undefined;
    if (obj.options && typeof obj.options === 'object' && !Array.isArray(obj.options)) {
      const rawOpt = obj.options as Record<string, unknown>;
      options = {
        trustNewPubKey: rawOpt.trustNewPubKey === true,
        expectedPubKeyB64:
          typeof rawOpt.expectedPubKeyB64 === 'string' ? rawOpt.expectedPubKeyB64 : undefined,
      };
    }
    return manager.connectHubNode(daemonId, options);
  });

  ipcMain.handle(IPC_INVOKE.hubGetKnownDaemonTrust, (_evt, req: unknown) => {
    const obj = requireRecord(req, 'getKnownDaemonTrust');
    return hub.getKnownDaemonTrust(
      requireString(obj.hubUrl, 'hubUrl'),
      requireString(obj.daemonId, 'daemonId'),
    );
  });

  ipcMain.handle(IPC_INVOKE.hubTrustDaemonPubKey, (_evt, req: unknown) => {
    const obj = requireRecord(req, 'trustDaemonPubKey');
    return hub.trustDaemonPubKey(
      requireString(obj.hubUrl, 'hubUrl'),
      requireString(obj.daemonId, 'daemonId'),
      requireString(obj.pubKeyB64, 'pubKeyB64'),
    );
  });

  ipcMain.handle(IPC_INVOKE.hubForgetDaemonTrust, (_evt, req: unknown) => {
    const obj = requireRecord(req, 'forgetDaemonTrust');
    return hub.forgetDaemonTrust(
      requireString(obj.hubUrl, 'hubUrl'),
      requireString(obj.daemonId, 'daemonId'),
    );
  });

  ipcMain.handle(IPC_INVOKE.hubGetRuntimeConfig, () => hub.getRuntimeHubConfig());

  return [
    IPC_INVOKE.hubGetSession,
    IPC_INVOKE.hubGetServerPolicy,
    IPC_INVOKE.hubLogin,
    IPC_INVOKE.hubRegister,
    IPC_INVOKE.hubLogout,
    IPC_INVOKE.hubChangePassword,
    IPC_INVOKE.hubGetMfaStatus,
    IPC_INVOKE.hubBeginTotpEnroll,
    IPC_INVOKE.hubConfirmTotpEnroll,
    IPC_INVOKE.hubDisableTotp,
    IPC_INVOKE.hubVerifyTotp,
    IPC_INVOKE.hubVerifyRecoveryCode,
    IPC_INVOKE.hubRegenerateRecoveryCodes,
    IPC_INVOKE.hubBeginPasskeyRegister,
    IPC_INVOKE.hubFinishPasskeyRegister,
    IPC_INVOKE.hubBeginPasskeyLogin,
    IPC_INVOKE.hubFinishPasskeyLogin,
    IPC_INVOKE.hubDeletePasskey,
    IPC_INVOKE.hubListRelayTokens,
    IPC_INVOKE.hubCreateRelayToken,
    IPC_INVOKE.hubRevokeRelayToken,
    IPC_INVOKE.hubListMyNodes,
    IPC_INVOKE.hubRemoveMyNode,
    IPC_INVOKE.hubConnectNode,
    IPC_INVOKE.hubGetKnownDaemonTrust,
    IPC_INVOKE.hubTrustDaemonPubKey,
    IPC_INVOKE.hubForgetDaemonTrust,
    IPC_INVOKE.hubGetRuntimeConfig,
  ];
}

// ==============================
// 私有入参类型守卫辅助
// ==============================

function requireRecord(value: unknown, action: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`IPC verdor:hub:${action} 参数格式无效`);
  }
  return value as Record<string, unknown>;
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw new Error(`IPC Hub 参数 ${field} 必须为字符串`);
  }
  return value;
}

function optionalString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

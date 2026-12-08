/**
 * `[Main]` VerdorHub（`verdor.hub.v1`）客户端配对、设备目录与零知识隧道 IPC 注册模块。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，对全部渲染层经 `window.verdor.hub` 发来的入参执行基础类型校验，
 * 并严格保持以下安全红线：
 * - 绝不通过任何 IPC 返回值向渲染层暴露明文 `refresh_token` 或 `access_token`；
 * - 绝不在错误消息中回显 `vhubp_` 一次性配对密钥原文；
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
 * `[Main]` 注册 VerdorHub 精简客户端配对与节点建连 `ipcMain.handle` 处理器，并返回通道清单供清理使用。
 *
 * @param manager - 主进程 {@link ConnectionManager} 实例
 * @returns 本模块注册的全部 `verdor:hub:*` IPC 通道名列表
 */
export function registerHubIpc(manager: ConnectionManager): string[] {
  const hub = manager.getHubService();

  ipcMain.handle(IPC_INVOKE.hubGetSession, () => hub.getSession());

  ipcMain.handle(IPC_INVOKE.hubListSessions, () => hub.listSessions());

  ipcMain.handle(IPC_INVOKE.hubPairWithLink, (_evt, req: unknown) => {
    const obj = requireRecord(req, 'pairWithLink');
    return hub.pairWithLink(
      requireString(obj.input, 'input'),
      optionalString(obj.clientName) || undefined,
      optionalString(obj.fallbackHubUrl) || undefined,
      optionalString(obj.replaceHubUrl) || undefined,
    );
  });

  ipcMain.handle(IPC_INVOKE.hubLoginWithOAuth, (_evt, req: unknown) => {
    const obj = requireRecord(req, 'loginWithOAuth');
    return hub.loginWithOAuth(
      requireString(obj.hubUrl, 'hubUrl'),
      optionalString(obj.deviceName) || undefined,
      optionalString(obj.replaceHubUrl) || undefined,
    );
  });

  ipcMain.handle(IPC_INVOKE.hubUnpair, (_evt, req?: unknown) => {
    const hubUrl = extractOptionalHubUrl(req);
    return manager.unpairHub(hubUrl);
  });

  ipcMain.handle(IPC_INVOKE.hubListMyNodes, (_evt, req?: unknown) => {
    const hubUrl = extractOptionalHubUrl(req);
    return hub.listMyNodes(hubUrl);
  });

  ipcMain.handle(IPC_INVOKE.hubConnectNode, (_evt, req: unknown) => {
    const obj = requireRecord(req, 'connectNode');
    const daemonId = requireString(obj.daemonId, 'daemonId');
    let options: HubConnectNodeOptions | undefined;
    if (obj.options && typeof obj.options === 'object' && !Array.isArray(obj.options)) {
      const rawOpt = obj.options as Record<string, unknown>;
      options = {
        hubUrl: typeof rawOpt.hubUrl === 'string' && rawOpt.hubUrl.trim() ? rawOpt.hubUrl : undefined,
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

  return [
    IPC_INVOKE.hubGetSession,
    IPC_INVOKE.hubListSessions,
    IPC_INVOKE.hubPairWithLink,
    IPC_INVOKE.hubLoginWithOAuth,
    IPC_INVOKE.hubUnpair,
    IPC_INVOKE.hubListMyNodes,
    IPC_INVOKE.hubConnectNode,
    IPC_INVOKE.hubGetKnownDaemonTrust,
    IPC_INVOKE.hubTrustDaemonPubKey,
    IPC_INVOKE.hubForgetDaemonTrust,
  ];
}

// ==============================
// 私有入参类型守卫辅助
// ==============================

function extractOptionalHubUrl(req: unknown): string | undefined {
  if (!req || typeof req !== 'object' || Array.isArray(req)) {
    return undefined;
  }
  const raw = (req as Record<string, unknown>).hubUrl;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
}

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

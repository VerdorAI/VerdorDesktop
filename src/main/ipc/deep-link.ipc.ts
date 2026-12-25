/**
 * `[Main]` `verdor://` 系统魔术地址跨进程 IPC 处理器注册模块。
 *
 * @remarks
 * 本模块运行于 Electron `main` 主进程，仅注册三条最小权限白名单通道：
 * - `verdor:deeplink:take-pending`：原子取出窗口就绪前缓存的脱敏深链事件；
 * - `verdor:deeplink:confirm-hub-pair`：用户确认弹窗后凭一次性 `requestId` 由主进程直接兑牌；
 * - `verdor:deeplink:dismiss`：用户取消确认弹窗后立即清零并释放主进程对应暂存槽。
 */

import { ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type { DeepLinkController } from '../protocol/deep-link';

// ==============================
// 导出 Deep Link IPC 处理器注册函数
// ==============================

/**
 * `[Main]` 注册 `verdor://` 魔术地址 `ipcMain.handle` 处理器，并返回注册通道列表供退出清理。
 *
 * @param controller - 主进程 {@link DeepLinkController} 单例
 * @returns 本模块注册的全部 `verdor:deeplink:*` IPC 通道名列表
 */
export function registerDeepLinkIpc(controller: DeepLinkController): string[] {
  ipcMain.handle(IPC_INVOKE.deepLinkTakePending, () => controller.takePending());

  ipcMain.handle(IPC_INVOKE.deepLinkConfirmHubPair, (_evt, req: unknown) => {
    const obj = requireRecord(req, 'confirmHubPair');
    const requestId = requireString(obj.requestId, 'requestId');
    const clientName =
      typeof obj.clientName === 'string' && obj.clientName.trim()
        ? obj.clientName.trim()
        : undefined;
    return controller.confirmHubPair(requestId, clientName);
  });

  ipcMain.handle(IPC_INVOKE.deepLinkConfirmDirectPair, (_evt, req: unknown) => {
    const obj = requireRecord(req, 'confirmDirectPair');
    const requestId = requireString(obj.requestId, 'requestId');
    const alias =
      typeof obj.alias === 'string' && obj.alias.trim()
        ? obj.alias.trim()
        : undefined;
    return controller.confirmDirectPair(requestId, alias);
  });

  ipcMain.handle(IPC_INVOKE.deepLinkDismiss, (_evt, req: unknown) => {
    const obj = requireRecord(req, 'dismiss');
    const requestId = requireString(obj.requestId, 'requestId');
    controller.dismiss(requestId);
  });

  return [
    IPC_INVOKE.deepLinkTakePending,
    IPC_INVOKE.deepLinkConfirmHubPair,
    IPC_INVOKE.deepLinkConfirmDirectPair,
    IPC_INVOKE.deepLinkDismiss,
  ];
}

// ==============================
// 私有入参类型守卫辅助
// ==============================

function requireRecord(value: unknown, action: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`IPC verdor:deeplink:${action} 参数格式无效`);
  }
  return value as Record<string, unknown>;
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`IPC DeepLink 参数 ${field} 必须为非空字符串`);
  }
  return value.trim();
}

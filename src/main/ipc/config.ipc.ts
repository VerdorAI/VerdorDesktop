import { ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type { ConnectionManager } from '../connection-manager';

// ==============================
// 导出严格脱敏的配置服务 IPC 注册函数
// ==============================

/**
 * `[Main]` 注册严格脱敏后的 `ConfigService` IPC 处理器。
 *
 * @remarks
 * 安全边界：仅透传由 ZephyrDaemon 脱敏后的配置摘要（`getConfigSummary`）、节点身份与 TLS
 * 证书指纹（`getIdentity`）及诊断信息（`getDiagnostics`），**绝不向渲染进程返回任何明文模型密钥、
 * OAuth 凭据或 Bearer Token**。
 *
 * @param manager - 主进程 {@link ConnectionManager} 实例
 * @returns 本模块注册的所有 `ipcMain.handle` 通道名称列表
 */
export function registerConfigIpc(manager: ConnectionManager): string[] {
  const bridge = manager.getBridge();

  ipcMain.handle(IPC_INVOKE.configGetSummary, () => bridge.getConfigSummary());
  ipcMain.handle(IPC_INVOKE.configGetIdentity, () => bridge.getIdentity());
  ipcMain.handle(IPC_INVOKE.configGetDiagnostics, () => bridge.getDiagnostics());

  return [
    IPC_INVOKE.configGetSummary,
    IPC_INVOKE.configGetIdentity,
    IPC_INVOKE.configGetDiagnostics,
  ];
}

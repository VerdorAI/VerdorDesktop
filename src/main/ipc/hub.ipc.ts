import type { ConnectionManager } from '../connection-manager';

// ==============================
// 导出预留 Hub IPC 注册函数
// ==============================

/**
 * `[Main]` 为后续 `verdor.hub.v1` 账号登录、节点目录与中继凭据通道预留的 IPC 注册器。
 *
 * @remarks
 * 在 Phase 1 阶段保持为空操作并返回空通道数组，使已冻结的 `IPC_INVOKE` 契约保持不变；
 * 接入 VerdorHub 协议后再在此处注册对应通道并返回其名称列表供生命周期清理使用。
 *
 * @param _manager - 主进程 {@link ConnectionManager} 实例（当前阶段未使用）
 * @returns 空数组 `[]`
 */
export function registerHubIpc(_manager: ConnectionManager): string[] {
  return [];
}

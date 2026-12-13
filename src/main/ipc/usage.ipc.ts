import { ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type {
  GetProviderUsageDetailInput,
  GetUsageOverviewInput,
  RefreshProviderQuotaInput,
} from '../../shared/types';
import type { ConnectionManager } from '../connection-manager';

// ==============================
// 导出用量与订阅配额 IPC 注册函数
// ==============================

/**
 * `[Main]` 注册 `UsageService` 相关的全部主进程 IPC 处理器（`design/0056`）。
 *
 * @remarks
 * 覆盖用量总览与配额快照查询、单/全助手受控刷新以及单助手明细下钻。
 * 错误保持 `[gRPC <STATUS>]` 前缀透传给渲染层，供旧版守护进程 `UNIMPLEMENTED` 降级判断。
 *
 * @param manager - 主进程 {@link ConnectionManager} 实例
 * @returns 本模块注册的所有 `ipcMain.handle` 通道名称列表
 */
export function registerUsageIpc(manager: ConnectionManager): string[] {
  const bridge = manager.getBridge();

  ipcMain.handle(IPC_INVOKE.usageGetOverview, (_evt, req?: GetUsageOverviewInput) =>
    bridge.getUsageOverview(req),
  );
  ipcMain.handle(IPC_INVOKE.usageRefreshQuota, (_evt, req?: RefreshProviderQuotaInput) =>
    bridge.refreshProviderQuota(req),
  );
  ipcMain.handle(IPC_INVOKE.usageGetProviderDetail, (_evt, req: GetProviderUsageDetailInput) =>
    bridge.getProviderUsageDetail(req),
  );

  return [
    IPC_INVOKE.usageGetOverview,
    IPC_INVOKE.usageRefreshQuota,
    IPC_INVOKE.usageGetProviderDetail,
  ];
}

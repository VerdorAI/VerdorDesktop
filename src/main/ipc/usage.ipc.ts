import { ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type {
  GetProviderUsageDetailInput,
  GetUsageOverviewInput,
  RefreshProviderQuotaInput,
} from '../../shared/types';
import type { ConnectionManager } from '../connection-manager';
import { extractScopedIpcArgs, resolveScopedBridge } from './node-scope';

// ==============================
// 导出用量与订阅配额 IPC 注册函数
// ==============================

/**
 * `[Main]` 注册 `UsageService` 相关的全部主进程 IPC 处理器（`design/0056`，支持 `node-scope` 多设备定向路由）。
 *
 * @param manager - 主进程 {@link ConnectionManager} 实例
 * @returns 本模块注册的所有 `ipcMain.handle` 通道名称列表
 */
export function registerUsageIpc(manager: ConnectionManager): string[] {
  const handleScoped = <R>(
    channel: string,
    fn: (bridge: ReturnType<ConnectionManager['getBridge']>, args: unknown[]) => R,
  ) => {
    ipcMain.handle(channel, (_evt, ...rawArgs: unknown[]) => {
      const { nodeId, args } = extractScopedIpcArgs(rawArgs);
      return fn(resolveScopedBridge(manager, nodeId), args);
    });
  };

  handleScoped(IPC_INVOKE.usageGetOverview, (bridge, [req]) =>
    bridge.getUsageOverview(req as GetUsageOverviewInput | undefined),
  );
  handleScoped(IPC_INVOKE.usageRefreshQuota, (bridge, [req]) =>
    bridge.refreshProviderQuota(req as RefreshProviderQuotaInput | undefined),
  );
  handleScoped(IPC_INVOKE.usageGetProviderDetail, (bridge, [req]) =>
    bridge.getProviderUsageDetail(req as GetProviderUsageDetailInput),
  );

  return [
    IPC_INVOKE.usageGetOverview,
    IPC_INVOKE.usageRefreshQuota,
    IPC_INVOKE.usageGetProviderDetail,
  ];
}

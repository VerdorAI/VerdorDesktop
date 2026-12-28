/**
 * `[Preload]` 智能体用量统计与订阅配额（`window.verdor.usage`）白名单预加载桥接模块（`design/0056`、`design/0085`）。
 *
 * @remarks
 * 支持经 `createUsageApi(scopedInvoke)` 定向路由至多设备连接池中的指定设备，严禁暴露裸 `ipcRenderer`。
 */

import type { DesktopUsageBridge } from '../../shared/contracts/apis/usage';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import { defaultPreloadInvoke, type PreloadInvokeFn } from './connection.api';

// ==============================
// 导出用量与订阅配额 Preload 桥接
// ==============================

/**
 * `[Preload]` 构造订阅配额与本地用量白名单桥接实例（支持按节点注入受控 `invoke`）。
 */
export function createUsageApi(
  invoke: PreloadInvokeFn = defaultPreloadInvoke,
): DesktopUsageBridge {
  return {
    getOverview: (req) => invoke(IPC_INVOKE.usageGetOverview, req),
    refreshQuota: (req) => invoke(IPC_INVOKE.usageRefreshQuota, req),
    getProviderDetail: (req) => invoke(IPC_INVOKE.usageGetProviderDetail, req),
  };
}

/**
 * `[Preload]` 挂载至 `window.verdor.usage` 的订阅配额与本地用量白名单桥接（`design/0056`）。
 */
export const usageApi: DesktopUsageBridge = createUsageApi();

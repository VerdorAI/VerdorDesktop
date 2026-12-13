import { ipcRenderer } from 'electron';
import type { DesktopUsageBridge } from '../../shared/contracts/apis/usage';
import { IPC_INVOKE } from '../../shared/contracts/channels';

// ==============================
// 导出用量与订阅配额 Preload 桥接
// ==============================

/**
 * `[Preload]` 挂载至 `window.verdor.usage` 的订阅配额与本地用量白名单桥接（`design/0056`）。
 *
 * @remarks
 * 仅暴露严格受白名单通道约束的 `invoke` 请求-响应方法，绝不暴露裸 `ipcRenderer`。
 */
export const usageApi: DesktopUsageBridge = {
  getOverview: (req) => ipcRenderer.invoke(IPC_INVOKE.usageGetOverview, req),
  refreshQuota: (req) => ipcRenderer.invoke(IPC_INVOKE.usageRefreshQuota, req),
  getProviderDetail: (req) => ipcRenderer.invoke(IPC_INVOKE.usageGetProviderDetail, req),
};

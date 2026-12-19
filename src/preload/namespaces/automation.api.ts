import { ipcRenderer } from 'electron';
import type { AutomationAPI } from '../../shared/contracts/apis/automation';
import { IPC_INVOKE } from '../../shared/contracts/channels';

// ==============================
// 导出自动化管理 Preload 桥接
// ==============================

/**
 * `[Preload]` 挂载至 `window.verdor.automation` 的自动化计划与运行历史白名单桥接（`design/0065`）。
 *
 * @remarks
 * 仅暴露严格受白名单通道约束的 `invoke` 请求-响应方法，绝不暴露裸 `ipcRenderer`。
 */
export const automationApi: AutomationAPI = {
  listAutomations: (req) => ipcRenderer.invoke(IPC_INVOKE.automationList, req),
  getAutomation: (scheduleId) => ipcRenderer.invoke(IPC_INVOKE.automationGet, scheduleId),
  createAutomation: (input) => ipcRenderer.invoke(IPC_INVOKE.automationCreate, input),
  updateAutomation: (req) => ipcRenderer.invoke(IPC_INVOKE.automationUpdate, req),
  deleteAutomation: (req) => ipcRenderer.invoke(IPC_INVOKE.automationDelete, req),
  previewAutomationSchedule: (req) => ipcRenderer.invoke(IPC_INVOKE.automationPreviewSchedule, req),
  runAutomation: (req) => ipcRenderer.invoke(IPC_INVOKE.automationRun, req),
  listAutomationRuns: (req) => ipcRenderer.invoke(IPC_INVOKE.automationListRuns, req),
  getAutomationRun: (runId) => ipcRenderer.invoke(IPC_INVOKE.automationGetRun, runId),
  rotateAutomationWebhookSecret: (req) =>
    ipcRenderer.invoke(IPC_INVOKE.automationRotateWebhookSecret, req),
};

import type { AutomationAPI } from '../../shared/contracts/apis/automation';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import { defaultPreloadInvoke, type PreloadInvokeFn } from './connection.api';

// ==============================
// 导出自动化管理 Preload 桥接
// ==============================

/**
 * `[Preload]` 构造自动化计划与运行历史白名单桥接实例（支持按节点注入受控 `invoke`）。
 */
export function createAutomationApi(
  invoke: PreloadInvokeFn = defaultPreloadInvoke,
): AutomationAPI {
  return {
    listAutomations: (req) => invoke(IPC_INVOKE.automationList, req),
    getAutomation: (scheduleId) => invoke(IPC_INVOKE.automationGet, scheduleId),
    createAutomation: (input) => invoke(IPC_INVOKE.automationCreate, input),
    updateAutomation: (req) => invoke(IPC_INVOKE.automationUpdate, req),
    deleteAutomation: (req) => invoke(IPC_INVOKE.automationDelete, req),
    previewAutomationSchedule: (req) => invoke(IPC_INVOKE.automationPreviewSchedule, req),
    runAutomation: (req) => invoke(IPC_INVOKE.automationRun, req),
    listAutomationRuns: (req) => invoke(IPC_INVOKE.automationListRuns, req),
    getAutomationRun: (runId) => invoke(IPC_INVOKE.automationGetRun, runId),
    rotateAutomationWebhookSecret: (req) =>
      invoke(IPC_INVOKE.automationRotateWebhookSecret, req),
  };
}

/**
 * `[Preload]` 挂载至 `window.verdor.automation` 的自动化计划与运行历史白名单桥接（`design/0065`）。
 */
export const automationApi: AutomationAPI = createAutomationApi();

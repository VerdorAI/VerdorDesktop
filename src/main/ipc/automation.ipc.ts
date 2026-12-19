import { ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type {
  AutomationScheduleInputDto,
  DeleteAutomationInputDto,
  ListAutomationRunsInputDto,
  ListAutomationsInputDto,
  PreviewAutomationScheduleInputDto,
  RotateAutomationWebhookSecretInputDto,
  RunAutomationInputDto,
  UpdateAutomationInputDto,
} from '../../shared/types';
import type { ConnectionManager } from '../connection-manager';

// ==============================
// 导出自动化管理 IPC 注册函数
// ==============================

/**
 * `[Main]` 注册 `AutomationService` 相关的全部 10 个主进程 IPC 处理器（`design/0065`）。
 *
 * @param manager - 主进程 {@link ConnectionManager} 实例
 * @returns 本模块注册的所有 `ipcMain.handle` 通道名称列表
 */
export function registerAutomationIpc(manager: ConnectionManager): string[] {
  const bridge = manager.getBridge();

  ipcMain.handle(IPC_INVOKE.automationList, (_evt, req?: ListAutomationsInputDto) =>
    bridge.listAutomations(req),
  );
  ipcMain.handle(IPC_INVOKE.automationGet, (_evt, scheduleId: string) =>
    bridge.getAutomation(scheduleId),
  );
  ipcMain.handle(IPC_INVOKE.automationCreate, (_evt, input: AutomationScheduleInputDto) =>
    bridge.createAutomation(input),
  );
  ipcMain.handle(IPC_INVOKE.automationUpdate, (_evt, req: UpdateAutomationInputDto) =>
    bridge.updateAutomation(req),
  );
  ipcMain.handle(IPC_INVOKE.automationDelete, (_evt, req: DeleteAutomationInputDto) =>
    bridge.deleteAutomation(req),
  );
  ipcMain.handle(
    IPC_INVOKE.automationPreviewSchedule,
    (_evt, req: PreviewAutomationScheduleInputDto) => bridge.previewAutomationSchedule(req),
  );
  ipcMain.handle(IPC_INVOKE.automationRun, (_evt, req: RunAutomationInputDto) =>
    bridge.runAutomation(req),
  );
  ipcMain.handle(IPC_INVOKE.automationListRuns, (_evt, req: ListAutomationRunsInputDto) =>
    bridge.listAutomationRuns(req),
  );
  ipcMain.handle(IPC_INVOKE.automationGetRun, (_evt, runId: string) =>
    bridge.getAutomationRun(runId),
  );
  ipcMain.handle(
    IPC_INVOKE.automationRotateWebhookSecret,
    (_evt, req: RotateAutomationWebhookSecretInputDto) =>
      bridge.rotateAutomationWebhookSecret(req),
  );

  return [
    IPC_INVOKE.automationList,
    IPC_INVOKE.automationGet,
    IPC_INVOKE.automationCreate,
    IPC_INVOKE.automationUpdate,
    IPC_INVOKE.automationDelete,
    IPC_INVOKE.automationPreviewSchedule,
    IPC_INVOKE.automationRun,
    IPC_INVOKE.automationListRuns,
    IPC_INVOKE.automationGetRun,
    IPC_INVOKE.automationRotateWebhookSecret,
  ];
}

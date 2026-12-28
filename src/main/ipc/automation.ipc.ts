/**
 * `[Main]` 自动化任务管理（`AutomationService`）主进程 IPC 处理器注册模块（`design/0065`、`design/0085`）。
 *
 * @remarks
 * 将渲染层经 Preload 白名单发来的自动化 CRUD、运行记录查询与 Webhook 密钥轮换请求，
 * 按 `node-scope` 路由至对应设备的 gRPC 桥接槽位。
 */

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
import { extractScopedIpcArgs, resolveScopedBridge } from './node-scope';

// ==============================
// 导出自动化管理 IPC 注册函数
// ==============================

/**
 * `[Main]` 注册 `AutomationService` 相关的全部 10 个主进程 IPC 处理器（`design/0065`，支持 `node-scope` 多设备定向路由）。
 *
 * @param manager - 主进程 {@link ConnectionManager} 实例
 * @returns 本模块注册的所有 `ipcMain.handle` 通道名称列表
 */
export function registerAutomationIpc(manager: ConnectionManager): string[] {
  const handleScoped = <R>(
    channel: string,
    fn: (bridge: ReturnType<ConnectionManager['getBridge']>, args: unknown[]) => R,
  ) => {
    ipcMain.handle(channel, (_evt, ...rawArgs: unknown[]) => {
      const { nodeId, args } = extractScopedIpcArgs(rawArgs);
      return fn(resolveScopedBridge(manager, nodeId), args);
    });
  };

  handleScoped(IPC_INVOKE.automationList, (bridge, [req]) =>
    bridge.listAutomations(req as ListAutomationsInputDto | undefined),
  );
  handleScoped(IPC_INVOKE.automationGet, (bridge, [scheduleId]) =>
    bridge.getAutomation(scheduleId as string),
  );
  handleScoped(IPC_INVOKE.automationCreate, (bridge, [input]) =>
    bridge.createAutomation(input as AutomationScheduleInputDto),
  );
  handleScoped(IPC_INVOKE.automationUpdate, (bridge, [req]) =>
    bridge.updateAutomation(req as UpdateAutomationInputDto),
  );
  handleScoped(IPC_INVOKE.automationDelete, (bridge, [req]) =>
    bridge.deleteAutomation(req as DeleteAutomationInputDto),
  );
  handleScoped(IPC_INVOKE.automationPreviewSchedule, (bridge, [req]) =>
    bridge.previewAutomationSchedule(req as PreviewAutomationScheduleInputDto),
  );
  handleScoped(IPC_INVOKE.automationRun, (bridge, [req]) =>
    bridge.runAutomation(req as RunAutomationInputDto),
  );
  handleScoped(IPC_INVOKE.automationListRuns, (bridge, [req]) =>
    bridge.listAutomationRuns(req as ListAutomationRunsInputDto),
  );
  handleScoped(IPC_INVOKE.automationGetRun, (bridge, [runId]) =>
    bridge.getAutomationRun(runId as string),
  );
  handleScoped(IPC_INVOKE.automationRotateWebhookSecret, (bridge, [req]) =>
    bridge.rotateAutomationWebhookSecret(req as RotateAutomationWebhookSecretInputDto),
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

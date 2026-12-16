/**
 * `[Main]` 本地电脑控制（Computer Use）受限 IPC 处理器。
 *
 * @remarks
 * 严格限制仅接受主应用窗口主帧发起的 IPC 调用（拒绝辅助窗口或任意子帧调用）。
 */

import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type {
  ComputerArmWindowInput,
  ComputerConfirmDecision,
  ComputerPermissionKind,
  ComputerStartTurnInput,
} from '../../shared/types/computer';
import type { WindowManager } from '../app';
import type { ComputerController } from '../computer';

// ==============================
// 导出本地电脑控制 IPC 注册函数
// ==============================

/**
 * `[Main]` 注册 Computer Use 相关白名单 IPC 处理器，返回供统一清理的通道名列表。
 */
export function registerComputerIpc(
  windows: WindowManager,
  controller?: ComputerController,
): string[] {
  const requireController = (): ComputerController => {
    if (!controller) {
      throw new Error('本地电脑控制服务尚未就绪');
    }
    return controller;
  };

  const handlers: Record<string, (...args: never[]) => unknown> = {
    [IPC_INVOKE.computerGetStatus]: ((sessionId?: string) =>
      requireController().getStatus(
        typeof sessionId === 'string' ? sessionId : undefined,
      )) as (...args: never[]) => unknown,
    [IPC_INVOKE.computerListWindows]: (() =>
      requireController().listWindows()) as (...args: never[]) => unknown,
    [IPC_INVOKE.computerArmWindow]: ((input: ComputerArmWindowInput) =>
      requireController().armWindowForTurn(input)) as (...args: never[]) => unknown,
    [IPC_INVOKE.computerClearArmedWindow]: ((sessionId: string) =>
      requireController().clearArmedWindow(
        typeof sessionId === 'string' ? sessionId : '',
      )) as (...args: never[]) => unknown,
    [IPC_INVOKE.computerStartTurn]: ((input: ComputerStartTurnInput) =>
      requireController().startTurnWithWindow(input)) as (...args: never[]) => unknown,
    [IPC_INVOKE.computerConfirmHandback]: ((leaseId: string) =>
      requireController().confirmHandback(
        typeof leaseId === 'string' ? leaseId : '',
      )) as (...args: never[]) => unknown,
    [IPC_INVOKE.computerDismissHandback]: ((leaseId: string) =>
      requireController().dismissHandback(
        typeof leaseId === 'string' ? leaseId : '',
      )) as (...args: never[]) => unknown,
    [IPC_INVOKE.computerTakeover]: ((leaseId?: string) =>
      requireController().takeover(
        typeof leaseId === 'string' ? leaseId : undefined,
      )) as (...args: never[]) => unknown,
    [IPC_INVOKE.computerStop]: ((leaseId?: string) =>
      requireController().stop(
        typeof leaseId === 'string' ? leaseId : undefined,
      )) as (...args: never[]) => unknown,
    [IPC_INVOKE.computerOpenPermissions]: ((kind: ComputerPermissionKind) =>
      requireController().openSystemPermissionSettings(kind)) as (
      ...args: never[]
    ) => unknown,
    [IPC_INVOKE.computerRespondConfirmation]: ((
      confirmId: string,
      decision: ComputerConfirmDecision,
    ) =>
      requireController().respondConfirmation(
        typeof confirmId === 'string' ? confirmId : '',
        decision,
      )) as (...args: never[]) => unknown,
  };

  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      const contents = windows.getMainWindow()?.webContents;
      if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame) {
        throw new Error('仅主窗口主帧可调用本地电脑控制接口');
      }
      return Reflect.apply(handler, undefined, args);
    });
  }

  return Object.keys(handlers);
}

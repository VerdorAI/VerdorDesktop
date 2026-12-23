import { ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type { BackgroundTaskHistoryQuery, TaskScope } from '../../shared/types';
import type { ConnectionManager } from '../connection-manager';

// ==============================
// 导出后台任务与 PTY 终端 IPC 注册函数
// ==============================

/**
 * `[Main]` 注册 `BackgroundService` 与终端面板 PTY 控制的全部 IPC 处理器。
 *
 * @remarks
 * 保持 100% 向后兼容的通道契约：
 * - 创建交互式用户终端、按会话/工作区/作用域查询后台任务列表（支持历史与自动化过滤）；
 * - 读取历史日志分片与结构化事件、删除已结束任务的历史记录；
 * - 启动与取消后台流监听（`afterOffset` 缺省回退为 `0`，启动后返回 `{ watching: true }`）；
 * - 写入 PTY 键盘输入、调整终端行列数、声明当前客户端视口所有权及终止后台任务（`force` 缺省 `false`）。
 *
 * @param manager - 主进程 {@link ConnectionManager} 实例
 * @returns 本模块注册的所有 `ipcMain.handle` 通道名称列表
 */
export function registerBackgroundIpc(manager: ConnectionManager): string[] {
  const bridge = manager.getBridge();

  ipcMain.handle(
    IPC_INVOKE.backgroundCreateTerminal,
    (
      _evt,
      req: { workspaceRoot: string; shell?: string; cols: number; rows: number; title?: string },
    ) => bridge.createUserTerminal(req),
  );
  ipcMain.handle(
    IPC_INVOKE.backgroundList,
    (
      _evt,
      req?: {
        sessionId?: string;
        workspaceRoot?: string;
        scope?: TaskScope;
        includeHistorical?: boolean;
        includeAutomations?: boolean;
      },
    ) => bridge.listBackgroundTasks(req),
  );
  ipcMain.handle(
    IPC_INVOKE.backgroundGetHistory,
    (_evt, req: BackgroundTaskHistoryQuery) => bridge.getBackgroundTaskHistory(req),
  );
  ipcMain.handle(IPC_INVOKE.backgroundDeleteHistory, (_evt, taskId: string) =>
    bridge.deleteBackgroundTaskHistory(taskId),
  );
  ipcMain.handle(
    IPC_INVOKE.backgroundWatch,
    (_evt, taskId: string, afterOffset?: string | number) => {
      bridge.watchBackground(taskId, afterOffset ?? 0);
      return { watching: true };
    },
  );
  ipcMain.handle(IPC_INVOKE.backgroundUnwatch, (_evt, taskId: string) => {
    bridge.unwatchBackground(taskId);
  });
  ipcMain.handle(
    IPC_INVOKE.backgroundWriteInput,
    (_evt, taskId: string, data: string | Uint8Array) => bridge.writePtyInput(taskId, data),
  );
  ipcMain.handle(
    IPC_INVOKE.backgroundResize,
    (_evt, taskId: string, cols: number, rows: number) => bridge.resizePty(taskId, cols, rows),
  );
  ipcMain.handle(
    IPC_INVOKE.backgroundClaimViewport,
    (_evt, taskId: string, cols: number, rows: number) =>
      bridge.claimViewport(taskId, cols, rows),
  );
  ipcMain.handle(IPC_INVOKE.backgroundKill, (_evt, taskId: string, force?: boolean) =>
    bridge.killBackgroundTask(taskId, Boolean(force)),
  );

  return [
    IPC_INVOKE.backgroundCreateTerminal,
    IPC_INVOKE.backgroundList,
    IPC_INVOKE.backgroundGetHistory,
    IPC_INVOKE.backgroundDeleteHistory,
    IPC_INVOKE.backgroundWatch,
    IPC_INVOKE.backgroundUnwatch,
    IPC_INVOKE.backgroundWriteInput,
    IPC_INVOKE.backgroundResize,
    IPC_INVOKE.backgroundClaimViewport,
    IPC_INVOKE.backgroundKill,
  ];
}

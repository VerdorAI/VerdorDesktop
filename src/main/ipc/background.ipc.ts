/**
 * `[Main]` 后台任务、异步调度历史与交互式 PTY 终端（`BackgroundService`）主进程 IPC 注册模块（`design/0012`、`design/0081`、`design/0085`）。
 *
 * @remarks
 * 承接渲染层终端与后台任务控制调用，并按 `node-scope` 哨兵透传至多设备连接池目标槽位。
 */

import { ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type {
  BackgroundTaskHistoryQuery,
  GetQuickShellTranscriptInput,
  RunQuickShellInput,
  TaskScope,
} from '../../shared/types';
import type { ConnectionManager } from '../connection-manager';
import { extractScopedIpcArgs, resolveScopedBridge } from './node-scope';

// ==============================
// 导出后台任务与 PTY 终端 IPC 注册函数
// ==============================

/**
 * `[Main]` 注册 `BackgroundService` 与终端面板 PTY 控制的全部 IPC 处理器（支持 `node-scope` 多设备定向路由）。
 *
 * @param manager - 主进程 {@link ConnectionManager} 实例
 * @returns 本模块注册的所有 `ipcMain.handle` 通道名称列表
 */
export function registerBackgroundIpc(manager: ConnectionManager): string[] {
  const handleScoped = <R>(
    channel: string,
    fn: (
      bridge: ReturnType<ConnectionManager['getBridge']>,
      args: unknown[],
      nodeId?: string,
    ) => R,
  ) => {
    ipcMain.handle(channel, (_evt, ...rawArgs: unknown[]) => {
      const { nodeId, args } = extractScopedIpcArgs(rawArgs);
      return fn(resolveScopedBridge(manager, nodeId), args, nodeId);
    });
  };

  handleScoped(IPC_INVOKE.backgroundCreateTerminal, (bridge, [req]) =>
    bridge.createUserTerminal(
      req as { workspaceRoot: string; shell?: string; cols: number; rows: number; title?: string },
    ),
  );
  handleScoped(IPC_INVOKE.backgroundList, (bridge, [req]) =>
    bridge.listBackgroundTasks(
      req as
        | {
            sessionId?: string;
            workspaceRoot?: string;
            scope?: TaskScope;
            includeHistorical?: boolean;
            includeAutomations?: boolean;
          }
        | undefined,
    ),
  );
  handleScoped(IPC_INVOKE.backgroundGetHistory, (bridge, [req]) =>
    bridge.getBackgroundTaskHistory(req as BackgroundTaskHistoryQuery),
  );
  handleScoped(IPC_INVOKE.backgroundDeleteHistory, (bridge, [taskId]) =>
    bridge.deleteBackgroundTaskHistory(taskId as string),
  );
  handleScoped(IPC_INVOKE.backgroundWatch, (bridge, [taskId, afterOffset], nodeId) => {
    bridge.watchBackground(
      taskId as string,
      (afterOffset as string | number | undefined) ?? 0,
      nodeId,
    );
    return { watching: true };
  });
  handleScoped(IPC_INVOKE.backgroundUnwatch, (bridge, [taskId], nodeId) => {
    bridge.unwatchBackground(taskId as string, nodeId);
  });
  handleScoped(IPC_INVOKE.backgroundWriteInput, (bridge, [taskId, data], nodeId) =>
    bridge.writePtyInput(taskId as string, data as string | Uint8Array, nodeId),
  );
  handleScoped(IPC_INVOKE.backgroundResize, (bridge, [taskId, cols, rows], nodeId) =>
    bridge.resizePty(taskId as string, cols as number, rows as number, nodeId),
  );
  handleScoped(IPC_INVOKE.backgroundClaimViewport, (bridge, [taskId, cols, rows], nodeId) =>
    bridge.claimViewport(taskId as string, cols as number, rows as number, nodeId),
  );
  handleScoped(IPC_INVOKE.backgroundKill, (bridge, [taskId, force], nodeId) =>
    bridge.killBackgroundTask(taskId as string, Boolean(force), nodeId),
  );
  handleScoped(IPC_INVOKE.backgroundRunQuickShell, (bridge, [req], nodeId) =>
    bridge.runQuickShell(req as RunQuickShellInput, nodeId),
  );
  handleScoped(IPC_INVOKE.backgroundGetQuickShellTranscript, (bridge, [req], nodeId) =>
    bridge.getQuickShellTranscript(req as GetQuickShellTranscriptInput, nodeId),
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
    IPC_INVOKE.backgroundRunQuickShell,
    IPC_INVOKE.backgroundGetQuickShellTranscript,
  ];
}

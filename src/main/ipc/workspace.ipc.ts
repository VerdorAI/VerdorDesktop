import { ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type { ConnectionManager } from '../connection-manager';

// ==============================
// 导出工作区服务 IPC 注册函数
// ==============================

/**
 * `[Main]` 注册 `WorkspaceService` 相关的全部主进程 IPC 处理器。
 *
 * @remarks
 * 包含文件/符号 `@` 引用自动补全（`limit` 缺省回退为 `20`）、Git 工作区变更状态查询、
 * Worktree 列表读取、Skills 列表获取与当前会话斜杠命令查询。
 *
 * @param manager - 主进程 {@link ConnectionManager} 实例
 * @returns 本模块注册的所有 `ipcMain.handle` 通道名称列表
 */
export function registerWorkspaceIpc(manager: ConnectionManager): string[] {
  const bridge = manager.getBridge();

  ipcMain.handle(
    IPC_INVOKE.workspaceCompleteMention,
    (_evt, workspaceRoot: string, query: string, limit?: number) =>
      bridge.completeMention(workspaceRoot, query, limit ?? 20),
  );
  ipcMain.handle(IPC_INVOKE.workspaceGetGitStatus, (_evt, workspaceRoot: string) =>
    bridge.getGitStatus(workspaceRoot),
  );
  ipcMain.handle(IPC_INVOKE.workspaceListWorktrees, (_evt, workspaceRoot: string) =>
    bridge.listWorktrees(workspaceRoot),
  );
  ipcMain.handle(IPC_INVOKE.workspaceListSkills, (_evt, workspaceRoot: string) =>
    bridge.listSkills(workspaceRoot),
  );
  ipcMain.handle(IPC_INVOKE.workspaceListCommands, (_evt, sessionId: string) =>
    bridge.listCommands(sessionId),
  );

  return [
    IPC_INVOKE.workspaceCompleteMention,
    IPC_INVOKE.workspaceGetGitStatus,
    IPC_INVOKE.workspaceListWorktrees,
    IPC_INVOKE.workspaceListSkills,
    IPC_INVOKE.workspaceListCommands,
  ];
}

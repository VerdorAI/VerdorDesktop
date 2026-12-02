import { ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type { ConnectionManager } from '../connection-manager';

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

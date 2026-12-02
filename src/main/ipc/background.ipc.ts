import { ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type { TaskScope } from '../../shared/types';
import type { ConnectionManager } from '../connection-manager';

/**
 * Registers all BackgroundService / TerminalPanel PTY IPC handlers (100% backward compatible).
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
    (_evt, req?: { sessionId?: string; workspaceRoot?: string; scope?: TaskScope }) =>
      bridge.listBackgroundTasks(req),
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
    IPC_INVOKE.backgroundWatch,
    IPC_INVOKE.backgroundUnwatch,
    IPC_INVOKE.backgroundWriteInput,
    IPC_INVOKE.backgroundResize,
    IPC_INVOKE.backgroundClaimViewport,
    IPC_INVOKE.backgroundKill,
  ];
}

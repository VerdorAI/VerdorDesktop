import { ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type { CreateSessionInput, SendSessionCommandInput } from '../../shared/types';
import type { ConnectionManager } from '../connection-manager';

export function registerSessionIpc(manager: ConnectionManager): string[] {
  const bridge = manager.getBridge();

  ipcMain.handle(IPC_INVOKE.sessionCreate, (_evt, req: CreateSessionInput) =>
    bridge.createSession(req),
  );
  ipcMain.handle(IPC_INVOKE.sessionList, (_evt, workspaceRoot?: string) =>
    bridge.listSessions(workspaceRoot ?? ''),
  );
  ipcMain.handle(
    IPC_INVOKE.sessionGetSnapshot,
    (_evt, sessionId: string, recentEventLimit?: number) =>
      bridge.getSessionSnapshot(sessionId, recentEventLimit ?? 200),
  );
  ipcMain.handle(
    IPC_INVOKE.sessionDelete,
    (
      _evt,
      req: { sessionId: string; cleanupWorktree?: boolean; forceDirtyWorktree?: boolean },
    ) => bridge.deleteSession(req),
  );
  ipcMain.handle(
    IPC_INVOKE.sessionWatch,
    (_evt, sessionId: string, afterSeq?: string | number) => {
      bridge.watchSession(sessionId, afterSeq ?? 0);
      return { watching: true };
    },
  );
  ipcMain.handle(IPC_INVOKE.sessionUnwatch, (_evt, sessionId: string) => {
    bridge.unwatchSession(sessionId);
  });
  ipcMain.handle(IPC_INVOKE.sessionSendCommand, (_evt, req: SendSessionCommandInput) =>
    bridge.sendSessionCommand(req),
  );

  return [
    IPC_INVOKE.sessionCreate,
    IPC_INVOKE.sessionList,
    IPC_INVOKE.sessionGetSnapshot,
    IPC_INVOKE.sessionDelete,
    IPC_INVOKE.sessionWatch,
    IPC_INVOKE.sessionUnwatch,
    IPC_INVOKE.sessionSendCommand,
  ];
}

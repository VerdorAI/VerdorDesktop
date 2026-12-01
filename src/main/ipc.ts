import { BrowserWindow, dialog, ipcMain } from 'electron';
import { IPC_EVENTS, IPC_INVOKE } from '../shared/ipc-channels';
import type {
  ConnectionConfig,
  CreateSessionInput,
  DesktopPreferences,
  RemoteNodeProfile,
  SendSessionCommandInput,
  TaskScope,
} from '../shared/types';
import type { ConnectionManager } from './connection-manager';

function broadcastToWindows(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send(channel, payload);
    }
  }
}

/**
 * Registers all strongly-typed IPC handlers for ZephyrDesktop and binds
 * ConnectionManager / GrpcBridge push streams to BrowserWindow webContents.
 */
export function registerZephyrIpc(manager: ConnectionManager): () => void {
  const bridge = manager.getBridge();
  const store = manager.getStore();

  // Forward Main -> Renderer push events
  const onStateChanged = (state: unknown) => broadcastToWindows(IPC_EVENTS.connectionState, state);
  const onNotice = (frame: unknown) => broadcastToWindows(IPC_EVENTS.noticeFrame, frame);
  const onSessionFrame = (frame: unknown) => broadcastToWindows(IPC_EVENTS.sessionFrame, frame);
  const onSessionSnapshotRefresh = (payload: unknown) =>
    broadcastToWindows(IPC_EVENTS.sessionSnapshotRefresh, payload);
  const onBackgroundFrame = (frame: unknown) =>
    broadcastToWindows(IPC_EVENTS.backgroundFrame, frame);

  manager.on('stateChanged', onStateChanged);
  manager.on('notice', onNotice);
  manager.on('sessionFrame', onSessionFrame);
  manager.on('sessionSnapshotRefresh', onSessionSnapshotRefresh);
  manager.on('backgroundFrame', onBackgroundFrame);

  // Connection & Discovery
  ipcMain.handle(IPC_INVOKE.connectionGetState, () => manager.getState());
  ipcMain.handle(IPC_INVOKE.connectionProbeLocal, () => manager.probeLocalDaemon());
  ipcMain.handle(IPC_INVOKE.connectionConnect, (_evt, config: ConnectionConfig) =>
    manager.connect(config),
  );
  ipcMain.handle(IPC_INVOKE.connectionDisconnect, () => manager.disconnect());

  // Desktop UI preferences & connection profiles
  ipcMain.handle(IPC_INVOKE.profilesList, () => store.listProfiles());
  ipcMain.handle(
    IPC_INVOKE.profilesSave,
    (_evt, profile: Omit<RemoteNodeProfile, 'updatedUnixMs'>) => store.saveProfile(profile),
  );
  ipcMain.handle(IPC_INVOKE.profilesDelete, (_evt, id: string) => store.deleteProfile(id));
  ipcMain.handle(IPC_INVOKE.preferencesGet, () => store.loadPreferences());
  ipcMain.handle(IPC_INVOKE.preferencesUpdate, (_evt, patch: Partial<DesktopPreferences>) =>
    store.updatePreferences(patch),
  );
  ipcMain.handle(IPC_INVOKE.dialogSelectDirectory, async () => {
    const focused = BrowserWindow.getFocusedWindow();
    const res = focused
      ? await dialog.showOpenDialog(focused, {
          properties: ['openDirectory', 'createDirectory'],
        })
      : await dialog.showOpenDialog({
          properties: ['openDirectory', 'createDirectory'],
        });
    if (res.canceled || res.filePaths.length === 0) {
      return null;
    }
    return res.filePaths[0];
  });

  // NodeService
  ipcMain.handle(IPC_INVOKE.nodeListHarnesses, (_evt, forceProbe?: boolean) =>
    manager.refreshHarnesses(Boolean(forceProbe)),
  );

  // SessionService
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

  // BackgroundService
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

  // WorkspaceService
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

  // ConfigService (strictly redacted)
  ipcMain.handle(IPC_INVOKE.configGetSummary, () => bridge.getConfigSummary());
  ipcMain.handle(IPC_INVOKE.configGetIdentity, () => bridge.getIdentity());
  ipcMain.handle(IPC_INVOKE.configGetDiagnostics, () => bridge.getDiagnostics());

  return () => {
    manager.off('stateChanged', onStateChanged);
    manager.off('notice', onNotice);
    manager.off('sessionFrame', onSessionFrame);
    manager.off('sessionSnapshotRefresh', onSessionSnapshotRefresh);
    manager.off('backgroundFrame', onBackgroundFrame);
    for (const channel of Object.values(IPC_INVOKE)) {
      ipcMain.removeHandler(channel);
    }
  };
}

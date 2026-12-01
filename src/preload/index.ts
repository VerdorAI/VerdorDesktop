import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { IPC_EVENTS, IPC_INVOKE } from '../shared/ipc-channels';
import type {
  ConnectionConfig,
  ConnectionState,
  CreateSessionInput,
  DesktopPreferences,
  NoticeFrame__Output,
  RemoteNodeProfile,
  SendSessionCommandInput,
  SerializedBackgroundFrame,
  SessionServerFrame__Output,
  SessionSnapshotRefreshEvent,
  TaskScope,
  ZephyrDesktopApi,
} from '../shared/types';

function subscribeEvent<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, payload: T) => {
    cb(payload);
  };
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const zephyrApi: ZephyrDesktopApi = {
  // Connection & Discovery
  getConnectionState: () => ipcRenderer.invoke(IPC_INVOKE.connectionGetState),
  probeLocalDaemon: () => ipcRenderer.invoke(IPC_INVOKE.connectionProbeLocal),
  connect: (config: ConnectionConfig) => ipcRenderer.invoke(IPC_INVOKE.connectionConnect, config),
  disconnect: () => ipcRenderer.invoke(IPC_INVOKE.connectionDisconnect),

  // Desktop UI preferences & connection profiles
  listProfiles: () => ipcRenderer.invoke(IPC_INVOKE.profilesList),
  saveProfile: (profile: Omit<RemoteNodeProfile, 'updatedUnixMs'>) =>
    ipcRenderer.invoke(IPC_INVOKE.profilesSave, profile),
  deleteProfile: (id: string) => ipcRenderer.invoke(IPC_INVOKE.profilesDelete, id),
  getPreferences: () => ipcRenderer.invoke(IPC_INVOKE.preferencesGet),
  updatePreferences: (patch: Partial<DesktopPreferences>) =>
    ipcRenderer.invoke(IPC_INVOKE.preferencesUpdate, patch),
  selectDirectory: () => ipcRenderer.invoke(IPC_INVOKE.dialogSelectDirectory),

  // NodeService
  listHarnesses: (forceProbe?: boolean) =>
    ipcRenderer.invoke(IPC_INVOKE.nodeListHarnesses, forceProbe),

  // SessionService
  createSession: (req: CreateSessionInput) => ipcRenderer.invoke(IPC_INVOKE.sessionCreate, req),
  listSessions: (workspaceRoot?: string) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionList, workspaceRoot),
  getSessionSnapshot: (sessionId: string, recentEventLimit?: number) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionGetSnapshot, sessionId, recentEventLimit),
  deleteSession: (req) => ipcRenderer.invoke(IPC_INVOKE.sessionDelete, req),
  watchSession: (sessionId: string, afterSeq?: string | number) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionWatch, sessionId, afterSeq),
  unwatchSession: (sessionId: string) => ipcRenderer.invoke(IPC_INVOKE.sessionUnwatch, sessionId),
  sendSessionCommand: (req: SendSessionCommandInput) =>
    ipcRenderer.invoke(IPC_INVOKE.sessionSendCommand, req),

  // BackgroundService
  createUserTerminal: (req) => ipcRenderer.invoke(IPC_INVOKE.backgroundCreateTerminal, req),
  listBackgroundTasks: (req?: {
    sessionId?: string;
    workspaceRoot?: string;
    scope?: TaskScope;
  }) => ipcRenderer.invoke(IPC_INVOKE.backgroundList, req),
  watchBackground: (taskId: string, afterOffset?: string | number) =>
    ipcRenderer.invoke(IPC_INVOKE.backgroundWatch, taskId, afterOffset),
  unwatchBackground: (taskId: string) =>
    ipcRenderer.invoke(IPC_INVOKE.backgroundUnwatch, taskId),
  writePtyInput: (taskId: string, data: string | Uint8Array) =>
    ipcRenderer.invoke(IPC_INVOKE.backgroundWriteInput, taskId, data),
  resizePty: (taskId: string, cols: number, rows: number) =>
    ipcRenderer.invoke(IPC_INVOKE.backgroundResize, taskId, cols, rows),
  claimViewport: (taskId: string, cols: number, rows: number) =>
    ipcRenderer.invoke(IPC_INVOKE.backgroundClaimViewport, taskId, cols, rows),
  killBackgroundTask: (taskId: string, force?: boolean) =>
    ipcRenderer.invoke(IPC_INVOKE.backgroundKill, taskId, force),

  // WorkspaceService
  completeMention: (workspaceRoot: string, query: string, limit?: number) =>
    ipcRenderer.invoke(IPC_INVOKE.workspaceCompleteMention, workspaceRoot, query, limit),
  getGitStatus: (workspaceRoot: string) =>
    ipcRenderer.invoke(IPC_INVOKE.workspaceGetGitStatus, workspaceRoot),
  listWorktrees: (workspaceRoot: string) =>
    ipcRenderer.invoke(IPC_INVOKE.workspaceListWorktrees, workspaceRoot),
  listSkills: (workspaceRoot: string) =>
    ipcRenderer.invoke(IPC_INVOKE.workspaceListSkills, workspaceRoot),
  listCommands: (sessionId: string) => ipcRenderer.invoke(IPC_INVOKE.workspaceListCommands, sessionId),

  // ConfigService
  getConfigSummary: () => ipcRenderer.invoke(IPC_INVOKE.configGetSummary),
  getIdentity: () => ipcRenderer.invoke(IPC_INVOKE.configGetIdentity),
  getDiagnostics: () => ipcRenderer.invoke(IPC_INVOKE.configGetDiagnostics),

  // Push events
  onConnectionState: (cb) => subscribeEvent<ConnectionState>(IPC_EVENTS.connectionState, cb),
  onNotice: (cb) => subscribeEvent<NoticeFrame__Output>(IPC_EVENTS.noticeFrame, cb),
  onSessionFrame: (cb) => subscribeEvent<SessionServerFrame__Output>(IPC_EVENTS.sessionFrame, cb),
  onSessionSnapshotRefresh: (cb) =>
    subscribeEvent<SessionSnapshotRefreshEvent>(IPC_EVENTS.sessionSnapshotRefresh, cb),
  onBackgroundFrame: (cb) =>
    subscribeEvent<SerializedBackgroundFrame>(IPC_EVENTS.backgroundFrame, cb),
};

contextBridge.exposeInMainWorld('zephyr', zephyrApi);

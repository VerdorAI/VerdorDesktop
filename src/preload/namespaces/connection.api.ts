import { ipcRenderer, type IpcRendererEvent } from 'electron';
import { IPC_EVENTS, IPC_INVOKE } from '../../shared/contracts/channels';
import type { ZephyrDesktopApi } from '../../shared/contracts/desktop-api';
import type {
  ConnectionConfig,
  ConnectionState,
  DesktopPreferences,
  NoticeFrame__Output,
  RemoteNodeProfile,
} from '../../shared/types';

export function subscribeIpcEvent<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, payload: T) => {
    cb(payload);
  };
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

export type ConnectionPreloadApi = Pick<
  ZephyrDesktopApi,
  | 'getConnectionState'
  | 'probeLocalDaemon'
  | 'connect'
  | 'disconnect'
  | 'listProfiles'
  | 'saveProfile'
  | 'deleteProfile'
  | 'getPreferences'
  | 'updatePreferences'
  | 'selectDirectory'
  | 'listHarnesses'
  | 'onConnectionState'
  | 'onNotice'
>;

export const connectionApi: ConnectionPreloadApi = {
  getConnectionState: () => ipcRenderer.invoke(IPC_INVOKE.connectionGetState),
  probeLocalDaemon: () => ipcRenderer.invoke(IPC_INVOKE.connectionProbeLocal),
  connect: (config: ConnectionConfig) => ipcRenderer.invoke(IPC_INVOKE.connectionConnect, config),
  disconnect: () => ipcRenderer.invoke(IPC_INVOKE.connectionDisconnect),

  listProfiles: () => ipcRenderer.invoke(IPC_INVOKE.profilesList),
  saveProfile: (profile: Omit<RemoteNodeProfile, 'updatedUnixMs'>) =>
    ipcRenderer.invoke(IPC_INVOKE.profilesSave, profile),
  deleteProfile: (id: string) => ipcRenderer.invoke(IPC_INVOKE.profilesDelete, id),
  getPreferences: () => ipcRenderer.invoke(IPC_INVOKE.preferencesGet),
  updatePreferences: (patch: Partial<DesktopPreferences>) =>
    ipcRenderer.invoke(IPC_INVOKE.preferencesUpdate, patch),
  selectDirectory: () => ipcRenderer.invoke(IPC_INVOKE.dialogSelectDirectory),

  listHarnesses: (forceProbe?: boolean) =>
    ipcRenderer.invoke(IPC_INVOKE.nodeListHarnesses, forceProbe),

  onConnectionState: (cb) => subscribeIpcEvent<ConnectionState>(IPC_EVENTS.connectionState, cb),
  onNotice: (cb) => subscribeIpcEvent<NoticeFrame__Output>(IPC_EVENTS.noticeFrame, cb),
};

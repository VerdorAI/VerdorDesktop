import { ipcRenderer } from 'electron';
import { IPC_EVENTS, IPC_INVOKE } from '../../shared/contracts/channels';
import type { ZephyrDesktopApi } from '../../shared/contracts/desktop-api';
import type { SerializedBackgroundFrame, TaskScope } from '../../shared/types';
import { subscribeIpcEvent } from './connection.api';

export type BackgroundPreloadApi = Pick<
  ZephyrDesktopApi,
  | 'createUserTerminal'
  | 'listBackgroundTasks'
  | 'watchBackground'
  | 'unwatchBackground'
  | 'writePtyInput'
  | 'resizePty'
  | 'claimViewport'
  | 'killBackgroundTask'
  | 'onBackgroundFrame'
>;

export const backgroundApi: BackgroundPreloadApi = {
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

  onBackgroundFrame: (cb) =>
    subscribeIpcEvent<SerializedBackgroundFrame>(IPC_EVENTS.backgroundFrame, cb),
};

import { ipcRenderer } from 'electron';
import { IPC_EVENTS, IPC_INVOKE } from '../../shared/contracts/channels';
import type { ZephyrDesktopApi } from '../../shared/contracts/desktop-api';
import type {
  CreateSessionInput,
  SendSessionCommandInput,
  SessionServerFrame__Output,
  SessionSnapshotRefreshEvent,
} from '../../shared/types';
import { subscribeIpcEvent } from './connection.api';

export type SessionPreloadApi = Pick<
  ZephyrDesktopApi,
  | 'createSession'
  | 'listSessions'
  | 'getSessionSnapshot'
  | 'deleteSession'
  | 'watchSession'
  | 'unwatchSession'
  | 'sendSessionCommand'
  | 'onSessionFrame'
  | 'onSessionSnapshotRefresh'
>;

export const sessionApi: SessionPreloadApi = {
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

  onSessionFrame: (cb) =>
    subscribeIpcEvent<SessionServerFrame__Output>(IPC_EVENTS.sessionFrame, cb),
  onSessionSnapshotRefresh: (cb) =>
    subscribeIpcEvent<SessionSnapshotRefreshEvent>(IPC_EVENTS.sessionSnapshotRefresh, cb),
};

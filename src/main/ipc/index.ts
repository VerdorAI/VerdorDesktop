import { BrowserWindow, ipcMain } from 'electron';
import { IPC_EVENTS } from '../../shared/contracts/channels';
import type { ConnectionManager } from '../connection-manager';
import { registerBackgroundIpc } from './background.ipc';
import { registerConfigIpc } from './config.ipc';
import { registerConnectionIpc } from './connection.ipc';
import { registerHubIpc } from './hub.ipc';
import { registerPluginIpc } from './plugin.ipc';
import { registerSessionIpc } from './session.ipc';
import { registerWorkspaceIpc } from './workspace.ipc';

/**
 * Broadcasts a Main -> Renderer push event to every live (non-destroyed) BrowserWindow.
 */
export function broadcastToWindows(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send(channel, payload);
    }
  }
}

/**
 * Registers all domain IPC handlers (`connection`, `session`, `background`, `workspace`,
 * `config`, and reserved `hub`) and forwards ConnectionManager / RpcStreamHub events to all
 * live BrowserWindows. Returns an idempotent teardown callback.
 */
export function registerZephyrIpc(manager: ConnectionManager): () => void {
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

  const registeredChannels = [
    ...registerConnectionIpc(manager),
    ...registerSessionIpc(manager),
    ...registerBackgroundIpc(manager),
    ...registerWorkspaceIpc(manager),
    ...registerConfigIpc(manager),
    ...registerHubIpc(manager),
    ...registerPluginIpc(manager),
  ];

  let disposed = false;
  return () => {
    if (disposed) {
      return;
    }
    disposed = true;
    manager.off('stateChanged', onStateChanged);
    manager.off('notice', onNotice);
    manager.off('sessionFrame', onSessionFrame);
    manager.off('sessionSnapshotRefresh', onSessionSnapshotRefresh);
    manager.off('backgroundFrame', onBackgroundFrame);
    for (const channel of registeredChannels) {
      ipcMain.removeHandler(channel);
    }
  };
}

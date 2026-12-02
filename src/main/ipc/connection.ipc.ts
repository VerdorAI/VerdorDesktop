import { BrowserWindow, dialog, ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type {
  ConnectionConfig,
  DesktopPreferences,
  RemoteNodeProfile,
} from '../../shared/types';
import type { ConnectionManager } from '../connection-manager';

export function registerConnectionIpc(manager: ConnectionManager): string[] {
  const store = manager.getStore();

  ipcMain.handle(IPC_INVOKE.connectionGetState, () => manager.getState());
  ipcMain.handle(IPC_INVOKE.connectionProbeLocal, () => manager.probeLocalDaemon());
  ipcMain.handle(IPC_INVOKE.connectionConnect, (_evt, config: ConnectionConfig) =>
    manager.connect(config),
  );
  ipcMain.handle(IPC_INVOKE.connectionDisconnect, () => manager.disconnect());

  // Desktop-local UI preferences & remote node profiles (non-secret only)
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

  return [
    IPC_INVOKE.connectionGetState,
    IPC_INVOKE.connectionProbeLocal,
    IPC_INVOKE.connectionConnect,
    IPC_INVOKE.connectionDisconnect,
    IPC_INVOKE.profilesList,
    IPC_INVOKE.profilesSave,
    IPC_INVOKE.profilesDelete,
    IPC_INVOKE.preferencesGet,
    IPC_INVOKE.preferencesUpdate,
    IPC_INVOKE.dialogSelectDirectory,
    IPC_INVOKE.nodeListHarnesses,
  ];
}

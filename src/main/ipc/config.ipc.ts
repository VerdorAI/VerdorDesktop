import { ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type { ConnectionManager } from '../connection-manager';

/**
 * Registers strictly redacted ConfigService IPC handlers.
 */
export function registerConfigIpc(manager: ConnectionManager): string[] {
  const bridge = manager.getBridge();

  ipcMain.handle(IPC_INVOKE.configGetSummary, () => bridge.getConfigSummary());
  ipcMain.handle(IPC_INVOKE.configGetIdentity, () => bridge.getIdentity());
  ipcMain.handle(IPC_INVOKE.configGetDiagnostics, () => bridge.getDiagnostics());

  return [
    IPC_INVOKE.configGetSummary,
    IPC_INVOKE.configGetIdentity,
    IPC_INVOKE.configGetDiagnostics,
  ];
}

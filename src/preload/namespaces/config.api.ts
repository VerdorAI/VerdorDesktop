import { ipcRenderer } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type { ZephyrDesktopApi } from '../../shared/contracts/desktop-api';

export type ConfigPreloadApi = Pick<
  ZephyrDesktopApi,
  'getConfigSummary' | 'getIdentity' | 'getDiagnostics'
>;

export const configApi: ConfigPreloadApi = {
  getConfigSummary: () => ipcRenderer.invoke(IPC_INVOKE.configGetSummary),
  getIdentity: () => ipcRenderer.invoke(IPC_INVOKE.configGetIdentity),
  getDiagnostics: () => ipcRenderer.invoke(IPC_INVOKE.configGetDiagnostics),
};

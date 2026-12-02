import { ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type { PreviewLinkInput } from '../../shared/types';
import type { ConnectionManager } from '../connection-manager';

export function registerPluginIpc(manager: ConnectionManager): string[] {
  const bridge = manager.getBridge();

  ipcMain.handle(IPC_INVOKE.pluginPreviewLink, (_evt, req: PreviewLinkInput) =>
    bridge.previewLink(req),
  );

  return [IPC_INVOKE.pluginPreviewLink];
}

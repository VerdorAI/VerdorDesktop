import { ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type {
  GetPluginViewInput,
  InvokePluginActionInput,
  ListPluginsInput,
  PreviewLinkInput,
  ReadPluginAssetInput,
  SetPluginTrustInput,
} from '../../shared/types';
import type { ConnectionManager } from '../connection-manager';

export function registerPluginIpc(manager: ConnectionManager): string[] {
  const bridge = manager.getBridge();

  ipcMain.handle(IPC_INVOKE.pluginPreviewLink, (_evt, req: PreviewLinkInput) =>
    bridge.previewLink(req),
  );
  ipcMain.handle(IPC_INVOKE.pluginListPlugins, (_evt, req?: ListPluginsInput) =>
    bridge.listPlugins(req),
  );
  ipcMain.handle(IPC_INVOKE.pluginSetTrust, (_evt, req: SetPluginTrustInput) =>
    bridge.setPluginTrust(req),
  );
  ipcMain.handle(IPC_INVOKE.pluginReadAsset, (_evt, req: ReadPluginAssetInput) =>
    bridge.readPluginAsset(req),
  );
  ipcMain.handle(IPC_INVOKE.pluginGetView, (_evt, req: GetPluginViewInput) =>
    bridge.getPluginView(req),
  );
  ipcMain.handle(IPC_INVOKE.pluginInvokeAction, (_evt, req: InvokePluginActionInput) =>
    bridge.invokePluginAction(req),
  );
  ipcMain.handle(IPC_INVOKE.pluginListBoardStatus, (_evt, workspaceRoot?: string) =>
    bridge.listPluginBoardStatus(workspaceRoot),
  );

  return [
    IPC_INVOKE.pluginPreviewLink,
    IPC_INVOKE.pluginListPlugins,
    IPC_INVOKE.pluginSetTrust,
    IPC_INVOKE.pluginReadAsset,
    IPC_INVOKE.pluginGetView,
    IPC_INVOKE.pluginInvokeAction,
    IPC_INVOKE.pluginListBoardStatus,
  ];
}

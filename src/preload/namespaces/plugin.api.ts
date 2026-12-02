import { ipcRenderer } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type { PluginPreviewBridge } from '../../shared/contracts/desktop-api';
import type {
  GetPluginViewInput,
  InvokePluginActionInput,
  ListPluginsInput,
  PreviewLinkInput,
  ReadPluginAssetInput,
  SetPluginTrustInput,
} from '../../shared/types';

export type PluginPreloadApi = PluginPreviewBridge;

export const pluginApi: PluginPreloadApi = {
  previewLink: (req: PreviewLinkInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginPreviewLink, req),
  listPlugins: (req?: ListPluginsInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginListPlugins, req),
  setPluginTrust: (req: SetPluginTrustInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginSetTrust, req),
  readPluginAsset: (req: ReadPluginAssetInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginReadAsset, req),
  getPluginView: (req: GetPluginViewInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginGetView, req),
  invokePluginAction: (req: InvokePluginActionInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginInvokeAction, req),
  listPluginBoardStatus: (workspaceRoot?: string) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginListBoardStatus, workspaceRoot),
};

import { ipcRenderer } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type { PluginPreviewBridge } from '../../shared/contracts/desktop-api';
import type { PreviewLinkInput } from '../../shared/types';

export type PluginPreloadApi = PluginPreviewBridge;

export const pluginApi: PluginPreloadApi = {
  previewLink: (req: PreviewLinkInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginPreviewLink, req),
};

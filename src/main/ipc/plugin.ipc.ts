import { ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type {
  DaemonBrowserCookieEntry,
  GetPluginViewInput,
  InspectExternalPluginInput,
  InstallExternalPluginInput,
  InvokePluginActionInput,
  ListPluginsInput,
  PreviewLinkInput,
  ReadPluginAssetInput,
  ScanLocalExternalPluginsInput,
  SetPluginTrustInput,
  UninstallPluginInput,
  UpdateImportedPluginInput,
} from '../../shared/types';
import type { ConnectionManager } from '../connection-manager';

// ==============================
// 导出插件与链接预览 IPC 注册函数
// ==============================

/**
 * `[Main]` 注册 `PluginService` 相关的链接预览、开放插件能力与受控共享 Cookie 同步 IPC 处理器。
 *
 * @param manager - 主进程 {@link ConnectionManager} 实例
 * @returns 本模块注册的所有 `ipcMain.handle` 通道名称列表
 */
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
  ipcMain.handle(IPC_INVOKE.pluginScanLocalExternal, (_evt, req?: ScanLocalExternalPluginsInput) =>
    bridge.scanLocalExternalPlugins(req),
  );
  ipcMain.handle(IPC_INVOKE.pluginInspectExternal, (_evt, req: InspectExternalPluginInput) =>
    bridge.inspectExternalPlugin(req),
  );
  ipcMain.handle(IPC_INVOKE.pluginInstallExternal, (_evt, req: InstallExternalPluginInput) =>
    bridge.installExternalPlugin(req),
  );
  ipcMain.handle(IPC_INVOKE.pluginUpdateImported, (_evt, req: UpdateImportedPluginInput) =>
    bridge.updateImportedPlugin(req),
  );
  ipcMain.handle(IPC_INVOKE.pluginUninstall, (_evt, req: UninstallPluginInput) =>
    bridge.uninstallPlugin(req),
  );
  ipcMain.handle(
    IPC_INVOKE.pluginBrowserImportCookies,
    (_evt, cookies: readonly DaemonBrowserCookieEntry[], source?: string) =>
      bridge.browserImportCookies(cookies, source),
  );

  return [
    IPC_INVOKE.pluginPreviewLink,
    IPC_INVOKE.pluginListPlugins,
    IPC_INVOKE.pluginSetTrust,
    IPC_INVOKE.pluginReadAsset,
    IPC_INVOKE.pluginGetView,
    IPC_INVOKE.pluginInvokeAction,
    IPC_INVOKE.pluginListBoardStatus,
    IPC_INVOKE.pluginScanLocalExternal,
    IPC_INVOKE.pluginInspectExternal,
    IPC_INVOKE.pluginInstallExternal,
    IPC_INVOKE.pluginUpdateImported,
    IPC_INVOKE.pluginUninstall,
    IPC_INVOKE.pluginBrowserImportCookies,
  ];
}

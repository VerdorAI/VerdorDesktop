import { ipcMain } from 'electron';
import { IPC_EVENTS, IPC_INVOKE } from '../../shared/contracts/channels';
import type {
  DaemonBrowserCookieEntry,
  DaemonBrowserInputPayload,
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
import { broadcastToWindows } from './index';

// ==============================
// 导出插件与链接预览 IPC 注册函数
// ==============================

/**
 * `[Main]` 注册 `PluginService` 相关的链接预览与开放插件能力 IPC 处理器。
 *
 * @remarks
 * 包含链接卡片预览（`pluginPreviewLink` 在未连接或旧版 Daemon 返回 `UNIMPLEMENTED` 时于 RPC 层
 * 降级为结构化 `PreviewLinkResult`）、插件清单查询、信任与权限授予、资产字节读取、
 * 声明式 SDUI 视图拉取、动作回调及插件面板状态项查询。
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
  ipcMain.handle(IPC_INVOKE.pluginBrowserRuntimeStatus, () =>
    bridge.getBrowserRuntimeStatus(),
  );
  ipcMain.handle(IPC_INVOKE.pluginBrowserInstallRuntime, (_evt, forceReinstall?: boolean) =>
    bridge.installManagedBrowserRuntime(Boolean(forceReinstall), (progress) => {
      broadcastToWindows(IPC_EVENTS.pluginBrowserInstallProgress, progress);
    }),
  );
  ipcMain.handle(
    IPC_INVOKE.pluginBrowserOpenTab,
    (
      _evt,
      req: {
        readonly tabId?: string;
        readonly url?: string;
        readonly viewportWidth?: number;
        readonly viewportHeight?: number;
        readonly viewportPreset?: string;
      },
    ) => bridge.browserOpenTab(req),
  );
  ipcMain.handle(
    IPC_INVOKE.pluginBrowserNavigate,
    (
      _evt,
      req: {
        readonly tabId: string;
        readonly url: string;
        readonly viewportWidth?: number;
        readonly viewportHeight?: number;
      },
    ) => bridge.browserNavigate(req),
  );
  ipcMain.handle(
    IPC_INVOKE.pluginBrowserControl,
    (
      _evt,
      req: {
        readonly tabId?: string;
        readonly action: 'back' | 'forward' | 'reload' | 'set_viewport' | 'close' | 'clear_cookies';
        readonly viewportWidth?: number;
        readonly viewportHeight?: number;
        readonly viewportPreset?: string;
      },
    ) => bridge.browserControl(req),
  );
  ipcMain.handle(IPC_INVOKE.pluginBrowserDispatchInput, (_evt, req: DaemonBrowserInputPayload) =>
    bridge.browserDispatchInput(req),
  );
  ipcMain.handle(
    IPC_INVOKE.pluginBrowserWatchTab,
    (_evt, req: { readonly tabId: string; readonly maxFps?: number; readonly quality?: number }) =>
      bridge.browserWatchTab(req, (frame) => {
        broadcastToWindows(IPC_EVENTS.pluginBrowserFrame, frame);
      }),
  );
  ipcMain.handle(IPC_INVOKE.pluginBrowserUnwatchTab, (_evt, tabId: string) =>
    bridge.browserUnwatchTab(tabId),
  );
  ipcMain.handle(IPC_INVOKE.pluginBrowserListTabs, () => bridge.browserListTabs());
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
    IPC_INVOKE.pluginBrowserRuntimeStatus,
    IPC_INVOKE.pluginBrowserInstallRuntime,
    IPC_INVOKE.pluginBrowserOpenTab,
    IPC_INVOKE.pluginBrowserNavigate,
    IPC_INVOKE.pluginBrowserControl,
    IPC_INVOKE.pluginBrowserDispatchInput,
    IPC_INVOKE.pluginBrowserWatchTab,
    IPC_INVOKE.pluginBrowserUnwatchTab,
    IPC_INVOKE.pluginBrowserListTabs,
    IPC_INVOKE.pluginBrowserImportCookies,
  ];
}

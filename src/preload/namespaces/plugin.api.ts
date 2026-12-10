/**
 * `[Preload]` 链接预览卡片解析、插件信任治理、沙盒资源读取与 SDUI 视图桥接命名空间。
 *
 * @remarks
 * 本模块运行于 Electron `preload` 受限隔离层，所有方法均为 `invoke` 方向请求-响应调用，
 * 通过白名单 {@link IPC_INVOKE} 通道由主进程 `plugin.ipc.ts` 委托 `PluginRpcService` 处理。
 * 插件生命周期及 UI 副作用推送通知复用 `connectionApi.onNotice` 的全局通知帧通道，
 * 本命名空间不单独注册事件监听，无需额外订阅清理句柄。
 */

import { ipcRenderer } from 'electron';
import { IPC_EVENTS, IPC_INVOKE } from '../../shared/contracts/channels';
import type { PluginPreviewBridge } from '../../shared/contracts/desktop-api';
import { subscribeIpcEvent } from './connection.api';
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

// ==============================
// 插件命名空间类型与 Preload 桥接实现
// ==============================

/**
 * `[Preload]` 插件能力桥接接口类型别名（等同于 {@link PluginPreviewBridge}）。
 */
export type PluginPreloadApi = PluginPreviewBridge;

/**
 * `[Preload]` 挂载到 `window.verdor` 的插件链接预览与开放插件能力桥接实现（纯 `invoke` 请求-响应）。
 */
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
  scanLocalExternalPlugins: (req?: ScanLocalExternalPluginsInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginScanLocalExternal, req),
  inspectExternalPlugin: (req: InspectExternalPluginInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginInspectExternal, req),
  installExternalPlugin: (req: InstallExternalPluginInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginInstallExternal, req),
  updateImportedPlugin: (req: UpdateImportedPluginInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginUpdateImported, req),
  uninstallPlugin: (req: UninstallPluginInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginUninstall, req),
  getBrowserRuntimeStatus: () =>
    ipcRenderer.invoke(IPC_INVOKE.pluginBrowserRuntimeStatus),
  installManagedBrowserRuntime: (forceReinstall?: boolean) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginBrowserInstallRuntime, forceReinstall),
  browserOpenTab: (req) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginBrowserOpenTab, req),
  browserNavigate: (req) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginBrowserNavigate, req),
  browserControl: (req) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginBrowserControl, req),
  browserDispatchInput: (req: DaemonBrowserInputPayload) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginBrowserDispatchInput, req),
  browserWatchTab: (req) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginBrowserWatchTab, req),
  browserUnwatchTab: (tabId: string) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginBrowserUnwatchTab, tabId),
  browserListTabs: () =>
    ipcRenderer.invoke(IPC_INVOKE.pluginBrowserListTabs),
  browserImportCookies: (cookies: readonly DaemonBrowserCookieEntry[], source?: string) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginBrowserImportCookies, cookies, source),
  onBrowserFrame: (cb) => subscribeIpcEvent(IPC_EVENTS.pluginBrowserFrame, cb),
  onBrowserInstallProgress: (cb) =>
    subscribeIpcEvent(IPC_EVENTS.pluginBrowserInstallProgress, cb),
};

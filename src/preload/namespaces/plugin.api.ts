/**
 * `[Preload]` 链接预览卡片解析、插件信任治理、沙盒资源读取与 SDUI 视图桥接命名空间。
 *
 * @remarks
 * 本模块运行于 Electron `preload` 受限隔离层，所有方法均为 `invoke` 方向请求-响应调用，
 * 通过白名单 {@link IPC_INVOKE} 通道由主进程 `plugin.ipc.ts` 委托 `PluginRpcService` 处理。
 */

import { ipcRenderer } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import type { PluginPreviewBridge } from '../../shared/contracts/desktop-api';
import type {
  CheckMarketUpdatesInput,
  CompletePluginMentionInput,
  DaemonBrowserCookieEntry,
  GetMarketItemInput,
  GetPluginSecretStatusInput,
  GetPluginViewInput,
  InspectExternalPluginInput,
  InspectMarketItemInput,
  InstallExternalPluginInput,
  InstallMarketItemInput,
  InvokePluginActionInput,
  InvokePluginSlashCommandInput,
  ListMarketSourcesInput,
  ListPendingPluginApprovalsInput,
  ListPluginSlashCommandsInput,
  ListPluginsInput,
  PreviewLinkInput,
  ReadPluginAssetInput,
  ReadPluginBundleFileInput,
  RemoveMarketSourceInput,
  ResolvePluginApprovalInput,
  ResolvePluginMentionInput,
  ScanLocalExternalPluginsInput,
  SearchMarketInput,
  SetPluginSecretsInput,
  SetPluginTrustInput,
  SuggestPluginCommitMessageInput,
  UninstallPluginInput,
  UpdateImportedPluginInput,
  UpsertMarketSourceInput,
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
  readPluginBundleFile: (req: ReadPluginBundleFileInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginReadBundleFile, req),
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
  browserImportCookies: (cookies: readonly DaemonBrowserCookieEntry[], source?: string) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginBrowserImportCookies, cookies, source),
  listMarketSources: (req?: ListMarketSourcesInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginListMarketSources, req),
  upsertMarketSource: (req: UpsertMarketSourceInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginUpsertMarketSource, req),
  removeMarketSource: (req: RemoveMarketSourceInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginRemoveMarketSource, req),
  searchMarket: (req?: SearchMarketInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginSearchMarket, req),
  getMarketItem: (req: GetMarketItemInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginGetMarketItem, req),
  inspectMarketItem: (req: InspectMarketItemInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginInspectMarketItem, req),
  installMarketItem: (req: InstallMarketItemInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginInstallMarketItem, req),
  checkMarketUpdates: (req?: CheckMarketUpdatesInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginCheckMarketUpdates, req),
  listPendingPluginApprovals: (req?: ListPendingPluginApprovalsInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginListPendingApprovals, req),
  resolvePluginApproval: (req: ResolvePluginApprovalInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginResolveApproval, req),
  listPluginSlashCommands: (req?: ListPluginSlashCommandsInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginListSlashCommands, req),
  invokePluginSlashCommand: (req: InvokePluginSlashCommandInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginInvokeSlashCommand, req),
  completePluginMention: (req: CompletePluginMentionInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginCompleteMention, req),
  resolvePluginMention: (req: ResolvePluginMentionInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginResolveMention, req),
  suggestPluginCommitMessage: (req: SuggestPluginCommitMessageInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginSuggestCommitMessage, req),
  getPluginSecretStatus: (req: GetPluginSecretStatusInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginGetSecretStatus, req),
  setPluginSecrets: (req: SetPluginSecretsInput) =>
    ipcRenderer.invoke(IPC_INVOKE.pluginSetSecrets, req),
};

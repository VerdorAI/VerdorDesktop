import { ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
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
  ipcMain.handle(IPC_INVOKE.pluginReadBundleFile, (_evt, req: ReadPluginBundleFileInput) =>
    bridge.readPluginBundleFile(req),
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
  ipcMain.handle(IPC_INVOKE.pluginListMarketSources, (_evt, req?: ListMarketSourcesInput) =>
    bridge.listMarketSources(req),
  );
  ipcMain.handle(IPC_INVOKE.pluginUpsertMarketSource, (_evt, req: UpsertMarketSourceInput) =>
    bridge.upsertMarketSource(req),
  );
  ipcMain.handle(IPC_INVOKE.pluginRemoveMarketSource, (_evt, req: RemoveMarketSourceInput) =>
    bridge.removeMarketSource(req),
  );
  ipcMain.handle(IPC_INVOKE.pluginSearchMarket, (_evt, req?: SearchMarketInput) =>
    bridge.searchMarket(req),
  );
  ipcMain.handle(IPC_INVOKE.pluginGetMarketItem, (_evt, req: GetMarketItemInput) =>
    bridge.getMarketItem(req),
  );
  ipcMain.handle(IPC_INVOKE.pluginInspectMarketItem, (_evt, req: InspectMarketItemInput) =>
    bridge.inspectMarketItem(req),
  );
  ipcMain.handle(IPC_INVOKE.pluginInstallMarketItem, (_evt, req: InstallMarketItemInput) =>
    bridge.installMarketItem(req),
  );
  ipcMain.handle(IPC_INVOKE.pluginCheckMarketUpdates, (_evt, req?: CheckMarketUpdatesInput) =>
    bridge.checkMarketUpdates(req),
  );
  ipcMain.handle(
    IPC_INVOKE.pluginListPendingApprovals,
    (_evt, req?: ListPendingPluginApprovalsInput) => bridge.listPendingPluginApprovals(req),
  );
  ipcMain.handle(IPC_INVOKE.pluginResolveApproval, (_evt, req: ResolvePluginApprovalInput) =>
    bridge.resolvePluginApproval(req),
  );
  ipcMain.handle(IPC_INVOKE.pluginListSlashCommands, (_evt, req?: ListPluginSlashCommandsInput) =>
    bridge.listPluginSlashCommands(req),
  );
  ipcMain.handle(IPC_INVOKE.pluginInvokeSlashCommand, (_evt, req: InvokePluginSlashCommandInput) =>
    bridge.invokePluginSlashCommand(req),
  );
  ipcMain.handle(IPC_INVOKE.pluginCompleteMention, (_evt, req: CompletePluginMentionInput) =>
    bridge.completePluginMention(req),
  );
  ipcMain.handle(IPC_INVOKE.pluginResolveMention, (_evt, req: ResolvePluginMentionInput) =>
    bridge.resolvePluginMention(req),
  );
  ipcMain.handle(
    IPC_INVOKE.pluginSuggestCommitMessage,
    (_evt, req: SuggestPluginCommitMessageInput) => bridge.suggestPluginCommitMessage(req),
  );
  ipcMain.handle(IPC_INVOKE.pluginGetSecretStatus, (_evt, req: GetPluginSecretStatusInput) =>
    bridge.getPluginSecretStatus(req),
  );
  ipcMain.handle(IPC_INVOKE.pluginSetSecrets, (_evt, req: SetPluginSecretsInput) =>
    bridge.setPluginSecrets(req),
  );

  return [
    IPC_INVOKE.pluginPreviewLink,
    IPC_INVOKE.pluginListPlugins,
    IPC_INVOKE.pluginSetTrust,
    IPC_INVOKE.pluginReadAsset,
    IPC_INVOKE.pluginReadBundleFile,
    IPC_INVOKE.pluginGetView,
    IPC_INVOKE.pluginInvokeAction,
    IPC_INVOKE.pluginListBoardStatus,
    IPC_INVOKE.pluginScanLocalExternal,
    IPC_INVOKE.pluginInspectExternal,
    IPC_INVOKE.pluginInstallExternal,
    IPC_INVOKE.pluginUpdateImported,
    IPC_INVOKE.pluginUninstall,
    IPC_INVOKE.pluginBrowserImportCookies,
    IPC_INVOKE.pluginListMarketSources,
    IPC_INVOKE.pluginUpsertMarketSource,
    IPC_INVOKE.pluginRemoveMarketSource,
    IPC_INVOKE.pluginSearchMarket,
    IPC_INVOKE.pluginGetMarketItem,
    IPC_INVOKE.pluginInspectMarketItem,
    IPC_INVOKE.pluginInstallMarketItem,
    IPC_INVOKE.pluginCheckMarketUpdates,
    IPC_INVOKE.pluginListPendingApprovals,
    IPC_INVOKE.pluginResolveApproval,
    IPC_INVOKE.pluginListSlashCommands,
    IPC_INVOKE.pluginInvokeSlashCommand,
    IPC_INVOKE.pluginCompleteMention,
    IPC_INVOKE.pluginResolveMention,
    IPC_INVOKE.pluginSuggestCommitMessage,
    IPC_INVOKE.pluginGetSecretStatus,
    IPC_INVOKE.pluginSetSecrets,
  ];
}

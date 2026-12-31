/**
 * `[Preload]` 链接预览卡片解析、插件信任治理、沙盒资源读取与 SDUI 视图桥接命名空间。
 *
 * @remarks
 * 本模块运行于 Electron `preload` 受限隔离层，所有方法均为 `invoke` 方向请求-响应调用，
 * 通过白名单 {@link IPC_INVOKE} 通道由主进程 `plugin.ipc.ts` 委托 `PluginRpcService` 处理。
 */

import { IPC_EVENTS, IPC_INVOKE } from '../../shared/contracts/channels';
import type { PluginPreviewBridge } from '../../shared/contracts/desktop-api';
import type {
  BuildPluginAssetUrlInput,
  CheckMarketUpdatesInput,
  ClosePluginWindowInput,
  CompletePluginMentionInput,
  DaemonBrowserCookieEntry,
  DockPluginWindowInput,
  EvaluatePluginActivationsInput,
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
  ListPluginBoardStatusInput,
  ListPluginSlashCommandsInput,
  ListPluginWindowsInput,
  ListPluginsInput,
  OpenPluginWindowInput,
  PluginWindowCommandEvent,
  PluginWindowDockedEvent,
  PluginWindowListChangedEvent,
  PopOutPluginTabInput,
  PreviewLinkInput,
  QueryPluginDataInput,
  ReadPluginAssetChunkInput,
  ReadPluginAssetInput,
  ReadPluginBundleFileInput,
  RemoveMarketSourceInput,
  ReportPluginWindowStateInput,
  RescanMarketplaceCapabilitiesInput,
  ResolvePluginApprovalInput,
  ResolvePluginMentionInput,
  ScanLocalExternalPluginsInput,
  SearchMarketInput,
  SetExternalCapabilityDecisionInput,
  SetPluginAutoPopupSuppressedInput,
  SetPluginSecretsInput,
  SetPluginTrustInput,
  SuggestPluginCommitMessageInput,
  ToggleAllPluginOverlaysInput,
  TrackPluginBoardStatusInput,
  UninstallPluginInput,
  UntrackPluginBoardStatusInput,
  UpdateImportedPluginInput,
  UpdatePluginWindowInput,
  UpsertMarketSourceInput,
  WithNodeId,
} from '../../shared/types';
import {
  defaultPreloadInvoke,
  subscribeIpcEvent,
  type PreloadInvokeFn,
} from './connection.api';

// ==============================
// 插件命名空间类型与 Preload 桥接实现
// ==============================

/**
 * `[Preload]` 插件能力桥接接口类型别名（等同于 {@link PluginPreviewBridge}）。
 */
export type PluginPreloadApi = PluginPreviewBridge;

/**
 * `[Preload]` 构造插件与链接预览白名单桥接实例（支持按节点注入受控 `invoke`）。
 */
export function createPluginApi(
  invoke: PreloadInvokeFn = defaultPreloadInvoke,
): PluginPreloadApi {
  return {
    previewLink: (req: PreviewLinkInput) => invoke(IPC_INVOKE.pluginPreviewLink, req),
    listPlugins: (req?: ListPluginsInput) => invoke(IPC_INVOKE.pluginListPlugins, req),
    evaluatePluginActivations: (req: EvaluatePluginActivationsInput) =>
      invoke(IPC_INVOKE.pluginEvaluateActivations, req),
    setPluginTrust: (req: SetPluginTrustInput) => invoke(IPC_INVOKE.pluginSetTrust, req),
    readPluginAsset: (req: ReadPluginAssetInput) => invoke(IPC_INVOKE.pluginReadAsset, req),
    readPluginBundleFile: (req: ReadPluginBundleFileInput) =>
      invoke(IPC_INVOKE.pluginReadBundleFile, req),
    buildPluginAssetUrl: (req: BuildPluginAssetUrlInput) =>
      invoke(IPC_INVOKE.pluginBuildAssetUrl, req),
    getPluginView: (req: GetPluginViewInput) => invoke(IPC_INVOKE.pluginGetView, req),
    queryPluginData: (req: QueryPluginDataInput) => invoke(IPC_INVOKE.pluginQueryData, req),
    invokePluginAction: (req: InvokePluginActionInput) =>
      invoke(IPC_INVOKE.pluginInvokeAction, req),
    listPluginBoardStatus: (reqOrWorkspaceRoot?: ListPluginBoardStatusInput) =>
      invoke(IPC_INVOKE.pluginListBoardStatus, reqOrWorkspaceRoot),
    trackPluginBoardStatus: (req: TrackPluginBoardStatusInput) =>
      invoke(IPC_INVOKE.pluginTrackBoardStatus, req),
    untrackPluginBoardStatus: (req: UntrackPluginBoardStatusInput) =>
      invoke(IPC_INVOKE.pluginUntrackBoardStatus, req),
    scanLocalExternalPlugins: (req?: ScanLocalExternalPluginsInput) =>
      invoke(IPC_INVOKE.pluginScanLocalExternal, req),
    inspectExternalPlugin: (req: InspectExternalPluginInput) =>
      invoke(IPC_INVOKE.pluginInspectExternal, req),
    installExternalPlugin: (req: InstallExternalPluginInput) =>
      invoke(IPC_INVOKE.pluginInstallExternal, req),
    updateImportedPlugin: (req: UpdateImportedPluginInput) =>
      invoke(IPC_INVOKE.pluginUpdateImported, req),
    uninstallPlugin: (req: UninstallPluginInput) => invoke(IPC_INVOKE.pluginUninstall, req),
    browserImportCookies: (cookies: readonly DaemonBrowserCookieEntry[], source?: string) =>
      invoke(IPC_INVOKE.pluginBrowserImportCookies, cookies, source),
    listMarketSources: (req?: ListMarketSourcesInput) =>
      invoke(IPC_INVOKE.pluginListMarketSources, req),
    upsertMarketSource: (req: UpsertMarketSourceInput) =>
      invoke(IPC_INVOKE.pluginUpsertMarketSource, req),
    removeMarketSource: (req: RemoveMarketSourceInput) =>
      invoke(IPC_INVOKE.pluginRemoveMarketSource, req),
    searchMarket: (req?: SearchMarketInput) => invoke(IPC_INVOKE.pluginSearchMarket, req),
    getMarketItem: (req: GetMarketItemInput) => invoke(IPC_INVOKE.pluginGetMarketItem, req),
    inspectMarketItem: (req: InspectMarketItemInput) =>
      invoke(IPC_INVOKE.pluginInspectMarketItem, req),
    installMarketItem: (req: InstallMarketItemInput) =>
      invoke(IPC_INVOKE.pluginInstallMarketItem, req),
    checkMarketUpdates: (req?: CheckMarketUpdatesInput) =>
      invoke(IPC_INVOKE.pluginCheckMarketUpdates, req),
    listPendingPluginApprovals: (req?: ListPendingPluginApprovalsInput) =>
      invoke(IPC_INVOKE.pluginListPendingApprovals, req),
    resolvePluginApproval: (req: ResolvePluginApprovalInput) =>
      invoke(IPC_INVOKE.pluginResolveApproval, req),
    listPluginSlashCommands: (req?: ListPluginSlashCommandsInput) =>
      invoke(IPC_INVOKE.pluginListSlashCommands, req),
    invokePluginSlashCommand: (req: InvokePluginSlashCommandInput) =>
      invoke(IPC_INVOKE.pluginInvokeSlashCommand, req),
    completePluginMention: (req: CompletePluginMentionInput) =>
      invoke(IPC_INVOKE.pluginCompleteMention, req),
    resolvePluginMention: (req: ResolvePluginMentionInput) =>
      invoke(IPC_INVOKE.pluginResolveMention, req),
    suggestPluginCommitMessage: (req: SuggestPluginCommitMessageInput) =>
      invoke(IPC_INVOKE.pluginSuggestCommitMessage, req),
    getPluginSecretStatus: (req: GetPluginSecretStatusInput) =>
      invoke(IPC_INVOKE.pluginGetSecretStatus, req),
    setPluginSecrets: (req: SetPluginSecretsInput) => invoke(IPC_INVOKE.pluginSetSecrets, req),
    rescanMarketplaceCapabilities: (req?: RescanMarketplaceCapabilitiesInput) =>
      invoke(IPC_INVOKE.pluginRescanMarketplaceCapabilities, req),
    setExternalCapabilityDecision: (req: SetExternalCapabilityDecisionInput) =>
      invoke(IPC_INVOKE.pluginSetExternalCapabilityDecision, req),
    readPluginAssetChunk: (req: ReadPluginAssetChunkInput) =>
      invoke(IPC_INVOKE.pluginReadAssetChunk, req),
    reportPluginWindowState: (req: ReportPluginWindowStateInput) =>
      invoke(IPC_INVOKE.pluginReportWindowState, req),
    openPluginWindow: (req: OpenPluginWindowInput) =>
      invoke(IPC_INVOKE.pluginWindowOpen, req),
    updatePluginWindow: (req: UpdatePluginWindowInput) =>
      invoke(IPC_INVOKE.pluginWindowUpdate, req),
    closePluginWindow: (req?: ClosePluginWindowInput) =>
      invoke(IPC_INVOKE.pluginWindowClose, req),
    listPluginWindows: (req?: ListPluginWindowsInput) =>
      invoke(IPC_INVOKE.pluginWindowList, req),
    setPluginAutoPopupSuppressed: (req: SetPluginAutoPopupSuppressedInput) =>
      invoke(IPC_INVOKE.pluginWindowSetAutoPopupSuppressed, req),
    toggleAllPluginOverlays: (req?: ToggleAllPluginOverlaysInput) =>
      invoke(IPC_INVOKE.pluginWindowToggleAllOverlays, req),
    popOutPluginTab: (req: PopOutPluginTabInput) =>
      invoke(IPC_INVOKE.pluginWindowPopOutTab, req),
    dockPluginWindow: (req: DockPluginWindowInput) =>
      invoke(IPC_INVOKE.pluginWindowDock, req),
    onPluginWindowCommand: (cb) =>
      subscribeIpcEvent<WithNodeId<PluginWindowCommandEvent>>(IPC_EVENTS.pluginWindowCommand, cb),
    onPluginWindowListChanged: (cb) =>
      subscribeIpcEvent<PluginWindowListChangedEvent>(IPC_EVENTS.pluginWindowListChanged, cb),
    onPluginWindowDocked: (cb) =>
      subscribeIpcEvent<PluginWindowDockedEvent>(IPC_EVENTS.pluginWindowDocked, cb),
  };
}

/**
 * `[Preload]` 挂载到 `window.verdor` 的插件链接预览与开放插件能力桥接实现（纯 `invoke` 请求-响应）。
 */
export const pluginApi: PluginPreloadApi = createPluginApi();

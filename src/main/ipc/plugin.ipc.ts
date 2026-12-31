/**
 * `[Main]` 开放插件管理、市场源、声明式视图、独立窗口及特权资产 URL 主进程 IPC 注册模块（`design/0014`、`design/0037`、`design/0078`、`design/0085`、`design/0088`、`design/0091`）。
 *
 * @remarks
 * 统一将结构化业务错误经 `serializeStructuredIpcError` 序列化透传至渲染层，并按 `node-scope` 路由至目标设备槽位。
 */

import { ipcMain } from 'electron';
import { IPC_INVOKE } from '../../shared/contracts/channels';
import {
  normalizeListPluginBoardStatusInput,
  serializeStructuredIpcError,
  type BuildPluginAssetUrlInput,
  type CheckMarketUpdatesInput,
  type ClosePluginWindowInput,
  type CompletePluginMentionInput,
  type DaemonBrowserCookieEntry,
  type DockPluginWindowInput,
  type EvaluatePluginActivationsInput,
  type GetMarketItemInput,
  type GetPluginSecretStatusInput,
  type GetPluginViewInput,
  type InspectExternalPluginInput,
  type InspectMarketItemInput,
  type InstallExternalPluginInput,
  type InstallMarketItemInput,
  type InvokePluginActionInput,
  type InvokePluginSlashCommandInput,
  type ListMarketSourcesInput,
  type ListPendingPluginApprovalsInput,
  type ListPluginBoardStatusInput,
  type ListPluginSlashCommandsInput,
  type ListPluginWindowsInput,
  type ListPluginsInput,
  type OpenPluginWindowInput,
  type PopOutPluginTabInput,
  type PreviewLinkInput,
  type QueryPluginDataInput,
  type ReadPluginAssetChunkInput,
  type ReadPluginAssetInput,
  type ReadPluginBundleFileInput,
  type RemoveMarketSourceInput,
  type ReportPluginWindowStateInput,
  type RescanMarketplaceCapabilitiesInput,
  type ResolvePluginApprovalInput,
  type ResolvePluginMentionInput,
  type ScanLocalExternalPluginsInput,
  type SearchMarketInput,
  type SetExternalCapabilityDecisionInput,
  type SetPluginAutoPopupSuppressedInput,
  type SetPluginSecretsInput,
  type SetPluginTrustInput,
  type SuggestPluginCommitMessageInput,
  type ToggleAllPluginOverlaysInput,
  type TrackPluginBoardStatusInput,
  type UninstallPluginInput,
  type UntrackPluginBoardStatusInput,
  type UpdateImportedPluginInput,
  type UpdatePluginWindowInput,
  type UpsertMarketSourceInput,
} from '../../shared/types';
import type { ConnectionManager } from '../connection-manager';
import type { PluginWindowManager } from '../plugin-window';
import { registerPluginOriginBinding } from '../protocol/plugin-protocol';
import { getMainRuntimeProfile } from '../rpc/client-pool';
import {
  extractScopedIpcArgs,
  resolveDaemonIdForNode,
  resolveScopedBridge,
} from './node-scope';

// ==============================
// 导出插件与链接预览 IPC 注册函数
// ==============================

/**
 * `[Main]` 注册 `PluginService` 相关的链接预览、开放插件能力、跨设备 Origin 绑定与受控共享 Cookie 同步 IPC 处理器。
 *
 * @param manager - 主进程 {@link ConnectionManager} 实例
 * @returns 本模块注册的所有 `ipcMain.handle` 通道名称列表
 */
export function registerPluginIpc(
  manager: ConnectionManager,
  pluginWindows?: PluginWindowManager,
): string[] {
  const handleScoped = <R>(
    channel: string,
    fn: (bridge: ReturnType<ConnectionManager['getBridge']>, args: unknown[], nodeId?: string) => R,
  ) => {
    ipcMain.handle(channel, async (_evt, ...rawArgs: unknown[]) => {
      const { nodeId, args } = extractScopedIpcArgs(rawArgs);
      try {
        return await fn(resolveScopedBridge(manager, nodeId), args, nodeId);
      } catch (err) {
        throw serializeStructuredIpcError(err, {
          includeRedactedDetail: getMainRuntimeProfile() === 'isolated',
        });
      }
    });
  };

  handleScoped(IPC_INVOKE.pluginPreviewLink, (bridge, [req]) =>
    bridge.previewLink(req as PreviewLinkInput),
  );
  handleScoped(IPC_INVOKE.pluginListPlugins, async (bridge, [req], nodeId) => {
    const res = await bridge.listPlugins(req as ListPluginsInput | undefined);
    pluginWindows?.syncPluginCatalog(nodeId, res?.plugins);
    return res;
  });
  handleScoped(IPC_INVOKE.pluginEvaluateActivations, (bridge, [req]) => {
    const input = req as EvaluatePluginActivationsInput;
    const targetBridge = input?.nodeId?.trim()
      ? resolveScopedBridge(manager, input.nodeId)
      : bridge;
    return targetBridge.evaluatePluginActivations(input);
  });
  handleScoped(IPC_INVOKE.pluginSetTrust, async (bridge, [req], nodeId) => {
    const res = await bridge.setPluginTrust(req as SetPluginTrustInput);
    pluginWindows?.upsertPluginCatalogEntry(nodeId, res);
    return res;
  });
  handleScoped(IPC_INVOKE.pluginReadAsset, (bridge, [req]) =>
    bridge.readPluginAsset(req as ReadPluginAssetInput),
  );
  handleScoped(IPC_INVOKE.pluginReadBundleFile, (bridge, [req]) =>
    bridge.readPluginBundleFile(req as ReadPluginBundleFileInput),
  );
  ipcMain.handle(IPC_INVOKE.pluginBuildAssetUrl, (_evt, ...rawArgs: unknown[]) => {
    const { nodeId: scopedNodeId, args } = extractScopedIpcArgs(rawArgs);
    const req = args[0] as BuildPluginAssetUrlInput;
    const effectiveNodeId =
      req.nodeId?.trim() ||
      scopedNodeId ||
      (typeof manager.getFocusedNodeId === 'function' ? manager.getFocusedNodeId() : null) ||
      manager.getState().handshake?.daemonId ||
      '';
    const resolvedDaemonId =
      req.daemonId?.trim() || resolveDaemonIdForNode(manager, effectiveNodeId) || effectiveNodeId;
    const cachedPerms = pluginWindows?.getCachedPluginPermissions(effectiveNodeId, req.pluginId);
    return registerPluginOriginBinding({
      ...req,
      nodeId: effectiveNodeId || resolvedDaemonId,
      daemonId: resolvedDaemonId,
      ...(cachedPerms ? { grantedPermissions: cachedPerms } : {}),
    });
  });
  handleScoped(IPC_INVOKE.pluginGetView, (bridge, [req]) =>
    bridge.getPluginView(req as GetPluginViewInput),
  );
  handleScoped(IPC_INVOKE.pluginQueryData, (bridge, [req]) => {
    const input = req as QueryPluginDataInput;
    const targetBridge = input?.nodeId?.trim()
      ? resolveScopedBridge(manager, input.nodeId)
      : bridge;
    return targetBridge.queryPluginData(input);
  });
  handleScoped(IPC_INVOKE.pluginInvokeAction, (bridge, [req]) =>
    bridge.invokePluginAction(req as InvokePluginActionInput),
  );
  handleScoped(IPC_INVOKE.pluginListBoardStatus, (bridge, [reqOrWorkspaceRoot]) => {
    const parsed = normalizeListPluginBoardStatusInput(
      reqOrWorkspaceRoot as ListPluginBoardStatusInput | undefined,
    );
    const targetBridge = parsed.nodeId ? resolveScopedBridge(manager, parsed.nodeId) : bridge;
    return targetBridge.listPluginBoardStatus(parsed);
  });
  handleScoped(IPC_INVOKE.pluginTrackBoardStatus, (bridge, [req]) => {
    const input = req as TrackPluginBoardStatusInput;
    const targetBridge = input?.nodeId?.trim()
      ? resolveScopedBridge(manager, input.nodeId)
      : bridge;
    return targetBridge.trackPluginBoardStatus(input);
  });
  handleScoped(IPC_INVOKE.pluginUntrackBoardStatus, (bridge, [req]) => {
    const input = req as UntrackPluginBoardStatusInput;
    const targetBridge = input?.nodeId?.trim()
      ? resolveScopedBridge(manager, input.nodeId)
      : bridge;
    return targetBridge.untrackPluginBoardStatus(input);
  });
  handleScoped(IPC_INVOKE.pluginScanLocalExternal, (bridge, [req]) =>
    bridge.scanLocalExternalPlugins(req as ScanLocalExternalPluginsInput | undefined),
  );
  handleScoped(IPC_INVOKE.pluginInspectExternal, (bridge, [req]) =>
    bridge.inspectExternalPlugin(req as InspectExternalPluginInput),
  );
  handleScoped(IPC_INVOKE.pluginInstallExternal, (bridge, [req]) =>
    bridge.installExternalPlugin(req as InstallExternalPluginInput),
  );
  handleScoped(IPC_INVOKE.pluginUpdateImported, (bridge, [req]) =>
    bridge.updateImportedPlugin(req as UpdateImportedPluginInput),
  );
  handleScoped(IPC_INVOKE.pluginUninstall, (bridge, [req]) =>
    bridge.uninstallPlugin(req as UninstallPluginInput),
  );
  handleScoped(IPC_INVOKE.pluginBrowserImportCookies, (bridge, [cookies, source]) =>
    bridge.browserImportCookies(
      cookies as readonly DaemonBrowserCookieEntry[],
      source as string | undefined,
    ),
  );
  handleScoped(IPC_INVOKE.pluginListMarketSources, (bridge, [req]) =>
    bridge.listMarketSources(req as ListMarketSourcesInput | undefined),
  );
  handleScoped(IPC_INVOKE.pluginUpsertMarketSource, (bridge, [req]) =>
    bridge.upsertMarketSource(req as UpsertMarketSourceInput),
  );
  handleScoped(IPC_INVOKE.pluginRemoveMarketSource, (bridge, [req]) =>
    bridge.removeMarketSource(req as RemoveMarketSourceInput),
  );
  handleScoped(IPC_INVOKE.pluginSearchMarket, (bridge, [req]) =>
    bridge.searchMarket(req as SearchMarketInput | undefined),
  );
  handleScoped(IPC_INVOKE.pluginGetMarketItem, (bridge, [req]) =>
    bridge.getMarketItem(req as GetMarketItemInput),
  );
  handleScoped(IPC_INVOKE.pluginInspectMarketItem, (bridge, [req]) =>
    bridge.inspectMarketItem(req as InspectMarketItemInput),
  );
  handleScoped(IPC_INVOKE.pluginInstallMarketItem, (bridge, [req]) =>
    bridge.installMarketItem(req as InstallMarketItemInput),
  );
  handleScoped(IPC_INVOKE.pluginCheckMarketUpdates, (bridge, [req]) =>
    bridge.checkMarketUpdates(req as CheckMarketUpdatesInput | undefined),
  );
  handleScoped(IPC_INVOKE.pluginListPendingApprovals, (bridge, [req]) =>
    bridge.listPendingPluginApprovals(req as ListPendingPluginApprovalsInput | undefined),
  );
  handleScoped(IPC_INVOKE.pluginResolveApproval, (bridge, [req]) =>
    bridge.resolvePluginApproval(req as ResolvePluginApprovalInput),
  );
  handleScoped(IPC_INVOKE.pluginListSlashCommands, (bridge, [req]) =>
    bridge.listPluginSlashCommands(req as ListPluginSlashCommandsInput | undefined),
  );
  handleScoped(IPC_INVOKE.pluginInvokeSlashCommand, (bridge, [req]) =>
    bridge.invokePluginSlashCommand(req as InvokePluginSlashCommandInput),
  );
  handleScoped(IPC_INVOKE.pluginCompleteMention, (bridge, [req]) =>
    bridge.completePluginMention(req as CompletePluginMentionInput),
  );
  handleScoped(IPC_INVOKE.pluginResolveMention, (bridge, [req]) =>
    bridge.resolvePluginMention(req as ResolvePluginMentionInput),
  );
  handleScoped(IPC_INVOKE.pluginSuggestCommitMessage, (bridge, [req]) =>
    bridge.suggestPluginCommitMessage(req as SuggestPluginCommitMessageInput),
  );
  handleScoped(IPC_INVOKE.pluginGetSecretStatus, (bridge, [req]) =>
    bridge.getPluginSecretStatus(req as GetPluginSecretStatusInput),
  );
  handleScoped(IPC_INVOKE.pluginSetSecrets, (bridge, [req]) =>
    bridge.setPluginSecrets(req as SetPluginSecretsInput),
  );
  handleScoped(IPC_INVOKE.pluginRescanMarketplaceCapabilities, (bridge, [req]) =>
    bridge.rescanMarketplaceCapabilities(req as RescanMarketplaceCapabilitiesInput | undefined),
  );
  handleScoped(IPC_INVOKE.pluginSetExternalCapabilityDecision, (bridge, [req]) =>
    bridge.setExternalCapabilityDecision(req as SetExternalCapabilityDecisionInput),
  );
  handleScoped(IPC_INVOKE.pluginReadAssetChunk, (bridge, [req]) => {
    const input = req as ReadPluginAssetChunkInput;
    const targetBridge = input?.nodeId?.trim()
      ? resolveScopedBridge(manager, input.nodeId)
      : bridge;
    return targetBridge.readPluginAssetChunk(input);
  });
  handleScoped(IPC_INVOKE.pluginReportWindowState, (bridge, [req]) => {
    const input = req as ReportPluginWindowStateInput;
    const targetBridge = input?.nodeId?.trim()
      ? resolveScopedBridge(manager, input.nodeId)
      : bridge;
    return targetBridge.reportPluginWindowState(input);
  });

  ipcMain.handle(IPC_INVOKE.pluginWindowOpen, (_evt, ...rawArgs: unknown[]) => {
    const { nodeId: scopedNodeId, args } = extractScopedIpcArgs(rawArgs);
    if (!pluginWindows) {
      return { ok: false, errorReason: 'UNSUPPORTED' };
    }
    const req = args[0] as OpenPluginWindowInput;
    return pluginWindows.openWindow({
      ...req,
      ...(scopedNodeId && !req?.nodeId ? { nodeId: scopedNodeId } : {}),
    });
  });
  ipcMain.handle(IPC_INVOKE.pluginWindowUpdate, (_evt, ...rawArgs: unknown[]) => {
    const { nodeId: scopedNodeId, args } = extractScopedIpcArgs(rawArgs);
    if (!pluginWindows) {
      return { ok: false, errorReason: 'UNSUPPORTED' };
    }
    const req = args[0] as UpdatePluginWindowInput;
    return pluginWindows.updateWindow({
      ...req,
      ...(scopedNodeId && !req?.nodeId ? { nodeId: scopedNodeId } : {}),
    });
  });
  ipcMain.handle(IPC_INVOKE.pluginWindowClose, (_evt, ...rawArgs: unknown[]) => {
    const { nodeId: scopedNodeId, args } = extractScopedIpcArgs(rawArgs);
    if (!pluginWindows) {
      return { ok: true, closedCount: 0 };
    }
    const req = (args[0] as ClosePluginWindowInput | undefined) ?? {};
    return pluginWindows.closeWindow({
      ...req,
      ...(scopedNodeId && !req.nodeId ? { nodeId: scopedNodeId } : {}),
    });
  });
  ipcMain.handle(IPC_INVOKE.pluginWindowList, (_evt, ...rawArgs: unknown[]) => {
    const { nodeId: scopedNodeId, args } = extractScopedIpcArgs(rawArgs);
    if (!pluginWindows) {
      return { windows: [], overlaysHidden: false };
    }
    const req = (args[0] as ListPluginWindowsInput | undefined) ?? {};
    return pluginWindows.listWindows({
      ...req,
      ...(scopedNodeId && !req.nodeId ? { nodeId: scopedNodeId } : {}),
    });
  });
  ipcMain.handle(IPC_INVOKE.pluginWindowSetAutoPopupSuppressed, (_evt, ...rawArgs: unknown[]) => {
    const { nodeId: scopedNodeId, args } = extractScopedIpcArgs(rawArgs);
    if (!pluginWindows) {
      return { ok: false, suppressed: false, suppressedAutoPopupPlugins: [] };
    }
    const req = args[0] as SetPluginAutoPopupSuppressedInput;
    return pluginWindows.setAutoPopupSuppressed({
      ...req,
      ...(scopedNodeId && !req?.nodeId ? { nodeId: scopedNodeId } : {}),
    });
  });
  ipcMain.handle(IPC_INVOKE.pluginWindowToggleAllOverlays, (_evt, ...rawArgs: unknown[]) => {
    const { args } = extractScopedIpcArgs(rawArgs);
    if (!pluginWindows) {
      return { overlaysHidden: false, affectedCount: 0 };
    }
    return pluginWindows.toggleAllOverlays(args[0] as ToggleAllPluginOverlaysInput | undefined);
  });
  ipcMain.handle(IPC_INVOKE.pluginWindowPopOutTab, (_evt, ...rawArgs: unknown[]) => {
    const { nodeId: scopedNodeId, args } = extractScopedIpcArgs(rawArgs);
    if (!pluginWindows) {
      return { ok: false, errorReason: 'UNSUPPORTED' };
    }
    const req = args[0] as PopOutPluginTabInput;
    return pluginWindows.popOutPluginTab({
      ...req,
      ...(scopedNodeId && !req?.nodeId ? { nodeId: scopedNodeId } : {}),
    });
  });
  ipcMain.handle(IPC_INVOKE.pluginWindowDock, (_evt, ...rawArgs: unknown[]) => {
    const { nodeId: scopedNodeId, args } = extractScopedIpcArgs(rawArgs);
    if (!pluginWindows) {
      return { ok: false, pluginId: '', windowKey: '' };
    }
    const req = args[0] as DockPluginWindowInput;
    return pluginWindows.dockPluginWindow({
      ...req,
      ...(scopedNodeId && !req?.nodeId ? { nodeId: scopedNodeId } : {}),
    });
  });

  return [
    IPC_INVOKE.pluginPreviewLink,
    IPC_INVOKE.pluginListPlugins,
    IPC_INVOKE.pluginEvaluateActivations,
    IPC_INVOKE.pluginSetTrust,
    IPC_INVOKE.pluginReadAsset,
    IPC_INVOKE.pluginReadBundleFile,
    IPC_INVOKE.pluginBuildAssetUrl,
    IPC_INVOKE.pluginGetView,
    IPC_INVOKE.pluginQueryData,
    IPC_INVOKE.pluginInvokeAction,
    IPC_INVOKE.pluginListBoardStatus,
    IPC_INVOKE.pluginTrackBoardStatus,
    IPC_INVOKE.pluginUntrackBoardStatus,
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
    IPC_INVOKE.pluginRescanMarketplaceCapabilities,
    IPC_INVOKE.pluginSetExternalCapabilityDecision,
    IPC_INVOKE.pluginReadAssetChunk,
    IPC_INVOKE.pluginReportWindowState,
    IPC_INVOKE.pluginWindowOpen,
    IPC_INVOKE.pluginWindowUpdate,
    IPC_INVOKE.pluginWindowClose,
    IPC_INVOKE.pluginWindowList,
    IPC_INVOKE.pluginWindowSetAutoPopupSuppressed,
    IPC_INVOKE.pluginWindowToggleAllOverlays,
    IPC_INVOKE.pluginWindowPopOutTab,
    IPC_INVOKE.pluginWindowDock,
  ];
}

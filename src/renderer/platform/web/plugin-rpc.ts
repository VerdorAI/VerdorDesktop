/**
 * `[Renderer]` 纯 Web 适配器的 `PluginService` RPC 调用与降级归一化模块。
 *
 * @remarks
 * 本模块仅作为 `platform/web` 子系统的内部插件服务辅助层（`@internal`），
 * 负责在纯浏览器环境中调用 `verdor.core.v1.PluginService` 的 7 个方法，
 * 对未升级服务端的旧版守护进程执行 `HTTP 404/501` `unimplemented` 主机级缓存与优雅降级。
 */

import {
  LINK_CARD_LIMITS,
  normalizeExternalPluginCandidate,
  normalizeExternalPluginInspection,
  normalizeEvaluatePluginActivationsResponse,
  normalizeListPluginBoardStatusInput,
  normalizeMarketInspection,
  normalizeMarketListingDetail,
  normalizeMarketListingSummary,
  normalizeMarketSourceInfo,
  normalizeMarketUpdateEntry,
  normalizePluginActionApproval,
  normalizePluginBoardStatusItem,
  normalizePluginInfo,
  normalizePluginMentionCandidate,
  normalizePluginSecretKeyStatus,
  normalizePluginSlashCommandDescriptor,
  normalizePluginUiNavigateTarget,
  normalizePluginViewDocument,
  normalizePluginViewPatch,
  normalizePreviewLinkResponse,
  normalizeQueryPluginDataResponse,
  normalizeRescanMarketplaceCapabilitiesResult,
  normalizeSetExternalCapabilityDecisionResult,
  normalizeTrackPluginBoardStatusResponse,
  normalizeUntrackPluginBoardStatusResponse,
  toProtoPluginEnabledOverrideOp,
  type CheckMarketUpdatesInput,
  type CheckMarketUpdatesResult,
  type CompletePluginMentionInput,
  type CompletePluginMentionResult,
  type DaemonBrowserCookieEntry,
  type DaemonBrowserImportCookiesResult,
  type EvaluatePluginActivationsInput,
  type EvaluatePluginActivationsResult,
  type ExternalPluginInspectionDto,
  type GetMarketItemInput,
  type GetPluginSecretStatusInput,
  type GetPluginSecretStatusResult,
  type GetPluginViewInput,
  type GetPluginViewResult,
  type InspectExternalPluginInput,
  type InspectMarketItemInput,
  type InstallExternalPluginInput,
  type InstallExternalPluginResult,
  type InstallMarketItemInput,
  type InstallMarketItemResult,
  type InvokePluginActionInput,
  type InvokePluginActionResult,
  type InvokePluginSlashCommandInput,
  type InvokePluginSlashCommandResult,
  type ListMarketSourcesInput,
  type ListMarketSourcesResult,
  type ListPendingPluginApprovalsInput,
  type ListPendingPluginApprovalsResult,
  type ListPluginBoardStatusInput,
  type ListPluginSlashCommandsInput,
  type ListPluginSlashCommandsResult,
  type ListPluginsInput,
  type ListPluginsResult,
  type MarketInspectionDto,
  type MarketListingDetailDto,
  type RescanMarketplaceCapabilitiesInput,
  type RescanMarketplaceCapabilitiesResult,
  type SetExternalCapabilityDecisionInput,
  type SetExternalCapabilityDecisionResult,
  type MarketSourceInfoDto,
  type PluginBoardStatusItemDto,
  type PluginInfoDto,
  type PreviewLinkInput,
  type PreviewLinkResponse__Output,
  type PreviewLinkResult,
  type QueryPluginDataInput,
  type QueryPluginDataResult,
  type ReadPluginAssetChunkInput,
  type ReadPluginAssetChunkResult,
  type ReadPluginAssetInput,
  type ReadPluginAssetResult,
  type ReadPluginBundleFileInput,
  type ReadPluginBundleFileResult,
  type RemoveMarketSourceInput,
  type RemoveMarketSourceResult,
  type ReportPluginWindowStateInput,
  type ReportPluginWindowStateResult,
  type ResolvePluginApprovalInput,
  type ResolvePluginApprovalResult,
  type ResolvePluginMentionInput,
  type ResolvePluginMentionResult,
  type ScanLocalExternalPluginsInput,
  type ScanLocalExternalPluginsResult,
  type SearchMarketInput,
  type SearchMarketResult,
  type SetPluginSecretsInput,
  type SetPluginSecretsResult,
  type SetPluginTrustInput,
  type SuggestPluginCommitMessageInput,
  type SuggestPluginCommitMessageResult,
  type TrackPluginBoardStatusInput,
  type TrackPluginBoardStatusResult,
  type UninstallPluginInput,
  type UninstallPluginResult,
  type UntrackPluginBoardStatusInput,
  type UntrackPluginBoardStatusResult,
  type UpdateImportedPluginInput,
  type UpdateImportedPluginResult,
  type UpsertMarketSourceInput,
} from '@shared/types/index';
import { getActiveRendererLocale } from '@/i18n';
import {
  getEndpointHostCacheKey,
  invokeConnectUnary,
  resolveEndpointFetcher,
  type ConnectEndpointConfig,
} from './rpc';

// ==============================
// 内部 PluginService RPC 封装函数（@internal）
// ==============================

/**
 * 通过 Connect-Web 调用 `PluginService.PreviewLink` 解析链接预览卡片。
 *
 * @remarks
 * 空 URL、超长 URL 或未连接状态下均返回 `ok: false` 结构化结果而不抛出异常；
 * 若远端返回 HTTP 404/501 或 `unimplemented`，会缓存 `baseUrl` 到 `unimplementedHosts`
 * 以避免后续悬浮预览重复发起无效请求。
 *
 * @internal
 * @param endpoint - 当前 Connect 端点上下文
 * @param unimplementedHosts - 已标记不支持 `PreviewLink` 的节点主机集合
 * @param req - 链接预览输入参数
 * @returns 归一化后的 {@link PreviewLinkResult}
 */
export async function previewLinkViaConnect(
  endpoint: ConnectEndpointConfig,
  unimplementedHosts: Set<string>,
  req: PreviewLinkInput,
): Promise<PreviewLinkResult> {
  const trimmedUrl = (req.url ?? '').trim();
  if (!trimmedUrl) {
    return {
      ok: false,
      source: 'unspecified',
      card: null,
      failureReason: 'Empty preview URL',
    };
  }

  if (trimmedUrl.length > LINK_CARD_LIMITS.urlMaxLen) {
    return {
      ok: false,
      source: 'unspecified',
      card: null,
      failureReason: `URL exceeds max length (${LINK_CARD_LIMITS.urlMaxLen})`,
    };
  }

  const hostKey = getEndpointHostCacheKey(endpoint);
  if (!hostKey) {
    return {
      ok: false,
      source: 'unspecified',
      card: null,
      failureReason: 'Not connected to remote Connect daemon',
    };
  }

  if (unimplementedHosts.has(hostKey)) {
    return {
      ok: false,
      source: 'unspecified',
      card: null,
      unimplemented: true,
      failureReason: 'UNIMPLEMENTED',
    };
  }

  try {
    const raw = await invokeConnectUnary<
      { url: string; workspaceId: string; locale: string; allowWebPreview?: boolean },
      Partial<PreviewLinkResponse__Output>
    >(endpoint, 'verdor.core.v1.PluginService', 'PreviewLink', {
      url: trimmedUrl,
      workspaceId: req.workspaceId?.trim() ?? '',
      locale: req.locale?.trim() ?? '',
      ...(req.allowWebPreview !== undefined ? { allowWebPreview: req.allowWebPreview } : {}),
    });
    return normalizePreviewLinkResponse(raw);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/\bHTTP\s*(404|501)\b/i.test(message) || /unimplemented/i.test(message)) {
      unimplementedHosts.add(hostKey);
      return {
        ok: false,
        source: 'unspecified',
        card: null,
        unimplemented: true,
        failureReason: 'UNIMPLEMENTED',
      };
    }
    return {
      ok: false,
      source: 'unspecified',
      card: null,
      failureReason: message,
    };
  }
}

/**
 * 通过 Connect-Web 列出节点与工作区发现的插件列表；未连接或远端未实现时优雅降级。
 *
 * @internal
 * @param endpoint - 当前 Connect 端点上下文
 * @param req - 可选工作区与禁用过滤参数
 * @returns 归一化后的 {@link ListPluginsResult}
 */
export async function listPluginsViaConnect(
  endpoint: ConnectEndpointConfig,
  req: ListPluginsInput = {},
): Promise<ListPluginsResult> {
  if (!endpoint.baseUrl) {
    return { plugins: [], pluginsEnabled: false };
  }
  try {
    const raw = await invokeConnectUnary<
      { workspaceRoot: string; includeDisabled: boolean },
      { plugins?: unknown[]; pluginsEnabled?: boolean }
    >(endpoint, 'verdor.core.v1.PluginService', 'ListPlugins', {
      workspaceRoot: req.workspaceRoot?.trim() ?? '',
      includeDisabled: req.includeDisabled ?? true,
    });
    return {
      plugins: (raw.plugins ?? []).map((p) => normalizePluginInfo(p)),
      pluginsEnabled: Boolean(raw.pluginsEnabled),
    };
  } catch {
    return { plugins: [], pluginsEnabled: false, unimplemented: true };
  }
}

function sanitizeRepoIds(repoIds?: readonly string[]): string[] {
  if (!Array.isArray(repoIds) || repoIds.length === 0) return [];
  return repoIds
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean);
}

/**
 * 通过 Connect-Web 批量评估需守护进程参与的插件激活态规则与可选动态检查（`design/0102`）；
 * 未连接时返回空结果，远端旧版守护进程返回 HTTP 404/501 或 `unimplemented` 时优雅降级。
 *
 * @internal
 */
export async function evaluatePluginActivationsViaConnect(
  endpoint: ConnectEndpointConfig,
  req: EvaluatePluginActivationsInput,
): Promise<EvaluatePluginActivationsResult> {
  if (!endpoint.baseUrl) {
    return { results: [] };
  }
  const pluginIds = Array.isArray(req.pluginIds)
    ? req.pluginIds
        .map((id) => (typeof id === 'string' ? id.trim() : ''))
        .filter(Boolean)
    : [];
  const repoIds = sanitizeRepoIds(req.context?.repoIds);
  try {
    const raw = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
      endpoint,
      'verdor.core.v1.PluginService',
      'EvaluatePluginActivations',
      {
        context: {
          surface: req.context?.surface || 'right_side',
          contextKind: req.context?.contextKind || 'session',
          sessionId: req.context?.sessionId?.trim() ?? '',
          workspaceRoot: req.context?.workspaceRoot?.trim() ?? '',
          ...(repoIds.length > 0 ? { repoIds } : {}),
          isArchivedSession: Boolean(req.context?.isArchivedSession),
        },
        ...(pluginIds.length > 0 ? { pluginIds } : {}),
        locale: req.locale?.trim() || getActiveRendererLocale(),
      },
    );
    return normalizeEvaluatePluginActivationsResponse(raw);
  } catch (err) {
    if (isUnimplementedConnectError(err)) {
      return { results: [], unimplemented: true };
    }
    throw err;
  }
}

/**
 * 通过 Connect-Web 更新指定插件的信任状态、启用开关与已授予权限集合。
 *
 * @internal
 * @param endpoint - 当前 Connect 端点上下文
 * @param req - 插件信任授权变更参数
 * @returns 更新后的 {@link PluginInfoDto}
 */
export async function setPluginTrustViaConnect(
  endpoint: ConnectEndpointConfig,
  req: SetPluginTrustInput,
): Promise<PluginInfoDto> {
  const protoOverrideOp = toProtoPluginEnabledOverrideOp(req.enabledOverrideOp);
  const raw = await invokeConnectUnary<Record<string, unknown>, { plugin?: unknown }>(
    endpoint,
    'verdor.core.v1.PluginService',
    'SetPluginTrust',
    {
      pluginId: req.pluginId,
      workspaceRoot: req.workspaceRoot?.trim() ?? '',
      manifestHash: req.manifestHash ?? '',
      trusted: req.trusted,
      enabled: req.enabled,
      grantedPermissions: req.grantedPermissions ? [...req.grantedPermissions] : [],
      ...(protoOverrideOp ? { enabledOverrideOp: protoOverrideOp } : {}),
    },
  );
  return normalizePluginInfo(raw.plugin);
}

/**
 * 通过 Connect-Web 读取受信任插件沙盒内的静态资源并解码 Base64 字节荷载。
 *
 * @internal
 * @param endpoint - 当前 Connect 端点上下文
 * @param req - 资源路径与 ETag 缓存协商请求
 * @returns 包含 MIME 类型、ETag 与 `Uint8Array` 字节内容的 {@link ReadPluginAssetResult}
 */
export async function readPluginAssetViaConnect(
  endpoint: ConnectEndpointConfig,
  req: ReadPluginAssetInput,
): Promise<ReadPluginAssetResult> {
  const raw = await invokeConnectUnary<
    Record<string, unknown>,
    { notModified?: boolean; contentType?: string; etag?: string; content?: string }
  >(endpoint, 'verdor.core.v1.PluginService', 'ReadPluginAsset', {
    pluginId: req.pluginId,
    workspaceRoot: req.workspaceRoot?.trim() ?? '',
    assetPath: req.assetPath,
    ifNoneMatch: req.ifNoneMatch ?? '',
  });
  const decoded =
    typeof raw.content === 'string' && raw.content.length > 0 && typeof atob === 'function'
      ? Uint8Array.from(atob(raw.content), (c) => c.charCodeAt(0))
      : new Uint8Array(0);
  return {
    notModified: Boolean(raw.notModified),
    contentType: raw.contentType ?? 'application/octet-stream',
    etag: raw.etag ?? '',
    content: decoded,
  };
}

/**
 * 通过 Connect-Web 安全只读预览已安装插件包内的文档文件（README.md / SKILL.md / commands/*.md / agents/*.md）。
 *
 * @internal
 */
export async function readPluginBundleFileViaConnect(
  endpoint: ConnectEndpointConfig,
  req: ReadPluginBundleFileInput,
): Promise<ReadPluginBundleFileResult> {
  const raw = await invokeConnectUnary<
    Record<string, unknown>,
    { relPath?: string; content?: string; truncated?: boolean }
  >(endpoint, 'verdor.core.v1.PluginService', 'ReadPluginBundleFile', {
    pluginId: req.pluginId,
    workspaceRoot: req.workspaceRoot?.trim() ?? '',
    relPath: req.relPath?.trim() ?? '',
  });
  return {
    relPath: raw.relPath ?? req.relPath ?? '',
    content: raw.content ?? '',
    truncated: Boolean(raw.truncated),
  };
}

/**
 * 通过 Connect-Web 拉取插件声明式 SDUI 视图文档或增量补丁。
 *
 * @internal
 * @param endpoint - 当前 Connect 端点上下文
 * @param req - 视图拉取与缓存协商请求
 * @returns 归一化后的 {@link GetPluginViewResult}
 */
export async function getPluginViewViaConnect(
  endpoint: ConnectEndpointConfig,
  req: GetPluginViewInput,
): Promise<GetPluginViewResult> {
  const repoIds = sanitizeRepoIds(req.repoIds);
  const raw = await invokeConnectUnary<
    Record<string, unknown>,
    { notModified?: boolean; layoutUnchanged?: boolean; document?: unknown; patches?: unknown[] }
  >(endpoint, 'verdor.core.v1.PluginService', 'GetPluginView', {
    pluginId: req.pluginId,
    workspaceRoot: req.workspaceRoot?.trim() ?? '',
    sessionId: req.sessionId?.trim() ?? '',
    viewId: req.viewId ?? 'main',
    knownLayoutHash: req.knownLayoutHash ?? '',
    knownDataRev: String(req.knownDataRev ?? 0),
    slot: req.slot ?? 'compact',
    cursor: req.cursor ?? '',
    pageSize: req.pageSize ?? 30,
    ...(repoIds.length > 0 ? { repoIds } : {}),
  });
  return {
    notModified: Boolean(raw.notModified),
    layoutUnchanged: Boolean(raw.layoutUnchanged),
    document: normalizePluginViewDocument(raw.document),
    patches: (raw.patches ?? []).map((p) => normalizePluginViewPatch(p)),
  };
}

/**
 * 通过 Connect-Web 按需拉取插件大载荷数据切片并执行 `knownEtag` 304 零重传协商（`design/0078`）。
 *
 * @remarks
 * 当远端旧版守护进程返回 HTTP 404/501 或 `unimplemented` 时，优雅降级返回 `errorReason: 'UNSUPPORTED'`。
 *
 * @internal
 */
export async function queryPluginDataViaConnect(
  endpoint: ConnectEndpointConfig,
  req: QueryPluginDataInput,
): Promise<QueryPluginDataResult> {
  const repoIds = sanitizeRepoIds(req.repoIds);
  try {
    const raw = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
      endpoint,
      'verdor.core.v1.PluginService',
      'QueryPluginData',
      {
        pluginId: req.pluginId.trim(),
        workspaceRoot: req.workspaceRoot?.trim() ?? '',
        sessionId: req.sessionId?.trim() ?? '',
        dataKey: req.dataKey.trim(),
        paramsJson: req.paramsJson ?? '{}',
        knownEtag: req.knownEtag ?? '',
        locale: req.locale?.trim() || getActiveRendererLocale(),
        ...(repoIds.length > 0 ? { repoIds } : {}),
      },
    );
    return normalizeQueryPluginDataResponse(raw);
  } catch (err) {
    if (isUnimplementedConnectError(err)) {
      return {
        notModified: false,
        etag: '',
        payloadJson: '',
        staleAfterMs: 0,
        errorReason: 'UNSUPPORTED',
        unimplemented: true,
      };
    }
    throw err;
  }
}

/**
 * 通过 Connect-Web 触发插件 SDUI 视图交互动作。
 *
 * @internal
 * @param endpoint - 当前 Connect 端点上下文
 * @param req - 插件动作调用参数
 * @returns 归一化后的 {@link InvokePluginActionResult}
 */
export async function invokePluginActionViaConnect(
  endpoint: ConnectEndpointConfig,
  req: InvokePluginActionInput,
): Promise<InvokePluginActionResult> {
  const repoIds = sanitizeRepoIds(req.repoIds);
  const raw = await invokeConnectUnary<
    Record<string, unknown>,
    {
      ok?: boolean;
      resultJson?: string;
      result_json?: string;
      errorMessage?: string;
      error_message?: string;
      errorReason?: string;
      error_reason?: string;
      errorMetadata?: Record<string, string>;
      error_metadata?: Record<string, string>;
      patches?: unknown[];
      updatedDocument?: unknown;
      updated_document?: unknown;
      composeQuote?: string;
      compose_quote?: string;
      openSheet?: boolean;
      open_sheet?: boolean;
      closeSheet?: boolean;
      close_sheet?: boolean;
      focusItemId?: string;
      focus_item_id?: string;
      navigateTarget?: unknown;
      navigate_target?: unknown;
    }
  >(endpoint, 'verdor.core.v1.PluginService', 'InvokePluginAction', {
    pluginId: req.pluginId,
    workspaceRoot: req.workspaceRoot?.trim() ?? '',
    sessionId: req.sessionId?.trim() ?? '',
    viewId: req.viewId ?? 'main',
    actionId: req.actionId,
    payloadJson: req.payloadJson ?? '{}',
    stateJson: req.stateJson ?? '{}',
    cursor: req.cursor ?? '',
    pageSize: req.pageSize ?? 30,
    ...(repoIds.length > 0 ? { repoIds } : {}),
  });
  const errorReason = (raw.errorReason ?? raw.error_reason ?? '').trim();
  const rawMeta = raw.errorMetadata ?? raw.error_metadata;
  const errorMetadata =
    rawMeta && typeof rawMeta === 'object' && Object.keys(rawMeta).length > 0
      ? { ...rawMeta }
      : undefined;
  const navigateTarget = normalizePluginUiNavigateTarget(
    raw.navigateTarget ?? raw.navigate_target,
  );
  return {
    ok: Boolean(raw.ok),
    resultJson: raw.resultJson ?? raw.result_json ?? '',
    errorMessage: raw.errorMessage ?? raw.error_message ?? '',
    ...(errorReason ? { errorReason } : {}),
    ...(errorMetadata ? { errorMetadata } : {}),
    patches: (raw.patches ?? []).map((p) => normalizePluginViewPatch(p)),
    updatedDocument: normalizePluginViewDocument(raw.updatedDocument ?? raw.updated_document),
    composeQuote: raw.composeQuote ?? raw.compose_quote ?? '',
    openSheet: Boolean(raw.openSheet ?? raw.open_sheet),
    closeSheet: Boolean(raw.closeSheet ?? raw.close_sheet),
    focusItemId: raw.focusItemId ?? raw.focus_item_id ?? '',
    ...(navigateTarget ? { navigateTarget } : {}),
  };
}

/**
 * 通过 Connect-Web 聚合指定工作区或会话内 `board.status@v1` 插件看板状态条目；
 * 未连接或服务端异常时静默返回空数组以保障看板主流程可用。
 *
 * @internal
 * @param endpoint - 当前 Connect 端点上下文
 * @param reqOrWorkspaceRoot - 可选工作区根目录字符串或含 `sessionId` 的对象过滤条件
 * @returns 规范化后的 {@link PluginBoardStatusItemDto} 数组
 */
export async function listPluginBoardStatusViaConnect(
  endpoint: ConnectEndpointConfig,
  reqOrWorkspaceRoot: ListPluginBoardStatusInput = '',
): Promise<PluginBoardStatusItemDto[]> {
  if (!endpoint.baseUrl) return [];
  const parsed = normalizeListPluginBoardStatusInput(reqOrWorkspaceRoot);
  try {
    const raw = await invokeConnectUnary<
      { workspaceRoot: string; sessionId: string },
      { items?: unknown[] }
    >(endpoint, 'verdor.core.v1.PluginService', 'ListPluginBoardStatus', {
      workspaceRoot: parsed.workspaceRoot,
      sessionId: parsed.sessionId,
    });
    return Array.isArray(raw.items) ? raw.items.map(normalizePluginBoardStatusItem) : [];
  } catch {
    return [];
  }
}

/**
 * 通过 Connect-Web 将插件实体登记或置顶至会话实况看板「状态」分组（`design/0078`）。
 *
 * @internal
 */
export async function trackPluginBoardStatusViaConnect(
  endpoint: ConnectEndpointConfig,
  req: TrackPluginBoardStatusInput,
): Promise<TrackPluginBoardStatusResult> {
  try {
    const raw = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
      endpoint,
      'verdor.core.v1.PluginService',
      'TrackPluginBoardStatus',
      {
        pluginId: req.pluginId.trim(),
        workspaceRoot: req.workspaceRoot?.trim() ?? '',
        sessionId: req.sessionId?.trim() ?? '',
        targetKey: req.targetKey?.trim() ?? '',
        canonicalUrl: req.canonicalUrl?.trim() ?? '',
        ruleId: req.ruleId?.trim() ?? '',
        params: req.params ? { ...req.params } : {},
        displayHint: req.displayHint?.trim() ?? '',
        source: req.source?.trim() || 'manual',
        locale: req.locale?.trim() || getActiveRendererLocale(),
      },
    );
    return normalizeTrackPluginBoardStatusResponse(raw);
  } catch (err) {
    if (isUnimplementedConnectError(err)) {
      return {
        ok: false,
        item: null,
        items: [],
        errorReason: 'UNSUPPORTED',
        unimplemented: true,
      };
    }
    throw err;
  }
}

/**
 * 通过 Connect-Web 从会话实况看板「状态」分组取消登记指定条目（`design/0078`）。
 *
 * @internal
 */
export async function untrackPluginBoardStatusViaConnect(
  endpoint: ConnectEndpointConfig,
  req: UntrackPluginBoardStatusInput,
): Promise<UntrackPluginBoardStatusResult> {
  try {
    const raw = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
      endpoint,
      'verdor.core.v1.PluginService',
      'UntrackPluginBoardStatus',
      {
        pluginId: req.pluginId.trim(),
        workspaceRoot: req.workspaceRoot?.trim() ?? '',
        sessionId: req.sessionId?.trim() ?? '',
        itemId: req.itemId.trim(),
        locale: req.locale?.trim() || getActiveRendererLocale(),
      },
    );
    return normalizeUntrackPluginBoardStatusResponse(raw);
  } catch (err) {
    if (isUnimplementedConnectError(err)) {
      return {
        ok: false,
        items: [],
        errorReason: 'UNSUPPORTED',
        unimplemented: true,
      };
    }
    throw err;
  }
}

/** 经 Connect-Web 扫描远端节点本机已发现的外部生态插件候选列表（`design/0028`）。 @internal */
export async function scanLocalExternalPluginsViaConnect(
  endpoint: ConnectEndpointConfig,
  req?: ScanLocalExternalPluginsInput,
): Promise<ScanLocalExternalPluginsResult> {
  if (!endpoint.baseUrl) return { candidates: [], warnings: [] };
  try {
    const raw = await invokeConnectUnary<
      { includeDisabled: boolean },
      { candidates?: unknown[]; warnings?: string[] }
    >(endpoint, 'verdor.core.v1.PluginService', 'ScanLocalExternalPlugins', {
      includeDisabled: req?.includeDisabled ?? true,
    });
    return {
      candidates: (raw.candidates ?? []).map((c) => normalizeExternalPluginCandidate(c)),
      warnings: Array.isArray(raw.warnings) ? raw.warnings : [],
    };
  } catch {
    return { candidates: [], warnings: [] };
  }
}

/** 经 Connect-Web 预检外部插件来源兼容性与环境变量需求（`design/0028`）。 @internal */
export async function inspectExternalPluginViaConnect(
  endpoint: ConnectEndpointConfig,
  req: InspectExternalPluginInput,
): Promise<ExternalPluginInspectionDto> {
  const raw = await invokeConnectUnary<
    Record<string, unknown>,
    { inspection?: unknown }
  >(endpoint, 'verdor.core.v1.PluginService', 'InspectExternalPlugin', {
    sourceKind: req.sourceKind,
    location: req.location.trim(),
    pluginSelector: req.pluginSelector?.trim() ?? '',
  });
  return normalizeExternalPluginInspection(raw.inspection);
}

/** 经 Connect-Web 导入并安装外部生态插件（`design/0028`）。 @internal */
export async function installExternalPluginViaConnect(
  endpoint: ConnectEndpointConfig,
  req: InstallExternalPluginInput,
): Promise<InstallExternalPluginResult> {
  const raw = await invokeConnectUnary<
    Record<string, unknown>,
    { plugin?: unknown; inspection?: unknown }
  >(endpoint, 'verdor.core.v1.PluginService', 'InstallExternalPlugin', {
    sourceKind: req.sourceKind,
    location: req.location.trim(),
    pluginSelector: req.pluginSelector?.trim() ?? '',
    pluginId: req.pluginId?.trim() ?? '',
    envValues: req.envValues ?? {},
    approveExecution: Boolean(req.approveExecution),
    overwriteExisting: Boolean(req.overwriteExisting),
  });
  return {
    plugin: normalizePluginInfo(raw.plugin),
    inspection: normalizeExternalPluginInspection(raw.inspection),
  };
}

/** 经 Connect-Web 检查或更新已导入的外部生态插件（`design/0028`）。 @internal */
export async function updateImportedPluginViaConnect(
  endpoint: ConnectEndpointConfig,
  req: UpdateImportedPluginInput,
): Promise<UpdateImportedPluginResult> {
  const raw = await invokeConnectUnary<
    Record<string, unknown>,
    { updateAvailable?: boolean; updated?: boolean; plugin?: unknown; inspection?: unknown }
  >(endpoint, 'verdor.core.v1.PluginService', 'UpdateImportedPlugin', {
    pluginId: req.pluginId.trim(),
    checkOnly: Boolean(req.checkOnly),
    approveExecution: Boolean(req.approveExecution),
    envValues: req.envValues ?? {},
  });
  return {
    updateAvailable: Boolean(raw.updateAvailable),
    updated: Boolean(raw.updated),
    ...(raw.plugin ? { plugin: normalizePluginInfo(raw.plugin) } : {}),
    ...(raw.inspection ? { inspection: normalizeExternalPluginInspection(raw.inspection) } : {}),
  };
}

/** 经 Connect-Web 卸载远端节点上的已安装插件。 @internal */
export async function uninstallPluginViaConnect(
  endpoint: ConnectEndpointConfig,
  req: UninstallPluginInput,
): Promise<UninstallPluginResult> {
  const raw = await invokeConnectUnary<
    Record<string, unknown>,
    { removed?: boolean; pluginId?: string }
  >(endpoint, 'verdor.core.v1.PluginService', 'UninstallPlugin', {
    pluginId: req.pluginId.trim(),
    purgeData: Boolean(req.purgeData),
  });
  return {
    removed: Boolean(raw.removed),
    pluginId: typeof raw.pluginId === 'string' ? raw.pluginId : req.pluginId.trim(),
  };
}

/** 经 Connect-Web 将脱敏后的预览 Cookie 同步至远端守护进程。 @internal */
export async function browserImportCookiesViaConnect(
  endpoint: ConnectEndpointConfig,
  cookies: readonly DaemonBrowserCookieEntry[],
  source = 'electron-legacy-preview',
): Promise<DaemonBrowserImportCookiesResult> {
  const raw = await invokeConnectUnary<
    Record<string, unknown>,
    { importedCount?: number; skippedCount?: number }
  >(endpoint, 'verdor.core.v1.PluginService', 'BrowserImportCookies', {
    source,
    cookies: cookies.map((c) => ({ ...c })),
  });
  return {
    importedCount: Number(raw.importedCount ?? 0) || 0,
    skippedCount: Number(raw.skippedCount ?? 0) || 0,
  };
}

function isUnimplementedConnectError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /\bHTTP\s*(404|501)\b/i.test(message) || /unimplemented/i.test(message);
}

/** 列出远端已订阅市场源（旧版守护进程返回未实现时优雅降级）。 @internal */
export async function listMarketSourcesViaConnect(
  endpoint: ConnectEndpointConfig,
  req?: ListMarketSourcesInput,
): Promise<ListMarketSourcesResult> {
  if (!endpoint.baseUrl) {
    return { sources: [] };
  }
  try {
    const raw = await invokeConnectUnary<{ refresh: boolean }, { sources?: unknown[] }>(
      endpoint,
      'verdor.core.v1.PluginService',
      'ListMarketSources',
      { refresh: Boolean(req?.refresh) },
    );
    return {
      sources: Array.isArray(raw.sources) ? raw.sources.map(normalizeMarketSourceInfo) : [],
    };
  } catch (err) {
    if (isUnimplementedConnectError(err)) {
      return { sources: [], unimplemented: true };
    }
    throw err;
  }
}

/** 新增或更新远端自定义市场源配置。 @internal */
export async function upsertMarketSourceViaConnect(
  endpoint: ConnectEndpointConfig,
  req: UpsertMarketSourceInput,
): Promise<MarketSourceInfoDto> {
  const raw = await invokeConnectUnary<Record<string, unknown>, { source?: unknown }>(
    endpoint,
    'verdor.core.v1.PluginService',
    'UpsertMarketSource',
    {
      id: req.id.trim(),
      name: req.name.trim(),
      kind: req.kind,
      url: req.url.trim(),
      enabled: Boolean(req.enabled),
      pinnedPubkeys: req.pinnedPubkeys ? [...req.pinnedPubkeys] : [],
      authToken: req.authToken ?? '',
      clearAuth: Boolean(req.clearAuth),
      scope: req.scope ?? '',
    },
  );
  return normalizeMarketSourceInfo(raw.source);
}

/** 移除非内置自定义市场源。 @internal */
export async function removeMarketSourceViaConnect(
  endpoint: ConnectEndpointConfig,
  req: RemoveMarketSourceInput,
): Promise<RemoveMarketSourceResult> {
  const raw = await invokeConnectUnary<{ id: string }, { removed?: boolean; id?: string }>(
    endpoint,
    'verdor.core.v1.PluginService',
    'RemoveMarketSource',
    { id: req.id.trim() },
  );
  return {
    removed: Boolean(raw.removed),
    id: typeof raw.id === 'string' && raw.id ? raw.id : req.id.trim(),
  };
}

/** 跨已启用市场源检索双区目录条目（旧版守护进程返回未实现时优雅降级）。 @internal */
export async function searchMarketViaConnect(
  endpoint: ConnectEndpointConfig,
  req?: SearchMarketInput,
): Promise<SearchMarketResult> {
  if (!endpoint.baseUrl) {
    return { items: [], nextCursor: '', totalEstimate: 0, warnings: [] };
  }
  try {
    const raw = await invokeConnectUnary<
      Record<string, unknown>,
      { items?: unknown[]; nextCursor?: string; totalEstimate?: number; warnings?: string[] }
    >(endpoint, 'verdor.core.v1.PluginService', 'SearchMarket', {
      sourceId: req?.sourceId ?? '',
      section: req?.section ?? '',
      kind: req?.kind ?? '',
      trustTier: req?.trustTier ?? '',
      verificationBadge: req?.verificationBadge ?? '',
      category: req?.category ?? '',
      query: req?.query ?? '',
      sort: req?.sort ?? '',
      cursor: req?.cursor ?? '',
      limit: req?.limit ?? 0,
    });
    return {
      items: Array.isArray(raw.items) ? raw.items.map(normalizeMarketListingSummary) : [],
      nextCursor: typeof raw.nextCursor === 'string' ? raw.nextCursor : '',
      totalEstimate: Number(raw.totalEstimate ?? 0) || 0,
      warnings: Array.isArray(raw.warnings) ? raw.warnings : [],
    };
  } catch (err) {
    if (isUnimplementedConnectError(err)) {
      return { items: [], nextCursor: '', totalEstimate: 0, warnings: [], unimplemented: true };
    }
    throw err;
  }
}

/** 获取单个市场条目的完整详情、`OVERVIEW.md` 与版本资产表。 @internal */
export async function getMarketItemViaConnect(
  endpoint: ConnectEndpointConfig,
  req: GetMarketItemInput,
): Promise<MarketListingDetailDto> {
  const raw = await invokeConnectUnary<
    { sourceId: string; listingId: string },
    { detail?: unknown }
  >(endpoint, 'verdor.core.v1.PluginService', 'GetMarketItem', {
    sourceId: req.sourceId.trim(),
    listingId: req.listingId.trim(),
  });
  return normalizeMarketListingDetail(raw.detail);
}

/** 安装前预审目标平台资产、T0–T3 风险等级、权限与环境变量要求。 @internal */
export async function inspectMarketItemViaConnect(
  endpoint: ConnectEndpointConfig,
  req: InspectMarketItemInput,
): Promise<MarketInspectionDto> {
  const raw = await invokeConnectUnary<
    { sourceId: string; listingId: string; version: string },
    { inspection?: unknown }
  >(endpoint, 'verdor.core.v1.PluginService', 'InspectMarketItem', {
    sourceId: req.sourceId.trim(),
    listingId: req.listingId.trim(),
    version: req.version?.trim() ?? '',
  });
  return normalizeMarketInspection(raw.inspection);
}

/** 下载、校验并原子安装指定市场条目。 @internal */
export async function installMarketItemViaConnect(
  endpoint: ConnectEndpointConfig,
  req: InstallMarketItemInput,
): Promise<InstallMarketItemResult> {
  const raw = await invokeConnectUnary<
    Record<string, unknown>,
    { plugin?: unknown; inspection?: unknown }
  >(endpoint, 'verdor.core.v1.PluginService', 'InstallMarketItem', {
    sourceId: req.sourceId.trim(),
    listingId: req.listingId.trim(),
    version: req.version?.trim() ?? '',
    pluginId: req.pluginId?.trim() ?? '',
    expectedSha256: req.expectedSha256.trim(),
    approvedPermissions: req.approvedPermissions ? [...req.approvedPermissions] : [],
    approveExecution: Boolean(req.approveExecution),
    envValues: req.envValues ? { ...req.envValues } : {},
    overwriteExisting: Boolean(req.overwriteExisting),
  });
  return {
    plugin: normalizePluginInfo(raw.plugin),
    inspection: normalizeMarketInspection(raw.inspection),
  };
}

/** 批量检查已安装市场扩展包的更新与 `yanked` 通告。 @internal */
export async function checkMarketUpdatesViaConnect(
  endpoint: ConnectEndpointConfig,
  req?: CheckMarketUpdatesInput,
): Promise<CheckMarketUpdatesResult> {
  if (!endpoint.baseUrl) {
    return { updates: [], warnings: [] };
  }
  try {
    const raw = await invokeConnectUnary<
      { pluginIds: string[] },
      { updates?: unknown[]; warnings?: string[] }
    >(endpoint, 'verdor.core.v1.PluginService', 'CheckMarketUpdates', {
      pluginIds: req?.pluginIds ? [...req.pluginIds] : [],
    });
    return {
      updates: Array.isArray(raw.updates) ? raw.updates.map(normalizeMarketUpdateEntry) : [],
      warnings: Array.isArray(raw.warnings) ? raw.warnings : [],
    };
  } catch (err) {
    if (isUnimplementedConnectError(err)) {
      return { updates: [], warnings: [], unimplemented: true };
    }
    throw err;
  }
}

/** 列出待审批的插件写操作请求（旧版守护进程返回未实现时优雅降级）。 @internal */
export async function listPendingPluginApprovalsViaConnect(
  endpoint: ConnectEndpointConfig,
  req?: ListPendingPluginApprovalsInput,
): Promise<ListPendingPluginApprovalsResult> {
  if (!endpoint.baseUrl) return { approvals: [] };
  try {
    const raw = await invokeConnectUnary<
      { projectId: string; pluginId: string },
      { approvals?: unknown[] }
    >(endpoint, 'verdor.core.v1.PluginService', 'ListPendingPluginApprovals', {
      projectId: req?.projectId?.trim() ?? '',
      pluginId: req?.pluginId?.trim() ?? '',
    });
    return {
      approvals: Array.isArray(raw.approvals)
        ? raw.approvals.map(normalizePluginActionApproval)
        : [],
    };
  } catch (err) {
    if (isUnimplementedConnectError(err)) {
      return { approvals: [], unimplemented: true };
    }
    throw err;
  }
}

/** 批准或拒绝宿主托管的插件写操作审批请求。 @internal */
export async function resolvePluginApprovalViaConnect(
  endpoint: ConnectEndpointConfig,
  req: ResolvePluginApprovalInput,
): Promise<ResolvePluginApprovalResult> {
  const raw = await invokeConnectUnary<
    { approvalId: string; approve: boolean; reason: string },
    { approval?: unknown }
  >(endpoint, 'verdor.core.v1.PluginService', 'ResolvePluginApproval', {
    approvalId: req.approvalId.trim(),
    approve: Boolean(req.approve),
    reason: req.reason?.trim() ?? '',
  });
  return {
    approval: normalizePluginActionApproval(raw.approval),
  };
}

/** 列举已启用插件注册的协议级斜杠命令。 @internal */
export async function listPluginSlashCommandsViaConnect(
  endpoint: ConnectEndpointConfig,
  req?: ListPluginSlashCommandsInput,
): Promise<ListPluginSlashCommandsResult> {
  if (!endpoint.baseUrl) return { commands: [] };
  try {
    const raw = await invokeConnectUnary<
      { workspaceRoot: string; projectId: string; sessionId: string },
      { commands?: unknown[] }
    >(endpoint, 'verdor.core.v1.PluginService', 'ListPluginSlashCommands', {
      workspaceRoot: req?.workspaceRoot?.trim() ?? '',
      projectId: req?.projectId?.trim() ?? '',
      sessionId: req?.sessionId?.trim() ?? '',
    });
    return {
      commands: Array.isArray(raw.commands)
        ? raw.commands.map(normalizePluginSlashCommandDescriptor)
        : [],
    };
  } catch (err) {
    if (isUnimplementedConnectError(err)) {
      return { commands: [], unimplemented: true };
    }
    throw err;
  }
}

/** 调用指定插件的协议级斜杠命令。 @internal */
export async function invokePluginSlashCommandViaConnect(
  endpoint: ConnectEndpointConfig,
  req: InvokePluginSlashCommandInput,
): Promise<InvokePluginSlashCommandResult> {
  const raw = await invokeConnectUnary<
    Record<string, unknown>,
    {
      ok?: boolean;
      outputMarkdown?: string;
      composeQuote?: string;
      errorMessage?: string;
      error_message?: string;
      errorReason?: string;
      error_reason?: string;
      errorMetadata?: Record<string, string>;
      error_metadata?: Record<string, string>;
    }
  >(endpoint, 'verdor.core.v1.PluginService', 'InvokePluginSlashCommand', {
    pluginId: req.pluginId.trim(),
    workspaceRoot: req.workspaceRoot?.trim() ?? '',
    projectId: req.projectId?.trim() ?? '',
    sessionId: req.sessionId?.trim() ?? '',
    command: req.command.trim(),
    arguments: req.arguments ?? '',
  });
  const errorReason = (raw.errorReason ?? raw.error_reason ?? '').trim();
  const rawMeta = raw.errorMetadata ?? raw.error_metadata;
  const errorMetadata =
    rawMeta && typeof rawMeta === 'object' && Object.keys(rawMeta).length > 0
      ? { ...rawMeta }
      : undefined;
  return {
    ok: Boolean(raw.ok),
    outputMarkdown: raw.outputMarkdown ?? '',
    composeQuote: raw.composeQuote ?? '',
    errorMessage: raw.errorMessage ?? raw.error_message ?? '',
    ...(errorReason ? { errorReason } : {}),
    ...(errorMetadata ? { errorMetadata } : {}),
  };
}

/** 补全插件提供的协议级 `@` 上下文候选项。 @internal */
export async function completePluginMentionViaConnect(
  endpoint: ConnectEndpointConfig,
  req: CompletePluginMentionInput,
): Promise<CompletePluginMentionResult> {
  if (!endpoint.baseUrl) return { candidates: [] };
  try {
    const raw = await invokeConnectUnary<
      Record<string, unknown>,
      { candidates?: unknown[] }
    >(endpoint, 'verdor.core.v1.PluginService', 'CompletePluginMention', {
      workspaceRoot: req.workspaceRoot?.trim() ?? '',
      projectId: req.projectId?.trim() ?? '',
      sessionId: req.sessionId?.trim() ?? '',
      query: req.query ?? '',
      limit: req.limit ?? 15,
    });
    return {
      candidates: Array.isArray(raw.candidates)
        ? raw.candidates.map(normalizePluginMentionCandidate)
        : [],
    };
  } catch (err) {
    if (isUnimplementedConnectError(err)) {
      return { candidates: [], unimplemented: true };
    }
    throw err;
  }
}

/** 解析插件 `@` 候选项以获取可见预览与可注入上下文。 @internal */
export async function resolvePluginMentionViaConnect(
  endpoint: ConnectEndpointConfig,
  req: ResolvePluginMentionInput,
): Promise<ResolvePluginMentionResult> {
  const raw = await invokeConnectUnary<
    Record<string, unknown>,
    {
      ok?: boolean;
      title?: string;
      previewMarkdown?: string;
      resolvedContext?: string;
      errorMessage?: string;
    }
  >(endpoint, 'verdor.core.v1.PluginService', 'ResolvePluginMention', {
    pluginId: req.pluginId.trim(),
    workspaceRoot: req.workspaceRoot?.trim() ?? '',
    projectId: req.projectId?.trim() ?? '',
    sessionId: req.sessionId?.trim() ?? '',
    mentionId: req.mentionId.trim(),
    insertToken: req.insertToken ?? '',
  });
  return {
    ok: Boolean(raw.ok),
    title: raw.title ?? '',
    previewMarkdown: raw.previewMarkdown ?? '',
    resolvedContext: raw.resolvedContext ?? '',
    errorMessage: raw.errorMessage ?? '',
  };
}

/** 请求插件基于受限暂存区 Diff 生成提交说明草稿。 @internal */
export async function suggestPluginCommitMessageViaConnect(
  endpoint: ConnectEndpointConfig,
  req: SuggestPluginCommitMessageInput,
): Promise<SuggestPluginCommitMessageResult> {
  const raw = await invokeConnectUnary<
    Record<string, unknown>,
    {
      ok?: boolean;
      pluginId?: string;
      subject?: string;
      body?: string;
      errorMessage?: string;
    }
  >(endpoint, 'verdor.core.v1.PluginService', 'SuggestPluginCommitMessage', {
    pluginId: req.pluginId?.trim() ?? '',
    workspaceRoot: req.workspaceRoot?.trim() ?? '',
    projectId: req.projectId?.trim() ?? '',
    mountId: req.mountId?.trim() ?? '',
    locale: req.locale?.trim() ?? '',
  });
  return {
    ok: Boolean(raw.ok),
    pluginId: raw.pluginId ?? '',
    subject: raw.subject ?? '',
    body: raw.body ?? '',
    errorMessage: raw.errorMessage ?? '',
  };
}

/** 查询插件声明的 `secret:<key>` 隔离凭据配置状态（绝不返回明文）。 @internal */
export async function getPluginSecretStatusViaConnect(
  endpoint: ConnectEndpointConfig,
  req: GetPluginSecretStatusInput,
): Promise<GetPluginSecretStatusResult> {
  if (!endpoint.baseUrl) return { keys: [] };
  try {
    const raw = await invokeConnectUnary<
      { pluginId: string; workspaceRoot: string },
      { keys?: unknown[] }
    >(endpoint, 'verdor.core.v1.PluginService', 'GetPluginSecretStatus', {
      pluginId: req.pluginId.trim(),
      workspaceRoot: req.workspaceRoot?.trim() ?? '',
    });
    return {
      keys: Array.isArray(raw.keys) ? raw.keys.map(normalizePluginSecretKeyStatus) : [],
    };
  } catch (err) {
    if (isUnimplementedConnectError(err)) {
      return { keys: [], unimplemented: true };
    }
    throw err;
  }
}

/** 原子写入或清除插件声明的 `secret:<key>` 隔离凭据（Write-Only）。 @internal */
export async function setPluginSecretsViaConnect(
  endpoint: ConnectEndpointConfig,
  req: SetPluginSecretsInput,
): Promise<SetPluginSecretsResult> {
  const raw = await invokeConnectUnary<
    Record<string, unknown>,
    { keys?: unknown[] }
  >(endpoint, 'verdor.core.v1.PluginService', 'SetPluginSecrets', {
    pluginId: req.pluginId.trim(),
    workspaceRoot: req.workspaceRoot?.trim() ?? '',
    setValues: req.setValues ? { ...req.setValues } : {},
    deleteKeys: req.deleteKeys ? [...req.deleteKeys] : [],
  });
  return {
    keys: Array.isArray(raw.keys) ? raw.keys.map(normalizePluginSecretKeyStatus) : [],
  };
}

/** 触发远端节点市场源与标准文件夹立即重扫（`design/0087`）。 @internal */
export async function rescanMarketplaceCapabilitiesViaConnect(
  endpoint: ConnectEndpointConfig,
  req?: RescanMarketplaceCapabilitiesInput,
): Promise<RescanMarketplaceCapabilitiesResult> {
  try {
    const raw = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
      endpoint,
      'verdor.core.v1.PluginService',
      'RescanMarketplaceCapabilities',
      {
        workspaceRoot: req?.workspaceRoot?.trim() ?? '',
        refreshRemoteMarkets: Boolean(req?.refreshRemoteMarkets),
      },
    );
    return normalizeRescanMarketplaceCapabilitiesResult(raw);
  } catch (err) {
    if (isUnimplementedConnectError(err)) {
      return {
        liveMetrics: {
          activePlugins: 0,
          activeMcps: 0,
          activeSkills: 0,
          activeMarkets: 0,
          pendingApprovals: 0,
          suppressedDuplicates: 0,
          lastScannedUnixMs: 0,
        },
        warnings: [],
        unimplemented: true,
      };
    }
    throw err;
  }
}

/** 记录远端节点只读外部发现能力的确认启用或停用决策（`design/0087`）。 @internal */
export async function setExternalCapabilityDecisionViaConnect(
  endpoint: ConnectEndpointConfig,
  req: SetExternalCapabilityDecisionInput,
): Promise<SetExternalCapabilityDecisionResult> {
  const raw = await invokeConnectUnary<Record<string, unknown>, Record<string, unknown>>(
    endpoint,
    'verdor.core.v1.PluginService',
    'SetExternalCapabilityDecision',
    {
      originKey: req.originKey.trim(),
      workspaceRoot: req.workspaceRoot?.trim() ?? '',
      capabilityKind: req.capabilityKind,
      originEcosystem: req.originEcosystem.trim(),
      expectedSourceSha256: req.expectedSourceSha256?.trim() ?? '',
      ...(req.approved !== undefined ? { approved: req.approved } : {}),
      ...(req.enabled !== undefined ? { enabled: req.enabled } : {}),
    },
  );
  return normalizeSetExternalCapabilityDecisionResult(raw);
}

/**
 * 通过 Connect-Web 分片读取插件沙盒静态资产（单片 `<= 1 MiB`，上限 `64 MiB`，`design/0091`）。
 *
 * @internal
 */
export async function readPluginAssetChunkViaConnect(
  endpoint: ConnectEndpointConfig,
  req: ReadPluginAssetChunkInput,
): Promise<ReadPluginAssetChunkResult> {
  const offset =
    typeof req.offset === 'number' && Number.isFinite(req.offset) && req.offset > 0
      ? Math.floor(req.offset)
      : 0;
  const maxBytes =
    typeof req.maxBytes === 'number' && Number.isFinite(req.maxBytes) && req.maxBytes > 0
      ? Math.min(1_048_576, Math.floor(req.maxBytes))
      : 1_048_576;
  const raw = await invokeConnectUnary<
    Record<string, unknown>,
    {
      notModified?: boolean;
      not_modified?: boolean;
      contentType?: string;
      content_type?: string;
      etag?: string;
      fileSha256?: string;
      file_sha256?: string;
      totalBytes?: string | number;
      total_bytes?: string | number;
      chunk?: string;
      eof?: boolean;
    }
  >(endpoint, 'verdor.core.v1.PluginService', 'ReadPluginAssetChunk', {
    pluginId: req.pluginId.trim(),
    workspaceRoot: req.workspaceRoot?.trim() ?? '',
    assetPath: req.assetPath,
    offset: String(offset),
    maxBytes,
    ifNoneMatch: req.ifNoneMatch ?? '',
  });
  const decoded =
    typeof raw.chunk === 'string' && raw.chunk.length > 0 && typeof atob === 'function'
      ? Uint8Array.from(atob(raw.chunk), (c) => c.charCodeAt(0))
      : new Uint8Array(0);
  const totalBytes = Number(raw.totalBytes ?? raw.total_bytes ?? 0);
  return {
    notModified: Boolean(raw.notModified ?? raw.not_modified),
    contentType: raw.contentType ?? raw.content_type ?? 'application/octet-stream',
    etag: raw.etag ?? '',
    fileSha256: String(raw.fileSha256 ?? raw.file_sha256 ?? '').trim().toLowerCase(),
    totalBytes: Number.isFinite(totalBytes) && totalBytes >= 0 ? Math.floor(totalBytes) : 0,
    chunk: decoded,
    eof: Boolean(raw.eof),
  };
}

/**
 * 通过 Connect-Web 上报客户端当前已打开插件独立窗口的脱敏状态快照（`design/0091`）。
 *
 * @internal
 */
export async function reportPluginWindowStateViaConnect(
  endpoint: ConnectEndpointConfig,
  req: ReportPluginWindowStateInput,
): Promise<ReportPluginWindowStateResult> {
  try {
    const raw = await invokeConnectUnary<Record<string, unknown>, { ok?: boolean }>(
      endpoint,
      'verdor.core.v1.PluginService',
      'ReportPluginWindowState',
      {
        clientId: req.clientId?.trim() ?? '',
        pluginId: req.pluginId.trim(),
        workspaceRoot: req.workspaceRoot?.trim() ?? '',
        windows: (req.windows ?? []).map((w) => ({
          windowKey: w.windowKey,
          preset: w.preset,
          title: w.title,
          visible: Boolean(w.visible),
          focused: Boolean(w.focused),
          alwaysOnTop: Boolean(w.alwaysOnTop),
          logicalWidth: Math.max(0, Math.round(w.logicalWidth)),
          logicalHeight: Math.max(0, Math.round(w.logicalHeight)),
        })),
      },
    );
    return { ok: Boolean(raw.ok) };
  } catch (err) {
    if (isUnimplementedConnectError(err)) {
      return { ok: false, unimplemented: true };
    }
    throw err;
  }
}

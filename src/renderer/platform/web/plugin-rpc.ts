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
  normalizeMarketInspection,
  normalizeMarketListingDetail,
  normalizeMarketListingSummary,
  normalizeMarketSourceInfo,
  normalizeMarketUpdateEntry,
  normalizePluginInfo,
  normalizePluginTone,
  normalizePluginViewDocument,
  normalizePluginViewPatch,
  normalizePreviewLinkResponse,
  type CheckMarketUpdatesInput,
  type CheckMarketUpdatesResult,
  type DaemonBrowserCookieEntry,
  type DaemonBrowserImportCookiesResult,
  type ExternalPluginInspectionDto,
  type GetMarketItemInput,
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
  type ListMarketSourcesInput,
  type ListMarketSourcesResult,
  type ListPluginsInput,
  type ListPluginsResult,
  type MarketInspectionDto,
  type MarketListingDetailDto,
  type MarketSourceInfoDto,
  type PluginBoardStatusItemDto,
  type PluginInfoDto,
  type PreviewLinkInput,
  type PreviewLinkResponse__Output,
  type PreviewLinkResult,
  type ReadPluginAssetInput,
  type ReadPluginAssetResult,
  type RemoveMarketSourceInput,
  type RemoveMarketSourceResult,
  type ScanLocalExternalPluginsInput,
  type ScanLocalExternalPluginsResult,
  type SearchMarketInput,
  type SearchMarketResult,
  type SetPluginTrustInput,
  type UninstallPluginInput,
  type UninstallPluginResult,
  type UpdateImportedPluginInput,
  type UpdateImportedPluginResult,
  type UpsertMarketSourceInput,
} from '@shared/types/index';
import {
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

  const hostKey = endpoint.baseUrl;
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
  });
  return {
    notModified: Boolean(raw.notModified),
    layoutUnchanged: Boolean(raw.layoutUnchanged),
    document: normalizePluginViewDocument(raw.document),
    patches: (raw.patches ?? []).map((p) => normalizePluginViewPatch(p)),
  };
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
  const raw = await invokeConnectUnary<
    Record<string, unknown>,
    {
      ok?: boolean;
      resultJson?: string;
      errorMessage?: string;
      patches?: unknown[];
      updatedDocument?: unknown;
      composeQuote?: string;
      openSheet?: boolean;
      closeSheet?: boolean;
      focusItemId?: string;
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
  });
  return {
    ok: Boolean(raw.ok),
    resultJson: raw.resultJson ?? '',
    errorMessage: raw.errorMessage ?? '',
    patches: (raw.patches ?? []).map((p) => normalizePluginViewPatch(p)),
    updatedDocument: normalizePluginViewDocument(raw.updatedDocument),
    composeQuote: raw.composeQuote ?? '',
    openSheet: Boolean(raw.openSheet),
    closeSheet: Boolean(raw.closeSheet),
    focusItemId: raw.focusItemId ?? '',
  };
}

/**
 * 通过 Connect-Web 聚合指定工作区内 `board.status@v1` 插件看板状态条目；
 * 未连接或服务端异常时静默返回空数组以保障看板主流程可用。
 *
 * @internal
 * @param endpoint - 当前 Connect 端点上下文
 * @param workspaceRoot - 可选工作区根目录过滤条件
 * @returns 规范化后的 {@link PluginBoardStatusItemDto} 数组
 */
export async function listPluginBoardStatusViaConnect(
  endpoint: ConnectEndpointConfig,
  workspaceRoot = '',
): Promise<PluginBoardStatusItemDto[]> {
  if (!endpoint.baseUrl) return [];
  try {
    const raw = await invokeConnectUnary<
      { workspaceRoot: string },
      { items?: Array<Record<string, unknown>> }
    >(endpoint, 'verdor.core.v1.PluginService', 'ListPluginBoardStatus', {
      workspaceRoot: workspaceRoot.trim(),
    });
    return (raw.items ?? []).map((item) => ({
      pluginId: typeof item.pluginId === 'string' ? item.pluginId : '',
      id: typeof item.id === 'string' ? item.id : '',
      label: typeof item.label === 'string' ? item.label : '',
      value: typeof item.value === 'string' ? item.value : '',
      tone: normalizePluginTone(item.tone),
      detail: typeof item.detail === 'string' ? item.detail : '',
      actionId: typeof item.actionId === 'string' ? item.actionId : '',
    }));
  } catch {
    return [];
  }
}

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

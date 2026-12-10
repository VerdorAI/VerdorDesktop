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
  normalizePluginInfo,
  normalizePluginTone,
  normalizePluginViewDocument,
  normalizePluginViewPatch,
  normalizePreviewLinkResponse,
  type DaemonBrowserCookieEntry,
  type DaemonBrowserFrameEvent,
  type DaemonBrowserImportCookiesResult,
  type DaemonBrowserInputPayload,
  type DaemonBrowserInstallProgress,
  type DaemonBrowserRuntimeInfo,
  type DaemonBrowserTabInfo,
  type ExternalPluginInspectionDto,
  type GetPluginViewInput,
  type GetPluginViewResult,
  type InspectExternalPluginInput,
  type InstallExternalPluginInput,
  type InstallExternalPluginResult,
  type InvokePluginActionInput,
  type InvokePluginActionResult,
  type ListPluginsInput,
  type ListPluginsResult,
  type PluginBoardStatusItemDto,
  type PluginInfoDto,
  type PreviewLinkInput,
  type PreviewLinkResponse__Output,
  type PreviewLinkResult,
  type ReadPluginAssetInput,
  type ReadPluginAssetResult,
  type ScanLocalExternalPluginsInput,
  type ScanLocalExternalPluginsResult,
  type SetPluginTrustInput,
  type UninstallPluginInput,
  type UninstallPluginResult,
  type UpdateImportedPluginInput,
  type UpdateImportedPluginResult,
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

function normalizeConnectBrowserRuntime(
  raw?: Record<string, unknown> | null,
): DaemonBrowserRuntimeInfo {
  return {
    available: Boolean(raw?.available),
    source: String(raw?.source || 'missing'),
    browserName: String(raw?.browserName ?? raw?.browser_name ?? ''),
    executablePath: String(raw?.executablePath ?? raw?.executable_path ?? ''),
    managedRevision: String(raw?.managedRevision ?? raw?.managed_revision ?? ''),
    persistenceMode: String(raw?.persistenceMode ?? raw?.persistence_mode ?? 'isolated'),
    allowInternalCookies: Boolean(raw?.allowInternalCookies ?? raw?.allow_internal_cookies),
    errorMessage: String(raw?.errorMessage ?? raw?.error_message ?? ''),
  };
}

function normalizeConnectBrowserTab(raw?: Record<string, unknown> | null): DaemonBrowserTabInfo {
  const rawIssues = (raw?.recentConsoleErrors ?? raw?.recent_console_errors) as
    | Array<Record<string, unknown>>
    | undefined;
  return {
    tabId: String(raw?.tabId ?? raw?.tab_id ?? ''),
    url: String(raw?.url ?? ''),
    title: String(raw?.title ?? ''),
    isLoading: Boolean(raw?.isLoading ?? raw?.is_loading),
    canGoBack: Boolean(raw?.canGoBack ?? raw?.can_go_back),
    canGoForward: Boolean(raw?.canGoForward ?? raw?.can_go_forward),
    viewportPreset: String(raw?.viewportPreset ?? raw?.viewport_preset ?? 'fill'),
    viewportWidth: Number(raw?.viewportWidth ?? raw?.viewport_width ?? 1024) || 1024,
    viewportHeight: Number(raw?.viewportHeight ?? raw?.viewport_height ?? 720) || 720,
    lastError: String(raw?.lastError ?? raw?.last_error ?? ''),
    recentConsoleErrors: Array.isArray(rawIssues)
      ? rawIssues.map((e) => ({
          level: e.level === 'warning' ? 'warning' : 'error',
          message: String(e.message ?? ''),
          sourceId: String(e.sourceId ?? e.source_id ?? ''),
          line: Number(e.line ?? 0) || 0,
        }))
      : [],
  };
}

export async function getBrowserRuntimeStatusViaConnect(
  endpoint: ConnectEndpointConfig,
): Promise<DaemonBrowserRuntimeInfo> {
  if (!endpoint.baseUrl) {
    return {
      available: false,
      source: 'missing',
      browserName: '',
      executablePath: '',
      managedRevision: '',
      persistenceMode: 'isolated',
      allowInternalCookies: false,
      errorMessage: '',
      unimplemented: true,
    };
  }
  try {
    const raw = await invokeConnectUnary<
      Record<string, never>,
      { runtime?: Record<string, unknown> | null }
    >(endpoint, 'verdor.core.v1.PluginService', 'GetBrowserRuntimeStatus', {});
    return normalizeConnectBrowserRuntime(raw.runtime);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/\bHTTP\s*(404|501)\b/i.test(msg) || /unimplemented/i.test(msg)) {
      return {
        available: false,
        source: 'missing',
        browserName: '',
        executablePath: '',
        managedRevision: '',
        persistenceMode: 'isolated',
        allowInternalCookies: false,
        errorMessage: '',
        unimplemented: true,
      };
    }
    throw err;
  }
}

export async function installManagedBrowserRuntimeViaConnect(
  endpoint: ConnectEndpointConfig,
  forceReinstall: boolean,
  onProgress: (progress: DaemonBrowserInstallProgress) => void,
): Promise<DaemonBrowserRuntimeInfo> {
  const fetcher = resolveEndpointFetcher(endpoint);
  const url = `${endpoint.baseUrl}/verdor.core.v1.PluginService/InstallManagedBrowserRuntime`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/x-ndjson',
  };
  if (endpoint.bearerToken) {
    headers.Authorization = `Bearer ${endpoint.bearerToken}`;
  }
  const resp = await fetcher(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ forceReinstall: Boolean(forceReinstall) }),
  });
  if (!resp.ok) {
    throw new Error(`安装内置浏览器内核失败 (HTTP ${resp.status})`);
  }
  let finalRuntime: DaemonBrowserRuntimeInfo | null = null;
  if (resp.body) {
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed) as Record<string, unknown>;
          const rt = parsed.runtime
            ? normalizeConnectBrowserRuntime(parsed.runtime as Record<string, unknown>)
            : null;
          if (rt) finalRuntime = rt;
          onProgress({
            stage: String(parsed.stage ?? ''),
            percent: Number(parsed.percent ?? 0) || 0,
            downloadedBytes: Number(parsed.downloadedBytes ?? parsed.downloaded_bytes ?? 0) || 0,
            totalBytes: Number(parsed.totalBytes ?? parsed.total_bytes ?? 0) || 0,
            message: String(parsed.message ?? ''),
            done: Boolean(parsed.done),
            runtime: rt,
          });
        } catch {
          // 忽略非 JSON 行
        }
      }
    }
  }
  return finalRuntime ?? (await getBrowserRuntimeStatusViaConnect(endpoint));
}

export async function browserOpenTabViaConnect(
  endpoint: ConnectEndpointConfig,
  req: {
    readonly tabId?: string;
    readonly url?: string;
    readonly viewportWidth?: number;
    readonly viewportHeight?: number;
    readonly viewportPreset?: string;
  },
): Promise<DaemonBrowserTabInfo> {
  const raw = await invokeConnectUnary<
    Record<string, unknown>,
    { tab?: Record<string, unknown> | null }
  >(endpoint, 'verdor.core.v1.PluginService', 'BrowserOpenTab', {
    tabId: req.tabId ?? '',
    url: req.url ?? '',
    viewportWidth: req.viewportWidth ?? 0,
    viewportHeight: req.viewportHeight ?? 0,
    viewportPreset: req.viewportPreset ?? '',
  });
  return normalizeConnectBrowserTab(raw.tab);
}

export async function browserNavigateViaConnect(
  endpoint: ConnectEndpointConfig,
  req: {
    readonly tabId: string;
    readonly url: string;
    readonly viewportWidth?: number;
    readonly viewportHeight?: number;
  },
): Promise<DaemonBrowserTabInfo> {
  const raw = await invokeConnectUnary<
    Record<string, unknown>,
    { tab?: Record<string, unknown> | null }
  >(endpoint, 'verdor.core.v1.PluginService', 'BrowserNavigate', {
    tabId: req.tabId,
    url: req.url,
    viewportWidth: req.viewportWidth ?? 0,
    viewportHeight: req.viewportHeight ?? 0,
  });
  return normalizeConnectBrowserTab(raw.tab);
}

export async function browserControlViaConnect(
  endpoint: ConnectEndpointConfig,
  req: {
    readonly tabId?: string;
    readonly action: 'back' | 'forward' | 'reload' | 'set_viewport' | 'close' | 'clear_cookies';
    readonly viewportWidth?: number;
    readonly viewportHeight?: number;
    readonly viewportPreset?: string;
  },
): Promise<{ readonly ok: boolean; readonly tab?: DaemonBrowserTabInfo | null }> {
  const raw = await invokeConnectUnary<
    Record<string, unknown>,
    { ok?: boolean; tab?: Record<string, unknown> | null }
  >(endpoint, 'verdor.core.v1.PluginService', 'BrowserControl', {
    tabId: req.tabId ?? '',
    action: req.action,
    viewportWidth: req.viewportWidth ?? 0,
    viewportHeight: req.viewportHeight ?? 0,
    viewportPreset: req.viewportPreset ?? '',
  });
  return {
    ok: Boolean(raw.ok),
    tab: raw.tab ? normalizeConnectBrowserTab(raw.tab) : null,
  };
}

export async function browserDispatchInputViaConnect(
  endpoint: ConnectEndpointConfig,
  req: DaemonBrowserInputPayload,
): Promise<boolean> {
  const raw = await invokeConnectUnary<Record<string, unknown>, { ok?: boolean }>(
    endpoint,
    'verdor.core.v1.PluginService',
    'BrowserDispatchInput',
    {
      tabId: req.tabId,
      kind: req.kind,
      x: req.x ?? 0,
      y: req.y ?? 0,
      deltaX: req.deltaX ?? 0,
      deltaY: req.deltaY ?? 0,
      button: req.button ?? '',
      clickCount: req.clickCount ?? 0,
      key: req.key ?? '',
      code: req.code ?? '',
      text: req.text ?? '',
      modifiers: req.modifiers ?? 0,
    },
  );
  return Boolean(raw.ok);
}

export async function browserListTabsViaConnect(
  endpoint: ConnectEndpointConfig,
): Promise<DaemonBrowserTabInfo[]> {
  if (!endpoint.baseUrl) return [];
  try {
    const raw = await invokeConnectUnary<
      Record<string, never>,
      { tabs?: Array<Record<string, unknown>> }
    >(endpoint, 'verdor.core.v1.PluginService', 'BrowserListTabs', {});
    return Array.isArray(raw.tabs) ? raw.tabs.map((t) => normalizeConnectBrowserTab(t)) : [];
  } catch {
    return [];
  }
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

export function startBrowserWatchTabViaConnect(
  endpoint: ConnectEndpointConfig,
  req: { readonly tabId: string; readonly maxFps?: number; readonly quality?: number },
  onFrame: (frame: DaemonBrowserFrameEvent) => void,
): AbortController {
  const controller = new AbortController();
  void (async () => {
    try {
      const fetcher = resolveEndpointFetcher(endpoint);
      const url = `${endpoint.baseUrl}/verdor.core.v1.PluginService/BrowserWatchTab`;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/x-ndjson',
      };
      if (endpoint.bearerToken) {
        headers.Authorization = `Bearer ${endpoint.bearerToken}`;
      }
      const resp = await fetcher(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          tabId: req.tabId,
          maxFps: req.maxFps ?? 4,
          quality: req.quality ?? 75,
        }),
        signal: controller.signal,
      });
      if (!resp.ok || !resp.body) return;
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      while (!controller.signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const parsed = JSON.parse(trimmed) as Record<string, unknown>;
            onFrame({
              tab: normalizeConnectBrowserTab(parsed.tab as Record<string, unknown> | undefined),
              frameDataUrl: String(parsed.frameDataUrl ?? parsed.frame_data_url ?? ''),
              frameWidth: Number(parsed.frameWidth ?? parsed.frame_width ?? 0) || 0,
              frameHeight: Number(parsed.frameHeight ?? parsed.frame_height ?? 0) || 0,
              timestampUnixMs:
                Number(parsed.timestampUnixMs ?? parsed.timestamp_unix_ms ?? 0) || Date.now(),
            });
          } catch {
            // 忽略解析异常行
          }
        }
      }
    } catch {
      // 取消或网络中断静默结束
    }
  })();
  return controller;
}

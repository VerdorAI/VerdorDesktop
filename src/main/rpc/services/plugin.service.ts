import * as grpc from '@grpc/grpc-js';
import type { ExternalPluginSourceKind } from '../../../shared/gen/verdor/core/v1/ExternalPluginSourceKind';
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
} from '../../../shared/types';
import { formatGrpcError, type GrpcClientPool } from '../client-pool';

// ==============================
// 私有超时常量与降级辅助
// ==============================

// 链接预览与状态看板的短超时预算（毫秒），避免悬停交互卡顿。
const PREVIEW_LINK_TIMEOUT_MS = 6_000;

// 插件视图、资产读取与动作调用的常规超时预算（毫秒）。
const PLUGIN_RPC_TIMEOUT_MS = 30_000;
const PLUGIN_IMPORT_TIMEOUT_MS = 60_000;

function toProtoExternalSourceKind(kind: string | undefined): ExternalPluginSourceKind {
  switch (kind) {
    case 'local_path':
      return 'EXTERNAL_PLUGIN_SOURCE_KIND_LOCAL_PATH';
    case 'git_repo':
      return 'EXTERNAL_PLUGIN_SOURCE_KIND_GIT_REPO';
    case 'marketplace_url':
      return 'EXTERNAL_PLUGIN_SOURCE_KIND_MARKETPLACE_URL';
    case 'claude_cache':
      return 'EXTERNAL_PLUGIN_SOURCE_KIND_CLAUDE_CACHE';
    case 'codex_cache':
      return 'EXTERNAL_PLUGIN_SOURCE_KIND_CODEX_CACHE';
    default:
      return 'EXTERNAL_PLUGIN_SOURCE_KIND_UNSPECIFIED';
  }
}

// 构造远端守护进程尚未实现 PluginService.PreviewLink 时的统一降级响应。
function buildUnimplementedResult(): PreviewLinkResult {
  return {
    ok: false,
    source: 'unspecified',
    card: null,
    unimplemented: true,
    failureReason: 'UNIMPLEMENTED',
  };
}

// ==============================
// 导出插件服务包装器
// ==============================

/**
 * `[Main]` `verdor.core.v1.PluginService` 主进程 RPC 包装器。
 *
 * @remarks
 * - **兼容降级缓存**：针对 {@link previewLink} 按 `${nodeId}::${endpointAddress}` 缓存 gRPC
 *   `UNIMPLEMENTED`（状态码 12），避免与不支持插件系统的旧版守护进程重复发起无效请求；
 * - **非阻塞降级**：{@link previewLink}、{@link listPlugins} 与 {@link listPluginBoardStatus}
 *   在未连接或远端 `UNIMPLEMENTED`（`listPluginBoardStatus` 涵盖任意 RPC 错误）时按优雅降级结果返回而不抛错；
 * - **强一致操作**：{@link setPluginTrust}、{@link readPluginAsset}、{@link getPluginView} 与
 *   {@link invokePluginAction} 在未连接或 RPC 失败时直接返回被拒绝的 Promise。
 */
export class PluginRpcService {
  private readonly unimplementedEndpoints = new Set<string>();
  private readonly browserWatchStreams = new Map<string, grpc.ClientReadableStream<unknown>>();

  /**
   * 构造插件服务 RPC 包装器。
   *
   * @param pool - 主进程多节点 gRPC 连接池
   */
  constructor(private readonly pool: GrpcClientPool) {}

  /**
   * 检查指定端点键是否已被标记为不支持插件链接预览（`UNIMPLEMENTED`）。
   *
   * @param endpointKey - 形式为 `${nodeId}::${endpointAddress}` 的端点标识键
   * @returns 已缓存未实现状态返回 `true`
   */
  public isEndpointUnimplemented(endpointKey: string): boolean {
    return this.unimplementedEndpoints.has(endpointKey);
  }

  /**
   * 清除特定端点或全部端点的 `UNIMPLEMENTED` 兼容降级缓存。
   *
   * @param endpointKey - 可选端点键；省略时清空整个缓存集合
   */
  public clearUnimplementedCache(endpointKey?: string): void {
    if (endpointKey) {
      this.unimplementedEndpoints.delete(endpointKey);
      return;
    }
    this.unimplementedEndpoints.clear();
  }

  /**
   * 请求守护进程或已启用插件解析链接预览卡片（支持 `UNIMPLEMENTED` 缓存与本地输入校验）。
   *
   * @remarks
   * 空 URL、超过 `LINK_CARD_LIMITS.urlMaxLen` 的 URL、未连接状态以及底层 RPC 异常均以
   * `{ ok: false, card: null, failureReason }` 形式正常解析返回，不拒绝 Promise。
   *
   * @param req - 链接预览请求参数（含目标 URL 与可选工作区/语言环境）
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 归一化后的 {@link PreviewLinkResult} 预览结果
   */
  public previewLink(req: PreviewLinkInput, nodeId?: string): Promise<PreviewLinkResult> {
    const trimmedUrl = (req.url ?? '').trim();
    if (!trimmedUrl) {
      return Promise.resolve({
        ok: false,
        source: 'unspecified',
        card: null,
        failureReason: 'Empty preview URL',
      });
    }

    if (trimmedUrl.length > LINK_CARD_LIMITS.urlMaxLen) {
      return Promise.resolve({
        ok: false,
        source: 'unspecified',
        card: null,
        failureReason: `URL exceeds max length (${LINK_CARD_LIMITS.urlMaxLen})`,
      });
    }

    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.resolve({
        ok: false,
        source: 'unspecified',
        card: null,
        failureReason: 'Not connected to VerdorDaemon',
      });
    }

    const endpointKey = `${conn.nodeId}::${conn.dialed.endpointAddress}`;
    if (this.unimplementedEndpoints.has(endpointKey)) {
      return Promise.resolve(buildUnimplementedResult());
    }

    return new Promise((resolve) => {
      conn.plugin.previewLink(
        {
          url: trimmedUrl,
          workspaceId: req.workspaceId?.trim() ?? '',
          locale: req.locale?.trim() ?? '',
          ...(req.allowWebPreview !== undefined ? { allowWebPreview: req.allowWebPreview } : {}),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PREVIEW_LINK_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            if (err.code === grpc.status.UNIMPLEMENTED) {
              this.unimplementedEndpoints.add(endpointKey);
              resolve(buildUnimplementedResult());
              return;
            }
            resolve({
              ok: false,
              source: 'unspecified',
              card: null,
              failureReason: formatGrpcError(err).message,
            });
            return;
          }
          resolve(normalizePreviewLinkResponse(res));
        },
      );
    });
  }

  /**
   * 枚举当前节点及工作区下已发现的插件列表。
   *
   * @remarks
   * 未连接时返回 `{ plugins: [], pluginsEnabled: false }`；当守护进程返回 `UNIMPLEMENTED` 时
   * 额外附带 `unimplemented: true`；其他 gRPC 错误经 {@link formatGrpcError} 包装后拒绝。
   *
   * @param req - 查询过滤参数（`workspaceRoot` 默认 `''`，`includeDisabled` 默认 `true`）
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 插件列表与全局启用状态
   */
  public listPlugins(req: ListPluginsInput = {}, nodeId?: string): Promise<ListPluginsResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.resolve({ plugins: [], pluginsEnabled: false });
    }
    return new Promise((resolve, reject) => {
      conn.plugin.listPlugins(
        {
          workspaceRoot: req.workspaceRoot?.trim() ?? '',
          includeDisabled: req.includeDisabled ?? true,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            if (err.code === grpc.status.UNIMPLEMENTED) {
              resolve({ plugins: [], pluginsEnabled: false, unimplemented: true });
              return;
            }
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            plugins: (res?.plugins ?? []).map((p) => normalizePluginInfo(p)),
            pluginsEnabled: Boolean(res?.pluginsEnabled),
          });
        },
      );
    });
  }

  /**
   * 更新指定插件的信任状态、启用开关与已授予权限清单。
   *
   * @param req - 插件信任与权限变更请求
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 更新后的插件元信息 DTO
   * @throws Error 未连接节点或 gRPC 调用失败时异步拒绝
   */
  public setPluginTrust(req: SetPluginTrustInput, nodeId?: string): Promise<PluginInfoDto> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    return new Promise((resolve, reject) => {
      conn.plugin.setPluginTrust(
        {
          pluginId: req.pluginId,
          workspaceRoot: req.workspaceRoot?.trim() ?? '',
          manifestHash: req.manifestHash ?? '',
          trusted: req.trusted,
          enabled: req.enabled,
          grantedPermissions: req.grantedPermissions ? [...req.grantedPermissions] : [],
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizePluginInfo(res?.plugin));
        },
      );
    });
  }

  /**
   * 读取插件前端包内的静态资产字节内容（支持基于 ETag 的 `ifNoneMatch` 协商缓存）。
   *
   * @param req - 插件静态资产读取请求
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 含 `notModified`、`contentType`（默认 `'application/octet-stream'`）、`etag` 与字节数组的资产结果
   * @throws Error 未连接节点或 gRPC 调用失败时异步拒绝
   */
  public readPluginAsset(req: ReadPluginAssetInput, nodeId?: string): Promise<ReadPluginAssetResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    return new Promise((resolve, reject) => {
      conn.plugin.readPluginAsset(
        {
          pluginId: req.pluginId,
          workspaceRoot: req.workspaceRoot?.trim() ?? '',
          assetPath: req.assetPath,
          ifNoneMatch: req.ifNoneMatch ?? '',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          const rawContent = res?.content;
          const bytes =
            rawContent instanceof Uint8Array
              ? rawContent
              : Buffer.isBuffer(rawContent)
                ? new Uint8Array(rawContent)
                : new Uint8Array(0);
          resolve({
            notModified: Boolean(res?.notModified),
            contentType: res?.contentType ?? 'application/octet-stream',
            etag: res?.etag ?? '',
            content: bytes,
          });
        },
      );
    });
  }

  /**
   * 拉取插件声明式 UI 视图文档或增量补丁（支持按 `knownLayoutHash` 与 `knownDataRev` 条件协商）。
   *
   * @param req - 视图拉取参数（`viewId` 默认 `'main'`、`slot` 默认 `'compact'`、`pageSize` 默认 `30`）
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 归一化后的视图文档及补丁列表
   * @throws Error 未连接节点或 gRPC 调用失败时异步拒绝
   */
  public getPluginView(req: GetPluginViewInput, nodeId?: string): Promise<GetPluginViewResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    return new Promise((resolve, reject) => {
      conn.plugin.getPluginView(
        {
          pluginId: req.pluginId,
          workspaceRoot: req.workspaceRoot?.trim() ?? '',
          sessionId: req.sessionId?.trim() ?? '',
          viewId: req.viewId ?? 'main',
          knownLayoutHash: req.knownLayoutHash ?? '',
          knownDataRev: String(req.knownDataRev ?? 0),
          slot: req.slot ?? 'compact',
          cursor: req.cursor ?? '',
          pageSize: req.pageSize ?? 30,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            notModified: Boolean(res?.notModified),
            layoutUnchanged: Boolean(res?.layoutUnchanged),
            document: normalizePluginViewDocument(res?.document),
            patches: (res?.patches ?? []).map((p) => normalizePluginViewPatch(p)),
          });
        },
      );
    });
  }

  /**
   * 触发声明式插件视图中某个交互动作，并返回状态更新、局部补丁或 UI 导航指令。
   *
   * @param req - 插件动作请求（`viewId` 默认 `'main'`、`payloadJson`/`stateJson` 默认 `'{}'`、`pageSize` 默认 `30`）
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 归一化后的动作执行结果与视图变更指令
   * @throws Error 未连接节点或 gRPC 调用失败时异步拒绝
   */
  public invokePluginAction(
    req: InvokePluginActionInput,
    nodeId?: string,
  ): Promise<InvokePluginActionResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    return new Promise((resolve, reject) => {
      conn.plugin.invokePluginAction(
        {
          pluginId: req.pluginId,
          workspaceRoot: req.workspaceRoot?.trim() ?? '',
          sessionId: req.sessionId?.trim() ?? '',
          viewId: req.viewId ?? 'main',
          actionId: req.actionId,
          payloadJson: req.payloadJson ?? '{}',
          stateJson: req.stateJson ?? '{}',
          cursor: req.cursor ?? '',
          pageSize: req.pageSize ?? 30,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            ok: Boolean(res?.ok),
            resultJson: res?.resultJson ?? '',
            errorMessage: res?.errorMessage ?? '',
            patches: (res?.patches ?? []).map((p) => normalizePluginViewPatch(p)),
            updatedDocument: normalizePluginViewDocument(res?.updatedDocument),
            composeQuote: res?.composeQuote ?? '',
            openSheet: Boolean(res?.openSheet),
            closeSheet: Boolean(res?.closeSheet),
            focusItemId: res?.focusItemId ?? '',
          });
        },
      );
    });
  }

  /**
   * 聚合读取工作区插件向状态看板上报的状态摘要条目（未连接或调用失败时静默降级为空数组）。
   *
   * @param workspaceRoot - 可选工作区根路径，默认空字符串 `''`
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 归一化后的插件状态栏条目数组；错误或未连接时安全返回 `[]`
   */
  public listPluginBoardStatus(
    workspaceRoot = '',
    nodeId?: string,
  ): Promise<PluginBoardStatusItemDto[]> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.resolve([]);
    }
    return new Promise((resolve) => {
      conn.plugin.listPluginBoardStatus(
        { workspaceRoot: workspaceRoot.trim() },
        conn.buildMetadata(),
        conn.buildCallOptions(PREVIEW_LINK_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            resolve([]);
            return;
          }
          resolve(
            (res?.items ?? []).map((item) => ({
              pluginId: item.pluginId ?? '',
              id: item.id ?? '',
              label: item.label ?? '',
              value: item.value ?? '',
              tone: normalizePluginTone(item.tone),
              detail: item.detail ?? '',
              actionId: item.actionId ?? '',
            })),
          );
        },
      );
    });
  }

  public scanLocalExternalPlugins(
    req?: ScanLocalExternalPluginsInput,
    nodeId?: string,
  ): Promise<ScanLocalExternalPluginsResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.resolve({ candidates: [], warnings: [] });
    }
    return new Promise((resolve, reject) => {
      conn.plugin.scanLocalExternalPlugins(
        { includeDisabled: req?.includeDisabled ?? true },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            if (err.code === grpc.status.UNIMPLEMENTED) {
              resolve({ candidates: [], warnings: [] });
              return;
            }
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            candidates: (res?.candidates ?? []).map((c) => normalizeExternalPluginCandidate(c)),
            warnings: [...(res?.warnings ?? [])],
          });
        },
      );
    });
  }

  public inspectExternalPlugin(
    req: InspectExternalPluginInput,
    nodeId?: string,
  ): Promise<ExternalPluginInspectionDto> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    return new Promise((resolve, reject) => {
      conn.plugin.inspectExternalPlugin(
        {
          sourceKind: toProtoExternalSourceKind(req.sourceKind),
          location: req.location.trim(),
          pluginSelector: req.pluginSelector?.trim() ?? '',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_IMPORT_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeExternalPluginInspection(res?.inspection));
        },
      );
    });
  }

  public installExternalPlugin(
    req: InstallExternalPluginInput,
    nodeId?: string,
  ): Promise<InstallExternalPluginResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    return new Promise((resolve, reject) => {
      conn.plugin.installExternalPlugin(
        {
          sourceKind: toProtoExternalSourceKind(req.sourceKind),
          location: req.location.trim(),
          pluginSelector: req.pluginSelector?.trim() ?? '',
          pluginId: req.pluginId?.trim() ?? '',
          envValues: req.envValues ? { ...req.envValues } : {},
          approveExecution: Boolean(req.approveExecution),
          overwriteExisting: Boolean(req.overwriteExisting),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_IMPORT_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            plugin: normalizePluginInfo(res?.plugin),
            inspection: normalizeExternalPluginInspection(res?.inspection),
          });
        },
      );
    });
  }

  public updateImportedPlugin(
    req: UpdateImportedPluginInput,
    nodeId?: string,
  ): Promise<UpdateImportedPluginResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    return new Promise((resolve, reject) => {
      conn.plugin.updateImportedPlugin(
        {
          pluginId: req.pluginId.trim(),
          checkOnly: Boolean(req.checkOnly),
          approveExecution: Boolean(req.approveExecution),
          envValues: req.envValues ? { ...req.envValues } : {},
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_IMPORT_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            updateAvailable: Boolean(res?.updateAvailable),
            updated: Boolean(res?.updated),
            ...(res?.plugin ? { plugin: normalizePluginInfo(res.plugin) } : {}),
            ...(res?.inspection
              ? { inspection: normalizeExternalPluginInspection(res.inspection) }
              : {}),
          });
        },
      );
    });
  }

  public uninstallPlugin(
    req: UninstallPluginInput,
    nodeId?: string,
  ): Promise<UninstallPluginResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    return new Promise((resolve, reject) => {
      conn.plugin.uninstallPlugin(
        {
          pluginId: req.pluginId.trim(),
          purgeData: Boolean(req.purgeData),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            removed: Boolean(res?.removed),
            pluginId: res?.pluginId ?? req.pluginId.trim(),
          });
        },
      );
    });
  }

  public getBrowserRuntimeStatus(nodeId?: string): Promise<DaemonBrowserRuntimeInfo> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.resolve({
        available: false,
        source: 'missing',
        browserName: '',
        executablePath: '',
        managedRevision: '',
        persistenceMode: 'isolated',
        allowInternalCookies: false,
        errorMessage: 'Not connected to VerdorDaemon',
        unimplemented: true,
      });
    }
    return new Promise((resolve, reject) => {
      conn.plugin.getBrowserRuntimeStatus(
        {},
        conn.buildMetadata(),
        conn.buildCallOptions(PREVIEW_LINK_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            if (err.code === grpc.status.UNIMPLEMENTED) {
              resolve({
                available: false,
                source: 'missing',
                browserName: '',
                executablePath: '',
                managedRevision: '',
                persistenceMode: 'isolated',
                allowInternalCookies: false,
                errorMessage: '',
                unimplemented: true,
              });
              return;
            }
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeDaemonBrowserRuntimeInfo(res?.runtime));
        },
      );
    });
  }

  public installManagedBrowserRuntime(
    forceReinstall: boolean,
    onProgress: (progress: DaemonBrowserInstallProgress) => void,
    nodeId?: string,
  ): Promise<DaemonBrowserRuntimeInfo> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    return new Promise((resolve, reject) => {
      const stream = conn.plugin.installManagedBrowserRuntime(
        { forceReinstall: Boolean(forceReinstall) },
        conn.buildMetadata(),
      );
      let finalRuntime: DaemonBrowserRuntimeInfo | null = null;
      stream.on('data', (chunk) => {
        const runtime = chunk.runtime ? normalizeDaemonBrowserRuntimeInfo(chunk.runtime) : null;
        if (runtime) {
          finalRuntime = runtime;
        }
        onProgress({
          stage: chunk.stage ?? '',
          percent: Number(chunk.percent ?? 0) || 0,
          downloadedBytes: Number(chunk.downloadedBytes ?? 0) || 0,
          totalBytes: Number(chunk.totalBytes ?? 0) || 0,
          message: chunk.message ?? '',
          done: Boolean(chunk.done),
          runtime,
        });
      });
      stream.on('error', (err: grpc.ServiceError) => {
        const formatted = formatGrpcError(err);
        onProgress({
          stage: 'error',
          percent: 0,
          downloadedBytes: 0,
          totalBytes: 0,
          message: formatted.message,
          done: true,
          error: formatted.message,
        });
        reject(formatted);
      });
      stream.on('end', () => {
        if (finalRuntime) {
          resolve(finalRuntime);
          return;
        }
        void this.getBrowserRuntimeStatus(nodeId).then(resolve, reject);
      });
    });
  }

  public browserOpenTab(
    req: {
      readonly tabId?: string;
      readonly url?: string;
      readonly viewportWidth?: number;
      readonly viewportHeight?: number;
      readonly viewportPreset?: string;
    },
    nodeId?: string,
  ): Promise<DaemonBrowserTabInfo> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    return new Promise((resolve, reject) => {
      conn.plugin.browserOpenTab(
        {
          tabId: req.tabId ?? '',
          url: req.url ?? '',
          viewportWidth: req.viewportWidth ?? 0,
          viewportHeight: req.viewportHeight ?? 0,
          viewportPreset: req.viewportPreset ?? '',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeDaemonBrowserTabInfo(res?.tab));
        },
      );
    });
  }

  public browserNavigate(
    req: {
      readonly tabId: string;
      readonly url: string;
      readonly viewportWidth?: number;
      readonly viewportHeight?: number;
    },
    nodeId?: string,
  ): Promise<DaemonBrowserTabInfo> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    return new Promise((resolve, reject) => {
      conn.plugin.browserNavigate(
        {
          tabId: req.tabId,
          url: req.url,
          viewportWidth: req.viewportWidth ?? 0,
          viewportHeight: req.viewportHeight ?? 0,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeDaemonBrowserTabInfo(res?.tab));
        },
      );
    });
  }

  public browserControl(
    req: {
      readonly tabId?: string;
      readonly action: 'back' | 'forward' | 'reload' | 'set_viewport' | 'close' | 'clear_cookies';
      readonly viewportWidth?: number;
      readonly viewportHeight?: number;
      readonly viewportPreset?: string;
    },
    nodeId?: string,
  ): Promise<{ readonly ok: boolean; readonly tab?: DaemonBrowserTabInfo | null }> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    if (req.action === 'close' && req.tabId) {
      void this.browserUnwatchTab(req.tabId);
    }
    return new Promise((resolve, reject) => {
      conn.plugin.browserControl(
        {
          tabId: req.tabId ?? '',
          action: req.action,
          viewportWidth: req.viewportWidth ?? 0,
          viewportHeight: req.viewportHeight ?? 0,
          viewportPreset: req.viewportPreset ?? '',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            ok: Boolean(res?.ok),
            tab: res?.tab ? normalizeDaemonBrowserTabInfo(res.tab) : null,
          });
        },
      );
    });
  }

  public browserDispatchInput(
    req: DaemonBrowserInputPayload,
    nodeId?: string,
  ): Promise<boolean> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    return new Promise((resolve, reject) => {
      conn.plugin.browserDispatchInput(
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
        conn.buildMetadata(),
        conn.buildCallOptions(PREVIEW_LINK_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(Boolean(res?.ok));
        },
      );
    });
  }

  public browserWatchTab(
    req: { readonly tabId: string; readonly maxFps?: number; readonly quality?: number },
    onFrame: (frame: DaemonBrowserFrameEvent) => void,
    nodeId?: string,
  ): Promise<void> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    const tabId = req.tabId.trim();
    void this.browserUnwatchTab(tabId);
    const stream = conn.plugin.browserWatchTab(
      {
        tabId,
        maxFps: req.maxFps ?? 4,
        quality: req.quality ?? 75,
      },
      conn.buildMetadata(),
    );
    this.browserWatchStreams.set(tabId, stream);
    stream.on('data', (chunk) => {
      onFrame({
        tab: normalizeDaemonBrowserTabInfo(chunk.tab),
        frameDataUrl: chunk.frameDataUrl ?? '',
        frameWidth: Number(chunk.frameWidth ?? 0) || 0,
        frameHeight: Number(chunk.frameHeight ?? 0) || 0,
        timestampUnixMs: Number(chunk.timestampUnixMs ?? 0) || Date.now(),
      });
    });
    stream.on('error', () => {
      if (this.browserWatchStreams.get(tabId) === stream) {
        this.browserWatchStreams.delete(tabId);
      }
    });
    stream.on('end', () => {
      if (this.browserWatchStreams.get(tabId) === stream) {
        this.browserWatchStreams.delete(tabId);
      }
    });
    return Promise.resolve();
  }

  public browserUnwatchTab(tabId: string): Promise<void> {
    const key = tabId.trim();
    const existing = this.browserWatchStreams.get(key);
    if (existing) {
      this.browserWatchStreams.delete(key);
      existing.cancel();
    }
    return Promise.resolve();
  }

  public browserListTabs(nodeId?: string): Promise<DaemonBrowserTabInfo[]> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.resolve([]);
    }
    return new Promise((resolve, reject) => {
      conn.plugin.browserListTabs(
        {},
        conn.buildMetadata(),
        conn.buildCallOptions(PREVIEW_LINK_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            if (err.code === grpc.status.UNIMPLEMENTED) {
              resolve([]);
              return;
            }
            reject(formatGrpcError(err));
            return;
          }
          resolve((res?.tabs ?? []).map((t) => normalizeDaemonBrowserTabInfo(t)));
        },
      );
    });
  }

  public browserImportCookies(
    cookies: readonly DaemonBrowserCookieEntry[],
    source = 'electron-legacy-preview',
    nodeId?: string,
  ): Promise<DaemonBrowserImportCookiesResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    return new Promise((resolve, reject) => {
      conn.plugin.browserImportCookies(
        {
          source,
          cookies: cookies.map((c) => ({
            name: c.name,
            value: c.value,
            domain: c.domain,
            path: c.path,
            secure: Boolean(c.secure),
            httpOnly: Boolean(c.httpOnly),
            sameSite: c.sameSite ?? '',
            expirationUnixSec: c.expirationUnixSec ?? 0,
          })),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            importedCount: Number(res?.importedCount ?? 0) || 0,
            skippedCount: Number(res?.skippedCount ?? 0) || 0,
          });
        },
      );
    });
  }
}

function normalizeDaemonBrowserRuntimeInfo(
  raw?: Partial<{
    available: boolean;
    source: string;
    browserName: string;
    executablePath: string;
    managedRevision: string;
    persistenceMode: string;
    allowInternalCookies: boolean;
    errorMessage: string;
  }> | null,
): DaemonBrowserRuntimeInfo {
  return {
    available: Boolean(raw?.available),
    source: raw?.source || 'missing',
    browserName: raw?.browserName ?? '',
    executablePath: raw?.executablePath ?? '',
    managedRevision: raw?.managedRevision ?? '',
    persistenceMode: raw?.persistenceMode || 'isolated',
    allowInternalCookies: Boolean(raw?.allowInternalCookies),
    errorMessage: raw?.errorMessage ?? '',
  };
}

function normalizeDaemonBrowserTabInfo(
  raw?: Partial<{
    tabId: string;
    url: string;
    title: string;
    isLoading: boolean;
    canGoBack: boolean;
    canGoForward: boolean;
    viewportPreset: string;
    viewportWidth: number;
    viewportHeight: number;
    lastError: string;
    recentConsoleErrors: Array<{
      level?: string;
      message?: string;
      sourceId?: string;
      line?: number;
    }>;
  }> | null,
): DaemonBrowserTabInfo {
  return {
    tabId: raw?.tabId ?? '',
    url: raw?.url ?? '',
    title: raw?.title ?? '',
    isLoading: Boolean(raw?.isLoading),
    canGoBack: Boolean(raw?.canGoBack),
    canGoForward: Boolean(raw?.canGoForward),
    viewportPreset: raw?.viewportPreset || 'fill',
    viewportWidth: Number(raw?.viewportWidth ?? 1024) || 1024,
    viewportHeight: Number(raw?.viewportHeight ?? 720) || 720,
    lastError: raw?.lastError ?? '',
    recentConsoleErrors: Array.isArray(raw?.recentConsoleErrors)
      ? raw.recentConsoleErrors.map((e) => ({
          level: e.level === 'warning' ? 'warning' : 'error',
          message: e.message ?? '',
          sourceId: e.sourceId ?? '',
          line: Number(e.line ?? 0) || 0,
        }))
      : [],
  };
}

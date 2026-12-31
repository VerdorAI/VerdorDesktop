/**
 * `[Main]` `PluginService` 插件清单、授权信任、市场源、声明式视图、分片资产与独立窗口控制 gRPC 包装服务（`design/0014`、`design/0037`、`design/0078`、`design/0088`、`design/0091`）。
 */

import * as grpc from '@grpc/grpc-js';
import type { ExternalPluginSourceKind } from '../../../shared/gen/verdor/core/v1/ExternalPluginSourceKind';
import {
  LINK_CARD_LIMITS,
  normalizeExternalPluginCandidate,
  normalizeExternalPluginInspection,
  normalizeEvaluatePluginActivationsResponse,
  normalizeMarketInspection,
  normalizeMarketListingDetail,
  normalizeMarketListingSummary,
  normalizeMarketSourceInfo,
  normalizeMarketUpdateEntry,
  normalizeListPluginBoardStatusInput,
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
  type MarketSourceInfoDto,
  type PluginBoardStatusItemDto,
  type PluginInfoDto,
  type PreviewLinkInput,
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
  type RescanMarketplaceCapabilitiesInput,
  type RescanMarketplaceCapabilitiesResult,
  type ResolvePluginApprovalInput,
  type ResolvePluginApprovalResult,
  type ResolvePluginMentionInput,
  type ResolvePluginMentionResult,
  type ScanLocalExternalPluginsInput,
  type ScanLocalExternalPluginsResult,
  type SearchMarketInput,
  type SearchMarketResult,
  type SetExternalCapabilityDecisionInput,
  type SetExternalCapabilityDecisionResult,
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

function sanitizeRepoIds(repoIds?: readonly string[]): string[] {
  if (!Array.isArray(repoIds) || repoIds.length === 0) return [];
  return repoIds
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean);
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
   * 批量评估需守护进程参与的插件激活态规则与可选动态检查（`design/0102`）。
   *
   * @remarks
   * 未连接时返回 `{ results: [] }`；当旧版守护进程返回 gRPC `UNIMPLEMENTED`（状态码 12）时，
   * 优雅降级返回 `{ results: [], unimplemented: true }`。
   */
  public evaluatePluginActivations(
    req: EvaluatePluginActivationsInput,
    nodeId?: string,
  ): Promise<EvaluatePluginActivationsResult> {
    const effectiveNodeId = req.nodeId?.trim() || nodeId;
    const conn = this.pool.get(effectiveNodeId);
    if (!conn) {
      return Promise.resolve({ results: [] });
    }
    const locale = req.locale?.trim() || this.pool.getClientLocale();
    const pluginIds = Array.isArray(req.pluginIds)
      ? req.pluginIds
          .map((id) => (typeof id === 'string' ? id.trim() : ''))
          .filter(Boolean)
      : [];
    const repoIds = sanitizeRepoIds(req.context?.repoIds);
    return new Promise((resolve, reject) => {
      conn.plugin.evaluatePluginActivations(
        {
          context: {
            surface: req.context?.surface || 'right_side',
            contextKind: req.context?.contextKind || 'session',
            sessionId: req.context?.sessionId?.trim() ?? '',
            workspaceRoot: req.context?.workspaceRoot?.trim() ?? '',
            repoIds,
            isArchivedSession: Boolean(req.context?.isArchivedSession),
          },
          pluginIds,
          locale,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            if (err.code === grpc.status.UNIMPLEMENTED) {
              resolve({ results: [], unimplemented: true });
              return;
            }
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeEvaluatePluginActivationsResponse(res));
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
    const protoOverrideOp = toProtoPluginEnabledOverrideOp(req.enabledOverrideOp);
    return new Promise((resolve, reject) => {
      conn.plugin.setPluginTrust(
        {
          pluginId: req.pluginId,
          workspaceRoot: req.workspaceRoot?.trim() ?? '',
          manifestHash: req.manifestHash ?? '',
          trusted: req.trusted,
          enabled: req.enabled,
          grantedPermissions: req.grantedPermissions ? [...req.grantedPermissions] : [],
          ...(protoOverrideOp ? { enabledOverrideOp: protoOverrideOp } : {}),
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
   * 安全只读预览已安装完整插件包内的文档文件（README.md / SKILL.md / commands/*.md / agents/*.md 等）。
   */
  public readPluginBundleFile(
    req: ReadPluginBundleFileInput,
    nodeId?: string,
  ): Promise<ReadPluginBundleFileResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    return new Promise((resolve, reject) => {
      conn.plugin.readPluginBundleFile(
        {
          pluginId: req.pluginId,
          workspaceRoot: req.workspaceRoot?.trim() ?? '',
          relPath: req.relPath?.trim() ?? '',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            relPath: res?.relPath ?? req.relPath ?? '',
            content: res?.content ?? '',
            truncated: Boolean(res?.truncated),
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
    const repoIds = sanitizeRepoIds(req.repoIds);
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
          ...(repoIds.length > 0 ? { repoIds } : {}),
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
   * 按需拉取插件大载荷切片数据并支持 `knownEtag` 304 零重传缓存协商（`design/0078`）。
   *
   * @remarks
   * 自动补齐当前客户端 `locale`；当远端旧版守护进程返回 gRPC `UNIMPLEMENTED` 时，
   * 优雅降级为 `{ notModified: false, etag: '', payloadJson: '', staleAfterMs: 0, errorReason: 'UNSUPPORTED', unimplemented: true }`。
   *
   * @param req - 切片数据查询请求参数
   * @param nodeId - 目标节点标识，省略时使用 `req.nodeId` 或连接池当前活跃节点
   * @returns 归一化后的 {@link QueryPluginDataResult}
   */
  public queryPluginData(
    req: QueryPluginDataInput,
    nodeId?: string,
  ): Promise<QueryPluginDataResult> {
    const effectiveNodeId = req.nodeId?.trim() || nodeId;
    const conn = this.pool.get(effectiveNodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    const locale = req.locale?.trim() || this.pool.getClientLocale();
    const repoIds = sanitizeRepoIds(req.repoIds);
    return new Promise((resolve, reject) => {
      conn.plugin.queryPluginData(
        {
          pluginId: req.pluginId.trim(),
          workspaceRoot: req.workspaceRoot?.trim() ?? '',
          sessionId: req.sessionId?.trim() ?? '',
          dataKey: req.dataKey.trim(),
          paramsJson: req.paramsJson ?? '{}',
          knownEtag: req.knownEtag ?? '',
          locale,
          ...(repoIds.length > 0 ? { repoIds } : {}),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            if (err.code === grpc.status.UNIMPLEMENTED) {
              resolve({
                notModified: false,
                etag: '',
                payloadJson: '',
                staleAfterMs: 0,
                errorReason: 'UNSUPPORTED',
                unimplemented: true,
              });
              return;
            }
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeQueryPluginDataResponse(res));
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
    const repoIds = sanitizeRepoIds(req.repoIds);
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
          ...(repoIds.length > 0 ? { repoIds } : {}),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          const errorReason = res?.errorReason?.trim() ?? '';
          const errorMetadata =
            res?.errorMetadata && Object.keys(res.errorMetadata).length > 0
              ? { ...res.errorMetadata }
              : undefined;
          const navigateTarget = normalizePluginUiNavigateTarget(res?.navigateTarget);
          resolve({
            ok: Boolean(res?.ok),
            resultJson: res?.resultJson ?? '',
            errorMessage: res?.errorMessage ?? '',
            ...(errorReason ? { errorReason } : {}),
            ...(errorMetadata ? { errorMetadata } : {}),
            patches: (res?.patches ?? []).map((p) => normalizePluginViewPatch(p)),
            updatedDocument: normalizePluginViewDocument(res?.updatedDocument),
            composeQuote: res?.composeQuote ?? '',
            openSheet: Boolean(res?.openSheet),
            closeSheet: Boolean(res?.closeSheet),
            focusItemId: res?.focusItemId ?? '',
            ...(navigateTarget ? { navigateTarget } : {}),
          });
        },
      );
    });
  }

  /**
   * 聚合读取工作区或指定会话插件向状态看板上报的状态摘要条目（未连接或调用失败时静默降级为空数组）。
   *
   * @param reqOrWorkspaceRoot - 可选工作区根路径字符串或含 `sessionId`/`nodeId` 的对象参数
   * @param nodeId - 目标节点标识，省略时使用 `req.nodeId` 或连接池当前活跃节点
   * @returns 归一化后的插件状态栏条目数组；错误或未连接时安全返回 `[]`
   */
  public listPluginBoardStatus(
    reqOrWorkspaceRoot: ListPluginBoardStatusInput = '',
    nodeId?: string,
  ): Promise<PluginBoardStatusItemDto[]> {
    const parsed = normalizeListPluginBoardStatusInput(reqOrWorkspaceRoot);
    const conn = this.pool.get(parsed.nodeId || nodeId);
    if (!conn) {
      return Promise.resolve([]);
    }
    return new Promise((resolve) => {
      conn.plugin.listPluginBoardStatus(
        {
          workspaceRoot: parsed.workspaceRoot,
          sessionId: parsed.sessionId,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PREVIEW_LINK_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            resolve([]);
            return;
          }
          resolve((res?.items ?? []).map(normalizePluginBoardStatusItem));
        },
      );
    });
  }

  /**
   * 将插件实体登记或置顶至当前会话实况看板「状态」分组（`design/0078`）。
   *
   * @param req - 看板状态登记请求参数
   * @param nodeId - 目标节点标识，省略时使用 `req.nodeId` 或当前活跃节点
   * @returns 归一化后的 {@link TrackPluginBoardStatusResult}
   */
  public trackPluginBoardStatus(
    req: TrackPluginBoardStatusInput,
    nodeId?: string,
  ): Promise<TrackPluginBoardStatusResult> {
    const conn = this.pool.get(req.nodeId?.trim() || nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    const locale = req.locale?.trim() || this.pool.getClientLocale();
    return new Promise((resolve, reject) => {
      conn.plugin.trackPluginBoardStatus(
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
          locale,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            if (err.code === grpc.status.UNIMPLEMENTED) {
              resolve({
                ok: false,
                item: null,
                items: [],
                errorReason: 'UNSUPPORTED',
                unimplemented: true,
              });
              return;
            }
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeTrackPluginBoardStatusResponse(res));
        },
      );
    });
  }

  /**
   * 从当前会话实况看板「状态」分组取消登记指定条目（`design/0078`）。
   *
   * @param req - 看板状态取消登记请求参数
   * @param nodeId - 目标节点标识，省略时使用 `req.nodeId` 或当前活跃节点
   * @returns 归一化后的 {@link UntrackPluginBoardStatusResult}
   */
  public untrackPluginBoardStatus(
    req: UntrackPluginBoardStatusInput,
    nodeId?: string,
  ): Promise<UntrackPluginBoardStatusResult> {
    const conn = this.pool.get(req.nodeId?.trim() || nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    const locale = req.locale?.trim() || this.pool.getClientLocale();
    return new Promise((resolve, reject) => {
      conn.plugin.untrackPluginBoardStatus(
        {
          pluginId: req.pluginId.trim(),
          workspaceRoot: req.workspaceRoot?.trim() ?? '',
          sessionId: req.sessionId?.trim() ?? '',
          itemId: (req.itemId ?? '').trim(),
          locale,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            if (err.code === grpc.status.UNIMPLEMENTED) {
              resolve({
                ok: false,
                items: [],
                errorReason: 'UNSUPPORTED',
                unimplemented: true,
              });
              return;
            }
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeUntrackPluginBoardStatusResponse(res));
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

  public listMarketSources(
    req?: ListMarketSourcesInput,
    nodeId?: string,
  ): Promise<ListMarketSourcesResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.resolve({ sources: [] });
    }
    return new Promise((resolve, reject) => {
      conn.plugin.listMarketSources(
        { refresh: Boolean(req?.refresh) },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            if (err.code === grpc.status.UNIMPLEMENTED) {
              resolve({ sources: [], unimplemented: true });
              return;
            }
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            sources: (res?.sources ?? []).map(normalizeMarketSourceInfo),
          });
        },
      );
    });
  }

  public upsertMarketSource(
    req: UpsertMarketSourceInput,
    nodeId?: string,
  ): Promise<MarketSourceInfoDto> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    return new Promise((resolve, reject) => {
      conn.plugin.upsertMarketSource(
        {
          id: req.id,
          name: req.name,
          kind: req.kind,
          url: req.url,
          enabled: req.enabled,
          pinnedPubkeys: req.pinnedPubkeys ? [...req.pinnedPubkeys] : [],
          authToken: req.authToken ?? '',
          clearAuth: Boolean(req.clearAuth),
          scope: req.scope ?? '',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeMarketSourceInfo(res?.source));
        },
      );
    });
  }

  public removeMarketSource(
    req: RemoveMarketSourceInput,
    nodeId?: string,
  ): Promise<RemoveMarketSourceResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    return new Promise((resolve, reject) => {
      conn.plugin.removeMarketSource(
        { id: req.id },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            removed: Boolean(res?.removed),
            id: res?.id ?? req.id,
          });
        },
      );
    });
  }

  public searchMarket(
    req?: SearchMarketInput,
    nodeId?: string,
  ): Promise<SearchMarketResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.resolve({ items: [], nextCursor: '', totalEstimate: 0, warnings: [] });
    }
    return new Promise((resolve, reject) => {
      conn.plugin.searchMarket(
        {
          sourceId: req?.sourceId ?? '',
          section: req?.section ?? '',
          kind: req?.kind ?? '',
          trustTier: req?.trustTier ?? '',
          verificationBadge: req?.verificationBadge ?? '',
          category: req?.category ?? '',
          query: req?.query ?? '',
          sort: req?.sort ?? 'featured',
          cursor: req?.cursor ?? '',
          limit: req?.limit ?? 24,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            if (err.code === grpc.status.UNIMPLEMENTED) {
              resolve({
                items: [],
                nextCursor: '',
                totalEstimate: 0,
                warnings: [],
                unimplemented: true,
              });
              return;
            }
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            items: (res?.items ?? []).map(normalizeMarketListingSummary),
            nextCursor: res?.nextCursor ?? '',
            totalEstimate: Number(res?.totalEstimate ?? 0) || 0,
            warnings: (res?.warnings ?? []).filter(Boolean),
          });
        },
      );
    });
  }

  public getMarketItem(
    req: GetMarketItemInput,
    nodeId?: string,
  ): Promise<MarketListingDetailDto> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    return new Promise((resolve, reject) => {
      conn.plugin.getMarketItem(
        { sourceId: req.sourceId, listingId: req.listingId },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeMarketListingDetail(res?.item));
        },
      );
    });
  }

  public inspectMarketItem(
    req: InspectMarketItemInput,
    nodeId?: string,
  ): Promise<MarketInspectionDto> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    return new Promise((resolve, reject) => {
      conn.plugin.inspectMarketItem(
        {
          sourceId: req.sourceId,
          listingId: req.listingId,
          version: req.version ?? '',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeMarketInspection(res?.inspection));
        },
      );
    });
  }

  public installMarketItem(
    req: InstallMarketItemInput,
    nodeId?: string,
  ): Promise<InstallMarketItemResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    return new Promise((resolve, reject) => {
      conn.plugin.installMarketItem(
        {
          sourceId: req.sourceId,
          listingId: req.listingId,
          version: req.version ?? '',
          pluginId: req.pluginId ?? '',
          expectedSha256: req.expectedSha256,
          approvedPermissions: req.approvedPermissions ? [...req.approvedPermissions] : [],
          approveExecution: Boolean(req.approveExecution),
          envValues: req.envValues ? { ...req.envValues } : {},
          overwriteExisting: Boolean(req.overwriteExisting),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(60_000),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            plugin: normalizePluginInfo(res?.plugin),
            inspection: normalizeMarketInspection(res?.inspection),
          });
        },
      );
    });
  }

  public checkMarketUpdates(
    req?: CheckMarketUpdatesInput,
    nodeId?: string,
  ): Promise<CheckMarketUpdatesResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.resolve({ updates: [], warnings: [] });
    }
    return new Promise((resolve, reject) => {
      conn.plugin.checkMarketUpdates(
        { pluginIds: req?.pluginIds ? [...req.pluginIds] : [] },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            if (err.code === grpc.status.UNIMPLEMENTED) {
              resolve({ updates: [], warnings: [], unimplemented: true });
              return;
            }
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            updates: (res?.updates ?? []).map(normalizeMarketUpdateEntry),
            warnings: (res?.warnings ?? []).filter(Boolean),
          });
        },
      );
    });
  }

  public listPendingPluginApprovals(
    req?: ListPendingPluginApprovalsInput,
    nodeId?: string,
  ): Promise<ListPendingPluginApprovalsResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.resolve({ approvals: [] });
    }
    return new Promise((resolve, reject) => {
      conn.plugin.listPendingPluginApprovals(
        {
          projectId: req?.projectId?.trim() ?? '',
          pluginId: req?.pluginId?.trim() ?? '',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            if (err.code === grpc.status.UNIMPLEMENTED) {
              resolve({ approvals: [], unimplemented: true });
              return;
            }
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            approvals: (res?.approvals ?? []).map(normalizePluginActionApproval),
          });
        },
      );
    });
  }

  public resolvePluginApproval(
    req: ResolvePluginApprovalInput,
    nodeId?: string,
  ): Promise<ResolvePluginApprovalResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    return new Promise((resolve, reject) => {
      conn.plugin.resolvePluginApproval(
        {
          approvalId: req.approvalId.trim(),
          approve: Boolean(req.approve),
          reason: req.reason?.trim() ?? '',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            approval: normalizePluginActionApproval(res?.approval),
          });
        },
      );
    });
  }

  public listPluginSlashCommands(
    req?: ListPluginSlashCommandsInput,
    nodeId?: string,
  ): Promise<ListPluginSlashCommandsResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.resolve({ commands: [] });
    }
    return new Promise((resolve, reject) => {
      conn.plugin.listPluginSlashCommands(
        {
          workspaceRoot: req?.workspaceRoot?.trim() ?? '',
          projectId: req?.projectId?.trim() ?? '',
          sessionId: req?.sessionId?.trim() ?? '',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PREVIEW_LINK_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            if (err.code === grpc.status.UNIMPLEMENTED) {
              resolve({ commands: [], unimplemented: true });
              return;
            }
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            commands: (res?.commands ?? []).map(normalizePluginSlashCommandDescriptor),
          });
        },
      );
    });
  }

  public invokePluginSlashCommand(
    req: InvokePluginSlashCommandInput,
    nodeId?: string,
  ): Promise<InvokePluginSlashCommandResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    return new Promise((resolve, reject) => {
      conn.plugin.invokePluginSlashCommand(
        {
          pluginId: req.pluginId.trim(),
          workspaceRoot: req.workspaceRoot?.trim() ?? '',
          projectId: req.projectId?.trim() ?? '',
          sessionId: req.sessionId?.trim() ?? '',
          command: req.command.trim(),
          arguments: req.arguments ?? '',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          const errorReason = res?.errorReason?.trim() ?? '';
          const errorMetadata =
            res?.errorMetadata && Object.keys(res.errorMetadata).length > 0
              ? { ...res.errorMetadata }
              : undefined;
          resolve({
            ok: Boolean(res?.ok),
            outputMarkdown: res?.outputMarkdown ?? '',
            composeQuote: res?.composeQuote ?? '',
            errorMessage: res?.errorMessage ?? '',
            ...(errorReason ? { errorReason } : {}),
            ...(errorMetadata ? { errorMetadata } : {}),
          });
        },
      );
    });
  }

  public completePluginMention(
    req: CompletePluginMentionInput,
    nodeId?: string,
  ): Promise<CompletePluginMentionResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.resolve({ candidates: [] });
    }
    return new Promise((resolve, reject) => {
      conn.plugin.completePluginMention(
        {
          workspaceRoot: req.workspaceRoot?.trim() ?? '',
          projectId: req.projectId?.trim() ?? '',
          sessionId: req.sessionId?.trim() ?? '',
          query: req.query ?? '',
          limit: req.limit ?? 15,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PREVIEW_LINK_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            if (err.code === grpc.status.UNIMPLEMENTED) {
              resolve({ candidates: [], unimplemented: true });
              return;
            }
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            candidates: (res?.candidates ?? []).map(normalizePluginMentionCandidate),
          });
        },
      );
    });
  }

  public resolvePluginMention(
    req: ResolvePluginMentionInput,
    nodeId?: string,
  ): Promise<ResolvePluginMentionResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    return new Promise((resolve, reject) => {
      conn.plugin.resolvePluginMention(
        {
          pluginId: req.pluginId.trim(),
          workspaceRoot: req.workspaceRoot?.trim() ?? '',
          projectId: req.projectId?.trim() ?? '',
          sessionId: req.sessionId?.trim() ?? '',
          mentionId: req.mentionId.trim(),
          insertToken: req.insertToken ?? '',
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
            title: res?.title ?? '',
            previewMarkdown: res?.previewMarkdown ?? '',
            resolvedContext: res?.resolvedContext ?? '',
            errorMessage: res?.errorMessage ?? '',
          });
        },
      );
    });
  }

  public suggestPluginCommitMessage(
    req: SuggestPluginCommitMessageInput,
    nodeId?: string,
  ): Promise<SuggestPluginCommitMessageResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    return new Promise((resolve, reject) => {
      conn.plugin.suggestPluginCommitMessage(
        {
          pluginId: req.pluginId?.trim() ?? '',
          workspaceRoot: req.workspaceRoot?.trim() ?? '',
          projectId: req.projectId?.trim() ?? '',
          mountId: req.mountId?.trim() ?? '',
          locale: req.locale?.trim() ?? '',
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
            pluginId: res?.pluginId ?? '',
            subject: res?.subject ?? '',
            body: res?.body ?? '',
            errorMessage: res?.errorMessage ?? '',
          });
        },
      );
    });
  }

  /**
   * 查询指定插件声明的 `secret:<key>` 隔离凭据配置状态（绝不返回明文）。
   */
  public getPluginSecretStatus(
    req: GetPluginSecretStatusInput,
    nodeId?: string,
  ): Promise<GetPluginSecretStatusResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.resolve({ keys: [] });
    }
    return new Promise((resolve, reject) => {
      conn.plugin.getPluginSecretStatus(
        {
          pluginId: req.pluginId.trim(),
          workspaceRoot: req.workspaceRoot?.trim() ?? '',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            if (err.code === grpc.status.UNIMPLEMENTED) {
              resolve({ keys: [], unimplemented: true });
              return;
            }
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            keys: (res?.keys ?? []).map(normalizePluginSecretKeyStatus),
          });
        },
      );
    });
  }

  /**
   * 原子写入或清除指定插件声明的 `secret:<key>` 隔离凭据（Write-Only，绝不回传明文）。
   */
  public setPluginSecrets(
    req: SetPluginSecretsInput,
    nodeId?: string,
  ): Promise<SetPluginSecretsResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    return new Promise((resolve, reject) => {
      conn.plugin.setPluginSecrets(
        {
          pluginId: req.pluginId.trim(),
          workspaceRoot: req.workspaceRoot?.trim() ?? '',
          setValues: req.setValues ? { ...req.setValues } : {},
          deleteKeys: req.deleteKeys ? [...req.deleteKeys] : [],
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve({
            keys: (res?.keys ?? []).map(normalizePluginSecretKeyStatus),
          });
        },
      );
    });
  }

  /**
   * 触发目标设备立即重扫市场源与标准文件夹，返回最新生效能力计数（`design/0087`）。
   */
  public rescanMarketplaceCapabilities(
    req?: RescanMarketplaceCapabilitiesInput,
    nodeId?: string,
  ): Promise<RescanMarketplaceCapabilitiesResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    return new Promise((resolve, reject) => {
      conn.plugin.rescanMarketplaceCapabilities(
        {
          workspaceRoot: req?.workspaceRoot?.trim() ?? '',
          refreshRemoteMarkets: Boolean(req?.refreshRemoteMarkets),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            if (err.code === grpc.status.UNIMPLEMENTED) {
              resolve({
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
              });
              return;
            }
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeRescanMarketplaceCapabilitiesResult(res));
        },
      );
    });
  }

  /**
   * 持久化用户在幽篁侧对只读外部发现能力的确认启用或停用决策（`design/0087`）。
   */
  public setExternalCapabilityDecision(
    req: SetExternalCapabilityDecisionInput,
    nodeId?: string,
  ): Promise<SetExternalCapabilityDecisionResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    return new Promise((resolve, reject) => {
      conn.plugin.setExternalCapabilityDecision(
        {
          originKey: req.originKey.trim(),
          workspaceRoot: req.workspaceRoot?.trim() ?? '',
          capabilityKind: req.capabilityKind,
          originEcosystem: req.originEcosystem.trim(),
          expectedSourceSha256: req.expectedSourceSha256?.trim() ?? '',
          ...(req.approved !== undefined ? { approved: req.approved } : {}),
          ...(req.enabled !== undefined ? { enabled: req.enabled } : {}),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeSetExternalCapabilityDecisionResult(res));
        },
      );
    });
  }

  /**
   * 流式分片读取受信任插件沙盒内的大体积静态资产（单片 `<= 1 MiB`，上限 `64 MiB`，`design/0091`）。
   *
   * @param req - 分片读取请求（`offset` 默认 `0`，`maxBytes` 默认 `1048576`）
   * @param nodeId - 目标节点标识，省略时使用 `req.nodeId` 或连接池当前活跃节点
   */
  public readPluginAssetChunk(
    req: ReadPluginAssetChunkInput,
    nodeId?: string,
  ): Promise<ReadPluginAssetChunkResult> {
    const conn = this.pool.get(req.nodeId?.trim() || nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to VerdorDaemon'));
    }
    const offset =
      typeof req.offset === 'number' && Number.isFinite(req.offset) && req.offset > 0
        ? Math.floor(req.offset)
        : 0;
    const maxBytes =
      typeof req.maxBytes === 'number' && Number.isFinite(req.maxBytes) && req.maxBytes > 0
        ? Math.min(1_048_576, Math.floor(req.maxBytes))
        : 1_048_576;
    return new Promise((resolve, reject) => {
      conn.plugin.readPluginAssetChunk(
        {
          pluginId: req.pluginId.trim(),
          workspaceRoot: req.workspaceRoot?.trim() ?? '',
          assetPath: req.assetPath,
          offset: String(offset),
          maxBytes,
          ifNoneMatch: req.ifNoneMatch ?? '',
        },
        conn.buildMetadata(),
        conn.buildCallOptions(PLUGIN_RPC_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          const rawChunk = res?.chunk;
          const bytes =
            rawChunk instanceof Uint8Array
              ? rawChunk
              : Buffer.isBuffer(rawChunk)
                ? new Uint8Array(rawChunk)
                : new Uint8Array(0);
          const totalBytes = Number(res?.totalBytes ?? 0);
          resolve({
            notModified: Boolean(res?.notModified),
            contentType: res?.contentType || 'application/octet-stream',
            etag: res?.etag ?? '',
            fileSha256: (res?.fileSha256 ?? '').trim().toLowerCase(),
            totalBytes: Number.isFinite(totalBytes) && totalBytes >= 0 ? Math.floor(totalBytes) : 0,
            chunk: bytes,
            eof: Boolean(res?.eof),
          });
        },
      );
    });
  }

  /**
   * 向归属守护进程上报本机当前已打开的插件独立窗口脱敏快照（供 `host.window@v1 ListPluginWindows` 查询，`design/0091`）。
   *
   * @remarks
   * 当连接旧版守护进程返回 gRPC `UNIMPLEMENTED` 时静默降级为 `{ ok: false, unimplemented: true }`，不阻塞桌面窗口流转。
   */
  public reportPluginWindowState(
    req: ReportPluginWindowStateInput,
    nodeId?: string,
  ): Promise<ReportPluginWindowStateResult> {
    const conn = this.pool.get(req.nodeId?.trim() || nodeId);
    if (!conn) {
      return Promise.resolve({ ok: false });
    }
    const clientId = req.clientId?.trim() || this.pool.getClientId();
    return new Promise((resolve, reject) => {
      conn.plugin.reportPluginWindowState(
        {
          clientId,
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
        conn.buildMetadata(),
        conn.buildCallOptions(PREVIEW_LINK_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            if (err.code === grpc.status.UNIMPLEMENTED) {
              resolve({ ok: false, unimplemented: true });
              return;
            }
            reject(formatGrpcError(err));
            return;
          }
          resolve({ ok: Boolean(res?.ok) });
        },
      );
    });
  }
}

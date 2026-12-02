import * as grpc from '@grpc/grpc-js';
import {
  LINK_CARD_LIMITS,
  normalizePluginInfo,
  normalizePluginTone,
  normalizePluginViewDocument,
  normalizePluginViewPatch,
  normalizePreviewLinkResponse,
  type GetPluginViewInput,
  type GetPluginViewResult,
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
  type SetPluginTrustInput,
} from '../../../shared/types';
import { formatGrpcError, type GrpcClientPool } from '../client-pool';

const PREVIEW_LINK_TIMEOUT_MS = 6_000;
const PLUGIN_RPC_TIMEOUT_MS = 30_000;

function buildUnimplementedResult(): PreviewLinkResult {
  return {
    ok: false,
    source: 'unspecified',
    card: null,
    unimplemented: true,
    failureReason: 'UNIMPLEMENTED',
  };
}

/**
 * Main-process wrapper for `zephyr.core.v1.PluginService`.
 * Caches gRPC `UNIMPLEMENTED` (code 12) per connected endpoint so legacy Daemons
 * without plugin support degrade gracefully without repeated failing RPCs.
 */
export class PluginRpcService {
  private readonly unimplementedEndpoints = new Set<string>();

  constructor(private readonly pool: GrpcClientPool) {}

  public isEndpointUnimplemented(endpointKey: string): boolean {
    return this.unimplementedEndpoints.has(endpointKey);
  }

  public clearUnimplementedCache(endpointKey?: string): void {
    if (endpointKey) {
      this.unimplementedEndpoints.delete(endpointKey);
      return;
    }
    this.unimplementedEndpoints.clear();
  }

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
        failureReason: 'Not connected to ZephyrDaemon',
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

  public setPluginTrust(req: SetPluginTrustInput, nodeId?: string): Promise<PluginInfoDto> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to ZephyrDaemon'));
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

  public readPluginAsset(req: ReadPluginAssetInput, nodeId?: string): Promise<ReadPluginAssetResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to ZephyrDaemon'));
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

  public getPluginView(req: GetPluginViewInput, nodeId?: string): Promise<GetPluginViewResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to ZephyrDaemon'));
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

  public invokePluginAction(
    req: InvokePluginActionInput,
    nodeId?: string,
  ): Promise<InvokePluginActionResult> {
    const conn = this.pool.get(nodeId);
    if (!conn) {
      return Promise.reject(new Error('Not connected to ZephyrDaemon'));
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
}

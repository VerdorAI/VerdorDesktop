import * as grpc from '@grpc/grpc-js';
import {
  LINK_CARD_LIMITS,
  normalizePreviewLinkResponse,
  type PreviewLinkInput,
  type PreviewLinkResult,
} from '../../../shared/types';
import { formatGrpcError, type GrpcClientPool } from '../client-pool';

const PREVIEW_LINK_TIMEOUT_MS = 6_000;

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
 * without link-preview support are never spammed with repeated failing RPCs.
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
}

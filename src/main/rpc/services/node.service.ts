import { ZEPHYR_PROTOCOL_VERSION } from '../../../shared/proto-types';
import type { HandshakeResponse__Output, HarnessInfo__Output } from '../../../shared/types';
import {
  formatGrpcError,
  HANDSHAKE_TIMEOUT_MS,
  type GrpcClientPool,
} from '../client-pool';

export class NodeRpcService {
  constructor(private readonly pool: GrpcClientPool) {}

  public handshake(nodeId?: string): Promise<HandshakeResponse__Output> {
    const conn = this.pool.require('NodeService', nodeId);
    return new Promise((resolve, reject) => {
      conn.node.handshake(
        {
          clientKind: 'desktop',
          clientId: this.pool.getClientId(),
          clientVersion: this.pool.getClientVersion(),
          protocolVersion: ZEPHYR_PROTOCOL_VERSION,
        },
        conn.buildMetadata(),
        conn.buildCallOptions(HANDSHAKE_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res) {
            reject(new Error('Empty HandshakeResponse from ZephyrDaemon'));
            return;
          }
          resolve(res);
        },
      );
    });
  }

  public listHarnesses(forceProbe = false, nodeId?: string): Promise<HarnessInfo__Output[]> {
    const conn = this.pool.require('NodeService', nodeId);
    return new Promise((resolve, reject) => {
      conn.node.listHarnesses(
        { forceProbe },
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(res?.harnesses ?? []);
        },
      );
    });
  }
}

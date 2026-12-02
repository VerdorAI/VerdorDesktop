import type {
  GetConfigSummaryResponse__Output,
  GetDiagnosticsResponse__Output,
  GetIdentityResponse__Output,
} from '../../../shared/types';
import { formatGrpcError, type GrpcClientPool } from '../client-pool';

/**
 * Strictly redacted ConfigService RPC wrapper (never touches plaintext secrets or model keys).
 */
export class ConfigRpcService {
  constructor(private readonly pool: GrpcClientPool) {}

  public getConfigSummary(nodeId?: string): Promise<GetConfigSummaryResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    return new Promise((resolve, reject) => {
      conn.config.getConfigSummary(
        {},
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res) {
            reject(new Error('Empty GetConfigSummaryResponse'));
            return;
          }
          resolve(res);
        },
      );
    });
  }

  public getIdentity(nodeId?: string): Promise<GetIdentityResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    return new Promise((resolve, reject) => {
      conn.config.getIdentity(
        {},
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res) {
            reject(new Error('Empty GetIdentityResponse'));
            return;
          }
          resolve(res);
        },
      );
    });
  }

  public getDiagnostics(nodeId?: string): Promise<GetDiagnosticsResponse__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    return new Promise((resolve, reject) => {
      conn.config.getDiagnostics(
        {},
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res) {
            reject(new Error('Empty GetDiagnosticsResponse'));
            return;
          }
          resolve(res);
        },
      );
    });
  }
}

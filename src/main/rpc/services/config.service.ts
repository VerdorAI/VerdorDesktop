import type {
  GetConfigSummaryResponse__Output,
  GetDiagnosticsResponse__Output,
  GetIdentityResponse__Output,
} from '../../../shared/types';
import { formatGrpcError, type GrpcClientPool } from '../client-pool';

/**
 * `[Main]` 严格脱敏的 `verdor.core.v1.ConfigService` 主进程只读 RPC 包装器。
 *
 * @remarks
 * 仅提供脱敏配置摘要、节点身份信息与守护进程诊断数据查询，绝不读取或透传明文密钥及模型 API Key。
 */
export class ConfigRpcService {
  /**
   * 构造配置服务 RPC 包装器。
   *
   * @param pool - 主进程多节点 gRPC 连接池
   */
  constructor(private readonly pool: GrpcClientPool) {}

  /**
   * 获取远端守护进程的脱敏配置摘要（如提供方可用状态、默认模型与安全策略）。
   *
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 脱敏后的配置摘要响应
   * @throws Error 未连接节点同步抛错；gRPC 失败或响应为空时异步拒绝
   */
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

  /**
   * 获取远端守护进程的节点身份信息（如节点标识、主机名与指纹等）。
   *
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 节点身份响应
   * @throws Error 未连接节点同步抛错；gRPC 失败或响应为空时异步拒绝
   */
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

  /**
   * 获取远端守护进程的运行期自检与诊断信息。
   *
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 诊断结果响应
   * @throws Error 未连接节点同步抛错；gRPC 失败或响应为空时异步拒绝
   */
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

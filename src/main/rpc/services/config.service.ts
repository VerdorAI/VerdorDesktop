import type { UpdateHarnessConfigRequest } from '../../../shared/gen/verdor/core/v1/UpdateHarnessConfigRequest';
import {
  normalizeProtoHarnessIsolationMode,
  toProtoHarnessIsolationMode,
  type GetConfigSummaryResponse__Output,
  type GetDiagnosticsResponse__Output,
  type GetIdentityResponse__Output,
  type HarnessConfigSummary__Output,
  type UpdateHarnessConfigInput,
} from '../../../shared/types';
import { formatGrpcError, type GrpcClientPool } from '../client-pool';

/**
 * 归一化单条 Harness 配置摘要，保留后端真实确认的 `isolationMode`（含 `UNSPECIFIED`）并补齐 `options`。
 */
function normalizeHarnessConfigSummary(
  harness: HarnessConfigSummary__Output,
): HarnessConfigSummary__Output {
  return {
    ...harness,
    enabled: Boolean(harness.enabled),
    binaryPath: harness.binaryPath ?? '',
    defaultPermissionMode: harness.defaultPermissionMode ?? '',
    injectVerdorApi: Boolean(harness.injectVerdorApi),
    options: harness.options ?? {},
    isolationMode: normalizeProtoHarnessIsolationMode(harness.isolationMode),
  };
}

/**
 * `[Main]` 严格脱敏的 `verdor.core.v1.ConfigService` 主进程 RPC 包装器。
 *
 * @remarks
 * 提供脱敏配置摘要、非敏感 Harness 隔离模式更新、节点身份信息与守护进程诊断数据查询，
 * 绝不读取或透传明文密钥及模型 API Key。
 */
export class ConfigRpcService {
  /**
   * 构造配置服务 RPC 包装器。
   *
   * @param pool - 主进程多节点 gRPC 连接池
   */
  constructor(private readonly pool: GrpcClientPool) {}

  /**
   * 获取远端守护进程的脱敏配置摘要（如提供方可用状态、默认模型、Harness 隔离模式与安全策略）。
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
          resolve({
            ...res,
            providers: (res.providers ?? []).map((p) => ({
              ...p,
              models: p.models ?? [],
            })),
            harnesses: (res.harnesses ?? []).map(normalizeHarnessConfigSummary),
          });
        },
      );
    });
  }

  /**
   * 更新指定执行引擎（Harness）的非敏感配置项（含 `isolationMode` 隔离模式切换）。
   *
   * @param req - Harness 配置更新请求载荷
   * @param nodeId - 目标节点标识，省略时使用连接池当前活跃节点
   * @returns 持久化更新后的 Harness 配置摘要
   * @throws Error 未连接节点同步抛错；gRPC 失败或响应为空时异步拒绝
   */
  public updateHarnessConfig(
    req: UpdateHarnessConfigInput,
    nodeId?: string,
  ): Promise<HarnessConfigSummary__Output> {
    const conn = this.pool.require('ConfigService', nodeId);
    const payload: UpdateHarnessConfigRequest = {
      kind: req.kind,
      ...(req.enabled !== undefined ? { enabled: req.enabled } : {}),
      ...(req.binaryPath !== undefined ? { binaryPath: req.binaryPath } : {}),
      ...(req.defaultPermissionMode !== undefined
        ? { defaultPermissionMode: req.defaultPermissionMode }
        : {}),
      ...(req.injectVerdorApi !== undefined ? { injectVerdorApi: req.injectVerdorApi } : {}),
      ...(req.options !== undefined ? { options: { ...req.options } } : {}),
      ...(req.isolationMode !== undefined
        ? { isolationMode: toProtoHarnessIsolationMode(req.isolationMode) }
        : {}),
    };
    return new Promise((resolve, reject) => {
      conn.config.updateHarnessConfig(
        payload,
        conn.buildMetadata(),
        conn.buildCallOptions(),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          if (!res?.harness) {
            reject(new Error('Empty UpdateHarnessConfigResponse'));
            return;
          }
          resolve(normalizeHarnessConfigSummary(res.harness));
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

/**
 * `[Main]` `UsageService` 智能体用量统计与订阅配额 gRPC 包装服务（`design/0056`、`design/0085`）。
 */

import {
  normalizeProviderUsageDetail,
  normalizeRefreshProviderQuota,
  normalizeUsageOverview,
  toProtoUsageTimeRange,
  type GetProviderUsageDetailInput,
  type GetUsageOverviewInput,
  type ProviderUsageDetailDto,
  type RefreshProviderQuotaInput,
  type RefreshProviderQuotaResult,
  type UsageOverviewDto,
} from '../../../shared/types';
import { formatGrpcError, type GrpcClientPool } from '../client-pool';

// ==============================
// 私有超时常量
// ==============================

// 常规用量聚合与快照查询超时（毫秒）。
const USAGE_QUERY_TIMEOUT_MS = 15_000;

// 主动刷新上游配额探针允许更长超时（毫秒，覆盖多服务商并发探测）。
const USAGE_REFRESH_TIMEOUT_MS = 30_000;

// ==============================
// 导出用量与订阅配额 RPC 包装器
// ==============================

/**
 * `[Main]` `verdor.core.v1.UsageService` 主进程 RPC 包装器（`design/0056`）。
 *
 * @remarks
 * 封装 `GetUsageOverview`、`RefreshProviderQuota` 与 `GetProviderUsageDetail` 一元 gRPC 调用；
 * 响应统一经 `src/shared/types/usage.ts` 防御性归一化函数处理，错误经 {@link formatGrpcError}
 * 保留 `[gRPC <STATUS>]` 前缀，供渲染层精准识别旧版守护进程 `UNIMPLEMENTED` 降级。
 */
export class UsageRpcService {
  /**
   * 构造用量与配额服务 RPC 包装器。
   *
   * @param pool - 主进程多节点 gRPC 连接池
   */
  constructor(private readonly pool: GrpcClientPool) {}

  /**
   * 获取已登录助手的订阅配额快照与所选时间范围的本地 SQLite 聚合用量总览。
   */
  public getUsageOverview(
    req?: GetUsageOverviewInput,
    nodeId?: string,
  ): Promise<UsageOverviewDto> {
    const conn = this.pool.require('UsageService', nodeId);
    return new Promise((resolve, reject) => {
      conn.usage.getUsageOverview(
        {
          range: toProtoUsageTimeRange(req?.range),
          tzOffsetMinutes: req?.tzOffsetMinutes ?? -new Date().getTimezoneOffset(),
          includeUnsignedProviders: Boolean(req?.includeUnsignedProviders),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(USAGE_QUERY_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeUsageOverview(res));
        },
      );
    });
  }

  /**
   * 按服务端防抖与冷却策略刷新单个或全部已登录助手的实时配额。
   */
  public refreshProviderQuota(
    req?: RefreshProviderQuotaInput,
    nodeId?: string,
  ): Promise<RefreshProviderQuotaResult> {
    const conn = this.pool.require('UsageService', nodeId);
    return new Promise((resolve, reject) => {
      conn.usage.refreshProviderQuota(
        {
          providerId: req?.providerId?.trim() ?? '',
          ...(req?.accountId?.trim() ? { accountId: req.accountId.trim() } : {}),
          force: Boolean(req?.force),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(USAGE_REFRESH_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeRefreshProviderQuota(res));
        },
      );
    });
  }

  /**
   * 获取指定助手的完整配额窗口、模型分布与近期高消耗会话列表。
   */
  public getProviderUsageDetail(
    req: GetProviderUsageDetailInput,
    nodeId?: string,
  ): Promise<ProviderUsageDetailDto> {
    const conn = this.pool.require('UsageService', nodeId);
    return new Promise((resolve, reject) => {
      conn.usage.getProviderUsageDetail(
        {
          providerId: req.providerId.trim(),
          ...(req.accountId?.trim() ? { accountId: req.accountId.trim() } : {}),
          range: toProtoUsageTimeRange(req.range),
          tzOffsetMinutes: req.tzOffsetMinutes ?? -new Date().getTimezoneOffset(),
        },
        conn.buildMetadata(),
        conn.buildCallOptions(USAGE_QUERY_TIMEOUT_MS),
        (err, res) => {
          if (err) {
            reject(formatGrpcError(err));
            return;
          }
          resolve(normalizeProviderUsageDetail(res));
        },
      );
    });
  }
}

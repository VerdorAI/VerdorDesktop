/**
 * `[Shared]` `UsageService`（订阅额度探测与本地 SQLite 用量聚合）跨进程桥接接口契约（`design/0056`）。
 *
 * @remarks
 * 本模块运行于 `[Shared]` 共享层，仅包含纯 TypeScript 接口定义，严禁引入 Electron/Node/DOM 运行时。
 * Electron 预加载脚本通过 `window.verdor.usage` 暴露 {@link DesktopUsageBridge}，
 * 渲染层同构客户端 {@link VerdorClient} 同时暴露顶层 {@link UsageDesktopApi} 方法与 `usage` 命名空间。
 */

import type { IPC_INVOKE } from '../channels';
import type {
  GetProviderUsageDetailInput,
  GetUsageOverviewInput,
  ProviderUsageDetailDto,
  RefreshProviderQuotaInput,
  RefreshProviderQuotaResult,
  UsageOverviewDto,
} from '../../types/usage';

// ==============================
// 用量与订阅配额桥接接口契约
// ==============================

/**
 * 挂载于 `window.verdor.usage` 的白名单用量与配额命名空间接口。
 */
export interface DesktopUsageBridge {
  /**
   * 获取已登录智能体的实时订阅配额快照及指定时间范围的本地用量总览。
   * 对应通道 {@link IPC_INVOKE.usageGetOverview}。
   */
  getOverview(req?: GetUsageOverviewInput): Promise<UsageOverviewDto>;

  /**
   * 按服务端防抖与冷却策略刷新单个或全部已登录智能体的订阅配额。
   * 对应通道 {@link IPC_INVOKE.usageRefreshQuota}。
   */
  refreshQuota(req?: RefreshProviderQuotaInput): Promise<RefreshProviderQuotaResult>;

  /**
   * 获取指定智能体的完整配额窗口、模型消耗分布与高消耗会话明细。
   * 对应通道 {@link IPC_INVOKE.usageGetProviderDetail}。
   */
  getProviderDetail(req: GetProviderUsageDetailInput): Promise<ProviderUsageDetailDto>;
}

/**
 * 渲染层同构客户端 {@link VerdorClient} 暴露的顶层 `UsageService` 方法契约。
 */
export interface UsageDesktopApi {
  /** 获取已登录智能体的订阅配额与本地用量总览。 */
  getUsageOverview(req?: GetUsageOverviewInput): Promise<UsageOverviewDto>;

  /** 刷新单个或全部已登录智能体的订阅配额。 */
  refreshProviderQuota(req?: RefreshProviderQuotaInput): Promise<RefreshProviderQuotaResult>;

  /** 获取单个智能体的详细配额窗口、模型分布与高消耗会话明细。 */
  getProviderUsageDetail(req: GetProviderUsageDetailInput): Promise<ProviderUsageDetailDto>;
}

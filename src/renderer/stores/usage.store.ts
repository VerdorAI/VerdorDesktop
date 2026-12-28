/**
 * `[Renderer]` 幽篁「用量与订阅额度」（Usage）多设备聚合状态库（`design/0056`、`design/0085`）。
 *
 * @remarks
 * - 内部采用 `byNode: Record<string, PerNodeUsageBucket>` 按节点独立分桶缓存总览、详情与快照，
 *   并导出纯函数 {@link aggregateUsageOverviews} 执行跨设备精确聚合：
 *   1. 本地 SQLite 台账（`localSummary`、`dailyBuckets`、`topModels`、`topProjects`）跨设备求和累加并计算设备拆解；
 *   2. 实时订阅配额环严格遵循 `design/0085` 跨设备去重契约：仅当 `(providerId, accountIdentityHash)`
 *      均非空且 `accountIdentityHash` 通过 32 位小写 hex 校验（`/^[a-f0-9]{32}$/`）且严格相等时合并去重，
 *      取 `fetchedAtUnixMs` 较新者为主环并累加本地消耗，同时附上 `sharedDevices` 共用设备徽标；
 *      缺失/空/非法哈希绝不按 `maskedAccount` 或 `accountId` 猜测合并；
 * - 全部异步加载维持 `(nodeKey, requestGen)` 单调代次守卫，防止快速切换设备或时间窗时旧回包污染状态（`incidents/0008`）。
 */

import { create } from 'zustand';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  accountScopeKey,
  DEFAULT_HARNESS_ACCOUNT_ID,
  normalizeAccountId,
  normalizeProviderUsageDetail,
  normalizeQuotaThresholdNotice,
  normalizeRefreshProviderQuota,
  normalizeUsageOverview,
  USAGE_TIME_RANGE_KEYS,
  type DeviceColorId,
  type ModelUsageRowDto,
  type NoticeFrame__Output,
  type ProjectUsageRowDto,
  type ProviderQuotaSnapshotDto,
  type ProviderUsageDetailDto,
  type QuotaAlertLevel,
  type QuotaThresholdNoticeDto,
  type RefreshProviderQuotaResult,
  type UsageDailyBucketDto,
  type UsageMetricsDto,
  type UsageOverviewDto,
  type UsageTimeRangeKey,
} from '@shared/types/index';
import { DEFAULT_LOCAL_DEVICE_COLOR } from '@/components/ui/device-color-registry';
import { getVerdorClient } from '@/platform/runtime';
import { isDeviceLive, useConnectionStore } from './connection.store';

// ==============================
// 导出常量、类型定义与纯聚合辅助
// ==============================

/** 后台周期性自动查询剩余额度的默认间隔（30 分钟）。 */
export const QUOTA_AUTO_POLL_INTERVAL_MS = 30 * 60 * 1000;

/** 点击打开用量界面或查看额度浮卡时触发自动刷新的缓存过期阈值（5 分钟）。 */
export const QUOTA_OPEN_AUTO_REFRESH_AGE_MS = 5 * 60 * 1000;

/** 手动点击刷新额度的最小冷却间隔（1 分钟；遇上游 429 退避时以服务端更长冷却为准）。 */
export const QUOTA_MANUAL_REFRESH_COOLDOWN_MS = 60 * 1000;

const USAGE_LOCAL_CACHE_STORAGE_KEY = 'verdor.usage.cache.v1';
const MAX_CACHED_USAGE_NODES = 6;
const MAX_CACHED_DETAILS_PER_NODE = 12;
const VALID_QUOTA_IDENTITY_HASH_RE = /^[a-f0-9]{32}$/;

/**
 * 校验探针脱敏前计算的 `accountIdentityHash` 是否为严格合法的 32 位小写十六进制哈希。
 */
export function isValidQuotaIdentityHash(hash?: string | null): boolean {
  if (typeof hash !== 'string') return false;
  return VALID_QUOTA_IDENTITY_HASH_RE.test(hash);
}

/** 参与多设备用量聚合的单台设备标识与语义色引用。 */
export interface UsageDeviceRef {
  readonly nodeId: string;
  readonly alias: string;
  readonly colorToken: DeviceColorId;
}

/** {@link aggregateUsageOverviews} 单设备输入条目。 */
export interface UsageOverviewAggregationEntry extends UsageDeviceRef {
  readonly overview: UsageOverviewDto;
}

/** 经跨设备归集后的订阅配额快照（附带归属主设备与可选精确去重后的共用设备清单）。 */
export interface AggregatedProviderQuotaSnapshot extends ProviderQuotaSnapshotDto {
  /** 主快照归属设备 ID（合并去重时取 `fetchedAtUnixMs` 较新者，用于下钻与定向刷新）。 */
  readonly ownerNodeId: string;
  /** 主快照归属设备摘要。 */
  readonly ownerDevice: UsageDeviceRef;
  /** 当且仅当经合法 `accountIdentityHash` 精确去重合并多台设备时存在（长度 >= 2）。 */
  readonly sharedDevices?: readonly UsageDeviceRef[];
}

/** 跨设备聚合后的按项目消耗条目（保留归属设备元信息供微标展示与下钻）。 */
export interface AggregatedProjectUsageRow extends ProjectUsageRowDto {
  readonly nodeId: string;
  readonly deviceAlias: string;
  readonly deviceColorToken: DeviceColorId;
}

/** 按设备拆解的本地消耗汇总条目（用于「全部设备」视角按设备色标展示消耗构成）。 */
export interface DeviceUsageBreakdownEntry extends UsageDeviceRef {
  readonly total: UsageMetricsDto;
  readonly totalTokens: number;
  readonly totalTurns: number;
  readonly activeSessions: number;
}

/** 多设备聚合后的完整用量总览视图。 */
export interface AggregatedUsageOverviewDto extends UsageOverviewDto {
  readonly providers: readonly AggregatedProviderQuotaSnapshot[];
  readonly topProjects: readonly AggregatedProjectUsageRow[];
  /** 按日期与设备索引的消耗明细（`dayKey -> nodeId -> UsageMetricsDto`）。 */
  readonly byDeviceByDay: Readonly<Record<string, Readonly<Record<string, UsageMetricsDto>>>>;
  /** 各参与聚合设备的本地总消耗拆解（按总 Token 降序排列）。 */
  readonly deviceTotals: readonly DeviceUsageBreakdownEntry[];
  /** 参与本次聚合的设备数量。 */
  readonly aggregatedDeviceCount: number;
}

/** 单台设备的用量总览、详情、快照与状态隔离分桶。 */
export interface PerNodeUsageBucket {
  readonly overview: UsageOverviewDto | null;
  readonly detailByProvider: Readonly<Record<string, ProviderUsageDetailDto>>;
  readonly snapshotsByProvider: Readonly<Record<string, ProviderQuotaSnapshotDto>>;
  readonly range: UsageTimeRangeKey;
  readonly loading: boolean;
  readonly refreshing: boolean;
  readonly error: string | null;
  readonly unsupportedByOldDaemon: boolean;
  readonly quotaAlertsByProvider: Readonly<Record<string, QuotaAlertEntry>>;
}

interface CachedNodeUsageBundle {
  readonly overviewsByRange: Partial<Record<UsageTimeRangeKey, UsageOverviewDto>>;
  readonly snapshotsByProvider: Record<string, ProviderQuotaSnapshotDto>;
  readonly detailsByKey: Record<string, ProviderUsageDetailDto>;
  readonly updatedAtUnixMs: number;
}

type UsageLocalCacheMap = Record<string, CachedNodeUsageBundle>;

/** 每日趋势图指标切换键。 */
export type UsageChartMetric = 'tokens' | 'cost';

/** 供侧栏与对话底栏原子订阅的单服务商/单账号配额预警快照。 */
export interface QuotaAlertEntry {
  readonly providerId: string;
  readonly accountId: string;
  readonly accountLabel: string;
  readonly displayName: string;
  readonly windowId: string;
  readonly usedPercent: number;
  readonly resetsAtUnixMs: number;
  readonly level: QuotaAlertLevel;
}

/** 拆解正交二层作用域键（`'codex'` -> `default`，`'codex@acct_work'` -> `acct_work`）。 */
export function parseUsageScopeKey(scopeKey: string): {
  readonly providerId: string;
  readonly accountId: string;
} {
  const trimmed = scopeKey.trim().toLowerCase();
  const atIdx = trimmed.indexOf('@');
  if (atIdx > 0) {
    return {
      providerId: trimmed.slice(0, atIdx),
      accountId: normalizeAccountId(trimmed.slice(atIdx + 1)),
    };
  }
  return {
    providerId: trimmed,
    accountId: DEFAULT_HARNESS_ACCOUNT_ID,
  };
}

function safeNonNegative(n: number | undefined): number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0;
}

function createZeroUsageMetrics(): UsageMetricsDto {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costUsd: 0,
    thoughtTokens: 0,
  };
}

function addUsageMetrics(
  a?: UsageMetricsDto | null,
  b?: UsageMetricsDto | null,
): UsageMetricsDto {
  return {
    inputTokens: safeNonNegative(a?.inputTokens) + safeNonNegative(b?.inputTokens),
    outputTokens: safeNonNegative(a?.outputTokens) + safeNonNegative(b?.outputTokens),
    cacheReadTokens: safeNonNegative(a?.cacheReadTokens) + safeNonNegative(b?.cacheReadTokens),
    cacheWriteTokens: safeNonNegative(a?.cacheWriteTokens) + safeNonNegative(b?.cacheWriteTokens),
    costUsd: safeNonNegative(a?.costUsd) + safeNonNegative(b?.costUsd),
    thoughtTokens: safeNonNegative(a?.thoughtTokens) + safeNonNegative(b?.thoughtTokens),
  };
}

function sumMetricsTokens(m: UsageMetricsDto): number {
  return (
    safeNonNegative(m.inputTokens) +
    safeNonNegative(m.outputTokens) +
    safeNonNegative(m.cacheReadTokens) +
    safeNonNegative(m.cacheWriteTokens) +
    safeNonNegative(m.thoughtTokens)
  );
}

/**
 * 纯函数：跨多台设备精确聚合用量总览（`design/0085`）。
 *
 * @remarks
 * 1. **本地 SQLite 台账**：跨设备求和 `inputTokens`、`outputTokens`、`cacheReadTokens`、`cacheWriteTokens`、
 *    `thoughtTokens`、`costUsd`、`totalTurns`、`activeSessions`，按 `cacheReadTokens / (inputTokens + cacheReadTokens)`
 *    重算加权缓存命中率；合并 `dailyBuckets` 与 `topModels`，保留 `topProjects` 所属设备徽标，并输出 `byDeviceByDay`
 *    与 `deviceTotals` 供按设备拆解展示；
 * 2. **实时订阅配额环严格去重**：仅当两台设备快照的 `providerId`（忽略大小写与首尾空白）一致且双方均持有合法
 *    32 位小写十六进制 `accountIdentityHash` 且严格相等时合并为同一配额环（取较新 `fetchedAtUnixMs` 的快照为主环，
 *    求和两端的 `rangeLocalUsage` / `rangeTurnCount` / `rangeSessionCount`，并填充 `sharedDevices`）；
 *    缺失、空串或非法 `accountIdentityHash` 一律保持各自独立并列呈现，绝不以 `maskedAccount` 或 `accountId` 猜测合并。
 */
export function aggregateUsageOverviews(
  entries: ReadonlyArray<UsageOverviewAggregationEntry>,
): AggregatedUsageOverviewDto {
  if (entries.length === 0) {
    return {
      providers: [],
      unsignedProviderCount: 0,
      localSummary: {
        total: createZeroUsageMetrics(),
        cacheHitRate: 0,
        totalTurns: 0,
        activeSessions: 0,
        activeProviders: 0,
        hasEstimatedCost: false,
      },
      dailyBuckets: [],
      topModels: [],
      topProjects: [],
      generatedAtUnixMs: 0,
      byDeviceByDay: {},
      deviceTotals: [],
      aggregatedDeviceCount: 0,
    };
  }

  // 1. 本地台账总和、按设备拆解与活跃服务商统计
  let summedTotal = createZeroUsageMetrics();
  let totalTurns = 0;
  let activeSessions = 0;
  let hasEstimatedCost = false;
  let unsignedProviderCount = 0;
  let generatedAtUnixMs = 0;
  const distinctProviderIds = new Set<string>();
  const deviceTotals: DeviceUsageBreakdownEntry[] = [];

  // 2. 每日分桶与按设备日拆解
  const dailyMap = new Map<
    string,
    {
      total: UsageMetricsDto;
      turnCount: number;
      byProvider: Record<string, UsageMetricsDto>;
    }
  >();
  const byDeviceByDay: Record<string, Record<string, UsageMetricsDto>> = {};

  // 3. 模型排行按 (providerId, modelId) 合并；项目排行保留归属设备标注
  const modelMap = new Map<string, ModelUsageRowDto>();
  const aggregatedProjects: AggregatedProjectUsageRow[] = [];

  // 4. 订阅配额环严格按 (providerId, valid 32-hex accountIdentityHash) 去重
  interface MutableMergedProvider {
    primary: ProviderQuotaSnapshotDto;
    ownerDevice: UsageDeviceRef;
    devices: UsageDeviceRef[];
    rangeLocalUsage: UsageMetricsDto;
    rangeTurnCount: number;
    rangeSessionCount: number;
  }
  const mergedProvidersOutput: Array<
    | { readonly kind: 'dedup'; readonly entry: MutableMergedProvider }
    | { readonly kind: 'single'; readonly snapshot: AggregatedProviderQuotaSnapshot }
  > = [];
  const dedupIndex = new Map<string, MutableMergedProvider>();

  for (const entry of entries) {
    const deviceRef: UsageDeviceRef = {
      nodeId: entry.nodeId,
      alias: entry.alias,
      colorToken: entry.colorToken,
    };
    const ov = entry.overview;

    summedTotal = addUsageMetrics(summedTotal, ov.localSummary.total);
    totalTurns += safeNonNegative(ov.localSummary.totalTurns);
    activeSessions += safeNonNegative(ov.localSummary.activeSessions);
    if (ov.localSummary.hasEstimatedCost) hasEstimatedCost = true;
    unsignedProviderCount += safeNonNegative(ov.unsignedProviderCount);
    if (ov.generatedAtUnixMs > generatedAtUnixMs) {
      generatedAtUnixMs = ov.generatedAtUnixMs;
    }

    deviceTotals.push({
      ...deviceRef,
      total: ov.localSummary.total,
      totalTokens: sumMetricsTokens(ov.localSummary.total),
      totalTurns: safeNonNegative(ov.localSummary.totalTurns),
      activeSessions: safeNonNegative(ov.localSummary.activeSessions),
    });

    for (const bucket of ov.dailyBuckets) {
      const dayKey = bucket.dayKey;
      let acc = dailyMap.get(dayKey);
      if (!acc) {
        acc = {
          total: createZeroUsageMetrics(),
          turnCount: 0,
          byProvider: {},
        };
        dailyMap.set(dayKey, acc);
      }
      acc.total = addUsageMetrics(acc.total, bucket.total);
      acc.turnCount += safeNonNegative(bucket.turnCount);
      for (const [pid, metrics] of Object.entries(bucket.byProvider)) {
        acc.byProvider[pid] = acc.byProvider[pid]
          ? addUsageMetrics(acc.byProvider[pid], metrics)
          : { ...metrics };
      }

      if (!byDeviceByDay[dayKey]) {
        byDeviceByDay[dayKey] = {};
      }
      byDeviceByDay[dayKey][entry.nodeId] = byDeviceByDay[dayKey][entry.nodeId]
        ? addUsageMetrics(byDeviceByDay[dayKey][entry.nodeId], bucket.total)
        : { ...bucket.total };
    }

    for (const row of ov.topModels) {
      const normPid = row.providerId.trim().toLowerCase();
      if (normPid) distinctProviderIds.add(normPid);
      const modelKey = `${normPid}::${row.modelId.trim().toLowerCase()}`;
      const existing = modelMap.get(modelKey);
      if (!existing) {
        modelMap.set(modelKey, { ...row, usage: { ...row.usage } });
      } else {
        modelMap.set(modelKey, {
          ...existing,
          providerDisplayName: existing.providerDisplayName || row.providerDisplayName,
          iconKey: existing.iconKey || row.iconKey,
          usage: addUsageMetrics(existing.usage, row.usage),
          turnCount: safeNonNegative(existing.turnCount) + safeNonNegative(row.turnCount),
          costEstimated: existing.costEstimated || row.costEstimated,
        });
      }
    }

    for (const proj of ov.topProjects) {
      aggregatedProjects.push({
        ...proj,
        usage: { ...proj.usage },
        nodeId: entry.nodeId,
        deviceAlias: entry.alias,
        deviceColorToken: entry.colorToken,
      });
    }

    for (const snap of ov.providers) {
      const normPid = snap.providerId.trim().toLowerCase();
      if (normPid) distinctProviderIds.add(normPid);

      const rawHash = snap.accountIdentityHash;
      if (normPid && isValidQuotaIdentityHash(rawHash)) {
        const dedupKey = `${normPid}::${rawHash}`;
        const existing = dedupIndex.get(dedupKey);
        if (existing) {
          if (snap.fetchedAtUnixMs > existing.primary.fetchedAtUnixMs) {
            existing.primary = snap;
            existing.ownerDevice = deviceRef;
          }
          existing.rangeLocalUsage = addUsageMetrics(
            existing.rangeLocalUsage,
            snap.rangeLocalUsage,
          );
          existing.rangeTurnCount += safeNonNegative(snap.rangeTurnCount);
          existing.rangeSessionCount += safeNonNegative(snap.rangeSessionCount);
          if (!existing.devices.some((d) => d.nodeId === deviceRef.nodeId)) {
            existing.devices.push(deviceRef);
          }
        } else {
          const mutable: MutableMergedProvider = {
            primary: snap,
            ownerDevice: deviceRef,
            devices: [deviceRef],
            rangeLocalUsage: { ...snap.rangeLocalUsage },
            rangeTurnCount: safeNonNegative(snap.rangeTurnCount),
            rangeSessionCount: safeNonNegative(snap.rangeSessionCount),
          };
          dedupIndex.set(dedupKey, mutable);
          mergedProvidersOutput.push({ kind: 'dedup', entry: mutable });
        }
      } else {
        // 无合法 32-hex accountIdentityHash 时严禁猜测合并：始终保留为归属单设备的独立卡片
        mergedProvidersOutput.push({
          kind: 'single',
          snapshot: {
            ...snap,
            ownerNodeId: entry.nodeId,
            ownerDevice: deviceRef,
          },
        });
      }
    }
  }

  const providers: AggregatedProviderQuotaSnapshot[] = mergedProvidersOutput.map((slot) => {
    if (slot.kind === 'single') {
      return slot.snapshot;
    }
    const { primary, ownerDevice, devices, rangeLocalUsage, rangeTurnCount, rangeSessionCount } =
      slot.entry;
    return {
      ...primary,
      rangeLocalUsage,
      rangeTurnCount,
      rangeSessionCount,
      ownerNodeId: ownerDevice.nodeId,
      ownerDevice,
      ...(devices.length > 1 ? { sharedDevices: devices } : {}),
    };
  });

  const dailyBuckets: UsageDailyBucketDto[] = Array.from(dailyMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([dayKey, bucket]) => ({
      dayKey,
      total: bucket.total,
      turnCount: bucket.turnCount,
      byProvider: bucket.byProvider,
    }));

  const topModels = Array.from(modelMap.values()).sort((a, b) => {
    const diff = sumMetricsTokens(b.usage) - sumMetricsTokens(a.usage);
    if (diff !== 0) return diff;
    return b.usage.costUsd - a.usage.costUsd;
  });

  const topProjects = aggregatedProjects.sort((a, b) => {
    const diff = sumMetricsTokens(b.usage) - sumMetricsTokens(a.usage);
    if (diff !== 0) return diff;
    return b.usage.costUsd - a.usage.costUsd;
  });

  deviceTotals.sort((a, b) => {
    const diff = b.totalTokens - a.totalTokens;
    if (diff !== 0) return diff;
    const costDiff = b.total.costUsd - a.total.costUsd;
    if (costDiff !== 0) return costDiff;
    return a.alias.localeCompare(b.alias);
  });

  const cacheDenom = summedTotal.inputTokens + summedTotal.cacheReadTokens;
  const cacheHitRate = cacheDenom > 0 ? summedTotal.cacheReadTokens / cacheDenom : 0;
  const activeProviders =
    entries.length === 1 && entries[0]!.overview.localSummary.activeProviders > 0
      ? entries[0]!.overview.localSummary.activeProviders
      : distinctProviderIds.size > 0
        ? distinctProviderIds.size
        : Math.max(0, ...entries.map((e) => safeNonNegative(e.overview.localSummary.activeProviders)));

  return {
    providers,
    unsignedProviderCount,
    localSummary: {
      total: summedTotal,
      cacheHitRate,
      totalTurns,
      activeSessions,
      activeProviders,
      hasEstimatedCost,
    },
    dailyBuckets,
    topModels,
    topProjects,
    generatedAtUnixMs,
    byDeviceByDay,
    deviceTotals,
    aggregatedDeviceCount: entries.length,
  };
}

/** 用量与订阅额度状态库契约。 */
export interface UsageStoreState {
  /** 按节点 ID 严格隔离的用量与配额分桶映射表。 */
  readonly byNode: Readonly<Record<string, PerNodeUsageBucket>>;
  readonly overview: UsageOverviewDto | null;
  readonly activeRange: UsageTimeRangeKey;
  readonly chartMetric: UsageChartMetric;
  /** 当前右侧/详单视图选中的作用域键（`providerId` 或 `${providerId}@${accountId}`）。 */
  readonly selectedProviderId: string | null;
  /** 当前选中助手详单归属的设备 ID（多设备聚合视图用于精确下钻与定向刷新）。 */
  readonly selectedProviderNodeId: string | null;
  readonly detailByProvider: Readonly<Record<string, ProviderUsageDetailDto>>;
  /** 按 `accountScopeKey(providerId, accountId)` 独立维护的最新配额快照（单账号 default 键等价于 `providerId`）。 */
  readonly snapshotsByProvider: Readonly<Record<string, ProviderQuotaSnapshotDto>>;
  readonly loading: boolean;
  readonly error: string | null;
  readonly unsupportedByOldDaemon: boolean;
  readonly detailLoadingProviderId: string | null;
  readonly detailError: string | null;
  readonly refreshingIds: readonly string[];
  readonly refreshingAll: boolean;
  readonly quotaAlertsByProvider: Readonly<Record<string, QuotaAlertEntry>>;

  setActiveRange: (range: UsageTimeRangeKey) => void;
  setChartMetric: (metric: UsageChartMetric) => void;
  setSelectedProviderId: (providerIdOrScopeKey: string | null, nodeId?: string | null) => void;
  /** 从前端本地持久化缓存即时恢复指定节点与时间范围的用量快照（SWR 首帧防闪白）。 */
  hydrateFromCache: (overrideRange?: UsageTimeRangeKey, overrideNodeKey?: string) => boolean;
  /** 为指定设备加载用量总览并写入独立分桶。 */
  loadForNode: (
    nodeId: string,
    overrideRange?: UsageTimeRangeKey,
  ) => Promise<UsageOverviewDto | null>;
  /** 按视角（`'all'` 或单台设备 ID）加载或扇出并发拉取用量总览。 */
  loadForScope: (
    scope: 'all' | string,
    overrideRange?: UsageTimeRangeKey,
  ) => Promise<UsageOverviewDto | null>;
  loadOverview: (overrideRange?: UsageTimeRangeKey) => Promise<UsageOverviewDto | null>;
  /** 按视角刷新实时订阅配额（`'all'` 全局刷新会扇出并发至全部已连接设备；指定 `targetNodeId` 则精准路由单台）。 */
  refreshQuotaForScope: (
    scope: 'all' | string,
    req?: {
      readonly providerId?: string;
      readonly force?: boolean;
      readonly accountId?: string;
      readonly targetNodeId?: string;
    },
  ) => Promise<RefreshProviderQuotaResult | null>;
  refreshQuota: (
    providerId?: string,
    force?: boolean,
    accountId?: string,
    targetNodeId?: string,
  ) => Promise<RefreshProviderQuotaResult | null>;
  /**
   * 为指定助手（可选指定账号）执行受控按需缓存读取：快照缺失、不完整、过有效期或跨过重置点时仅刷新该目标，
   * 绝不拉取全量总览，也不绕过服务端硬冷却。
   */
  ensureProviderQuota: (
    providerId: string,
    options?: {
      readonly accountId?: string;
      readonly force?: boolean;
      readonly maxAgeMs?: number;
      readonly nodeId?: string;
    },
  ) => Promise<ProviderQuotaSnapshotDto | null>;
  /** 认证切换、账号改名或登出时立即清除指定助手（或单账号）的本地缓存、详情与告警，防止旧数字闪现。 */
  invalidateProvider: (providerId: string, accountId?: string, nodeId?: string) => void;
  loadProviderDetail: (
    providerIdOrScopeKey: string,
    overrideRange?: UsageTimeRangeKey,
    accountId?: string,
    targetNodeId?: string,
  ) => Promise<ProviderUsageDetailDto | null>;
  /** 根据 `byNode` 与连接池元信息实时计算指定视角（`'all'` 或单台设备）的聚合总览。 */
  getAggregatedOverviewForScope: (scope?: 'all' | string) => AggregatedUsageOverviewDto | null;
  applyQuotaThresholdNotice: (notice: QuotaThresholdNoticeDto | Record<string, unknown>) => void;
  handleNotice: (frame: NoticeFrame__Output & { readonly nodeId?: string }) => void;
  /** 单设备断连时仅释放该设备分桶，保留其余在线设备的总览与详情数据。 */
  resetNode: (nodeId: string) => void;
  reset: () => void;
}

/**
 * 按已用百分比推导预警水位级别：
 * `>= 95%` -> `'critical'`，`>= 85%` -> `'warning'`，`>= 75%` -> `'elevated'`，否则 `null`。
 */
export function deriveQuotaAlertLevel(usedPercent: number): QuotaAlertLevel | null {
  if (!Number.isFinite(usedPercent)) return null;
  if (usedPercent >= 95) return 'critical';
  if (usedPercent >= 85) return 'warning';
  if (usedPercent >= 75) return 'elevated';
  return null;
}

/**
 * 从单个服务商的配额快照窗口中提取最高水位的预警条目（无窗口达 `>= 75%` 时返回 `null`）。
 */
export function deriveProviderQuotaAlert(
  snapshot: ProviderQuotaSnapshotDto,
): QuotaAlertEntry | null {
  const providerId = snapshot.providerId.trim();
  if (!providerId || snapshot.windows.length === 0) return null;

  let peakWindow = snapshot.windows[0];
  for (let i = 1; i < snapshot.windows.length; i += 1) {
    const candidate = snapshot.windows[i];
    if (
      candidate.usedPercent > peakWindow.usedPercent ||
      (candidate.usedPercent === peakWindow.usedPercent &&
        candidate.isPrimary &&
        !peakWindow.isPrimary)
    ) {
      peakWindow = candidate;
    }
  }

  const level = deriveQuotaAlertLevel(peakWindow.usedPercent);
  if (!level) return null;

  return {
    providerId,
    accountId: normalizeAccountId(snapshot.accountId),
    accountLabel: snapshot.accountLabel || '',
    displayName: snapshot.displayName || providerId,
    windowId: peakWindow.windowId,
    usedPercent: peakWindow.usedPercent,
    resetsAtUnixMs: peakWindow.resetsAtUnixMs,
    level,
  };
}

/**
 * 由服务商快照列表构建按 `accountScopeKey(providerId, accountId)` 索引的预警映射表。
 */
export function buildQuotaAlertsMap(
  providers: readonly ProviderQuotaSnapshotDto[],
): Readonly<Record<string, QuotaAlertEntry>> {
  const next: Record<string, QuotaAlertEntry> = {};
  for (const snapshot of providers) {
    const alert = deriveProviderQuotaAlert(snapshot);
    if (alert) {
      next[accountScopeKey(alert.providerId, alert.accountId)] = alert;
    }
  }
  return next;
}

// ==============================
// 私有代次计数器、本地 SWR 持久化缓存与异常工具
// ==============================

let overviewGen = 0;
let detailGen = 0;
let storeResetGen = 0;
let loadedNodeKey = '';
const overviewGenByNode = new Map<string, number>();
const detailGenByNode = new Map<string, number>();
const resetGenByNode = new Map<string, number>();

function createEmptyUsageBucket(range: UsageTimeRangeKey = '7d'): PerNodeUsageBucket {
  return {
    overview: null,
    detailByProvider: {},
    snapshotsByProvider: {},
    range,
    loading: false,
    refreshing: false,
    error: null,
    unsupportedByOldDaemon: false,
    quotaAlertsByProvider: {},
  };
}

function nextMapGen(map: Map<string, number>, key: string): number {
  const next = (map.get(key) ?? 0) + 1;
  map.set(key, next);
  return next;
}

function resolveNodeKey(): string {
  const conn = useConnectionStore.getState();
  return conn.focusedNodeId || conn.activeNodeId || conn.connection.endpointAddress || 'default';
}

function normalizeUsageNodeKey(nodeKey?: string | null): string {
  const trimmed = (nodeKey ?? '').trim();
  return trimmed && trimmed !== 'all' ? trimmed : 'default';
}

function getScopedUsageClient(nodeKey?: string | null): VerdorClient {
  const client = getVerdorClient();
  const clean = (nodeKey ?? '').trim();
  if (clean && clean !== 'default' && clean !== 'all' && typeof client.forNode === 'function') {
    return client.forNode(clean) as VerdorClient;
  }
  return client;
}

function resolveUsageDeviceRef(nodeId: string): UsageDeviceRef {
  const conn = useConnectionStore.getState();
  const dev = conn.devicesById[nodeId];
  if (dev) {
    return {
      nodeId: dev.deviceId,
      alias: dev.alias?.trim() || dev.hostname?.trim() || dev.deviceId,
      colorToken: dev.colorToken,
    };
  }
  return {
    nodeId,
    alias: nodeId,
    colorToken: DEFAULT_LOCAL_DEVICE_COLOR,
  };
}

function makeDetailCacheKey(range: UsageTimeRangeKey, scopeKey: string): string {
  return `${range}::${scopeKey.trim().toLowerCase()}`;
}

/** 构造带节点命名空间的详情查找键，防止多设备同 `providerId` 详情碰撞。 */
export function buildNodeProviderDetailKey(nodeId: string, scopeKey: string): string {
  return `${nodeId.trim()}::${scopeKey.trim().toLowerCase()}`;
}

function readUsageLocalCacheMap(): UsageLocalCacheMap {
  try {
    const storage = globalThis.localStorage;
    if (!storage) return {};
    const raw = storage.getItem(USAGE_LOCAL_CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as UsageLocalCacheMap;
  } catch {
    return {};
  }
}

function writeUsageLocalCacheMap(map: UsageLocalCacheMap): void {
  try {
    const storage = globalThis.localStorage;
    if (!storage) return;
    const entries = Object.entries(map);
    let toSave: UsageLocalCacheMap = map;
    if (entries.length > MAX_CACHED_USAGE_NODES) {
      entries.sort((a, b) => (b[1]?.updatedAtUnixMs ?? 0) - (a[1]?.updatedAtUnixMs ?? 0));
      toSave = Object.fromEntries(entries.slice(0, MAX_CACHED_USAGE_NODES));
    }
    if (Object.keys(toSave).length === 0) {
      storage.removeItem?.(USAGE_LOCAL_CACHE_STORAGE_KEY);
      return;
    }
    storage.setItem(USAGE_LOCAL_CACHE_STORAGE_KEY, JSON.stringify(toSave));
  } catch {
    // 忽略无 DOM / 隐私模式 / 配额超限等存储受限环境
  }
}

function readNormalizedNodeBundle(nodeKey: string): CachedNodeUsageBundle | null {
  const key = normalizeUsageNodeKey(nodeKey);
  const map = readUsageLocalCacheMap();
  const raw = map[key];
  if (!raw || typeof raw !== 'object') return null;

  const overviewsByRange: Partial<Record<UsageTimeRangeKey, UsageOverviewDto>> = {};
  if (raw.overviewsByRange && typeof raw.overviewsByRange === 'object') {
    for (const r of USAGE_TIME_RANGE_KEYS) {
      const candidate = raw.overviewsByRange[r];
      if (candidate && typeof candidate === 'object') {
        overviewsByRange[r] = normalizeUsageOverview(candidate);
      }
    }
  }

  const snapshotsByProvider: Record<string, ProviderQuotaSnapshotDto> = {};
  if (raw.snapshotsByProvider && typeof raw.snapshotsByProvider === 'object') {
    for (const [scopeKey, snap] of Object.entries(raw.snapshotsByProvider)) {
      if (!scopeKey || !snap || typeof snap !== 'object') continue;
      const norm = normalizeUsageOverview({ providers: [snap] }).providers[0];
      if (norm && norm.providerId) {
        snapshotsByProvider[accountScopeKey(norm.providerId, norm.accountId)] = norm;
      }
    }
  }
  for (const ov of Object.values(overviewsByRange)) {
    if (!ov) continue;
    for (const snap of ov.providers) {
      const sk = accountScopeKey(snap.providerId, snap.accountId);
      if (sk && !snapshotsByProvider[sk]) {
        snapshotsByProvider[sk] = snap;
      }
    }
  }

  const detailsByKey: Record<string, ProviderUsageDetailDto> = {};
  if (raw.detailsByKey && typeof raw.detailsByKey === 'object') {
    for (const [dKey, detail] of Object.entries(raw.detailsByKey)) {
      if (!dKey || !detail || typeof detail !== 'object') continue;
      detailsByKey[dKey] = normalizeProviderUsageDetail(detail);
    }
  }

  return {
    overviewsByRange,
    snapshotsByProvider,
    detailsByKey,
    updatedAtUnixMs:
      typeof raw.updatedAtUnixMs === 'number' && Number.isFinite(raw.updatedAtUnixMs)
        ? raw.updatedAtUnixMs
        : 0,
  };
}

function updateNodeUsageCache(
  nodeKey: string,
  updater: (prev: CachedNodeUsageBundle) => CachedNodeUsageBundle | null,
): void {
  try {
    if (!globalThis.localStorage) return;
  } catch {
    return;
  }
  const key = normalizeUsageNodeKey(nodeKey);
  const map = readUsageLocalCacheMap();
  const prev: CachedNodeUsageBundle = readNormalizedNodeBundle(key) ?? {
    overviewsByRange: {},
    snapshotsByProvider: {},
    detailsByKey: {},
    updatedAtUnixMs: 0,
  };
  const next = updater(prev);
  if (!next) {
    if (key in map) {
      delete map[key];
      writeUsageLocalCacheMap(map);
    }
    return;
  }
  const detailKeys = Object.keys(next.detailsByKey);
  let trimmedDetails = next.detailsByKey;
  if (detailKeys.length > MAX_CACHED_DETAILS_PER_NODE) {
    const keepKeys = detailKeys.slice(detailKeys.length - MAX_CACHED_DETAILS_PER_NODE);
    trimmedDetails = {};
    for (const k of keepKeys) {
      trimmedDetails[k] = next.detailsByKey[k]!;
    }
  }
  map[key] = {
    ...next,
    detailsByKey: trimmedDetails,
    updatedAtUnixMs: Date.now(),
  };
  writeUsageLocalCacheMap(map);
}

/**
 * 读取指定节点与时间范围的前端本地缓存用量总览（无缓存或存储不可用时返回 `null`）。
 */
export function readCachedUsageOverview(
  nodeKey: string,
  range: UsageTimeRangeKey,
): UsageOverviewDto | null {
  const bundle = readNormalizedNodeBundle(nodeKey);
  return bundle?.overviewsByRange[range] ?? null;
}

/**
 * 读取指定节点的前端本地缓存单助手详情（无缓存或存储不可用时返回 `null`）。
 */
export function readCachedProviderUsageDetail(
  nodeKey: string,
  range: UsageTimeRangeKey,
  providerIdOrScopeKey: string,
): ProviderUsageDetailDto | null {
  const trimmed = providerIdOrScopeKey.trim();
  if (!trimmed) return null;
  const bundle = readNormalizedNodeBundle(nodeKey);
  if (!bundle) return null;
  const parsed = parseUsageScopeKey(trimmed);
  const scopeKey = trimmed.includes('@')
    ? accountScopeKey(parsed.providerId, parsed.accountId)
    : parsed.providerId;
  return (
    bundle.detailsByKey[makeDetailCacheKey(range, scopeKey)] ??
    bundle.detailsByKey[makeDetailCacheKey(range, trimmed)] ??
    null
  );
}

/**
 * 清除指定节点（省略时清除全部节点）的前端本地用量缓存。
 */
export function clearUsageLocalCache(nodeKey?: string): void {
  try {
    const storage = globalThis.localStorage;
    if (!storage) return;
    if (!nodeKey) {
      storage.removeItem?.(USAGE_LOCAL_CACHE_STORAGE_KEY);
      return;
    }
    const key = normalizeUsageNodeKey(nodeKey);
    const map = readUsageLocalCacheMap();
    if (key in map) {
      delete map[key];
      writeUsageLocalCacheMap(map);
    }
  } catch {
    // 忽略存储异常
  }
}

function isUnimplementedError(error: unknown): boolean {
  if (error && typeof error === 'object') {
    const errObj = error as { grpcCode?: unknown; code?: unknown; rawCode?: unknown };
    if (errObj.grpcCode === 12 || errObj.code === 12) return true;
    for (const candidate of [errObj.code, errObj.rawCode]) {
      if (typeof candidate === 'string' && candidate.trim().toLowerCase() === 'unimplemented') {
        return true;
      }
    }
  }
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return (
    /\bUNIMPLEMENTED\b/i.test(msg) ||
    /\bHTTP\s*(404|501)\b/i.test(msg) ||
    /\bunknown\s+(?:service|method)\b/i.test(msg)
  );
}

function resolveNoticeAlertLevel(notice: QuotaThresholdNoticeDto): QuotaAlertLevel | null {
  if (notice.level === 'critical' || notice.level === 'warning' || notice.level === 'elevated') {
    return notice.level;
  }
  return deriveQuotaAlertLevel(notice.usedPercent);
}

function mergeProviderSnapshots(
  existing: readonly ProviderQuotaSnapshotDto[],
  refreshed: readonly ProviderQuotaSnapshotDto[],
): readonly ProviderQuotaSnapshotDto[] {
  if (refreshed.length === 0) return existing;
  const byKey = new Map<string, ProviderQuotaSnapshotDto>();
  for (const snap of refreshed) {
    if (snap.providerId) {
      byKey.set(accountScopeKey(snap.providerId, snap.accountId), snap);
    }
  }
  const seen = new Set<string>();
  const merged = existing.map((item) => {
    const key = accountScopeKey(item.providerId, item.accountId);
    const replacement = byKey.get(key);
    if (replacement) {
      seen.add(key);
      return replacement;
    }
    return item;
  });
  for (const snap of refreshed) {
    const key = accountScopeKey(snap.providerId, snap.accountId);
    if (snap.providerId && !seen.has(key)) {
      merged.push(snap);
    }
  }
  return merged;
}

function removeId(list: readonly string[], target: string): readonly string[] {
  if (!list.includes(target)) return list;
  return list.filter((id) => id !== target);
}

// ==============================
// 导出 Usage Store 实例
// ==============================

/** `[Renderer]` 管理多设备智能体用量台账与订阅配额环的 Zustand Store（`design/0056`、`design/0085`）。 */
export const useUsageStore = create<UsageStoreState>((set, get) => {
  const loadOverviewForNodeInternal = async (
    rawNodeId: string,
    overrideRange: UsageTimeRangeKey | undefined,
    requireStillFocused: boolean,
  ): Promise<UsageOverviewDto | null> => {
    const range = overrideRange ?? get().activeRange;
    const expectedNode = normalizeUsageNodeKey(rawNodeId);
    const client = getScopedUsageClient(expectedNode);
    const invoke =
      typeof client.getUsageOverview === 'function'
        ? (req: Parameters<typeof client.getUsageOverview>[0]) => client.getUsageOverview(req)
        : typeof client.usage?.getOverview === 'function'
          ? (req: Parameters<typeof client.getUsageOverview>[0]) => client.usage!.getOverview(req)
          : null;

    const isFocused = () => normalizeUsageNodeKey(resolveNodeKey()) === expectedNode;

    if (!invoke) {
      const unsupportedBucket: PerNodeUsageBucket = {
        ...createEmptyUsageBucket(range),
        unsupportedByOldDaemon: true,
      };
      set((prev) => {
        const nextByNode = { ...prev.byNode, [expectedNode]: unsupportedBucket };
        if (requireStillFocused || isFocused()) {
          return {
            byNode: nextByNode,
            overview: null,
            activeRange: range,
            loading: false,
            error: null,
            unsupportedByOldDaemon: true,
            quotaAlertsByProvider: {},
          };
        }
        return { byNode: nextByNode };
      });
      return null;
    }

    const nodeGen = nextMapGen(overviewGenByNode, expectedNode);
    const globalGen = requireStillFocused ? ++overviewGen : overviewGen;
    const myStoreReset = storeResetGen;
    const myNodeReset = resetGenByNode.get(expectedNode) ?? 0;

    const isStale = () => {
      if (myStoreReset !== storeResetGen) return true;
      if ((resetGenByNode.get(expectedNode) ?? 0) !== myNodeReset) return true;
      if (overviewGenByNode.get(expectedNode) !== nodeGen) return true;
      if (requireStillFocused) {
        if (globalGen !== overviewGen || normalizeUsageNodeKey(resolveNodeKey()) !== expectedNode) {
          return true;
        }
      }
      return false;
    };

    const cachedBundle = readNormalizedNodeBundle(expectedNode);
    const cachedOverview = cachedBundle?.overviewsByRange[range] ?? null;
    const isSameLoadedNode = loadedNodeKey === expectedNode;

    set((prev) => {
      const prevBucket = prev.byNode[expectedNode] ?? createEmptyUsageBucket(range);
      const bucketOverview =
        cachedOverview ?? (prevBucket.range === range ? prevBucket.overview : null);
      const bucketSnapshots: Record<string, ProviderQuotaSnapshotDto> = {
        ...(cachedBundle?.snapshotsByProvider ?? {}),
        ...prevBucket.snapshotsByProvider,
      };
      if (bucketOverview) {
        for (const snap of bucketOverview.providers) {
          const sk = accountScopeKey(snap.providerId, snap.accountId);
          if (sk && !bucketSnapshots[sk]) {
            bucketSnapshots[sk] = snap;
          }
        }
      }
      const bucketAlerts = bucketOverview
        ? buildQuotaAlertsMap(bucketOverview.providers)
        : Object.keys(bucketSnapshots).length > 0
          ? buildQuotaAlertsMap(Object.values(bucketSnapshots))
          : prevBucket.quotaAlertsByProvider;

      const nextBucket: PerNodeUsageBucket = {
        ...prevBucket,
        overview: bucketOverview,
        snapshotsByProvider: bucketSnapshots,
        quotaAlertsByProvider: bucketAlerts,
        range,
        loading: true,
        error: null,
        ...(bucketOverview ? { unsupportedByOldDaemon: false } : {}),
      };
      const nextByNode = { ...prev.byNode, [expectedNode]: nextBucket };

      if (!requireStillFocused && !isFocused()) {
        return {
          byNode: nextByNode,
          activeRange: range,
          loading: true,
        };
      }

      const nextOverview = cachedOverview ?? (isSameLoadedNode ? prev.overview : null);
      const nextSnapshots: Record<string, ProviderQuotaSnapshotDto> = {
        ...(cachedBundle?.snapshotsByProvider ?? {}),
        ...(isSameLoadedNode ? prev.snapshotsByProvider : {}),
      };
      if (nextOverview) {
        for (const snap of nextOverview.providers) {
          const sk = accountScopeKey(snap.providerId, snap.accountId);
          if (sk && !nextSnapshots[sk]) {
            nextSnapshots[sk] = snap;
          }
        }
      }
      const nextAlerts = cachedOverview
        ? buildQuotaAlertsMap(cachedOverview.providers)
        : !isSameLoadedNode && cachedBundle
          ? buildQuotaAlertsMap(Object.values(nextSnapshots))
          : isSameLoadedNode
            ? prev.quotaAlertsByProvider
            : {};

      return {
        byNode: nextByNode,
        activeRange: range,
        overview: nextOverview,
        snapshotsByProvider: nextSnapshots,
        quotaAlertsByProvider: nextAlerts,
        loading: true,
        error: null,
        ...(cachedOverview ? { unsupportedByOldDaemon: false } : {}),
      };
    });

    if (
      (requireStillFocused || isFocused()) &&
      (cachedOverview || (cachedBundle && Object.keys(cachedBundle.snapshotsByProvider).length > 0))
    ) {
      loadedNodeKey = expectedNode;
    }

    try {
      const raw = await invoke({
        range,
        tzOffsetMinutes: -new Date().getTimezoneOffset(),
      });
      if (isStale()) return null;

      const overview = normalizeUsageOverview(raw);
      const quotaAlertsByProvider = buildQuotaAlertsMap(overview.providers);
      if (requireStillFocused || isFocused()) {
        loadedNodeKey = expectedNode;
      }

      set((prev) => {
        const prevBucket = prev.byNode[expectedNode] ?? createEmptyUsageBucket(range);
        const nextBucketSnapshots: Record<string, ProviderQuotaSnapshotDto> = {
          ...prevBucket.snapshotsByProvider,
        };
        for (const snap of overview.providers) {
          const key = accountScopeKey(snap.providerId, snap.accountId);
          if (key) nextBucketSnapshots[key] = snap;
        }
        const nextBucket: PerNodeUsageBucket = {
          ...prevBucket,
          overview,
          snapshotsByProvider: nextBucketSnapshots,
          range,
          loading: false,
          error: null,
          unsupportedByOldDaemon: false,
          quotaAlertsByProvider,
        };
        const nextByNode = { ...prev.byNode, [expectedNode]: nextBucket };

        if (requireStillFocused || isFocused()) {
          const nextSnapshots: Record<string, ProviderQuotaSnapshotDto> = {
            ...(isSameLoadedNode ? prev.snapshotsByProvider : {}),
          };
          for (const snap of overview.providers) {
            const key = accountScopeKey(snap.providerId, snap.accountId);
            if (key) nextSnapshots[key] = snap;
          }
          return {
            byNode: nextByNode,
            overview,
            snapshotsByProvider: nextSnapshots,
            loading: Object.values(nextByNode).some((b) => b.loading),
            error: null,
            unsupportedByOldDaemon: false,
            quotaAlertsByProvider,
          };
        }

        return {
          byNode: nextByNode,
          loading: Object.values(nextByNode).some((b) => b.loading),
        };
      });

      updateNodeUsageCache(expectedNode, (prevCache) => {
        const mergedSnaps: Record<string, ProviderQuotaSnapshotDto> = {
          ...prevCache.snapshotsByProvider,
        };
        for (const snap of overview.providers) {
          const sk = accountScopeKey(snap.providerId, snap.accountId);
          if (sk) mergedSnaps[sk] = snap;
        }
        return {
          ...prevCache,
          overviewsByRange: {
            ...prevCache.overviewsByRange,
            [range]: overview,
          },
          snapshotsByProvider: mergedSnaps,
        };
      });
      return overview;
    } catch (err) {
      if (isStale()) return null;

      if (isUnimplementedError(err)) {
        clearUsageLocalCache(expectedNode);
        set((prev) => {
          const nextBucket: PerNodeUsageBucket = {
            ...createEmptyUsageBucket(range),
            unsupportedByOldDaemon: true,
          };
          const nextByNode = { ...prev.byNode, [expectedNode]: nextBucket };
          if (requireStillFocused || isFocused()) {
            return {
              byNode: nextByNode,
              overview: null,
              loading: Object.values(nextByNode).some((b) => b.loading),
              error: null,
              unsupportedByOldDaemon: true,
              quotaAlertsByProvider: {},
            };
          }
          return {
            byNode: nextByNode,
            loading: Object.values(nextByNode).some((b) => b.loading),
          };
        });
        return null;
      }

      const errorMsg = err instanceof Error ? err.message : String(err);
      set((prev) => {
        const prevBucket = prev.byNode[expectedNode] ?? createEmptyUsageBucket(range);
        const nextByNode = {
          ...prev.byNode,
          [expectedNode]: {
            ...prevBucket,
            loading: false,
            error: errorMsg,
            unsupportedByOldDaemon: false,
          },
        };
        if (requireStillFocused || isFocused()) {
          return {
            byNode: nextByNode,
            loading: Object.values(nextByNode).some((b) => b.loading),
            error: errorMsg,
            unsupportedByOldDaemon: false,
          };
        }
        return {
          byNode: nextByNode,
          loading: Object.values(nextByNode).some((b) => b.loading),
        };
      });
      return null;
    }
  };

  const refreshQuotaForNodeInternal = async (
    rawNodeId: string,
    providerId: string | undefined,
    force: boolean,
    accountId: string | undefined,
    requireStillFocused: boolean,
  ): Promise<RefreshProviderQuotaResult | null> => {
    const rawTarget = providerId?.trim() ?? '';
    const parsed = rawTarget ? parseUsageScopeKey(rawTarget) : { providerId: '', accountId: '' };
    const targetId = parsed.providerId;
    const explicitAccountId =
      accountId !== undefined
        ? accountId.trim()
        : rawTarget.includes('@')
          ? parsed.accountId
          : '';
    const trackKey = targetId
      ? explicitAccountId
        ? accountScopeKey(targetId, explicitAccountId)
        : targetId
      : '';

    const expectedNode = normalizeUsageNodeKey(rawNodeId);
    const client = getScopedUsageClient(expectedNode);
    const invoke =
      typeof client.refreshProviderQuota === 'function'
        ? (req: Parameters<typeof client.refreshProviderQuota>[0]) =>
            client.refreshProviderQuota(req)
        : typeof client.usage?.refreshQuota === 'function'
          ? (req: Parameters<typeof client.refreshProviderQuota>[0]) =>
              client.usage!.refreshQuota(req)
          : null;

    const isFocused = () => normalizeUsageNodeKey(resolveNodeKey()) === expectedNode;

    if (!invoke) {
      if (requireStillFocused || isFocused()) {
        set({ unsupportedByOldDaemon: true });
      }
      return null;
    }

    const myResetGen = storeResetGen;
    const myNodeResetGen = resetGenByNode.get(expectedNode) ?? 0;

    const isStale = () => {
      if (myResetGen !== storeResetGen) return true;
      if ((resetGenByNode.get(expectedNode) ?? 0) !== myNodeResetGen) return true;
      if (requireStillFocused && normalizeUsageNodeKey(resolveNodeKey()) !== expectedNode) {
        return true;
      }
      return false;
    };

    set((prev) => {
      const bucket = prev.byNode[expectedNode] ?? createEmptyUsageBucket(prev.activeRange);
      return {
        byNode: {
          ...prev.byNode,
          [expectedNode]: { ...bucket, refreshing: true, error: null },
        },
        ...(trackKey
          ? {
              refreshingIds: prev.refreshingIds.includes(trackKey)
                ? prev.refreshingIds
                : [...prev.refreshingIds, trackKey],
              error: null,
            }
          : { refreshingAll: true, error: null }),
      };
    });

    try {
      const raw = await invoke({
        providerId: targetId,
        ...(explicitAccountId ? { accountId: explicitAccountId } : {}),
        force,
      });
      if (isStale()) return null;

      const result = normalizeRefreshProviderQuota(raw);
      set((prev) => {
        const bucket = prev.byNode[expectedNode] ?? createEmptyUsageBucket(prev.activeRange);
        const nextBucketOverview = bucket.overview
          ? {
              ...bucket.overview,
              providers: mergeProviderSnapshots(bucket.overview.providers, result.providers),
              generatedAtUnixMs: Date.now(),
            }
          : bucket.overview;
        const nextBucketSnaps: Record<string, ProviderQuotaSnapshotDto> = {
          ...bucket.snapshotsByProvider,
        };
        const nextBucketDetails: Record<string, ProviderUsageDetailDto> = {
          ...bucket.detailByProvider,
        };
        const nextBucketAlerts: Record<string, QuotaAlertEntry> = {
          ...bucket.quotaAlertsByProvider,
        };

        for (const snap of result.providers) {
          const pid = snap.providerId.trim().toLowerCase();
          if (!pid) continue;
          const scopeKey = accountScopeKey(pid, snap.accountId);
          nextBucketSnaps[scopeKey] = snap;
          const existingBucketDetail =
            bucket.detailByProvider[scopeKey] ??
            (normalizeAccountId(snap.accountId) === DEFAULT_HARNESS_ACCOUNT_ID
              ? bucket.detailByProvider[snap.providerId]
              : undefined);
          if (existingBucketDetail) {
            nextBucketDetails[scopeKey] = { ...existingBucketDetail, snapshot: snap };
          }
          const alert = deriveProviderQuotaAlert(snap);
          if (alert) {
            nextBucketAlerts[scopeKey] = alert;
          } else {
            delete nextBucketAlerts[scopeKey];
          }
        }

        const nextBucket: PerNodeUsageBucket = {
          ...bucket,
          overview: nextBucketOverview,
          snapshotsByProvider: nextBucketSnaps,
          detailByProvider: nextBucketDetails,
          quotaAlertsByProvider: nextBucketAlerts,
          refreshing: false,
          unsupportedByOldDaemon: false,
          error: null,
        };
        const nextByNode = { ...prev.byNode, [expectedNode]: nextBucket };

        const shouldUpdateTopLevel = requireStillFocused || isFocused();
        const nextTopOverview =
          shouldUpdateTopLevel && prev.overview
            ? {
                ...prev.overview,
                providers: mergeProviderSnapshots(prev.overview.providers, result.providers),
                generatedAtUnixMs: Date.now(),
              }
            : prev.overview;

        let nextDetails = prev.detailByProvider;
        let detailsChanged = false;
        const nextSnapshots: Record<string, ProviderQuotaSnapshotDto> = {
          ...prev.snapshotsByProvider,
        };
        const nextAlerts: Record<string, QuotaAlertEntry> = { ...prev.quotaAlertsByProvider };

        for (const snap of result.providers) {
          const pid = snap.providerId.trim().toLowerCase();
          if (!pid) continue;
          const scopeKey = accountScopeKey(pid, snap.accountId);
          const nodeDetailKey = buildNodeProviderDetailKey(expectedNode, scopeKey);
          const existingNodeDetail = prev.detailByProvider[nodeDetailKey];
          if (existingNodeDetail) {
            if (!detailsChanged) {
              nextDetails = { ...prev.detailByProvider };
              detailsChanged = true;
            }
            (nextDetails as Record<string, ProviderUsageDetailDto>)[nodeDetailKey] = {
              ...existingNodeDetail,
              snapshot: snap,
            };
          }
          if (shouldUpdateTopLevel) {
            nextSnapshots[scopeKey] = snap;
            const existingDetail =
              prev.detailByProvider[scopeKey] ??
              (normalizeAccountId(snap.accountId) === DEFAULT_HARNESS_ACCOUNT_ID
                ? prev.detailByProvider[snap.providerId]
                : undefined);
            if (existingDetail) {
              if (!detailsChanged) {
                nextDetails = { ...prev.detailByProvider };
                detailsChanged = true;
              }
              (nextDetails as Record<string, ProviderUsageDetailDto>)[scopeKey] = {
                ...existingDetail,
                snapshot: snap,
              };
            }
            const alert = deriveProviderQuotaAlert(snap);
            if (alert) {
              nextAlerts[scopeKey] = alert;
            } else {
              delete nextAlerts[scopeKey];
            }
          }
        }

        const anyRefreshing = Object.values(nextByNode).some((b) => b.refreshing);
        return {
          byNode: nextByNode,
          overview: nextTopOverview,
          snapshotsByProvider: nextSnapshots,
          detailByProvider: nextDetails,
          quotaAlertsByProvider: nextAlerts,
          unsupportedByOldDaemon: false,
          error: null,
          ...(trackKey
            ? { refreshingIds: removeId(prev.refreshingIds, trackKey) }
            : { refreshingAll: anyRefreshing }),
        };
      });

      if (result.providers.length > 0) {
        if (requireStillFocused || isFocused()) {
          loadedNodeKey = expectedNode;
        }
        updateNodeUsageCache(expectedNode, (prevCache) => {
          const nextSnaps: Record<string, ProviderQuotaSnapshotDto> = {
            ...prevCache.snapshotsByProvider,
          };
          for (const snap of result.providers) {
            const sk = accountScopeKey(snap.providerId, snap.accountId);
            if (sk) nextSnaps[sk] = snap;
          }
          const nextOverviews: Partial<Record<UsageTimeRangeKey, UsageOverviewDto>> = {};
          for (const r of USAGE_TIME_RANGE_KEYS) {
            const ov = prevCache.overviewsByRange[r];
            if (ov) {
              nextOverviews[r] = {
                ...ov,
                providers: mergeProviderSnapshots(ov.providers, result.providers),
                generatedAtUnixMs: Date.now(),
              };
            }
          }
          const nextCachedDetails: Record<string, ProviderUsageDetailDto> = {
            ...prevCache.detailsByKey,
          };
          for (const [dKey, detail] of Object.entries(prevCache.detailsByKey)) {
            if (!detail.snapshot?.providerId) continue;
            const snapScope = accountScopeKey(detail.snapshot.providerId, detail.snapshot.accountId);
            const updatedSnap = nextSnaps[snapScope];
            if (updatedSnap) {
              nextCachedDetails[dKey] = { ...detail, snapshot: updatedSnap };
            }
          }
          return {
            ...prevCache,
            overviewsByRange: nextOverviews,
            snapshotsByProvider: nextSnaps,
            detailsByKey: nextCachedDetails,
          };
        });
      }
      return result;
    } catch (err) {
      if (isStale()) return null;

      if (isUnimplementedError(err)) {
        set((prev) => {
          const bucket = prev.byNode[expectedNode] ?? createEmptyUsageBucket(prev.activeRange);
          const nextByNode = {
            ...prev.byNode,
            [expectedNode]: { ...bucket, refreshing: false, unsupportedByOldDaemon: true, error: null },
          };
          return {
            byNode: nextByNode,
            ...(requireStillFocused || isFocused()
              ? { unsupportedByOldDaemon: true, error: null }
              : {}),
            ...(trackKey
              ? { refreshingIds: removeId(prev.refreshingIds, trackKey) }
              : { refreshingAll: Object.values(nextByNode).some((b) => b.refreshing) }),
          };
        });
        return null;
      }

      const errorMsg = err instanceof Error ? err.message : String(err);
      set((prev) => {
        const bucket = prev.byNode[expectedNode] ?? createEmptyUsageBucket(prev.activeRange);
        const nextByNode = {
          ...prev.byNode,
          [expectedNode]: { ...bucket, refreshing: false, error: errorMsg },
        };
        return {
          byNode: nextByNode,
          ...(requireStillFocused || isFocused() ? { error: errorMsg } : {}),
          ...(trackKey
            ? { refreshingIds: removeId(prev.refreshingIds, trackKey) }
            : { refreshingAll: Object.values(nextByNode).some((b) => b.refreshing) }),
        };
      });
      return null;
    }
  };

  return {
    byNode: {},
    overview: null,
    activeRange: '7d',
    chartMetric: 'tokens',
    selectedProviderId: null,
    selectedProviderNodeId: null,
    detailByProvider: {},
    snapshotsByProvider: {},
    loading: false,
    error: null,
    unsupportedByOldDaemon: false,
    detailLoadingProviderId: null,
    detailError: null,
    refreshingIds: [],
    refreshingAll: false,
    quotaAlertsByProvider: {},

    setActiveRange: (range) => {
      set({ activeRange: range });
      const conn = useConnectionStore.getState();
      if (conn.devices.length > 0 && conn.viewScope === 'all') {
        void get().loadForScope('all', range);
      } else {
        void get().loadOverview(range);
      }
      const selected = get().selectedProviderId;
      if (selected) {
        void get().loadProviderDetail(selected, range, undefined, get().selectedProviderNodeId ?? undefined);
      }
    },

    setChartMetric: (metric) => {
      set({ chartMetric: metric });
    },

    setSelectedProviderId: (providerId, nodeId) => {
      const trimmed = providerId?.trim() || null;
      const cleanNode = nodeId?.trim() || null;
      set({
        selectedProviderId: trimmed,
        selectedProviderNodeId: trimmed ? cleanNode : null,
        detailError: null,
      });
    },

    hydrateFromCache: (overrideRange, overrideNodeKey) => {
      const range = overrideRange ?? get().activeRange;
      const nodeKey = normalizeUsageNodeKey(overrideNodeKey ?? resolveNodeKey());
      const bundle = readNormalizedNodeBundle(nodeKey);
      if (!bundle) return false;

      const cachedOverview = bundle.overviewsByRange[range] ?? null;
      const hasSnapshots = Object.keys(bundle.snapshotsByProvider).length > 0;
      if (!cachedOverview && !hasSnapshots) return false;

      const sameNode = loadedNodeKey === nodeKey;
      loadedNodeKey = nodeKey;
      set((prev) => {
        const nextSnapshots: Record<string, ProviderQuotaSnapshotDto> = {
          ...bundle.snapshotsByProvider,
          ...(sameNode ? prev.snapshotsByProvider : {}),
        };
        if (cachedOverview) {
          for (const snap of cachedOverview.providers) {
            const sk = accountScopeKey(snap.providerId, snap.accountId);
            if (sk && !nextSnapshots[sk]) {
              nextSnapshots[sk] = snap;
            }
          }
        }
        const nextDetails: Record<string, ProviderUsageDetailDto> = sameNode
          ? { ...prev.detailByProvider }
          : {};
        const rangePrefix = `${range}::`;
        for (const [dKey, detail] of Object.entries(bundle.detailsByKey)) {
          if (!dKey.startsWith(rangePrefix)) continue;
          const scopeKey = dKey.slice(rangePrefix.length);
          if (scopeKey && !nextDetails[scopeKey]) {
            nextDetails[scopeKey] = detail;
          }
        }
        const alertSource = cachedOverview
          ? cachedOverview.providers
          : Object.values(nextSnapshots);
        const nextAlerts =
          alertSource.length > 0
            ? buildQuotaAlertsMap(alertSource)
            : prev.quotaAlertsByProvider;
        const prevBucket = prev.byNode[nodeKey] ?? createEmptyUsageBucket(range);
        return {
          byNode: {
            ...prev.byNode,
            [nodeKey]: {
              ...prevBucket,
              overview: cachedOverview ?? prevBucket.overview,
              snapshotsByProvider: nextSnapshots,
              detailByProvider: nextDetails,
              quotaAlertsByProvider: nextAlerts,
              range,
              unsupportedByOldDaemon: false,
            },
          },
          activeRange: range,
          overview: cachedOverview ?? (sameNode ? prev.overview : null),
          snapshotsByProvider: nextSnapshots,
          detailByProvider: nextDetails,
          quotaAlertsByProvider: nextAlerts,
          unsupportedByOldDaemon: false,
        };
      });
      return true;
    },

    loadForNode: async (nodeId, overrideRange) => {
      return loadOverviewForNodeInternal(nodeId, overrideRange, false);
    },

    loadForScope: async (scope, overrideRange) => {
      const range = overrideRange ?? get().activeRange;
      const cleanScope = scope.trim() || 'all';
      if (cleanScope !== 'all') {
        return loadOverviewForNodeInternal(cleanScope, range, false);
      }
      const connected = useConnectionStore.getState().getConnectedDevices();
      if (connected.length === 0) {
        return loadOverviewForNodeInternal(resolveNodeKey(), range, true);
      }
      set({ activeRange: range, loading: true, error: null });
      await Promise.allSettled(
        connected.map((device) => loadOverviewForNodeInternal(device.deviceId, range, false)),
      );
      const aggregated = get().getAggregatedOverviewForScope('all');
      set((prev) => ({
        loading: Object.values(prev.byNode).some((b) => b.loading),
      }));
      return aggregated;
    },

    loadOverview: async (overrideRange) => {
      return loadOverviewForNodeInternal(resolveNodeKey(), overrideRange, true);
    },

    refreshQuotaForScope: async (scope, req) => {
      const cleanTarget = req?.targetNodeId?.trim();
      if (cleanTarget && cleanTarget !== 'all') {
        return refreshQuotaForNodeInternal(
          cleanTarget,
          req?.providerId,
          Boolean(req?.force),
          req?.accountId,
          false,
        );
      }

      const cleanScope = scope.trim() || 'all';
      if (cleanScope !== 'all') {
        return refreshQuotaForNodeInternal(
          cleanScope,
          req?.providerId,
          Boolean(req?.force),
          req?.accountId,
          false,
        );
      }

      const connected = useConnectionStore.getState().getConnectedDevices();
      if (connected.length === 0) {
        return refreshQuotaForNodeInternal(
          resolveNodeKey(),
          req?.providerId,
          Boolean(req?.force),
          req?.accountId,
          true,
        );
      }

      set({ refreshingAll: true, error: null });
      const results = await Promise.allSettled(
        connected.map((device) =>
          refreshQuotaForNodeInternal(
            device.deviceId,
            req?.providerId,
            Boolean(req?.force),
            req?.accountId,
            false,
          ),
        ),
      );
      const providers: ProviderQuotaSnapshotDto[] = [];
      let refreshedCount = 0;
      let skippedCooldownCount = 0;
      for (const settled of results) {
        if (settled.status === 'fulfilled' && settled.value) {
          providers.push(...settled.value.providers);
          refreshedCount += settled.value.refreshedCount;
          skippedCooldownCount += settled.value.skippedCooldownCount;
        }
      }
      set((prev) => ({
        refreshingAll: Object.values(prev.byNode).some((b) => b.refreshing),
      }));
      return { providers, refreshedCount, skippedCooldownCount };
    },

    refreshQuota: async (providerId, force = false, accountId, targetNodeId) => {
      const explicitNode = targetNodeId?.trim();
      return refreshQuotaForNodeInternal(
        explicitNode || resolveNodeKey(),
        providerId,
        force,
        accountId,
        !explicitNode,
      );
    },

    ensureProviderQuota: async (providerId, options) => {
      const pid = providerId.trim().toLowerCase();
      if (!pid) return null;
      const aid = normalizeAccountId(options?.accountId);
      const scopeKey = accountScopeKey(pid, aid);
      const explicitNode = options?.nodeId?.trim();
      const nodeKey = normalizeUsageNodeKey(explicitNode || resolveNodeKey());
      const state = get();
      const bucket = state.byNode[nodeKey];
      if (bucket ? bucket.unsupportedByOldDaemon : state.unsupportedByOldDaemon) return null;

      let existing =
        bucket?.snapshotsByProvider[scopeKey] ??
        state.snapshotsByProvider[scopeKey] ??
        bucket?.overview?.providers.find(
          (p) => accountScopeKey(p.providerId, p.accountId) === scopeKey,
        ) ??
        state.overview?.providers.find(
          (p) => accountScopeKey(p.providerId, p.accountId) === scopeKey,
        ) ??
        null;

      if (!existing) {
        const cachedBundle = readNormalizedNodeBundle(nodeKey);
        const cachedSnap = cachedBundle?.snapshotsByProvider[scopeKey] ?? null;
        if (cachedSnap) {
          existing = cachedSnap;
          if (!explicitNode || normalizeUsageNodeKey(resolveNodeKey()) === nodeKey) {
            loadedNodeKey = nodeKey;
          }
          set((prev) => {
            const alert = deriveProviderQuotaAlert(cachedSnap);
            const nextAlerts = { ...prev.quotaAlertsByProvider };
            if (alert) nextAlerts[scopeKey] = alert;
            const prevB = prev.byNode[nodeKey] ?? createEmptyUsageBucket(prev.activeRange);
            const nextBAlerts = { ...prevB.quotaAlertsByProvider };
            if (alert) nextBAlerts[scopeKey] = alert;
            return {
              byNode: {
                ...prev.byNode,
                [nodeKey]: {
                  ...prevB,
                  snapshotsByProvider: { ...prevB.snapshotsByProvider, [scopeKey]: cachedSnap },
                  quotaAlertsByProvider: nextBAlerts,
                },
              },
              snapshotsByProvider: {
                ...prev.snapshotsByProvider,
                [scopeKey]: cachedSnap,
              },
              quotaAlertsByProvider: nextAlerts,
            };
          });
        }
      }

      const force = Boolean(options?.force);
      const now = Date.now();

      if (existing && !force) {
        if (existing.supportKind === 'pay_as_you_go' || existing.supportKind === 'local_only') {
          return existing;
        }
        const hasResetWindow = existing.windows.some(
          (w) => w.resetsAtUnixMs > 0 && w.resetsAtUnixMs <= now,
        );
        if (!hasResetWindow && existing.cooldownUntilUnixMs > now) {
          return existing;
        }
        const maxAgeMs = options?.maxAgeMs ?? QUOTA_OPEN_AUTO_REFRESH_AGE_MS;
        const isStaleByAge =
          maxAgeMs <= 0 ||
          existing.fetchedAtUnixMs <= 0 ||
          now - existing.fetchedAtUnixMs >= maxAgeMs;
        if (!hasResetWindow && !isStaleByAge) {
          return existing;
        }
      }

      if (
        state.refreshingIds.includes(scopeKey) ||
        state.refreshingIds.includes(pid) ||
        state.refreshingAll
      ) {
        return existing;
      }

      const res = await get().refreshQuota(
        pid,
        force,
        options?.accountId !== undefined ? aid : undefined,
        explicitNode || undefined,
      );
      if (!res) {
        return get().byNode[nodeKey]?.snapshotsByProvider[scopeKey] ??
          get().snapshotsByProvider[scopeKey] ??
          existing;
      }
      return (
        res.providers.find((p) => accountScopeKey(p.providerId, p.accountId) === scopeKey) ??
        get().byNode[nodeKey]?.snapshotsByProvider[scopeKey] ??
        get().snapshotsByProvider[scopeKey] ??
        existing
      );
    },

    invalidateProvider: (providerId, accountId, nodeId) => {
      const pid = providerId.trim().toLowerCase();
      if (!pid) return;
      const targetAid = accountId ? normalizeAccountId(accountId) : null;
      const targetKey = targetAid ? accountScopeKey(pid, targetAid) : null;
      const matchesTarget = (key: string) => {
        if (targetKey) {
          return key.toLowerCase() === targetKey;
        }
        const lower = key.toLowerCase();
        return lower === pid || lower.startsWith(`${pid}@`);
      };

      const nodeKey = normalizeUsageNodeKey(nodeId || resolveNodeKey());
      const isFocused = normalizeUsageNodeKey(resolveNodeKey()) === nodeKey;

      set((prev) => {
        const nextByNode = { ...prev.byNode };
        const bucket = prev.byNode[nodeKey];
        if (bucket) {
          const bSnaps: Record<string, ProviderQuotaSnapshotDto> = {};
          for (const [k, v] of Object.entries(bucket.snapshotsByProvider)) {
            if (!matchesTarget(k)) bSnaps[k] = v;
          }
          const bDetails: Record<string, ProviderUsageDetailDto> = {};
          for (const [k, v] of Object.entries(bucket.detailByProvider)) {
            if (!matchesTarget(k)) bDetails[k] = v;
          }
          const bAlerts: Record<string, QuotaAlertEntry> = {};
          for (const [k, v] of Object.entries(bucket.quotaAlertsByProvider)) {
            if (!matchesTarget(k)) bAlerts[k] = v;
          }
          nextByNode[nodeKey] = {
            ...bucket,
            snapshotsByProvider: bSnaps,
            detailByProvider: bDetails,
            quotaAlertsByProvider: bAlerts,
            overview: bucket.overview
              ? {
                  ...bucket.overview,
                  providers: bucket.overview.providers.filter(
                    (p) => !matchesTarget(accountScopeKey(p.providerId, p.accountId)),
                  ),
                }
              : bucket.overview,
          };
        }

        if (!isFocused) {
          return { byNode: nextByNode };
        }

        const nextSnapshots: Record<string, ProviderQuotaSnapshotDto> = {};
        for (const [k, v] of Object.entries(prev.snapshotsByProvider)) {
          if (!matchesTarget(k)) nextSnapshots[k] = v;
        }
        const nextDetails: Record<string, ProviderUsageDetailDto> = {};
        for (const [k, v] of Object.entries(prev.detailByProvider)) {
          const bare = k.includes('::') ? k.slice(k.indexOf('::') + 2) : k;
          if (!matchesTarget(bare)) nextDetails[k] = v;
        }
        const nextAlerts: Record<string, QuotaAlertEntry> = {};
        for (const [k, v] of Object.entries(prev.quotaAlertsByProvider)) {
          if (!matchesTarget(k)) nextAlerts[k] = v;
        }
        const nextOverview = prev.overview
          ? {
              ...prev.overview,
              providers: prev.overview.providers.filter(
                (p) => !matchesTarget(accountScopeKey(p.providerId, p.accountId)),
              ),
            }
          : prev.overview;
        return {
          byNode: nextByNode,
          snapshotsByProvider: nextSnapshots,
          detailByProvider: nextDetails,
          quotaAlertsByProvider: nextAlerts,
          overview: nextOverview,
        };
      });

      updateNodeUsageCache(nodeKey, (prevCache) => {
        const nextSnaps: Record<string, ProviderQuotaSnapshotDto> = {};
        for (const [k, v] of Object.entries(prevCache.snapshotsByProvider)) {
          if (!matchesTarget(k)) nextSnaps[k] = v;
        }
        const nextDetails: Record<string, ProviderUsageDetailDto> = {};
        for (const [dKey, v] of Object.entries(prevCache.detailsByKey)) {
          const sep = dKey.indexOf('::');
          const scopePart = sep >= 0 ? dKey.slice(sep + 2) : dKey;
          if (!matchesTarget(scopePart)) nextDetails[dKey] = v;
        }
        const nextOverviews: Partial<Record<UsageTimeRangeKey, UsageOverviewDto>> = {};
        for (const r of USAGE_TIME_RANGE_KEYS) {
          const ov = prevCache.overviewsByRange[r];
          if (ov) {
            nextOverviews[r] = {
              ...ov,
              providers: ov.providers.filter(
                (p) => !matchesTarget(accountScopeKey(p.providerId, p.accountId)),
              ),
            };
          }
        }
        return {
          ...prevCache,
          overviewsByRange: nextOverviews,
          snapshotsByProvider: nextSnaps,
          detailsByKey: nextDetails,
        };
      });
    },

    loadProviderDetail: async (
      providerIdOrScopeKey,
      overrideRange,
      explicitAccountId,
      targetNodeId,
    ) => {
      const trimmed = providerIdOrScopeKey.trim();
      if (!trimmed) return null;
      const parsed = parseUsageScopeKey(trimmed);
      const providerId = parsed.providerId;
      const accountId =
        explicitAccountId !== undefined
          ? normalizeAccountId(explicitAccountId)
          : trimmed.includes('@')
            ? parsed.accountId
            : '';
      const scopeKey = accountId ? accountScopeKey(providerId, accountId) : providerId;

      const range = overrideRange ?? get().activeRange;
      const explicitNode = targetNodeId?.trim();
      const expectedNode = normalizeUsageNodeKey(explicitNode || resolveNodeKey());
      const client = getScopedUsageClient(expectedNode);
      const invoke =
        typeof client.getProviderUsageDetail === 'function'
          ? (req: Parameters<typeof client.getProviderUsageDetail>[0]) =>
              client.getProviderUsageDetail(req)
          : typeof client.usage?.getProviderDetail === 'function'
            ? (req: Parameters<typeof client.getProviderUsageDetail>[0]) =>
                client.usage!.getProviderDetail(req)
            : null;

      if (!invoke) {
        set({
          detailLoadingProviderId: null,
          detailError: null,
          unsupportedByOldDaemon: true,
        });
        return null;
      }

      const gen = ++detailGen;
      const nodeGen = nextMapGen(detailGenByNode, expectedNode);
      const myStoreReset = storeResetGen;
      const myNodeReset = resetGenByNode.get(expectedNode) ?? 0;

      const isStale = () => {
        if (myStoreReset !== storeResetGen) return true;
        if ((resetGenByNode.get(expectedNode) ?? 0) !== myNodeReset) return true;
        if (detailGenByNode.get(expectedNode) !== nodeGen) return true;
        if (!explicitNode && (gen !== detailGen || normalizeUsageNodeKey(resolveNodeKey()) !== expectedNode)) {
          return true;
        }
        return false;
      };

      const cachedDetail = readCachedProviderUsageDetail(expectedNode, range, scopeKey);
      const nodeDetailKey = buildNodeProviderDetailKey(expectedNode, scopeKey);
      set((prev) => ({
        detailLoadingProviderId: scopeKey,
        detailError: null,
        ...(cachedDetail
          ? {
              detailByProvider: {
                ...prev.detailByProvider,
                [scopeKey]: cachedDetail,
                [nodeDetailKey]: cachedDetail,
              },
            }
          : {}),
      }));

      try {
        const raw = await invoke({
          providerId,
          ...(accountId ? { accountId } : {}),
          range,
          tzOffsetMinutes: -new Date().getTimezoneOffset(),
        });
        if (isStale()) return null;

        const detail = normalizeProviderUsageDetail(raw);
        const isFocused = normalizeUsageNodeKey(resolveNodeKey()) === expectedNode;
        if (isFocused) {
          loadedNodeKey = expectedNode;
        }

        set((prev) => {
          const prevBucket = prev.byNode[expectedNode] ?? createEmptyUsageBucket(range);
          const nextBucketDetails: Record<string, ProviderUsageDetailDto> = {
            ...prevBucket.detailByProvider,
            [scopeKey]: detail,
          };
          const nextBucketSnaps: Record<string, ProviderQuotaSnapshotDto> = {
            ...prevBucket.snapshotsByProvider,
          };
          const nextBucketAlerts: Record<string, QuotaAlertEntry> = {
            ...prevBucket.quotaAlertsByProvider,
          };
          let nextBucketOverview = prevBucket.overview;

          const nextAlerts: Record<string, QuotaAlertEntry> = { ...prev.quotaAlertsByProvider };
          const nextSnapshots: Record<string, ProviderQuotaSnapshotDto> = {
            ...prev.snapshotsByProvider,
          };
          let nextOverview = prev.overview;

          if (detail.snapshot && detail.snapshot.providerId) {
            const snapKey = accountScopeKey(detail.snapshot.providerId, detail.snapshot.accountId);
            if (snapKey) {
              nextBucketSnaps[snapKey] = detail.snapshot;
              if (isFocused) nextSnapshots[snapKey] = detail.snapshot;
            }
            const alert = deriveProviderQuotaAlert(detail.snapshot);
            if (alert) {
              nextBucketAlerts[snapKey] = alert;
              if (isFocused) nextAlerts[snapKey] = alert;
            } else {
              delete nextBucketAlerts[snapKey];
              if (isFocused) delete nextAlerts[snapKey];
            }
            if (prevBucket.overview) {
              nextBucketOverview = {
                ...prevBucket.overview,
                providers: mergeProviderSnapshots(prevBucket.overview.providers, [detail.snapshot]),
              };
            }
            if (isFocused && prev.overview) {
              nextOverview = {
                ...prev.overview,
                providers: mergeProviderSnapshots(prev.overview.providers, [detail.snapshot]),
              };
            }
          }

          return {
            byNode: {
              ...prev.byNode,
              [expectedNode]: {
                ...prevBucket,
                overview: nextBucketOverview,
                detailByProvider: nextBucketDetails,
                snapshotsByProvider: nextBucketSnaps,
                quotaAlertsByProvider: nextBucketAlerts,
                unsupportedByOldDaemon: false,
              },
            },
            detailByProvider: {
              ...prev.detailByProvider,
              [scopeKey]: detail,
              [nodeDetailKey]: detail,
            },
            snapshotsByProvider: nextSnapshots,
            overview: nextOverview,
            quotaAlertsByProvider: nextAlerts,
            detailLoadingProviderId: null,
            detailError: null,
            unsupportedByOldDaemon: false,
          };
        });

        updateNodeUsageCache(expectedNode, (prevCache) => {
          const nextSnaps = { ...prevCache.snapshotsByProvider };
          const nextOverviews = { ...prevCache.overviewsByRange };
          if (detail.snapshot?.providerId) {
            const snapKey = accountScopeKey(detail.snapshot.providerId, detail.snapshot.accountId);
            if (snapKey) nextSnaps[snapKey] = detail.snapshot;
            for (const r of USAGE_TIME_RANGE_KEYS) {
              const ov = nextOverviews[r];
              if (ov) {
                nextOverviews[r] = {
                  ...ov,
                  providers: mergeProviderSnapshots(ov.providers, [detail.snapshot]),
                };
              }
            }
          }
          return {
            ...prevCache,
            overviewsByRange: nextOverviews,
            snapshotsByProvider: nextSnaps,
            detailsByKey: {
              ...prevCache.detailsByKey,
              [makeDetailCacheKey(range, scopeKey)]: detail,
            },
          };
        });
        return detail;
      } catch (err) {
        if (isStale()) return null;
        if (isUnimplementedError(err)) {
          set({
            detailLoadingProviderId: null,
            detailError: null,
            unsupportedByOldDaemon: true,
          });
          return null;
        }
        set({
          detailLoadingProviderId: null,
          detailError: err instanceof Error ? err.message : String(err),
        });
        return null;
      }
    },

    getAggregatedOverviewForScope: (scope) => {
      const state = get();
      const conn = useConnectionStore.getState();
      const cleanScope =
        (scope ?? (conn.devices.length > 0 ? conn.viewScope : resolveNodeKey())).trim() || 'all';

      if (cleanScope !== 'all') {
        const bucket = state.byNode[cleanScope];
        if (!bucket?.overview) return null;
        const ref = resolveUsageDeviceRef(cleanScope);
        return aggregateUsageOverviews([{ ...ref, overview: bucket.overview }]);
      }

      const entries: UsageOverviewAggregationEntry[] = [];
      const hasDevices = conn.devices.length > 0;
      for (const [nodeId, bucket] of Object.entries(state.byNode)) {
        if (!bucket.overview) continue;
        if (hasDevices && conn.devicesById[nodeId] && !isDeviceLive(conn.devicesById[nodeId])) {
          continue;
        }
        const ref = resolveUsageDeviceRef(nodeId);
        entries.push({ ...ref, overview: bucket.overview });
      }
      if (entries.length === 0) return null;
      return aggregateUsageOverviews(entries);
    },

    applyQuotaThresholdNotice: (rawNotice) => {
      const notice = normalizeQuotaThresholdNotice(rawNotice);
      const providerId = notice.providerId.trim();
      if (!providerId) return;
      const scopeKey = accountScopeKey(providerId, notice.accountId);

      const level = resolveNoticeAlertLevel(notice);
      set((prev) => {
        const existing = prev.quotaAlertsByProvider[scopeKey];
        if (!level) {
          if (!existing) return prev;
          const next = { ...prev.quotaAlertsByProvider };
          delete next[scopeKey];
          return { quotaAlertsByProvider: next };
        }
        const nextEntry: QuotaAlertEntry = {
          providerId,
          accountId: normalizeAccountId(notice.accountId),
          accountLabel: notice.accountLabel || existing?.accountLabel || '',
          displayName: notice.displayName || existing?.displayName || providerId,
          windowId: notice.windowId || existing?.windowId || '',
          usedPercent: notice.usedPercent,
          resetsAtUnixMs: notice.resetsAtUnixMs || existing?.resetsAtUnixMs || 0,
          level,
        };
        return {
          quotaAlertsByProvider: {
            ...prev.quotaAlertsByProvider,
            [scopeKey]: nextEntry,
          },
        };
      });
    },

    handleNotice: (frame) => {
      const explicitNodeId = frame.nodeId?.trim();
      if (
        (frame.payload === 'quotaThreshold' || Boolean(frame.quotaThreshold)) &&
        frame.quotaThreshold
      ) {
        const notice = normalizeQuotaThresholdNotice(frame.quotaThreshold);
        get().applyQuotaThresholdNotice(notice);
        if (notice.providerId) {
          void get().ensureProviderQuota(notice.providerId, {
            accountId: notice.accountId,
            force: false,
            maxAgeMs: 0,
            ...(explicitNodeId ? { nodeId: explicitNodeId } : {}),
          });
        }
      } else if (
        (frame.payload === 'harnessCatalogChanged' || Boolean(frame.harnessCatalogChanged)) &&
        frame.harnessCatalogChanged
      ) {
        const action = (frame.harnessCatalogChanged.action || '').trim().toLowerCase();
        const pid = (frame.harnessCatalogChanged.providerId || '').trim().toLowerCase();
        const aid = (frame.harnessCatalogChanged.accountId || '').trim().toLowerCase();
        if (
          pid &&
          (action === 'auth_updated' ||
            action === 'logged_out' ||
            action === 'account_updated' ||
            action === 'migrated_to_system')
        ) {
          get().invalidateProvider(pid, aid || undefined, explicitNodeId || undefined);
        }
      }
    },

    resetNode: (nodeId) => {
      const clean = nodeId.trim();
      if (!clean) return;
      nextMapGen(overviewGenByNode, clean);
      nextMapGen(detailGenByNode, clean);
      nextMapGen(resetGenByNode, clean);
      if (loadedNodeKey === clean) {
        loadedNodeKey = '';
      }

      set((prev) => {
        if (!(clean in prev.byNode) && prev.selectedProviderNodeId !== clean) {
          return prev;
        }
        const nextByNode = { ...prev.byNode };
        delete nextByNode[clean];

        const nextDetails: Record<string, ProviderUsageDetailDto> = {};
        const nodePrefix = `${clean}::`;
        for (const [k, v] of Object.entries(prev.detailByProvider)) {
          if (!k.startsWith(nodePrefix)) {
            nextDetails[k] = v;
          }
        }

        const wasFocused = normalizeUsageNodeKey(resolveNodeKey()) === clean;
        const wasSelectedNode = prev.selectedProviderNodeId === clean;

        if (!wasFocused) {
          return {
            byNode: nextByNode,
            detailByProvider: nextDetails,
            ...(wasSelectedNode
              ? { selectedProviderId: null, selectedProviderNodeId: null, detailError: null }
              : {}),
            loading: Object.values(nextByNode).some((b) => b.loading),
            refreshingAll: Object.values(nextByNode).some((b) => b.refreshing),
          };
        }

        return {
          byNode: nextByNode,
          overview: null,
          detailByProvider: nextDetails,
          snapshotsByProvider: {},
          quotaAlertsByProvider: {},
          loading: Object.values(nextByNode).some((b) => b.loading),
          refreshingAll: Object.values(nextByNode).some((b) => b.refreshing),
          error: null,
          unsupportedByOldDaemon: false,
          ...(wasSelectedNode
            ? { selectedProviderId: null, selectedProviderNodeId: null, detailError: null }
            : {}),
        };
      });
    },

    reset: () => {
      overviewGen += 1;
      detailGen += 1;
      storeResetGen += 1;
      loadedNodeKey = '';
      overviewGenByNode.clear();
      detailGenByNode.clear();
      resetGenByNode.clear();
      set({
        byNode: {},
        overview: null,
        activeRange: '7d',
        chartMetric: 'tokens',
        selectedProviderId: null,
        selectedProviderNodeId: null,
        detailByProvider: {},
        snapshotsByProvider: {},
        loading: false,
        error: null,
        unsupportedByOldDaemon: false,
        detailLoadingProviderId: null,
        detailError: null,
        refreshingIds: [],
        refreshingAll: false,
        quotaAlertsByProvider: {},
      });
    },
  };
});

/**
 * `[Renderer]` 幽篁「用量与订阅额度」（Usage）状态库：已登录助手配额快照、本地 SQLite 聚合趋势、
 * 单助手详情抽屉与侧栏/底栏原子预警水位（`design/0056`）。
 *
 * @remarks
 * - 全部异步加载均维护 `(nodeKey, requestGen)` 单调代次守卫，防止快速切换设备或切时间窗时旧回包污染状态（`incidents/0008`）；
 * - 连接旧版 Daemon 遇到 `UNIMPLEMENTED`（gRPC 12 / HTTP 404 / 501）时优雅降级置位 `unsupportedByOldDaemon: true`，零报错弹窗；
 * - `quotaAlertsByProvider` 同时由 `overview.providers` 窗口水位（`>= 75%`）与实时 `WatchNotices` `quotaThreshold` 帧维护，
 *   供 `SidebarPanel` 与 `SessionContextStrip` 原子订阅而不触发整树重渲染。
 */

import { create } from 'zustand';
import {
  accountScopeKey,
  DEFAULT_HARNESS_ACCOUNT_ID,
  normalizeAccountId,
  normalizeProviderUsageDetail,
  normalizeQuotaThresholdNotice,
  normalizeRefreshProviderQuota,
  normalizeUsageOverview,
  type NoticeFrame__Output,
  type ProviderQuotaSnapshotDto,
  type ProviderUsageDetailDto,
  type QuotaAlertLevel,
  type QuotaThresholdNoticeDto,
  type RefreshProviderQuotaResult,
  type UsageOverviewDto,
  type UsageTimeRangeKey,
} from '@shared/types/index';
import { getVerdorClient } from '@/platform/runtime';
import { useConnectionStore } from './connection.store';

// ==============================
// 导出类型定义与纯水位推导辅助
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

/** 用量与订阅额度状态库契约。 */
export interface UsageStoreState {
  readonly overview: UsageOverviewDto | null;
  readonly activeRange: UsageTimeRangeKey;
  readonly chartMetric: UsageChartMetric;
  /** 当前右侧详情抽屉选中的作用域键（`providerId` 或 `${providerId}@${accountId}`）。 */
  readonly selectedProviderId: string | null;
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
  setSelectedProviderId: (providerIdOrScopeKey: string | null) => void;
  /** 从前端本地持久化缓存即时恢复指定节点与时间范围的用量快照（SWR 首帧防闪白）。 */
  hydrateFromCache: (overrideRange?: UsageTimeRangeKey, overrideNodeKey?: string) => boolean;
  loadOverview: (overrideRange?: UsageTimeRangeKey) => Promise<UsageOverviewDto | null>;
  refreshQuota: (
    providerId?: string,
    force?: boolean,
    accountId?: string,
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
    },
  ) => Promise<ProviderQuotaSnapshotDto | null>;
  /** 认证切换、账号改名或登出时立即清除指定助手（或单账号）的本地缓存、详情与告警，防止旧数字闪现。 */
  invalidateProvider: (providerId: string, accountId?: string) => void;
  loadProviderDetail: (
    providerIdOrScopeKey: string,
    overrideRange?: UsageTimeRangeKey,
    accountId?: string,
  ) => Promise<ProviderUsageDetailDto | null>;
  applyQuotaThresholdNotice: (notice: QuotaThresholdNoticeDto | Record<string, unknown>) => void;
  handleNotice: (frame: NoticeFrame__Output) => void;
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

function resolveNodeKey(): string {
  const conn = useConnectionStore.getState();
  return conn.activeNodeId || conn.connection.endpointAddress || 'default';
}

function normalizeUsageNodeKey(nodeKey?: string | null): string {
  const trimmed = (nodeKey ?? '').trim();
  return trimmed || 'default';
}

function makeDetailCacheKey(range: UsageTimeRangeKey, scopeKey: string): string {
  return `${range}::${scopeKey.trim().toLowerCase()}`;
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
    for (const r of ['7d', '30d', 'all'] as const) {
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
      // 复用 normalizeUsageOverview 内部同源归一化语义通过单元素数组安全恢复快照字段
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
  // BUG 0115：忠实采信 Daemon 权威下发的配额告警级别，仅在旧版服务端缺省 level 时才按百分比回落。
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

export const useUsageStore = create<UsageStoreState>((set, get) => ({
  overview: null,
  activeRange: '7d',
  chartMetric: 'tokens',
  selectedProviderId: null,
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
    void get().loadOverview(range);
    const selected = get().selectedProviderId;
    if (selected) {
      void get().loadProviderDetail(selected, range);
    }
  },

  setChartMetric: (metric) => {
    set({ chartMetric: metric });
  },

  setSelectedProviderId: (providerId) => {
    const trimmed = providerId?.trim() || null;
    set({ selectedProviderId: trimmed, detailError: null });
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
      return {
        activeRange: range,
        overview: cachedOverview ?? (sameNode ? prev.overview : null),
        snapshotsByProvider: nextSnapshots,
        detailByProvider: nextDetails,
        quotaAlertsByProvider:
          alertSource.length > 0
            ? buildQuotaAlertsMap(alertSource)
            : prev.quotaAlertsByProvider,
        unsupportedByOldDaemon: false,
      };
    });
    return true;
  },

  loadOverview: async (overrideRange) => {
    const range = overrideRange ?? get().activeRange;
    const client = getVerdorClient();
    const invoke =
      typeof client.getUsageOverview === 'function'
        ? (req: Parameters<typeof client.getUsageOverview>[0]) => client.getUsageOverview(req)
        : typeof client.usage?.getOverview === 'function'
          ? (req: Parameters<typeof client.getUsageOverview>[0]) => client.usage!.getOverview(req)
          : null;

    if (!invoke) {
      set({
        overview: null,
        activeRange: range,
        loading: false,
        error: null,
        unsupportedByOldDaemon: true,
        quotaAlertsByProvider: {},
      });
      return null;
    }

    const gen = ++overviewGen;
    const expectedNode = resolveNodeKey();
    const cachedBundle = readNormalizedNodeBundle(expectedNode);
    const cachedOverview = cachedBundle?.overviewsByRange[range] ?? null;
    const isSameLoadedNode = loadedNodeKey === expectedNode;

    set((prev) => {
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
        activeRange: range,
        overview: nextOverview,
        snapshotsByProvider: nextSnapshots,
        quotaAlertsByProvider: nextAlerts,
        loading: true,
        error: null,
        ...(cachedOverview ? { unsupportedByOldDaemon: false } : {}),
      };
    });
    if (cachedOverview || (cachedBundle && Object.keys(cachedBundle.snapshotsByProvider).length > 0)) {
      loadedNodeKey = expectedNode;
    }

    try {
      const raw = await invoke({
        range,
        tzOffsetMinutes: -new Date().getTimezoneOffset(),
      });
      if (gen !== overviewGen || resolveNodeKey() !== expectedNode) {
        return null;
      }
      const overview = normalizeUsageOverview(raw);
      const quotaAlertsByProvider = buildQuotaAlertsMap(overview.providers);
      loadedNodeKey = expectedNode;
      set((prev) => {
        const nextSnapshots: Record<string, ProviderQuotaSnapshotDto> = {
          ...(isSameLoadedNode ? prev.snapshotsByProvider : {}),
        };
        for (const snap of overview.providers) {
          const key = accountScopeKey(snap.providerId, snap.accountId);
          if (key) nextSnapshots[key] = snap;
        }
        return {
          overview,
          snapshotsByProvider: nextSnapshots,
          loading: false,
          error: null,
          unsupportedByOldDaemon: false,
          quotaAlertsByProvider,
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
      if (gen !== overviewGen || resolveNodeKey() !== expectedNode) {
        return null;
      }
      if (isUnimplementedError(err)) {
        clearUsageLocalCache(expectedNode);
        set({
          overview: null,
          loading: false,
          error: null,
          unsupportedByOldDaemon: true,
          quotaAlertsByProvider: {},
        });
        return null;
      }
      set({
        loading: false,
        error: err instanceof Error ? err.message : String(err),
        unsupportedByOldDaemon: false,
      });
      return null;
    }
  },

  refreshQuota: async (providerId, force = false, accountId) => {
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

    const client = getVerdorClient();
    const invoke =
      typeof client.refreshProviderQuota === 'function'
        ? (req: Parameters<typeof client.refreshProviderQuota>[0]) =>
            client.refreshProviderQuota(req)
        : typeof client.usage?.refreshQuota === 'function'
          ? (req: Parameters<typeof client.refreshProviderQuota>[0]) =>
              client.usage!.refreshQuota(req)
          : null;

    if (!invoke) {
      set({ unsupportedByOldDaemon: true });
      return null;
    }

    const expectedNode = resolveNodeKey();
    const myResetGen = storeResetGen;

    if (trackKey) {
      set((prev) => ({
        refreshingIds: prev.refreshingIds.includes(trackKey)
          ? prev.refreshingIds
          : [...prev.refreshingIds, trackKey],
        error: null,
      }));
    } else {
      set({ refreshingAll: true, error: null });
    }

    try {
      const raw = await invoke({
        providerId: targetId,
        ...(explicitAccountId ? { accountId: explicitAccountId } : {}),
        force,
      });
      if (myResetGen !== storeResetGen || resolveNodeKey() !== expectedNode) {
        return null;
      }
      const result = normalizeRefreshProviderQuota(raw);
      set((prev) => {
        const nextOverview = prev.overview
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
          nextSnapshots[scopeKey] = snap;
          const existingDetail = prev.detailByProvider[scopeKey] ?? (normalizeAccountId(snap.accountId) === DEFAULT_HARNESS_ACCOUNT_ID ? prev.detailByProvider[snap.providerId] : undefined);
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

        return {
          overview: nextOverview,
          snapshotsByProvider: nextSnapshots,
          detailByProvider: nextDetails,
          quotaAlertsByProvider: nextAlerts,
          unsupportedByOldDaemon: false,
          error: null,
          ...(trackKey
            ? { refreshingIds: removeId(prev.refreshingIds, trackKey) }
            : { refreshingAll: false }),
        };
      });
      if (result.providers.length > 0) {
        loadedNodeKey = expectedNode;
        updateNodeUsageCache(expectedNode, (prevCache) => {
          const nextSnaps: Record<string, ProviderQuotaSnapshotDto> = {
            ...prevCache.snapshotsByProvider,
          };
          for (const snap of result.providers) {
            const sk = accountScopeKey(snap.providerId, snap.accountId);
            if (sk) nextSnaps[sk] = snap;
          }
          const nextOverviews: Partial<Record<UsageTimeRangeKey, UsageOverviewDto>> = {};
          for (const r of ['7d', '30d', 'all'] as const) {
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
      if (myResetGen !== storeResetGen || resolveNodeKey() !== expectedNode) {
        return null;
      }
      if (isUnimplementedError(err)) {
        set((prev) => ({
          unsupportedByOldDaemon: true,
          error: null,
          ...(trackKey
            ? { refreshingIds: removeId(prev.refreshingIds, trackKey) }
            : { refreshingAll: false }),
        }));
        return null;
      }
      set((prev) => ({
        error: err instanceof Error ? err.message : String(err),
        ...(trackKey
          ? { refreshingIds: removeId(prev.refreshingIds, trackKey) }
          : { refreshingAll: false }),
      }));
      return null;
    }
  },

  ensureProviderQuota: async (providerId, options) => {
    const pid = providerId.trim().toLowerCase();
    if (!pid) return null;
    const aid = normalizeAccountId(options?.accountId);
    const scopeKey = accountScopeKey(pid, aid);
    const state = get();
    if (state.unsupportedByOldDaemon) return null;

    let existing =
      state.snapshotsByProvider[scopeKey] ??
      state.overview?.providers.find(
        (p) => accountScopeKey(p.providerId, p.accountId) === scopeKey,
      ) ??
      null;

    if (!existing) {
      const nodeKey = resolveNodeKey();
      const cachedBundle = readNormalizedNodeBundle(nodeKey);
      const cachedSnap = cachedBundle?.snapshotsByProvider[scopeKey] ?? null;
      if (cachedSnap) {
        existing = cachedSnap;
        loadedNodeKey = nodeKey;
        set((prev) => {
          const alert = deriveProviderQuotaAlert(cachedSnap);
          const nextAlerts = { ...prev.quotaAlertsByProvider };
          if (alert) {
            nextAlerts[scopeKey] = alert;
          }
          return {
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
    );
    if (!res) {
      return get().snapshotsByProvider[scopeKey] ?? existing;
    }
    return (
      res.providers.find((p) => accountScopeKey(p.providerId, p.accountId) === scopeKey) ??
      get().snapshotsByProvider[scopeKey] ??
      existing
    );
  },

  invalidateProvider: (providerId, accountId) => {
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

    set((prev) => {
      const nextSnapshots: Record<string, ProviderQuotaSnapshotDto> = {};
      for (const [k, v] of Object.entries(prev.snapshotsByProvider)) {
        if (!matchesTarget(k)) nextSnapshots[k] = v;
      }
      const nextDetails: Record<string, ProviderUsageDetailDto> = {};
      for (const [k, v] of Object.entries(prev.detailByProvider)) {
        if (!matchesTarget(k)) nextDetails[k] = v;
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
        snapshotsByProvider: nextSnapshots,
        detailByProvider: nextDetails,
        quotaAlertsByProvider: nextAlerts,
        overview: nextOverview,
      };
    });

    const nodeKey = resolveNodeKey();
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
      for (const r of ['7d', '30d', 'all'] as const) {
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

  loadProviderDetail: async (providerIdOrScopeKey, overrideRange, explicitAccountId) => {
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
    const client = getVerdorClient();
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
    const expectedNode = resolveNodeKey();
    const cachedDetail = readCachedProviderUsageDetail(expectedNode, range, scopeKey);
    set((prev) => ({
      detailLoadingProviderId: scopeKey,
      detailError: null,
      ...(cachedDetail
        ? {
            detailByProvider: {
              ...prev.detailByProvider,
              [scopeKey]: cachedDetail,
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
      if (gen !== detailGen || resolveNodeKey() !== expectedNode) {
        return null;
      }
      const detail = normalizeProviderUsageDetail(raw);
      loadedNodeKey = expectedNode;
      set((prev) => {
        const nextAlerts: Record<string, QuotaAlertEntry> = { ...prev.quotaAlertsByProvider };
        const nextSnapshots: Record<string, ProviderQuotaSnapshotDto> = {
          ...prev.snapshotsByProvider,
        };
        let nextOverview = prev.overview;
        if (detail.snapshot && detail.snapshot.providerId) {
          const snapKey = accountScopeKey(detail.snapshot.providerId, detail.snapshot.accountId);
          if (snapKey) {
            nextSnapshots[snapKey] = detail.snapshot;
          }
          const alert = deriveProviderQuotaAlert(detail.snapshot);
          if (alert) {
            nextAlerts[snapKey] = alert;
          } else {
            delete nextAlerts[snapKey];
          }
          if (prev.overview) {
            nextOverview = {
              ...prev.overview,
              providers: mergeProviderSnapshots(prev.overview.providers, [detail.snapshot]),
            };
          }
        }
        return {
          detailByProvider: {
            ...prev.detailByProvider,
            [scopeKey]: detail,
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
          for (const r of ['7d', '30d', 'all'] as const) {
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
      if (gen !== detailGen || resolveNodeKey() !== expectedNode) {
        return null;
      }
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
    if ((frame.payload === 'quotaThreshold' || Boolean(frame.quotaThreshold)) && frame.quotaThreshold) {
      const notice = normalizeQuotaThresholdNotice(frame.quotaThreshold);
      get().applyQuotaThresholdNotice(notice);
      if (notice.providerId) {
        void get().ensureProviderQuota(notice.providerId, {
          accountId: notice.accountId,
          force: false,
          maxAgeMs: 0,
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
        get().invalidateProvider(pid, aid || undefined);
      }
    }
  },

  reset: () => {
    overviewGen += 1;
    detailGen += 1;
    storeResetGen += 1;
    loadedNodeKey = '';
    set({
      overview: null,
      activeRange: '7d',
      chartMetric: 'tokens',
      selectedProviderId: null,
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
}));

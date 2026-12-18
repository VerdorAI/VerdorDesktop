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

/** 每日趋势图指标切换键。 */
export type UsageChartMetric = 'tokens' | 'cost';

/** 供侧栏与对话底栏原子订阅的单服务商配额预警快照。 */
export interface QuotaAlertEntry {
  readonly providerId: string;
  readonly displayName: string;
  readonly windowId: string;
  readonly usedPercent: number;
  readonly resetsAtUnixMs: number;
  readonly level: QuotaAlertLevel;
}

/** 用量与订阅额度状态库契约。 */
export interface UsageStoreState {
  readonly overview: UsageOverviewDto | null;
  readonly activeRange: UsageTimeRangeKey;
  readonly chartMetric: UsageChartMetric;
  readonly selectedProviderId: string | null;
  readonly detailByProvider: Readonly<Record<string, ProviderUsageDetailDto>>;
  /** 按 `providerId` 独立维护的最新配额快照（无需先打开用量页即可供对话底栏实时读取）。 */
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
  setSelectedProviderId: (providerId: string | null) => void;
  loadOverview: (overrideRange?: UsageTimeRangeKey) => Promise<UsageOverviewDto | null>;
  refreshQuota: (
    providerId?: string,
    force?: boolean,
  ) => Promise<RefreshProviderQuotaResult | null>;
  /**
   * 为指定助手执行受控按需缓存读取：快照缺失、不完整、过有效期或跨过重置点时仅刷新该单助手，
   * 绝不拉取全量总览，也不绕过服务端硬冷却。
   */
  ensureProviderQuota: (
    providerId: string,
    options?: { readonly force?: boolean; readonly maxAgeMs?: number },
  ) => Promise<ProviderQuotaSnapshotDto | null>;
  /** 认证切换或登出时立即清除指定助手的本地缓存、详情与告警，防止旧账号数字闪现。 */
  invalidateProvider: (providerId: string) => void;
  loadProviderDetail: (
    providerId: string,
    overrideRange?: UsageTimeRangeKey,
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
    displayName: snapshot.displayName || providerId,
    windowId: peakWindow.windowId,
    usedPercent: peakWindow.usedPercent,
    resetsAtUnixMs: peakWindow.resetsAtUnixMs,
    level,
  };
}

/**
 * 由服务商快照列表构建按 `providerId` 索引的预警映射表。
 */
export function buildQuotaAlertsMap(
  providers: readonly ProviderQuotaSnapshotDto[],
): Readonly<Record<string, QuotaAlertEntry>> {
  const next: Record<string, QuotaAlertEntry> = {};
  for (const snapshot of providers) {
    const alert = deriveProviderQuotaAlert(snapshot);
    if (alert) {
      next[alert.providerId] = alert;
    }
  }
  return next;
}

// ==============================
// 私有代次计数器与异常工具
// ==============================

let overviewGen = 0;
let detailGen = 0;
let storeResetGen = 0;

function resolveNodeKey(): string {
  const conn = useConnectionStore.getState();
  return conn.activeNodeId || conn.connection.endpointAddress || 'default';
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
  const byId = new Map<string, ProviderQuotaSnapshotDto>();
  for (const snap of refreshed) {
    if (snap.providerId) {
      byId.set(snap.providerId, snap);
    }
  }
  const seen = new Set<string>();
  const merged = existing.map((item) => {
    const replacement = byId.get(item.providerId);
    if (replacement) {
      seen.add(item.providerId);
      return replacement;
    }
    return item;
  });
  for (const snap of refreshed) {
    if (snap.providerId && !seen.has(snap.providerId)) {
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
    set({ activeRange: range, loading: true, error: null });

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
      set((prev) => {
        const nextSnapshots: Record<string, ProviderQuotaSnapshotDto> = {
          ...prev.snapshotsByProvider,
        };
        for (const snap of overview.providers) {
          const pid = snap.providerId.trim().toLowerCase();
          if (pid) nextSnapshots[pid] = snap;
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
      return overview;
    } catch (err) {
      if (gen !== overviewGen || resolveNodeKey() !== expectedNode) {
        return null;
      }
      if (isUnimplementedError(err)) {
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

  refreshQuota: async (providerId, force = false) => {
    const targetId = providerId?.trim() ?? '';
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

    if (targetId) {
      set((prev) => ({
        refreshingIds: prev.refreshingIds.includes(targetId)
          ? prev.refreshingIds
          : [...prev.refreshingIds, targetId],
        error: null,
      }));
    } else {
      set({ refreshingAll: true, error: null });
    }

    try {
      const raw = await invoke({ providerId: targetId, force });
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
          nextSnapshots[pid] = snap;
          const existingDetail = prev.detailByProvider[snap.providerId] ?? prev.detailByProvider[pid];
          if (existingDetail) {
            if (!detailsChanged) {
              nextDetails = { ...prev.detailByProvider };
              detailsChanged = true;
            }
            (nextDetails as Record<string, ProviderUsageDetailDto>)[snap.providerId] = {
              ...existingDetail,
              snapshot: snap,
            };
          }
          const alert = deriveProviderQuotaAlert(snap);
          if (alert) {
            nextAlerts[snap.providerId] = alert;
          } else {
            delete nextAlerts[snap.providerId];
          }
        }

        return {
          overview: nextOverview,
          snapshotsByProvider: nextSnapshots,
          detailByProvider: nextDetails,
          quotaAlertsByProvider: nextAlerts,
          unsupportedByOldDaemon: false,
          error: null,
          ...(targetId
            ? { refreshingIds: removeId(prev.refreshingIds, targetId) }
            : { refreshingAll: false }),
        };
      });
      return result;
    } catch (err) {
      if (myResetGen !== storeResetGen || resolveNodeKey() !== expectedNode) {
        return null;
      }
      if (isUnimplementedError(err)) {
        set((prev) => ({
          unsupportedByOldDaemon: true,
          error: null,
          ...(targetId
            ? { refreshingIds: removeId(prev.refreshingIds, targetId) }
            : { refreshingAll: false }),
        }));
        return null;
      }
      set((prev) => ({
        error: err instanceof Error ? err.message : String(err),
        ...(targetId
          ? { refreshingIds: removeId(prev.refreshingIds, targetId) }
          : { refreshingAll: false }),
      }));
      return null;
    }
  },

  ensureProviderQuota: async (providerId, options) => {
    const pid = providerId.trim().toLowerCase();
    if (!pid) return null;
    const state = get();
    if (state.unsupportedByOldDaemon) return null;

    const existing =
      state.snapshotsByProvider[pid] ??
      state.overview?.providers.find((p) => p.providerId.trim().toLowerCase() === pid) ??
      null;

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
      // 缓存优先：未点击刷新且未跨过重置时间、也未显式传 maxAgeMs===0（如实时阈值推送）时，直接展示缓存避免闪烁。
      if (!hasResetWindow && options?.maxAgeMs !== 0) {
        return existing;
      }
    }

    if (state.refreshingIds.includes(pid) || state.refreshingAll) {
      return existing;
    }

    const res = await get().refreshQuota(pid, force);
    if (!res) {
      return get().snapshotsByProvider[pid] ?? existing;
    }
    return (
      res.providers.find((p) => p.providerId.trim().toLowerCase() === pid) ??
      get().snapshotsByProvider[pid] ??
      existing
    );
  },

  invalidateProvider: (providerId) => {
    const pid = providerId.trim().toLowerCase();
    if (!pid) return;
    set((prev) => {
      const nextSnapshots = { ...prev.snapshotsByProvider };
      delete nextSnapshots[pid];
      const nextDetails = { ...prev.detailByProvider };
      delete nextDetails[pid];
      delete nextDetails[providerId];
      const nextAlerts = { ...prev.quotaAlertsByProvider };
      delete nextAlerts[pid];
      delete nextAlerts[providerId];
      const nextOverview = prev.overview
        ? {
            ...prev.overview,
            providers: prev.overview.providers.filter(
              (p) => p.providerId.trim().toLowerCase() !== pid,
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
  },

  loadProviderDetail: async (providerId, overrideRange) => {
    const trimmedId = providerId.trim();
    if (!trimmedId) return null;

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
    set({ detailLoadingProviderId: trimmedId, detailError: null });

    try {
      const raw = await invoke({
        providerId: trimmedId,
        range,
        tzOffsetMinutes: -new Date().getTimezoneOffset(),
      });
      if (gen !== detailGen || resolveNodeKey() !== expectedNode) {
        return null;
      }
      const detail = normalizeProviderUsageDetail(raw);
      set((prev) => {
        const nextAlerts: Record<string, QuotaAlertEntry> = { ...prev.quotaAlertsByProvider };
        const nextSnapshots: Record<string, ProviderQuotaSnapshotDto> = {
          ...prev.snapshotsByProvider,
        };
        let nextOverview = prev.overview;
        if (detail.snapshot && detail.snapshot.providerId) {
          const snapPid = detail.snapshot.providerId.trim().toLowerCase();
          if (snapPid) {
            nextSnapshots[snapPid] = detail.snapshot;
          }
          const alert = deriveProviderQuotaAlert(detail.snapshot);
          if (alert) {
            nextAlerts[detail.snapshot.providerId] = alert;
          } else {
            delete nextAlerts[detail.snapshot.providerId];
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
            [trimmedId]: detail,
          },
          snapshotsByProvider: nextSnapshots,
          overview: nextOverview,
          quotaAlertsByProvider: nextAlerts,
          detailLoadingProviderId: null,
          detailError: null,
          unsupportedByOldDaemon: false,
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

    const level = resolveNoticeAlertLevel(notice);
    set((prev) => {
      const existing = prev.quotaAlertsByProvider[providerId];
      if (!level) {
        if (!existing) return prev;
        const next = { ...prev.quotaAlertsByProvider };
        delete next[providerId];
        return { quotaAlertsByProvider: next };
      }
      const nextEntry: QuotaAlertEntry = {
        providerId,
        displayName: notice.displayName || existing?.displayName || providerId,
        windowId: notice.windowId || existing?.windowId || '',
        usedPercent: notice.usedPercent,
        resetsAtUnixMs: notice.resetsAtUnixMs || existing?.resetsAtUnixMs || 0,
        level,
      };
      return {
        quotaAlertsByProvider: {
          ...prev.quotaAlertsByProvider,
          [providerId]: nextEntry,
        },
      };
    });
  },

  handleNotice: (frame) => {
    if ((frame.payload === 'quotaThreshold' || Boolean(frame.quotaThreshold)) && frame.quotaThreshold) {
      const notice = normalizeQuotaThresholdNotice(frame.quotaThreshold);
      get().applyQuotaThresholdNotice(notice);
      if (notice.providerId) {
        void get().ensureProviderQuota(notice.providerId, { force: false, maxAgeMs: 0 });
      }
    } else if (
      (frame.payload === 'harnessCatalogChanged' || Boolean(frame.harnessCatalogChanged)) &&
      frame.harnessCatalogChanged
    ) {
      const action = (frame.harnessCatalogChanged.action || '').trim().toLowerCase();
      const pid = (frame.harnessCatalogChanged.providerId || '').trim().toLowerCase();
      if (pid && (action === 'auth_updated' || action === 'logged_out')) {
        get().invalidateProvider(pid);
      }
    }
  },

  reset: () => {
    overviewGen += 1;
    detailGen += 1;
    storeResetGen += 1;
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

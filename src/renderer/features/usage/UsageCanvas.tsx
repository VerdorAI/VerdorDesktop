/**
 * `[Renderer]` 幽篁「用量」（Usage）无框书斋总账主画布（对齐 `design/0056` V4、`design/0076`、`spec/0008`）。
 *
 * @remarks
 * - 与左侧 `240px` 专属 {@link ./UsageSidebarPanel#UsageSidebarPanel | UsageSidebarPanel} 协同：
 *   顶栏采用单层 `52px` 无硬底线 L 型顶栏（与侧栏共享 `bg-sidebar`），主舞台以左上 `12px` 圆角（`rounded-tl-xl`）无缝展开；
 * - 彻底废除旧版满屏边框卡片墙与右侧挤占抽屉，统一在 `880px` 居中无框宽轴上原位切换
 *   **「全局总览（三章无框总账）」** 与 **「单智能体详单」**；
 * - 顶栏完整支持 **今天 / 昨天 / 近 24 小时 / 7 天 / 30 天** 五档有界时间范围（移除无界「全部」杜绝 SQLite 全表扫描），并保留单层 `Escape` 退栈
 *   （先清日期切片，再从单智能体详单退回全局总览）；
 * - 遇到旧版节点 `UNIMPLEMENTED` 时温和降级，零报错弹窗。
 */

import * as React from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import {
  AlertCircle,
  ArrowUpCircle,
  ArrowUpRight,
  ChevronLeft,
  Loader2,
  PanelLeftOpen,
  RefreshCw,
  Settings,
} from 'lucide-react';
import {
  USAGE_TIME_RANGE_KEYS,
  accountScopeKey,
  isUsageTimeRangeKey,
  type UsageTimeRangeKey,
} from '@shared/types/index';
import { ContextualDeviceScopePill } from '@/components/common/ContextualDeviceScopePill';
import { WindowControls } from '@/components/layout/WindowControls';
import { Button } from '@/components/ui/button';
import {
  DEFAULT_LOCAL_DEVICE_COLOR,
  resolveDeviceColorTone,
} from '@/components/ui/device-color-registry';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { SettingsSectionDivider } from '@/components/ui/setting-row';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { isMacPlatform } from '@/lib/keybindings';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import {
  resolvePreferredTargetNodeId,
  useConnectionStore,
} from '@/stores/connection.store';
import {
  MOBILE_BREAKPOINT_PX,
  useUiStore,
} from '@/stores/ui.store';
import {
  buildNodeProviderDetailKey,
  parseUsageScopeKey,
  readCachedProviderUsageDetail,
  readCachedUsageOverview,
  useUsageStore,
  type AggregatedProviderQuotaSnapshot,
} from '@/stores/usage.store';
import { DailyTrendChart } from './DailyTrendChart';
import { CompactLocalUsageCard, QuotaRingCard } from './QuotaRingCard';
import { UsageRankings } from './UsageRankings';
import { UsageRSide } from './UsageRSide';
import {
  formatCooldownRemaining,
  formatFreshness,
  formatUsageTokens,
  formatUsageUsd,
  partitionProviderSnapshots,
  QUOTA_AUTO_POLL_INTERVAL_MS,
  QUOTA_MANUAL_REFRESH_COOLDOWN_MS,
  resolveManualRefreshCooldownMs,
} from './usageHelpers';

// ==============================
// 私有断点常量与路由解析
// ==============================

const NARROW_SIDEBAR_BREAKPOINT = 1024;

function parseUsageRouteNodeId(pathname: string): string | null {
  const match = pathname.match(/^\/nodes\/([^/]+)\/usage(?:\/|$)/);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

// ==============================
// 导出无框用量主画布组件
// ==============================

/**
 * `[Renderer]` `/nodes/$nodeId/usage` 路由挂载的「用量」无框总账与单智能体详单画布。
 */
export const UsageCanvas: React.FC = () => {
  const { t } = useAppTranslation('market');
  const location = useLocation();
  const navigate = useNavigate();

  const devices = useConnectionStore((s) => s.devices);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const localDeviceId = useConnectionStore((s) => s.localDeviceId);
  const viewScope = useConnectionStore((s) => s.viewScope);
  const setViewScope = useConnectionStore((s) => s.setViewScope);
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const connection = useConnectionStore((s) => s.connection);
  const nodes = useConnectionStore((s) => s.nodes);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);

  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const openSettingsModal = useUiStore((s) => s.openSettingsModal);
  const pushToast = useUiStore((s) => s.pushToast);

  const byNode = useUsageStore((s) => s.byNode);
  const overview = useUsageStore((s) => s.overview);
  const activeRange = useUsageStore((s) => s.activeRange);
  const chartMetric = useUsageStore((s) => s.chartMetric);
  const selectedProviderId = useUsageStore((s) => s.selectedProviderId);
  const selectedProviderNodeId = useUsageStore((s) => s.selectedProviderNodeId);
  const detailByProvider = useUsageStore((s) => s.detailByProvider);
  const loading = useUsageStore((s) => s.loading);
  const topError = useUsageStore((s) => s.error);
  const topUnsupportedByOldDaemon = useUsageStore((s) => s.unsupportedByOldDaemon);
  const detailLoadingProviderId = useUsageStore((s) => s.detailLoadingProviderId);
  const detailError = useUsageStore((s) => s.detailError);
  const refreshingIds = useUsageStore((s) => s.refreshingIds);
  const refreshingAll = useUsageStore((s) => s.refreshingAll);

  const setActiveRange = useUsageStore((s) => s.setActiveRange);
  const setChartMetric = useUsageStore((s) => s.setChartMetric);
  const setSelectedProviderId = useUsageStore((s) => s.setSelectedProviderId);
  const loadOverview = useUsageStore((s) => s.loadOverview);
  const loadForScope = useUsageStore((s) => s.loadForScope);
  const refreshQuotaForScope = useUsageStore((s) => s.refreshQuotaForScope);
  const loadProviderDetail = useUsageStore((s) => s.loadProviderDetail);
  const getAggregatedOverviewForScope = useUsageStore((s) => s.getAggregatedOverviewForScope);

  const search = (location.search ?? {}) as {
    range?: string;
    provider?: string;
  };

  const [selectedDayKey, setSelectedDayKey] = React.useState<string | null>(null);
  const [lastManualRefreshMs, setLastManualRefreshMs] = React.useState<number>(0);
  const [nowMs, setNowMs] = React.useState<number>(() => Date.now());
  const [viewportWidth, setViewportWidth] = React.useState<number>(() =>
    typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1440,
  );

  const scrollStageRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onResize = () => setViewportWidth(window.innerWidth || 1440);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const routeRange: UsageTimeRangeKey | undefined = isUsageTimeRangeKey(search.range)
    ? search.range
    : undefined;
  const routeProvider =
    typeof search.provider === 'string' && search.provider.trim().length > 0
      ? search.provider.trim()
      : null;

  const connectedDevices = React.useMemo(
    () => devices.filter((d) => d.status === 'connected'),
    [devices],
  );
  const connectedIdsKey = React.useMemo(
    () => connectedDevices.map((d) => d.deviceId).sort().join(','),
    [connectedDevices],
  );
  const preferredTargetNodeId = React.useMemo(
    () =>
      resolvePreferredTargetNodeId({
        devices,
        devicesById,
        localDeviceId,
        viewScope,
        focusedNodeId,
        activeNodeId,
        connection,
        nodes,
      }),
    [activeNodeId, connection, devices, devicesById, focusedNodeId, localDeviceId, nodes, viewScope],
  );

  const nodeKey = activeNodeId || endpointAddress || 'default';
  const routeNodeId = parseUsageRouteNodeId(location.pathname);
  const effectiveScope: 'all' | string =
    devices.length > 0 ? viewScope || routeNodeId || 'all' : nodeKey;
  const isAllScope = devices.length > 0 && effectiveScope === 'all';
  const isMultiDeviceAll = isAllScope && connectedDevices.length > 1;
  const routeTargetNodeParam =
    devices.length > 0
      ? effectiveScope === 'all'
        ? 'all'
        : effectiveScope
      : activeNodeId || 'default';

  // 路由与 viewScope 双向同步：外部路由跳转回写 viewScope；侧栏/胶囊切换同步 URL
  const lastRouteNodeRef = React.useRef<string | null>(routeNodeId);
  React.useEffect(() => {
    if (devices.length === 0 || !routeNodeId) {
      lastRouteNodeRef.current = routeNodeId;
      return;
    }
    if (lastRouteNodeRef.current !== routeNodeId) {
      lastRouteNodeRef.current = routeNodeId;
      if (routeNodeId !== viewScope) {
        setViewScope(routeNodeId);
      }
      return;
    }
    if (viewScope && routeNodeId !== viewScope) {
      lastRouteNodeRef.current = viewScope;
      void navigate({
        to: '/nodes/$nodeId/usage' as never,
        params: { nodeId: viewScope } as never,
        search: { range: routeRange ?? activeRange } as never,
        replace: true,
      });
    }
  }, [activeRange, devices.length, navigate, routeNodeId, routeRange, setViewScope, viewScope]);

  React.useEffect(() => {
    const targetRange = routeRange ?? useUsageStore.getState().activeRange;
    if (routeRange && useUsageStore.getState().activeRange !== routeRange) {
      setActiveRange(routeRange);
    }
    if (devices.length > 0) {
      void loadForScope(effectiveScope, targetRange);
      return;
    }
    void loadOverview(targetRange);
  }, [connectedIdsKey, devices.length, effectiveScope, loadForScope, loadOverview, nodeKey, routeRange, setActiveRange]);

  const unsupportedByOldDaemon = React.useMemo(() => {
    if (devices.length === 0) return topUnsupportedByOldDaemon;
    if (!isAllScope) {
      return byNode[effectiveScope]?.unsupportedByOldDaemon ?? topUnsupportedByOldDaemon;
    }
    const buckets = connectedDevices
      .map((d) => byNode[d.deviceId])
      .filter((b): b is NonNullable<typeof b> => Boolean(b));
    return buckets.length > 0 && buckets.every((b) => b.unsupportedByOldDaemon);
  }, [byNode, connectedDevices, devices.length, effectiveScope, isAllScope, topUnsupportedByOldDaemon]);

  const error = React.useMemo(() => {
    if (devices.length === 0) return topError;
    if (!isAllScope) {
      return byNode[effectiveScope]?.error ?? topError;
    }
    for (const d of connectedDevices) {
      if (byNode[d.deviceId]?.error) return byNode[d.deviceId]!.error;
    }
    return topError;
  }, [byNode, connectedDevices, devices.length, effectiveScope, isAllScope, topError]);

  React.useEffect(() => {
    if (typeof window === 'undefined' || unsupportedByOldDaemon) return undefined;
    const timer = window.setInterval(() => {
      const conn = useConnectionStore.getState();
      const hasConnected =
        conn.devices.length > 0
          ? conn.devices.some((d) => d.status === 'connected')
          : conn.connection.status === 'connected';
      if (!hasConnected) return;
      const targetRange = useUsageStore.getState().activeRange;
      if (conn.devices.length > 0) {
        void loadForScope(effectiveScope, targetRange);
      } else {
        void loadOverview(targetRange);
      }
    }, QUOTA_AUTO_POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [effectiveScope, loadForScope, loadOverview, nodeKey, unsupportedByOldDaemon]);

  React.useEffect(() => {
    if (!routeProvider) return;
    const owner = selectedProviderNodeId || (!isAllScope ? effectiveScope : preferredTargetNodeId);
    setSelectedProviderId(routeProvider, owner);
    void loadProviderDetail(
      routeProvider,
      routeRange ?? useUsageStore.getState().activeRange,
      undefined,
      owner ?? undefined,
    );
  }, [
    effectiveScope,
    isAllScope,
    loadProviderDetail,
    nodeKey,
    preferredTargetNodeId,
    routeProvider,
    routeRange,
    selectedProviderNodeId,
    setSelectedProviderId,
  ]);

  React.useEffect(() => {
    setSelectedDayKey(null);
  }, [activeRange, effectiveScope, nodeKey]);

  const updateRouteSearch = React.useCallback(
    (patch: {
      range?: UsageTimeRangeKey;
      provider?: string | null;
      nodeIdOverride?: string;
    }) => {
      const targetParam = patch.nodeIdOverride ?? routeTargetNodeParam;
      if (!targetParam) return;
      const nextRange = patch.range ?? activeRange;
      const nextProvider =
        patch.provider !== undefined ? patch.provider : selectedProviderId;
      const nextSearch: Record<string, string | undefined> = {
        range: nextRange,
        ...(nextProvider ? { provider: nextProvider } : {}),
      };
      void navigate({
        to: '/nodes/$nodeId/usage' as never,
        params: { nodeId: targetParam } as never,
        search: nextSearch as never,
        replace: true,
      });
    },
    [activeRange, navigate, routeTargetNodeParam, selectedProviderId],
  );

  const handleScopeChange = React.useCallback(
    (nextScope: 'all' | string) => {
      lastRouteNodeRef.current = nextScope;
      setSelectedProviderId(null, null);
      updateRouteSearch({ nodeIdOverride: nextScope, provider: null });
    },
    [setSelectedProviderId, updateRouteSearch],
  );

  const handleSelectRange = React.useCallback(
    (nextRange: UsageTimeRangeKey) => {
      setActiveRange(nextRange);
      updateRouteSearch({ range: nextRange });
    },
    [setActiveRange, updateRouteSearch],
  );

  const handleSelectProvider = React.useCallback(
    (providerId: string, ownerNodeId?: string) => {
      const trimmed = providerId.trim();
      if (!trimmed) return;
      const resolvedOwner =
        ownerNodeId?.trim() ||
        (!isAllScope && devices.length > 0 ? effectiveScope : preferredTargetNodeId) ||
        undefined;
      setSelectedProviderId(trimmed, resolvedOwner ?? null);
      void loadProviderDetail(trimmed, undefined, undefined, resolvedOwner);
      updateRouteSearch({ provider: trimmed });
      if (scrollStageRef.current) {
        scrollStageRef.current.scrollTop = 0;
      }
    },
    [
      devices.length,
      effectiveScope,
      isAllScope,
      loadProviderDetail,
      preferredTargetNodeId,
      setSelectedProviderId,
      updateRouteSearch,
    ],
  );

  const handleBackToOverview = React.useCallback(() => {
    setSelectedProviderId(null, null);
    updateRouteSearch({ provider: null });
    if (scrollStageRef.current) {
      scrollStageRef.current.scrollTop = 0;
    }
  }, [setSelectedProviderId, updateRouteSearch]);

  // 单层 Escape 退栈：先清除日期切片，再从单智能体详单退回全局总览
  React.useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const ui = useUiStore.getState();
      if (
        ui.commandPaletteOpen ||
        ui.settingsModalOpen ||
        ui.diagnosticsModalOpen ||
        ui.editSessionModalId ||
        ui.popoverOpenCount > 0
      ) {
        return;
      }
      if (selectedDayKey) {
        event.preventDefault();
        event.stopPropagation();
        setSelectedDayKey(null);
        return;
      }
      if (selectedProviderId) {
        event.preventDefault();
        event.stopPropagation();
        handleBackToOverview();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleBackToOverview, selectedDayKey, selectedProviderId]);

  const handleRefreshAll = React.useCallback(async () => {
    if (refreshingAll) return;
    setLastManualRefreshMs(Date.now());
    const result = await refreshQuotaForScope(effectiveScope, { force: true });
    setNowMs(Date.now());
    if (!result) return;
    if (result.refreshedCount > 0) {
      pushToast(t('usage.canvas.toastRefreshedAll', { count: result.refreshedCount }));
    } else if (result.skippedCooldownCount > 0) {
      pushToast(t('usage.canvas.toastCooldownAll'));
    }
  }, [effectiveScope, pushToast, refreshQuotaForScope, refreshingAll, t]);

  const handleRefreshProvider = React.useCallback(
    async (scopeOrProviderId: string, ownerNodeId?: string) => {
      const parsed = parseUsageScopeKey(scopeOrProviderId);
      const targetNode =
        ownerNodeId?.trim() ||
        selectedProviderNodeId ||
        (!isAllScope && devices.length > 0 ? effectiveScope : undefined);
      const result = await refreshQuotaForScope(targetNode || effectiveScope, {
        providerId: parsed.providerId || scopeOrProviderId,
        force: true,
        accountId: parsed.accountId,
        targetNodeId: targetNode,
      });
      setNowMs(Date.now());
      if (!result) return;
      if (result.refreshedCount > 0) {
        pushToast(t('usage.canvas.toastRefreshedOne'));
      } else if (result.skippedCooldownCount > 0) {
        pushToast(t('usage.canvas.toastCooldownOne'));
      }
    },
    [devices.length, effectiveScope, isAllScope, pushToast, refreshQuotaForScope, selectedProviderNodeId, t],
  );

  const handleOpenSession = React.useCallback(
    (sessionId: string, sessionNodeId?: string) => {
      const targetNodeId =
        sessionNodeId?.trim() ||
        selectedProviderNodeId ||
        (!isAllScope && devices.length > 0 ? effectiveScope : preferredTargetNodeId) ||
        activeNodeId;
      if (!targetNodeId || !sessionId) return;
      void navigate({
        to: '/nodes/$nodeId/sessions/$sessionId' as never,
        params: { nodeId: targetNodeId, sessionId } as never,
      });
    },
    [
      activeNodeId,
      devices.length,
      effectiveScope,
      isAllScope,
      navigate,
      preferredTargetNodeId,
      selectedProviderNodeId,
    ],
  );

  const handleManageAgents = React.useCallback(() => {
    openSettingsModal('agents');
  }, [openSettingsModal]);

  const handleManageDevices = React.useCallback(() => {
    openSettingsModal('devices');
  }, [openSettingsModal]);

  const capabilities = getPlatformCapabilities();
  const isElectron = capabilities.runtime === 'electron';
  const isWindowFullscreen = useUiStore((s) => s.isWindowFullscreen);
  const hasMacTrafficLights = isElectron && isMacPlatform() && !isWindowFullscreen;
  const isNarrowViewport = viewportWidth < NARROW_SIDEBAR_BREAKPOINT;
  const isMobileViewport = viewportWidth < MOBILE_BREAKPOINT_PX;
  const showExpandSidebarBtn = isNarrowViewport;
  const needsTrafficLightOffset = hasMacTrafficLights && isNarrowViewport;
  // 桌面宽屏折叠二级侧栏时避让 WorkbenchShell 左上固定折叠按钮
  const needsCollapsedToggleOffset = !isNarrowViewport && !sidebarOpen;

  const effectiveRange = routeRange ?? activeRange;
  const aggregatedOverview = React.useMemo(
    () => (devices.length > 0 ? getAggregatedOverviewForScope(effectiveScope) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [byNode, devices, effectiveScope, getAggregatedOverviewForScope],
  );
  const cachedOverviewFallback = React.useMemo(
    () =>
      !aggregatedOverview && !overview && !unsupportedByOldDaemon
        ? readCachedUsageOverview(nodeKey, effectiveRange)
        : null,
    [aggregatedOverview, effectiveRange, nodeKey, overview, unsupportedByOldDaemon],
  );
  const displayOverview = aggregatedOverview ?? overview ?? cachedOverviewFallback;
  const isInitialUncachedLoading = loading && !displayOverview;
  const deviceBreakdownTotals = aggregatedOverview?.deviceTotals ?? [];
  const totalDeviceBreakdownTokens = React.useMemo(
    () => deviceBreakdownTotals.reduce((sum, item) => sum + item.totalTokens, 0),
    [deviceBreakdownTotals],
  );

  const providers = displayOverview?.providers ?? [];
  const { livePlan, localOrPayg } = React.useMemo(
    () => partitionProviderSnapshots(providers),
    [providers],
  );

  const providerAccountCounts = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of providers) {
      const pid = p.providerId.trim().toLowerCase();
      if (!pid) continue;
      counts.set(pid, (counts.get(pid) ?? 0) + 1);
    }
    return counts;
  }, [providers]);

  const providerNameMap = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of providers) {
      if (p.providerId) {
        map[p.providerId] = p.displayName || p.providerId;
      }
    }
    for (const row of displayOverview?.topModels ?? []) {
      if (row.providerId && !map[row.providerId]) {
        map[row.providerId] = row.providerDisplayName || row.providerId;
      }
    }
    return map;
  }, [displayOverview?.topModels, providers]);

  const latestFetchedAtMs = React.useMemo(() => {
    let latest = 0;
    for (const p of providers) {
      if (p.fetchedAtUnixMs > latest) {
        latest = p.fetchedAtUnixMs;
      }
    }
    return latest || displayOverview?.generatedAtUnixMs || 0;
  }, [displayOverview?.generatedAtUnixMs, providers]);

  const manualClickCooldownMs =
    lastManualRefreshMs > 0
      ? Math.max(0, lastManualRefreshMs + QUOTA_MANUAL_REFRESH_COOLDOWN_MS - nowMs)
      : 0;
  const allLiveCooldownMs = React.useMemo(() => {
    if (livePlan.length === 0) return 0;
    let minRem = Number.POSITIVE_INFINITY;
    for (const p of livePlan) {
      const rem = resolveManualRefreshCooldownMs(p, nowMs);
      if (rem <= 0) return 0;
      if (rem < minRem) minRem = rem;
    }
    return Number.isFinite(minRem) ? minRem : 0;
  }, [livePlan, nowMs]);
  const refreshAllCooldownMs = refreshingAll
    ? 0
    : Math.max(manualClickCooldownMs, allLiveCooldownMs);
  const isSoftCooldown = !refreshingAll && refreshAllCooldownMs > 0;
  const refreshAllCooldownLabel = formatCooldownRemaining(refreshAllCooldownMs, true);

  const selectedSnapshot = React.useMemo(() => {
    if (!selectedProviderId) return null;
    const lower = selectedProviderId.trim().toLowerCase();
    if (selectedProviderNodeId) {
      const exactNodeMatch = providers.find((p) => {
        const agg = p as Partial<AggregatedProviderQuotaSnapshot>;
        const matchesKey =
          accountScopeKey(p.providerId, p.accountId) === lower ||
          p.providerId.trim().toLowerCase() === lower;
        return matchesKey && agg.ownerNodeId === selectedProviderNodeId;
      });
      if (exactNodeMatch) return exactNodeMatch;
    }
    return (
      providers.find((p) => accountScopeKey(p.providerId, p.accountId) === lower) ??
      providers.find((p) => p.providerId.trim().toLowerCase() === lower) ??
      null
    );
  }, [providers, selectedProviderId, selectedProviderNodeId]);

  const selectedAggregatedMeta = selectedSnapshot as Partial<AggregatedProviderQuotaSnapshot> | null;
  const effectiveSelectedOwnerNodeId =
    selectedAggregatedMeta?.ownerNodeId ||
    selectedProviderNodeId ||
    (!isAllScope && devices.length > 0 ? effectiveScope : preferredTargetNodeId) ||
    activeNodeId ||
    undefined;

  const selectedSnapshotCooldownMs = React.useMemo(
    () => (selectedProviderId ? resolveManualRefreshCooldownMs(selectedSnapshot, nowMs) : 0),
    [nowMs, selectedProviderId, selectedSnapshot],
  );

  React.useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const hasActiveCountdown = refreshAllCooldownMs > 0 || selectedSnapshotCooldownMs > 0;
    const timer = window.setInterval(
      () => setNowMs(Date.now()),
      hasActiveCountdown ? 1_000 : 30_000,
    );
    return () => window.clearInterval(timer);
  }, [refreshAllCooldownMs, selectedSnapshotCooldownMs]);

  const selectedDetail = React.useMemo(() => {
    if (!selectedProviderId) return null;
    const ownerId = effectiveSelectedOwnerNodeId;
    if (ownerId) {
      const byNodeDetail =
        byNode[ownerId]?.detailByProvider[selectedProviderId] ??
        detailByProvider[buildNodeProviderDetailKey(ownerId, selectedProviderId)];
      if (byNodeDetail) return byNodeDetail;
    }
    return (
      detailByProvider[selectedProviderId] ??
      readCachedProviderUsageDetail(ownerId || nodeKey, effectiveRange, selectedProviderId)
    );
  }, [byNode, detailByProvider, effectiveRange, effectiveSelectedOwnerNodeId, nodeKey, selectedProviderId]);

  const isSelectedRefreshing = Boolean(
    selectedProviderId && refreshingIds.includes(selectedProviderId),
  );
  const isDetailView = Boolean(selectedProviderId);
  const detailDisplayName =
    selectedDetail?.snapshot?.displayName ||
    selectedSnapshot?.displayName ||
    (selectedProviderId ? parseUsageScopeKey(selectedProviderId).providerId : '');

  return (
    <div
      data-slot="usage-canvas"
      className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-sidebar select-none"
    >
      {/* 1. 单层 52px 无硬底线 L 型顶栏（与侧栏共享 bg-sidebar，遵循 design/0076 & spec/0008） */}
      <header
        data-slot="usage-topbar"
        style={
          isElectron ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties) : undefined
        }
        className={cn(
          'flex shrink-0 items-center justify-between gap-3 bg-sidebar px-5',
          isElectron ? 'verdor-drag-region h-[52px]' : 'h-12',
          needsTrafficLightOffset && 'pl-[92px]',
          needsCollapsedToggleOffset && (hasMacTrafficLights ? 'pl-[84px]' : 'pl-[48px]'),
        )}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {showExpandSidebarBtn ? (
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label={t('usage.canvas.expandSidebar')}
              title={t('usage.canvas.expandSidebarTitle')}
              className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-sidebar-accent hover:text-foreground"
            >
              <PanelLeftOpen className="size-4" strokeWidth={1.75} />
            </button>
          ) : null}

          {isDetailView ? (
            <div className="flex min-w-0 items-center gap-1.5">
              <button
                type="button"
                data-slot="usage-back-overview-btn"
                onClick={handleBackToOverview}
                className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md pr-2 pl-1.5 text-[13px] text-muted-foreground tx-fast hover:bg-sidebar-accent hover:text-foreground"
              >
                <ChevronLeft className="size-3.5" strokeWidth={1.8} />
                <span>{t('usage.sidebar.globalOverview')}</span>
              </button>
              <span aria-hidden="true" className="text-[13px] text-muted-foreground/45">
                /
              </span>
              <h1 className="truncate text-[15px] font-medium text-foreground">
                {detailDisplayName}
              </h1>
            </div>
          ) : (
            <div className="flex min-w-0 items-center gap-2.5">
              <h1 className="shrink-0 whitespace-nowrap text-[15px] font-medium text-foreground">
                {t('usage.canvas.overviewTitle')}
              </h1>
              {loading ? (
                <Loader2
                  data-slot="usage-syncing-spinner"
                  className="size-3.5 shrink-0 animate-spin text-muted-foreground"
                  aria-hidden="true"
                />
              ) : null}
              {latestFetchedAtMs > 0 ? (
                <span
                  data-slot="usage-quota-freshness"
                  className="hidden shrink-0 whitespace-nowrap text-[11.5px] text-muted-foreground tabular sm:inline"
                >
                  {formatFreshness(latestFetchedAtMs, nowMs)}
                </span>
              ) : null}
            </div>
          )}
        </div>

        <div
          className="flex shrink-0 items-center gap-2"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <SegmentedControl
            role="tablist"
            tone="default"
            ariaLabel={t('usage.canvas.rangeTabsAria')}
            dataSlot="usage-range-tabs"
            value={effectiveRange}
            onChange={handleSelectRange}
            className="h-7.5 gap-0.5"
            itemClassName="h-6 min-h-0 px-2.5 py-0 text-[12px]"
            options={USAGE_TIME_RANGE_KEYS.map((id) => ({
              value: id,
              label: t(`usage.canvas.ranges.${id}`),
              dataSlot: `usage-range-tab-${id}`,
            }))}
          />

          <ContextualDeviceScopePill
            mode="scope"
            compact={isMobileViewport}
            onScopeChange={handleScopeChange}
          />

          <Button
            type="button"
            variant="outline"
            size="sm"
            data-slot="usage-refresh-all-btn"
            disabled={refreshingAll || unsupportedByOldDaemon || isSoftCooldown}
            onClick={() => void handleRefreshAll()}
            className="h-[30px] bg-background"
            title={
              isSoftCooldown
                ? t('usage.canvas.refreshCooldownTooltip', {
                    time: formatCooldownRemaining(refreshAllCooldownMs),
                  })
                : t('usage.canvas.refreshTooltip')
            }
          >
            <RefreshCw
              className={cn('size-3.5', refreshingAll && 'animate-spin')}
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <span className="hidden md:inline">
              {refreshingAll
                ? t('usage.canvas.refreshing')
                : isSoftCooldown
                  ? t('usage.canvas.refreshCooldownLabel', { time: refreshAllCooldownLabel })
                  : t('usage.canvas.refreshQuota')}
            </span>
          </Button>

          <WindowControls size="topbar" withDivider />
        </div>
      </header>

      {/* 2. 左上 12px 圆角无缝纸墨主舞台（880px 居中无框宽轴，彻底取消右侧挤占抽屉） */}
      <div
        data-slot="usage-lside"
        className={cn(
          'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background',
          sidebarOpen && !isNarrowViewport && 'rounded-tl-xl',
        )}
      >
        <div
          ref={scrollStageRef}
          className="contain-panel min-h-0 flex-1 overflow-y-auto px-6 pt-7 pb-14 md:px-9"
        >
          <div className="@container/usage mx-auto w-full max-w-[880px]">
            {/* 旧版节点温和降级 */}
            {unsupportedByOldDaemon ? (
              <section
                data-slot="usage-unsupported-card"
                className="flex min-h-[380px] flex-col items-center justify-center px-6 py-12 text-center"
              >
                <span
                  aria-hidden="true"
                  className="inline-flex size-11 items-center justify-center rounded-lg bg-secondary text-muted-foreground"
                >
                  <ArrowUpCircle className="size-5" strokeWidth={1.75} />
                </span>
                <h2 className="mt-3 text-[15px] font-medium text-foreground">
                  {t('usage.canvas.unsupportedTitle')}
                </h2>
                <p className="mt-1.5 max-w-[440px] text-[12.5px] leading-relaxed text-muted-foreground">
                  {t('usage.canvas.unsupportedDesc')}
                </p>
                <div className="mt-4">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-slot="usage-check-node-btn"
                    onClick={handleManageDevices}
                  >
                    {t('usage.canvas.checkNodeUpdate')}
                  </Button>
                </div>
              </section>
            ) : error && !displayOverview ? (
              <section
                data-slot="usage-error-card"
                className="flex min-h-[380px] flex-col items-center justify-center px-6 py-10 text-center"
              >
                <AlertCircle
                  className="size-6 text-muted-foreground"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <h2 className="mt-2.5 text-[14.5px] font-medium text-foreground">
                  {t('usage.canvas.errorTitle')}
                </h2>
                <p className="mt-1 text-[12.5px] text-muted-foreground">
                  {t('usage.canvas.errorDesc')}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-4"
                  onClick={() =>
                    void (devices.length > 0 ? loadForScope(effectiveScope) : loadOverview())
                  }
                >
                  {t('usage.canvas.retry')}
                </Button>
              </section>
            ) : isInitialUncachedLoading ? (
              <div className="space-y-7" aria-busy="true">
                <div data-slot="usage-local-loading-skeleton" className="space-y-5">
                  <div className="grid grid-cols-2 gap-7 @[720px]/usage:grid-cols-4">
                    {[0, 1, 2, 3].map((idx) => (
                      <div key={idx} className="space-y-2">
                        <div className="h-3.5 w-20 animate-pulse rounded-sm bg-secondary/70" />
                        <div className="h-7 w-28 animate-pulse rounded-sm bg-secondary/55" />
                        <div className="h-3 w-32 animate-pulse rounded-sm bg-secondary/45" />
                      </div>
                    ))}
                  </div>
                  <div className="h-[252px] w-full animate-pulse rounded-xl bg-secondary/40" />
                </div>

                <SettingsSectionDivider />

                <div data-slot="usage-quota-loading-skeleton" className="space-y-3">
                  <div className="h-5 w-32 animate-pulse rounded-sm bg-secondary/65" />
                  {[0, 1, 2].map((idx) => (
                    <div
                      key={idx}
                      className="h-[58px] w-full animate-pulse rounded-lg bg-secondary/40"
                    />
                  ))}
                </div>
              </div>
            ) : selectedProviderId ? (
              /* 视图 B：单智能体 880px 无框宽轴详单页 */
              <UsageRSide
                providerId={selectedProviderId}
                snapshot={selectedSnapshot}
                detail={selectedDetail}
                activeRange={effectiveRange}
                loading={detailLoadingProviderId === selectedProviderId}
                error={detailError}
                refreshing={isSelectedRefreshing}
                nowMs={nowMs}
                fallbackBuckets={displayOverview?.dailyBuckets}
                ownerNodeId={effectiveSelectedOwnerNodeId}
                showDeviceOwnership={isMultiDeviceAll}
                ownerDevice={selectedAggregatedMeta?.ownerDevice}
                sharedDevices={selectedAggregatedMeta?.sharedDevices}
                onClose={handleBackToOverview}
                onRefreshProvider={(id) =>
                  void handleRefreshProvider(id, effectiveSelectedOwnerNodeId)
                }
                onOpenSession={handleOpenSession}
                onManageAuth={handleManageAgents}
              />
            ) : providers.length === 0 && !loading ? (
              <div
                data-slot="usage-empty-providers"
                className="flex min-h-[380px] flex-col items-center justify-center px-6 py-12 text-center"
              >
                <h3 className="text-[15px] font-medium text-foreground">
                  {t('usage.canvas.emptyProvidersTitle')}
                </h3>
                <p className="mt-1.5 max-w-[420px] text-[12.5px] leading-relaxed text-muted-foreground">
                  {t('usage.canvas.emptyProvidersDesc')}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-4"
                  onClick={handleManageAgents}
                >
                  <Settings className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>{t('usage.canvas.goToSettings')}</span>
                </Button>
              </div>
            ) : (
              /* 视图 A：全局总览三章无框书斋账本 */
              <div className="space-y-0">
                {/* 多设备聚合视角说明条（全部设备且在线 > 1 台时呈现） */}
                {isMultiDeviceAll ? (
                  <div
                    data-slot="usage-all-devices-banner"
                    className="mb-5 flex flex-wrap items-center gap-2 rounded-lg bg-secondary/45 px-3.5 py-2 text-[12px] text-muted-foreground"
                  >
                    <span aria-hidden="true" className="inline-flex shrink-0 items-center -space-x-1">
                      {connectedDevices.slice(0, 4).map((dev) => (
                        <span
                          key={dev.deviceId}
                          className="size-2 rounded-full ring-1 ring-background"
                          style={{
                            backgroundColor: resolveDeviceColorTone(
                              dev.colorToken || DEFAULT_LOCAL_DEVICE_COLOR,
                            ).dotColor,
                          }}
                        />
                      ))}
                    </span>
                    <span className="min-w-0 flex-1">
                      {t('usage.allDevicesAggregated', { count: connectedDevices.length })}
                    </span>
                  </div>
                ) : null}

                {/* 第一章：无框四维英雄数字带 + 四色光谱 + ECharts 6 柔底趋势台 */}
                <section data-slot="usage-local-section" className="space-y-5">
                  <DailyTrendChart
                    summary={displayOverview?.localSummary}
                    buckets={displayOverview?.dailyBuckets ?? []}
                    metric={chartMetric}
                    onChangeMetric={setChartMetric}
                    providerNameMap={providerNameMap}
                    selectedDayKey={selectedDayKey}
                    onSelectDayKey={setSelectedDayKey}
                  />

                  {/* 多设备按设备色标本地消耗拆解条 */}
                  {isMultiDeviceAll && deviceBreakdownTotals.length > 1 ? (
                    <div
                      data-slot="usage-device-breakdown"
                      className="space-y-2.5 rounded-xl bg-secondary/40 px-4.5 py-3.5"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <h3 className="text-[12.5px] font-medium text-foreground">
                          {t('usage.deviceBreakdownTitle')}
                        </h3>
                        <span className="font-mono text-[11px] text-muted-foreground tabular">
                          {formatUsageTokens(totalDeviceBreakdownTokens)}
                        </span>
                      </div>

                      {totalDeviceBreakdownTokens > 0 ? (
                        <div
                          aria-hidden="true"
                          className="flex h-[5px] w-full gap-0.5 overflow-hidden rounded-full bg-foreground/[0.08]"
                        >
                          {deviceBreakdownTotals.map((dev) => {
                            const share = (dev.totalTokens / totalDeviceBreakdownTokens) * 100;
                            if (share <= 0) return null;
                            const tone = resolveDeviceColorTone(
                              dev.colorToken || DEFAULT_LOCAL_DEVICE_COLOR,
                            );
                            return (
                              <span
                                key={`bar:${dev.nodeId}`}
                                className="h-full rounded-full"
                                style={{
                                  width: `${Math.max(share, 2)}%`,
                                  backgroundColor: tone.dotColor,
                                }}
                              />
                            );
                          })}
                        </div>
                      ) : null}

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {deviceBreakdownTotals.map((dev) => {
                          const tone = resolveDeviceColorTone(
                            dev.colorToken || DEFAULT_LOCAL_DEVICE_COLOR,
                          );
                          const sharePct =
                            totalDeviceBreakdownTokens > 0
                              ? (dev.totalTokens / totalDeviceBreakdownTokens) * 100
                              : 0;
                          const costText = formatUsageUsd(dev.total.costUsd);
                          return (
                            <div
                              key={dev.nodeId}
                              data-slot="usage-device-breakdown-row"
                              data-node-id={dev.nodeId}
                              className="flex items-center justify-between gap-2 rounded-lg bg-background/60 px-3 py-2 text-[12px]"
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <span
                                  aria-hidden="true"
                                  className="size-2 shrink-0 rounded-full"
                                  style={{ backgroundColor: tone.dotColor }}
                                />
                                <span className="truncate font-medium text-foreground">
                                  {dev.alias}
                                </span>
                                <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular">
                                  {sharePct.toFixed(1)}%
                                </span>
                              </span>
                              <span className="shrink-0 font-mono text-[11.5px] text-muted-foreground tabular">
                                {formatUsageTokens(dev.totalTokens)}
                                {costText !== '—' ? ` · ${costText}` : ''}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}
                </section>

                <SettingsSectionDivider className="my-7" />

                {/* 第二章：无框垂直对齐「订阅余量一览」横表 + 按量轻名录带 */}
                <section data-slot="usage-quota-section" className="space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2 className="text-[15.5px] font-semibold tracking-[-0.015em] text-foreground">
                      {t('usage.canvas.quotaSectionTitle')}
                    </h2>
                    <span className="inline-flex items-center gap-2 text-[11.5px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          aria-hidden="true"
                          className="inline-block h-2.5 w-[1.5px] bg-foreground/45"
                        />
                        <span>{t('usage.canvas.expectedCursorLegend')}</span>
                      </span>
                      <span className="hidden sm:inline">·</span>
                      <span className="hidden sm:inline">{t('usage.canvas.clickRowForDetail')}</span>
                    </span>
                  </div>

                  {livePlan.length > 0 ? (
                    <div data-slot="usage-live-plan-grid">
                      <div className="hidden grid-cols-[236px_minmax(0,1fr)_20px] items-center gap-4 pb-1.5 text-[11px] font-medium text-muted-foreground @[680px]/usage:grid">
                        <span>{t('usage.canvas.colAgentAndPlan')}</span>
                        <div className="grid grid-cols-2 gap-6">
                          <span>{t('usage.canvas.colPrimaryWindow')}</span>
                          <span>{t('usage.canvas.colSecondaryWindow')}</span>
                        </div>
                        <span />
                      </div>

                      <div className="space-y-0.5">
                        {livePlan.map((snap, idx) => {
                          const aggSnap = snap as Partial<AggregatedProviderQuotaSnapshot>;
                          const scopeKey = accountScopeKey(snap.providerId, snap.accountId);
                          const showAccountBadge =
                            (providerAccountCounts.get(snap.providerId.trim().toLowerCase()) ?? 0) >
                              1 ||
                            (Boolean(snap.accountId) && snap.accountId !== 'default');
                          return (
                            <QuotaRingCard
                              key={`${aggSnap.ownerNodeId ?? ''}:${scopeKey}:${idx}`}
                              snapshot={snap}
                              activeRange={effectiveRange}
                              selected={
                                selectedProviderId === scopeKey &&
                                (!selectedProviderNodeId ||
                                  !aggSnap.ownerNodeId ||
                                  selectedProviderNodeId === aggSnap.ownerNodeId)
                              }
                              showAccountBadge={showAccountBadge}
                              showDeviceOwnership={isMultiDeviceAll}
                              ownerDevice={aggSnap.ownerDevice}
                              sharedDevices={aggSnap.sharedDevices}
                              nowMs={nowMs}
                              onSelect={handleSelectProvider}
                              onManageAuth={handleManageAgents}
                            />
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  {localOrPayg.length > 0 ||
                  (displayOverview && displayOverview.unsignedProviderCount > 0) ? (
                    <div
                      data-slot="usage-local-payg-group"
                      className="flex flex-wrap items-center justify-between gap-2 pt-2"
                    >
                      {localOrPayg.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[12px] text-muted-foreground">
                            {t('usage.canvas.localPaygTitle')}：
                          </span>
                          {localOrPayg.map((snap, idx) => {
                            const aggSnap = snap as Partial<AggregatedProviderQuotaSnapshot>;
                            const scopeKey = accountScopeKey(snap.providerId, snap.accountId);
                            const showAccountBadge =
                              (providerAccountCounts.get(snap.providerId.trim().toLowerCase()) ??
                                0) > 1 ||
                              (Boolean(snap.accountId) && snap.accountId !== 'default');
                            return (
                              <CompactLocalUsageCard
                                key={`${aggSnap.ownerNodeId ?? ''}:${scopeKey}:${idx}`}
                                snapshot={snap}
                                activeRange={effectiveRange}
                                selected={
                                  selectedProviderId === scopeKey &&
                                  (!selectedProviderNodeId ||
                                    !aggSnap.ownerNodeId ||
                                    selectedProviderNodeId === aggSnap.ownerNodeId)
                                }
                                showAccountBadge={showAccountBadge}
                                showDeviceOwnership={isMultiDeviceAll}
                                ownerDevice={aggSnap.ownerDevice}
                                sharedDevices={aggSnap.sharedDevices}
                                onSelect={handleSelectProvider}
                              />
                            );
                          })}
                        </div>
                      ) : (
                        <span />
                      )}

                      {displayOverview && displayOverview.unsignedProviderCount > 0 ? (
                        <button
                          type="button"
                          data-slot="usage-unsigned-providers-link"
                          onClick={handleManageAgents}
                          className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 whitespace-nowrap text-[11.5px] text-muted-foreground tx-fast hover:text-emphasis"
                        >
                          <span>
                            {t('usage.canvas.unsignedProvidersLink', {
                              count: displayOverview.unsignedProviderCount,
                            })}
                          </span>
                          <ArrowUpRight className="size-3" strokeWidth={1.75} aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </section>

                <SettingsSectionDivider className="my-7" />

                {/* 第三章：双栏无框消耗对账（按智能体与模型 × 按项目分布） */}
                <UsageRankings
                  topModels={displayOverview?.topModels ?? []}
                  topProjects={displayOverview?.topProjects ?? []}
                  selectedProviderId={selectedProviderId}
                  showDeviceBadges={isMultiDeviceAll}
                  onSelectProvider={handleSelectProvider}
                />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
UsageCanvas.displayName = 'UsageCanvas';

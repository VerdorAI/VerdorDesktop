/**
 * `[Renderer]` 幽篁「用量」（Usage）独立双栏工作台画布（`Usage LSide + Usage RSide`，对应 `design/0056`）。
 *
 * @remarks
 * - 复用「市场」画布相同的悬浮壳体几何、Electron 标题栏拖拽与交通灯偏移、{@link ContextualDeviceScopePill}、
 *   单层 `Escape` 退栈及右侧浮动详情卡拖拽调宽（`380px–520px`）；
 * - 上半区呈现已登录助手的实时「订阅额度」环形仪表与「按量与本地记录」精简卡（绝不绘制伪造配额环）；
 * - 下半区呈现「本地消耗总览」四维 KPI、每日堆叠柱状趋势图（`Token / 费用`）与模型/项目双栏排行；
 * - 遇到旧版节点 `UNIMPLEMENTED` 时温和降级，零报错弹窗。
 */

import * as React from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { AnimatePresence, m, type Transition } from 'motion/react';
import {
  AlertCircle,
  ArrowUpCircle,
  Loader2,
  PanelLeftOpen,
  RefreshCw,
  Settings,
} from 'lucide-react';
import type { UsageTimeRangeKey } from '@shared/types/index';
import { ContextualDeviceScopePill } from '@/components/common/ContextualDeviceScopePill';
import { Button } from '@/components/ui/button';
import { floatingShellVariants } from '@/components/ui/floating-panel';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import {
  MOBILE_BREAKPOINT_PX,
  RIGHT_BASE_CHAT_MIN_RESERVE,
  useUiStore,
} from '@/stores/ui.store';
import { useUsageStore } from '@/stores/usage.store';
import { DailyTrendChart } from './DailyTrendChart';
import { CompactLocalUsageCard, QuotaRingCard } from './QuotaRingCard';
import { UsageRankings } from './UsageRankings';
import { UsageRSide } from './UsageRSide';
import {
  formatFreshness,
  formatUsagePercent,
  formatUsageRangeLabel,
  formatUsageTokens,
  formatUsageUsd,
  partitionProviderSnapshots,
  sumUsageTokens,
} from './usageHelpers';

// ==============================
// 私有几何、动效与范围分段常量
// ==============================

const SPRING_DETAIL_ENTER: Transition = { type: 'spring', stiffness: 380, damping: 32, mass: 0.9 };
const SPRING_DETAIL_EXIT: Transition = { type: 'spring', stiffness: 460, damping: 38, mass: 0.85 };
const REDUCED_TRANSITION: Transition = { duration: 0.12, ease: 'easeOut' };
const INSTANT_TRANSITION: Transition = { duration: 0 };

const NARROW_SIDEBAR_BREAKPOINT = 1024;
const DETAIL_MARGIN_GAP = 10;
const USAGE_RSIDE_WIDTH_MIN = 380;
const USAGE_RSIDE_WIDTH_DEFAULT = 440;
const USAGE_RSIDE_WIDTH_MAX = 520;
const REFRESH_ALL_SOFT_COOLDOWN_MS = 30_000;

const RANGE_OPTIONS: ReadonlyArray<{
  readonly id: UsageTimeRangeKey;
  readonly label: string;
}> = [
  { id: '7d', label: '7 天' },
  { id: '30d', label: '30 天' },
  { id: 'all', label: '全部' },
];

function isUsageRange(raw: unknown): raw is UsageTimeRangeKey {
  return raw === '7d' || raw === '30d' || raw === 'all';
}

// ==============================
// 导出独立用量画布组件
// ==============================

/**
 * `[Renderer]` `/nodes/$nodeId/usage` 路由挂载的「用量」独立双栏工作台画布。
 */
export const UsageCanvas: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();

  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);

  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const openSettingsModal = useUiStore((s) => s.openSettingsModal);
  const pushToast = useUiStore((s) => s.pushToast);

  const overview = useUsageStore((s) => s.overview);
  const activeRange = useUsageStore((s) => s.activeRange);
  const chartMetric = useUsageStore((s) => s.chartMetric);
  const selectedProviderId = useUsageStore((s) => s.selectedProviderId);
  const detailByProvider = useUsageStore((s) => s.detailByProvider);
  const loading = useUsageStore((s) => s.loading);
  const error = useUsageStore((s) => s.error);
  const unsupportedByOldDaemon = useUsageStore((s) => s.unsupportedByOldDaemon);
  const detailLoadingProviderId = useUsageStore((s) => s.detailLoadingProviderId);
  const detailError = useUsageStore((s) => s.detailError);
  const refreshingIds = useUsageStore((s) => s.refreshingIds);
  const refreshingAll = useUsageStore((s) => s.refreshingAll);

  const setActiveRange = useUsageStore((s) => s.setActiveRange);
  const setChartMetric = useUsageStore((s) => s.setChartMetric);
  const setSelectedProviderId = useUsageStore((s) => s.setSelectedProviderId);
  const loadOverview = useUsageStore((s) => s.loadOverview);
  const refreshQuota = useUsageStore((s) => s.refreshQuota);
  const loadProviderDetail = useUsageStore((s) => s.loadProviderDetail);

  const search = (location.search ?? {}) as {
    range?: string;
    provider?: string;
  };

  const [selectedDayKey, setSelectedDayKey] = React.useState<string | null>(null);
  const [rsideWidthPx, setRsideWidthPx] = React.useState<number>(USAGE_RSIDE_WIDTH_DEFAULT);
  const [draftDetailWidth, setDraftDetailWidth] = React.useState<number | null>(null);
  const [draggingDetail, setDraggingDetail] = React.useState(false);
  const [lastManualRefreshMs, setLastManualRefreshMs] = React.useState<number>(0);
  const [nowMs, setNowMs] = React.useState<number>(() => Date.now());
  const [viewportWidth, setViewportWidth] = React.useState<number>(() =>
    typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1440,
  );

  const canvasRef = React.useRef<HTMLDivElement | null>(null);
  const resizeCleanupRef = React.useRef<(() => void) | null>(null);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setViewportWidth(window.innerWidth || 1440);
    window.addEventListener('resize', onResize);
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => {
      window.removeEventListener('resize', onResize);
      window.clearInterval(timer);
      resizeCleanupRef.current?.();
    };
  }, []);

  // 同步外部深链 `?range=` 与 `?provider=`
  const routeRange: UsageTimeRangeKey | undefined = isUsageRange(search.range)
    ? search.range
    : undefined;
  const routeProvider =
    typeof search.provider === 'string' && search.provider.trim().length > 0
      ? search.provider.trim()
      : null;

  const nodeKey = activeNodeId || endpointAddress || 'default';

  React.useEffect(() => {
    const targetRange = routeRange ?? useUsageStore.getState().activeRange;
    void loadOverview(targetRange);
  }, [nodeKey, routeRange, loadOverview]);

  React.useEffect(() => {
    if (!routeProvider) return;
    setSelectedProviderId(routeProvider);
    void loadProviderDetail(routeProvider, routeRange ?? useUsageStore.getState().activeRange);
  }, [routeProvider, routeRange, nodeKey, setSelectedProviderId, loadProviderDetail]);

  // 切换时间范围时清除单日高亮
  React.useEffect(() => {
    setSelectedDayKey(null);
  }, [activeRange, nodeKey]);

  const updateRouteSearch = React.useCallback(
    (patch: { range?: UsageTimeRangeKey; provider?: string | null }) => {
      if (!activeNodeId) return;
      const nextRange = patch.range ?? activeRange;
      const nextProvider =
        patch.provider !== undefined ? patch.provider : selectedProviderId;
      const nextSearch: Record<string, string | undefined> = {
        range: nextRange,
        ...(nextProvider ? { provider: nextProvider } : {}),
      };
      void navigate({
        to: '/nodes/$nodeId/usage' as never,
        params: { nodeId: activeNodeId } as never,
        search: nextSearch as never,
        replace: true,
      });
    },
    [activeNodeId, activeRange, navigate, selectedProviderId],
  );

  const handleSelectRange = React.useCallback(
    (nextRange: UsageTimeRangeKey) => {
      setActiveRange(nextRange);
      updateRouteSearch({ range: nextRange });
    },
    [setActiveRange, updateRouteSearch],
  );

  const handleSelectProvider = React.useCallback(
    (providerId: string) => {
      const trimmed = providerId.trim();
      if (!trimmed) return;
      setSelectedProviderId(trimmed);
      void loadProviderDetail(trimmed);
      updateRouteSearch({ provider: trimmed });
    },
    [loadProviderDetail, setSelectedProviderId, updateRouteSearch],
  );

  const handleCloseDetail = React.useCallback(() => {
    setSelectedProviderId(null);
    updateRouteSearch({ provider: null });
  }, [setSelectedProviderId, updateRouteSearch]);

  // 单层 Escape 退栈关闭 Usage RSide（高优先级模态窗打开时不拦截）
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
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
      if (selectedProviderId) {
        event.preventDefault();
        event.stopPropagation();
        handleCloseDetail();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleCloseDetail, selectedProviderId]);

  const handleRefreshAll = React.useCallback(async () => {
    if (refreshingAll) return;
    setLastManualRefreshMs(Date.now());
    const result = await refreshQuota();
    setNowMs(Date.now());
    if (!result) return;
    if (result.refreshedCount > 0) {
      pushToast(`已更新 ${result.refreshedCount} 个助手的订阅额度`);
    } else if (result.skippedCooldownCount > 0) {
      pushToast('刚刚已刷新过额度，已保留最新记录');
    }
  }, [pushToast, refreshQuota, refreshingAll]);

  const handleRefreshProvider = React.useCallback(
    async (providerId: string) => {
      const result = await refreshQuota(providerId);
      setNowMs(Date.now());
      if (!result) return;
      if (result.refreshedCount > 0) {
        pushToast('已刷新当前助手订阅额度');
      } else if (result.skippedCooldownCount > 0) {
        pushToast('处于冷却期内，已保留上次同步记录');
      }
    },
    [pushToast, refreshQuota],
  );

  const handleOpenSession = React.useCallback(
    (sessionId: string) => {
      if (!activeNodeId || !sessionId) return;
      void navigate({
        to: '/nodes/$nodeId/sessions/$sessionId' as never,
        params: { nodeId: activeNodeId, sessionId } as never,
      });
    },
    [activeNodeId, navigate],
  );

  const handleManageAgents = React.useCallback(() => {
    openSettingsModal('agents');
  }, [openSettingsModal]);

  const handleManageDevices = React.useCallback(() => {
    openSettingsModal('devices');
  }, [openSettingsModal]);

  // 动态拖拽调宽 Usage RSide（380px–520px，且左侧画布保底 >= 420px）
  const handleStartResizeDetail = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      event.preventDefault();
      event.stopPropagation();
      const canvasRect = canvasRef.current?.getBoundingClientRect();
      if (!canvasRect) return;

      document.body.classList.add('resizing-col');
      setDraggingDetail(true);

      const maxAllowed = Math.min(
        USAGE_RSIDE_WIDTH_MAX,
        Math.max(
          USAGE_RSIDE_WIDTH_MIN,
          Math.floor(canvasRect.width - RIGHT_BASE_CHAT_MIN_RESERVE - DETAIL_MARGIN_GAP * 3),
        ),
      );
      let latestWidth = rsideWidthPx;

      const onMove = (moveEvent: MouseEvent) => {
        const raw = Math.round(canvasRect.right - moveEvent.clientX - DETAIL_MARGIN_GAP);
        latestWidth = Math.max(USAGE_RSIDE_WIDTH_MIN, Math.min(maxAllowed, raw));
        setDraftDetailWidth(latestWidth);
      };

      const cleanup = () => {
        document.body.classList.remove('resizing-col');
        setDraggingDetail(false);
        setDraftDetailWidth(null);
        setRsideWidthPx(latestWidth);
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', cleanup);
        window.removeEventListener('blur', cleanup);
        resizeCleanupRef.current = null;
      };

      resizeCleanupRef.current = cleanup;
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', cleanup);
      window.addEventListener('blur', cleanup);
    },
    [rsideWidthPx],
  );

  const capabilities = getPlatformCapabilities();
  const isElectron = capabilities.runtime === 'electron';
  const isNarrowViewport = viewportWidth < NARROW_SIDEBAR_BREAKPOINT;
  const isMobileViewport = viewportWidth < MOBILE_BREAKPOINT_PX;
  const showExpandSidebarBtn = isNarrowViewport || !sidebarOpen;
  const needsTrafficLightOffset = isElectron && showExpandSidebarBtn;

  const canvasAvailWidth = canvasRef.current?.clientWidth || viewportWidth;
  const dynamicMaxDetailWidth = Math.min(
    USAGE_RSIDE_WIDTH_MAX,
    Math.max(
      USAGE_RSIDE_WIDTH_MIN,
      Math.floor(canvasAvailWidth - RIGHT_BASE_CHAT_MIN_RESERVE - DETAIL_MARGIN_GAP * 3),
    ),
  );
  const effectiveDetailWidth = Math.max(
    USAGE_RSIDE_WIDTH_MIN,
    Math.min(dynamicMaxDetailWidth, draftDetailWidth ?? rsideWidthPx),
  );

  const detailEnterTransition: Transition =
    resolvedMotionMode === 'off'
      ? INSTANT_TRANSITION
      : resolvedMotionMode === 'reduced'
        ? REDUCED_TRANSITION
        : SPRING_DETAIL_ENTER;
  const detailExitTransition: Transition =
    resolvedMotionMode === 'off'
      ? INSTANT_TRANSITION
      : resolvedMotionMode === 'reduced'
        ? REDUCED_TRANSITION
        : SPRING_DETAIL_EXIT;

  const providers = overview?.providers ?? [];
  const { livePlan, localOrPayg } = React.useMemo(
    () => partitionProviderSnapshots(providers),
    [providers],
  );

  const providerNameMap = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of providers) {
      if (p.providerId) {
        map[p.providerId] = p.displayName || p.providerId;
      }
    }
    for (const row of overview?.topModels ?? []) {
      if (row.providerId && !map[row.providerId]) {
        map[row.providerId] = row.providerDisplayName || row.providerId;
      }
    }
    return map;
  }, [overview?.topModels, providers]);

  const latestFetchedAtMs = React.useMemo(() => {
    let latest = 0;
    for (const p of providers) {
      if (p.fetchedAtUnixMs > latest) {
        latest = p.fetchedAtUnixMs;
      }
    }
    return latest || overview?.generatedAtUnixMs || 0;
  }, [overview?.generatedAtUnixMs, providers]);

  const isSoftCooldown =
    !refreshingAll &&
    lastManualRefreshMs > 0 &&
    nowMs - lastManualRefreshMs < REFRESH_ALL_SOFT_COOLDOWN_MS;

  const selectedSnapshot = React.useMemo(
    () =>
      selectedProviderId
        ? providers.find((p) => p.providerId === selectedProviderId) ?? null
        : null,
    [providers, selectedProviderId],
  );
  const selectedDetail = selectedProviderId ? detailByProvider[selectedProviderId] ?? null : null;
  const isSelectedRefreshing = Boolean(
    selectedProviderId && refreshingIds.includes(selectedProviderId),
  );

  const summary = overview?.localSummary;
  const totalTokens = sumUsageTokens(summary?.total);
  const cacheTotal =
    (summary?.total.cacheReadTokens ?? 0) + (summary?.total.cacheWriteTokens ?? 0);

  return (
    <div
      ref={canvasRef}
      data-slot="usage-canvas"
      className="relative flex h-full min-h-0 w-full overflow-hidden select-none"
    >
      {/* Usage LSide：底层全宽主画布 */}
      <div
        data-slot="usage-lside"
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      >
        {/* 吸顶极简页头（48px / Electron 52px 含拖拽与交通灯留白） */}
        <header
          data-slot="usage-topbar"
          style={
            isElectron ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties) : undefined
          }
          className={cn(
            'flex shrink-0 items-center justify-between gap-3 border-b border-border/70 px-5',
            isElectron ? 'h-[52px] pt-2.5' : 'h-12',
            needsTrafficLightOffset && 'pl-[92px]',
          )}
        >
          <div
            className="flex min-w-0 items-center gap-3"
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          >
            {showExpandSidebarBtn ? (
              <button
                type="button"
                onClick={toggleSidebar}
                aria-label="展开侧边栏"
                title="展开侧边栏 (⌘\)"
                className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                <PanelLeftOpen className="size-4" strokeWidth={1.75} />
              </button>
            ) : null}

            <h1 className="shrink-0 text-[15px] font-medium text-foreground">用量</h1>

            <div
              role="tablist"
              aria-label="统计时间范围"
              data-slot="usage-range-tabs"
              className="inline-flex h-8 items-center gap-0.5 rounded-lg border border-border/80 bg-muted/60 p-0.5"
            >
              {RANGE_OPTIONS.map((item) => {
                const active = activeRange === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-slot={`usage-range-tab-${item.id}`}
                    onClick={() => handleSelectRange(item.id)}
                    className={cn(
                      'inline-flex h-6.5 items-center rounded-md px-2.5 text-[12px] tx-fast cursor-pointer whitespace-nowrap',
                      active
                        ? 'bg-card font-medium text-foreground shadow-2xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div
            className="flex shrink-0 items-center gap-2"
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          >
            <ContextualDeviceScopePill
              compact={isMobileViewport}
              popoverTitle="当前查看用量的设备"
              switchToastPrefix="已切换用量目标设备至"
            />

            <Button
              type="button"
              variant="outline"
              size="sm"
              data-slot="usage-refresh-all-btn"
              disabled={refreshingAll || unsupportedByOldDaemon || isSoftCooldown}
              onClick={() => void handleRefreshAll()}
              title={isSoftCooldown ? '刚刚更新过，请稍后再试' : '刷新已登录助手的实时订阅额度'}
            >
              <RefreshCw
                className={cn('size-3.5', refreshingAll && 'animate-spin')}
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <span>
                {refreshingAll ? '刷新中…' : isSoftCooldown ? '刚刚更新' : '刷新额度'}
              </span>
            </Button>
          </div>
        </header>

        {/* 主内容滚动容器（居中 max-w-[980px] 纸墨留白） */}
        <div className="contain-panel min-h-0 flex-1 overflow-y-auto px-5 py-5">
          <div className="mx-auto w-full max-w-[980px] space-y-6">
            {/* 旧版节点温和降级提示 */}
            {unsupportedByOldDaemon ? (
              <section
                data-slot="usage-unsupported-card"
                className="flex flex-col items-center justify-center rounded-xl border border-border bg-card px-6 py-12 text-center"
              >
                <span
                  aria-hidden="true"
                  className="inline-flex size-10 items-center justify-center rounded-lg bg-secondary text-muted-foreground"
                >
                  <ArrowUpCircle className="size-5" strokeWidth={1.75} />
                </span>
                <h2 className="mt-3 text-[15px] font-medium text-foreground">
                  当前节点版本暂不支持用量总览，升级节点后即可查看
                </h2>
                <p className="mt-1.5 max-w-[440px] text-[12.5px] leading-relaxed text-muted-foreground">
                  当前连接的运行节点尚未开启用量与订阅额度能力。升级节点或切换至新版设备后，将自动恢复实时额度与本地消耗统计。
                </p>
                <div className="mt-4">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-slot="usage-check-node-btn"
                    onClick={handleManageDevices}
                  >
                    检查节点更新
                  </Button>
                </div>
              </section>
            ) : error && !overview ? (
              <section
                data-slot="usage-error-card"
                className="flex flex-col items-center justify-center rounded-xl border border-border bg-card px-6 py-10 text-center"
              >
                <AlertCircle
                  className="size-6 text-muted-foreground"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <h2 className="mt-2.5 text-[14px] font-medium text-foreground">
                  暂时无法加载用量数据
                </h2>
                <p className="mt-1 text-[12.5px] text-muted-foreground">
                  请确认当前设备连接正常后重试。
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-4"
                  onClick={() => void loadOverview()}
                >
                  重试
                </Button>
              </section>
            ) : (
              <>
                {/* 上半区：订阅额度 */}
                <section data-slot="usage-quota-section" className="space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <h2 className="text-[14px] font-medium text-foreground">订阅额度</h2>
                      {loading && !overview ? (
                        <Loader2
                          className="size-3.5 animate-spin text-muted-foreground"
                          aria-hidden="true"
                        />
                      ) : null}
                    </div>
                    {latestFetchedAtMs > 0 ? (
                      <span
                        data-slot="usage-quota-freshness"
                        className="text-[11.5px] text-muted-foreground tabular"
                      >
                        {formatFreshness(latestFetchedAtMs, nowMs)}
                      </span>
                    ) : null}
                  </div>

                  {providers.length === 0 && !loading ? (
                    <div
                      data-slot="usage-empty-providers"
                      className="flex flex-col items-center justify-center rounded-xl border border-border bg-card px-6 py-10 text-center"
                    >
                      <h3 className="text-[14px] font-medium text-foreground">
                        暂无已登录智能体
                      </h3>
                      <p className="mt-1.5 max-w-[420px] text-[12.5px] text-muted-foreground">
                        前往设置完成任意智能体登录或配置后，即可在此查看订阅额度与本地消耗统计。
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="mt-4"
                        onClick={handleManageAgents}
                      >
                        <Settings className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                        <span>前往设置</span>
                      </Button>
                    </div>
                  ) : (
                    <>
                      {/* 实时订阅额度卡片网格 */}
                      {livePlan.length > 0 ? (
                        <div
                          data-slot="usage-live-plan-grid"
                          className="grid grid-cols-1 gap-3.5 md:grid-cols-2"
                        >
                          {livePlan.map((snap) => (
                            <QuotaRingCard
                              key={snap.providerId}
                              snapshot={snap}
                              activeRange={activeRange}
                              selected={selectedProviderId === snap.providerId}
                              nowMs={nowMs}
                              onSelect={handleSelectProvider}
                              onManageAuth={handleManageAgents}
                            />
                          ))}
                        </div>
                      ) : null}

                      {/* 按量与本地记录精简卡行（零伪造配额环） */}
                      {localOrPayg.length > 0 ? (
                        <div data-slot="usage-local-payg-group" className="space-y-2">
                          <h3 className="text-[12px] font-medium text-muted-foreground">
                            按量与本地记录
                          </h3>
                          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                            {localOrPayg.map((snap) => (
                              <CompactLocalUsageCard
                                key={snap.providerId}
                                snapshot={snap}
                                activeRange={activeRange}
                                selected={selectedProviderId === snap.providerId}
                                onSelect={handleSelectProvider}
                              />
                            ))}
                          </div>
                        </div>
                      ) : null}
                    </>
                  )}

                  {/* 未登录助手尾部克制折叠入口 */}
                  {overview && overview.unsignedProviderCount > 0 ? (
                    <div className="pt-0.5">
                      <button
                        type="button"
                        data-slot="usage-unsigned-providers-link"
                        onClick={handleManageAgents}
                        className="inline-flex items-center text-[12px] text-muted-foreground tx-fast hover:text-foreground cursor-pointer"
                      >
                        还有 {overview.unsignedProviderCount} 个助手未登录 · 前往设置
                      </button>
                    </div>
                  ) : null}
                </section>

                {/* 下半区：本地消耗总览 */}
                <section data-slot="usage-local-section" className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-[14px] font-medium text-foreground">本地消耗总览</h2>
                    <span className="text-[11.5px] text-muted-foreground">
                      {formatUsageRangeLabel(activeRange)}
                    </span>
                  </div>

                  {/* 四维 KPI 概览条（柔和无框表面分层） */}
                  <div
                    data-slot="usage-kpi-strip"
                    className="grid grid-cols-2 gap-3 lg:grid-cols-4"
                  >
                    <div className="rounded-lg bg-secondary/55 px-4 py-3.5">
                      <div className="text-[11.5px] text-muted-foreground">总消耗 Token</div>
                      <div className="mt-1.5 font-mono text-[20px] font-semibold leading-tight text-foreground tabular select-text">
                        {formatUsageTokens(totalTokens)}
                      </div>
                      <div className="mt-1.5 truncate text-[11px] text-muted-foreground tabular">
                        输入 {formatUsageTokens(summary?.total.inputTokens ?? 0)} · 输出{' '}
                        {formatUsageTokens(summary?.total.outputTokens ?? 0)} · 缓存{' '}
                        {formatUsageTokens(cacheTotal)}
                      </div>
                    </div>

                    <div className="rounded-lg bg-secondary/55 px-4 py-3.5">
                      <div className="text-[11.5px] text-muted-foreground">缓存命中率</div>
                      <div className="mt-1.5 font-mono text-[20px] font-semibold leading-tight text-foreground tabular select-text">
                        {formatUsagePercent((summary?.cacheHitRate ?? 0) * 100, 1)}
                      </div>
                      <div className="mt-1.5 truncate text-[11px] text-muted-foreground tabular">
                        缓存读取 {formatUsageTokens(summary?.total.cacheReadTokens ?? 0)} Token
                      </div>
                    </div>

                    <div className="rounded-lg bg-secondary/55 px-4 py-3.5">
                      <div className="text-[11.5px] text-muted-foreground">估算费用</div>
                      <div className="mt-1.5 font-mono text-[20px] font-semibold leading-tight text-foreground tabular select-text">
                        {formatUsageUsd(summary?.total.costUsd ?? 0)}
                      </div>
                      <div className="mt-1.5 truncate text-[11px] text-muted-foreground">
                        按公开单价估算，订阅内不另扣费
                      </div>
                    </div>

                    <div className="rounded-lg bg-secondary/55 px-4 py-3.5">
                      <div className="text-[11.5px] text-muted-foreground">活跃回合</div>
                      <div className="mt-1.5 font-mono text-[20px] font-semibold leading-tight text-foreground tabular select-text">
                        {summary?.totalTurns ?? 0} 轮
                      </div>
                      <div className="mt-1.5 truncate text-[11px] text-muted-foreground tabular">
                        覆盖 {summary?.activeSessions ?? 0} 个对话 · {summary?.activeProviders ?? 0}{' '}
                        个助手
                      </div>
                    </div>
                  </div>

                  {/* 每日堆叠柱状趋势图 */}
                  <DailyTrendChart
                    buckets={overview?.dailyBuckets ?? []}
                    metric={chartMetric}
                    onChangeMetric={setChartMetric}
                    providerNameMap={providerNameMap}
                    selectedDayKey={selectedDayKey}
                    onSelectDayKey={setSelectedDayKey}
                  />

                  {/* 双栏排行榜 */}
                  <UsageRankings
                    topModels={overview?.topModels ?? []}
                    topProjects={overview?.topProjects ?? []}
                    selectedProviderId={selectedProviderId}
                    onSelectProvider={handleSelectProvider}
                  />
                </section>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Usage RSide：右侧全高悬浮详情抽屉（桌面并排可拖宽 380–520px / 移动端全屏推入） */}
      <AnimatePresence initial={false}>
        {selectedProviderId ? (
          isMobileViewport ? (
            <m.aside
              key="usage-rside-mobile"
              initial={resolvedMotionMode === 'off' ? false : { x: '100%' }}
              animate={{ x: 0, transition: detailEnterTransition }}
              exit={{ x: '100%', transition: detailExitTransition }}
              className="fixed inset-0 z-[var(--z-sheet-float)] flex flex-col bg-card"
            >
              <UsageRSide
                providerId={selectedProviderId}
                snapshot={selectedSnapshot}
                detail={selectedDetail}
                activeRange={activeRange}
                loading={detailLoadingProviderId === selectedProviderId}
                error={detailError}
                refreshing={isSelectedRefreshing}
                nowMs={nowMs}
                onClose={handleCloseDetail}
                onRefreshProvider={(id) => void handleRefreshProvider(id)}
                onOpenSession={handleOpenSession}
                onManageAuth={handleManageAgents}
              />
            </m.aside>
          ) : (
            <m.aside
              key="usage-rside-docked"
              initial={
                resolvedMotionMode === 'full' ? { opacity: 0.01, x: 24 } : { opacity: 0 }
              }
              animate={{ opacity: 1, x: 0, transition: detailEnterTransition }}
              exit={
                resolvedMotionMode === 'full'
                  ? { opacity: 0, x: 24, transition: detailExitTransition }
                  : { opacity: 0, transition: detailExitTransition }
              }
              style={{ width: effectiveDetailWidth }}
              className={cn(
                'relative my-2.5 mr-2.5 shrink-0',
                draggingDetail ? '' : 'tx-panel',
              )}
            >
              {/* 左缘 6px 拖拽调宽手柄 */}
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="拖拽调整用量详情面板宽度"
                data-slot="usage-rside-resize-handle"
                onMouseDown={handleStartResizeDetail}
                className="absolute top-3 bottom-3 -left-1.5 z-[var(--z-local-float)] w-2 cursor-col-resize rounded-full tx-fast hover:bg-primary/25"
              />

              <div
                className={cn(
                  floatingShellVariants({ surface: 'card' }),
                  'h-full w-full overflow-hidden rounded-xl border border-border bg-card',
                )}
              >
                <UsageRSide
                  providerId={selectedProviderId}
                  snapshot={selectedSnapshot}
                  detail={selectedDetail}
                  activeRange={activeRange}
                  loading={detailLoadingProviderId === selectedProviderId}
                  error={detailError}
                  refreshing={isSelectedRefreshing}
                  nowMs={nowMs}
                  onClose={handleCloseDetail}
                  onRefreshProvider={(id) => void handleRefreshProvider(id)}
                  onOpenSession={handleOpenSession}
                  onManageAuth={handleManageAgents}
                />
              </div>
            </m.aside>
          )
        ) : null}
      </AnimatePresence>
    </div>
  );
};
UsageCanvas.displayName = 'UsageCanvas';

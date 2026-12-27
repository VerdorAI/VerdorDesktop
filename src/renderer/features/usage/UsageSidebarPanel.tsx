/**
 * `[Renderer]` 幽篁「用量」板块专属 240px 左侧导览侧栏组件（对应 `/nodes/$nodeId/usage`，`design/0056` V4）。
 *
 * @remarks
 * - 与 {@link @/features/sidebar#SidebarPanel}、{@link @/features/projects#WorkspaceSidebarPanel}、
 *   {@link @/features/artifacts/ArtifactsSidebarPanel#ArtifactsSidebarPanel} 及
 *   {@link @/features/automation/AutomationSidebarPanel#AutomationSidebarPanel} 共享 `WorkbenchShell` 240px 左侧槽位、
 *   macOS 红绿灯安全留白、`ResizeHandle` 拖拽调宽、`useHoverPlate` 滑板动效与底部 `NodeSwitcher` 收口；
 * - 置顶固定「全局总览」，下方按「订阅额度（内嵌 3px 实时剩余微轨与预警色脊）」与「按量与本地记录（零伪造配额条）」导览全部已登录助手；
 * - 首屏零图表引擎红线：严禁导入 `echarts` 或图表画布原语，确保主包 `index-*.js` 零图表体积耦合。
 */

import * as React from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import {
  ArrowUpRight,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  Sun,
  TrendingUp,
} from 'lucide-react';
import {
  accountScopeKey,
  isUsageTimeRangeKey,
  type ProviderQuotaSnapshotDto,
  type QuotaWindowDto,
  type UsageTimeRangeKey,
} from '@shared/types/index';
import { AiBrandIcon } from '@/components/icons';
import {
  DEFAULT_LOCAL_DEVICE_COLOR,
  resolveDeviceColorTone,
} from '@/components/ui/device-color-registry';
import { floatingShellVariants } from '@/components/ui/floating-panel';
import { ResizeHandle } from '@/components/ui/resize-handle';
import { StatusSpine, type StatusSpineTone } from '@/components/ui/status-badge';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import { NodeSwitcher } from '@/features/sidebar';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { isMacPlatform } from '@/lib/keybindings';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import {
  ACTIVITY_BAR_WIDTH,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  useUiStore,
} from '@/stores/ui.store';
import {
  readCachedUsageOverview,
  useUsageStore,
  type AggregatedProviderQuotaSnapshot,
} from '@/stores/usage.store';
import {
  computeRemainingPercent,
  formatQuotaWindowLabel,
  formatRemainingPercent,
  formatResetDisplay,
  formatUsageTokens,
  formatUsageUsd,
  getQuotaSeverityMeta,
  partitionProviderSnapshots,
  sumUsageTokens,
} from './usageHelpers';

// ==============================
// 导出组件属性契约
// ==============================

/** `[Renderer]` {@link UsageSidebarPanel} 组件属性。 */
export interface UsageSidebarPanelProps {
  /** 是否以主壳体一体化模式挂载（紧邻 `ActivityBar` 右侧）。 */
  readonly integrated?: boolean;
  /** 是否挂载于窄屏滑动抽屉内。 */
  readonly inDrawer?: boolean;
  /** 是否以折叠悬停浮窗（Hover Peek）形态呈现。 */
  readonly isPeek?: boolean;
  readonly onCollapse?: () => void;
  readonly onNavigateDone?: () => void;
  readonly onPinSidebar?: () => void;
  readonly onOverlayLockChange?: (locked: boolean) => void;
  readonly className?: string;
}

// ==============================
// 私有主窗口选取与书脊色阶辅助
// ==============================

function pickPrimaryWindow(windows: readonly QuotaWindowDto[]): QuotaWindowDto | null {
  if (windows.length === 0) return null;
  let best = windows[0];
  for (let i = 1; i < windows.length; i += 1) {
    const candidate = windows[i];
    if (
      (candidate.isPrimary && !best.isPrimary) ||
      (candidate.isPrimary === best.isPrimary && candidate.usedPercent > best.usedPercent)
    ) {
      best = candidate;
    }
  }
  return best;
}

function resolveAgentSpineTone(
  snapshot: ProviderQuotaSnapshotDto,
  isSelected: boolean,
): StatusSpineTone {
  if (isSelected) return 'primary';
  let peakUsed = 0;
  for (const win of snapshot.windows) {
    if (Number.isFinite(win.usedPercent) && win.usedPercent > peakUsed) {
      peakUsed = win.usedPercent;
    }
  }
  if (peakUsed >= 95) return 'destructive';
  if (peakUsed >= 85) return 'amber';
  return 'none';
}

// ==============================
// 导出专属用量导览侧栏组件
// ==============================

/**
 * `[Renderer]` 幽篁「用量」画布专属 240px 左侧导览栏。
 */
export const UsageSidebarPanel: React.FC<UsageSidebarPanelProps> = ({
  integrated = false,
  inDrawer = false,
  isPeek = false,
  onCollapse,
  onNavigateDone,
  onPinSidebar,
  onOverlayLockChange,
  className,
}) => {
  const { t } = useAppTranslation('market');
  const navigate = useNavigate();
  const location = useLocation();

  const resolvedTheme = useUiStore((s) => s.resolvedTheme);
  const setTheme = useUiStore((s) => s.setTheme);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const sidebarWidth = useUiStore((s) => s.sidebarWidth);
  const setSidebarWidth = useUiStore((s) => s.setSidebarWidth);
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const settingsModalOpen = useUiStore((s) => s.settingsModalOpen);
  const openSettingsModal = useUiStore((s) => s.openSettingsModal);
  const isWindowFullscreen = useUiStore((s) => s.isWindowFullscreen);

  const devices = useConnectionStore((s) => s.devices);
  const viewScope = useConnectionStore((s) => s.viewScope);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);

  const byNode = useUsageStore((s) => s.byNode);
  const overview = useUsageStore((s) => s.overview);
  const activeRange = useUsageStore((s) => s.activeRange);
  const selectedProviderId = useUsageStore((s) => s.selectedProviderId);
  const selectedProviderNodeId = useUsageStore((s) => s.selectedProviderNodeId);
  const loading = useUsageStore((s) => s.loading);
  const unsupportedByOldDaemon = useUsageStore((s) => s.unsupportedByOldDaemon);
  const setSelectedProviderId = useUsageStore((s) => s.setSelectedProviderId);
  const loadProviderDetail = useUsageStore((s) => s.loadProviderDetail);
  const getAggregatedOverviewForScope = useUsageStore((s) => s.getAggregatedOverviewForScope);

  const [query, setQuery] = React.useState('');
  const [nodeSwitcherLocked, setNodeSwitcherLocked] = React.useState(false);
  const [nowMs, setNowMs] = React.useState<number>(() => Date.now());
  const listHoverPlate = useHoverPlate();

  React.useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  React.useEffect(() => {
    onOverlayLockChange?.(nodeSwitcherLocked);
  }, [nodeSwitcherLocked, onOverlayLockChange]);

  React.useEffect(() => {
    return () => {
      onOverlayLockChange?.(false);
    };
  }, [onOverlayLockChange]);

  const resizeCleanupRef = React.useRef<(() => void) | null>(null);
  React.useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
      resizeCleanupRef.current = null;
    };
  }, []);

  const capabilities = getPlatformCapabilities();
  const isElectron = capabilities.runtime === 'electron';
  const showTrafficLightSpacer =
    isElectron && isMacPlatform() && !isWindowFullscreen && !integrated;
  const enableHeaderDragRegion = isElectron && !inDrawer && !isPeek;
  const commandPaletteHint = React.useMemo(
    () => (isMacPlatform() ? '⌘K' : 'Ctrl+K'),
    [],
  );
  const canResize = !inDrawer && !isPeek;

  const handleStartResize = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (!canResize) return;
      event.preventDefault();
      document.body.classList.add('resizing-col');
      useUiStore.getState().setSidebarDragging(true);
      const offset = integrated ? ACTIVITY_BAR_WIDTH : 0;
      let rafId: number | null = null;
      let pendingWidth: number | null = null;
      const flushWidth = () => {
        if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
          window.cancelAnimationFrame(rafId);
        }
        rafId = null;
        if (pendingWidth !== null) {
          const widthToApply = pendingWidth;
          pendingWidth = null;
          setSidebarWidth(widthToApply);
        }
      };
      const onMove = (moveEvent: MouseEvent) => {
        pendingWidth = Math.min(
          SIDEBAR_WIDTH_MAX,
          Math.max(SIDEBAR_WIDTH_MIN, Math.round(moveEvent.clientX - offset)),
        );
        if (typeof window.requestAnimationFrame !== 'function') {
          flushWidth();
          return;
        }
        if (rafId === null) {
          rafId = window.requestAnimationFrame(flushWidth);
        }
      };
      const cleanup = () => {
        flushWidth();
        document.body.classList.remove('resizing-col');
        useUiStore.getState().setSidebarDragging(false);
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
    [canResize, integrated, setSidebarWidth],
  );

  const search = (location.search ?? {}) as {
    range?: string;
    provider?: string;
  };
  const effectiveRange: UsageTimeRangeKey = isUsageTimeRangeKey(search.range)
    ? search.range
    : activeRange;
  const nodeKey = activeNodeId || endpointAddress || 'default';
  const connectedDevices = React.useMemo(
    () => devices.filter((d) => d.status === 'connected'),
    [devices],
  );
  const effectiveScope: 'all' | string =
    devices.length > 0 ? viewScope || 'all' : nodeKey;
  const isMultiDeviceAll =
    devices.length > 0 && effectiveScope === 'all' && connectedDevices.length > 1;
  const routeNodeParam =
    devices.length > 0
      ? effectiveScope === 'all'
        ? 'all'
        : effectiveScope
      : activeNodeId || 'default';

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
  const providers = displayOverview?.providers ?? [];

  const providerAccountCounts = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of providers) {
      const pid = p.providerId.trim().toLowerCase();
      if (!pid) continue;
      counts.set(pid, (counts.get(pid) ?? 0) + 1);
    }
    return counts;
  }, [providers]);

  const filteredProviders = React.useMemo(() => {
    const kw = query.trim().toLowerCase();
    if (!kw) return providers;
    return providers.filter((p) => {
      const name = (p.displayName || p.providerId).toLowerCase();
      const acct = (p.accountLabel || '').toLowerCase();
      const plan = (p.planLabel || '').toLowerCase();
      const masked = (p.maskedAccount || '').toLowerCase();
      return (
        name.includes(kw) ||
        acct.includes(kw) ||
        plan.includes(kw) ||
        masked.includes(kw)
      );
    });
  }, [providers, query]);

  const { livePlan, localOrPayg } = React.useMemo(
    () => partitionProviderSnapshots(filteredProviders),
    [filteredProviders],
  );

  const selectedScopeLower = selectedProviderId ? selectedProviderId.trim().toLowerCase() : null;
  const isOverviewSelected = !selectedScopeLower;

  const navigateUsageTarget = React.useCallback(
    (nextProviderScope: string | null, ownerNodeId?: string) => {
      setSelectedProviderId(nextProviderScope, ownerNodeId ?? null);
      if (nextProviderScope) {
        void loadProviderDetail(nextProviderScope, effectiveRange, undefined, ownerNodeId);
      }
      if (routeNodeParam) {
        const nextSearch: Record<string, string | undefined> = {
          range: effectiveRange,
          ...(nextProviderScope ? { provider: nextProviderScope } : {}),
        };
        void navigate({
          to: '/nodes/$nodeId/usage' as never,
          params: { nodeId: routeNodeParam } as never,
          search: nextSearch as never,
          replace: true,
        });
      }
      onNavigateDone?.();
    },
    [
      effectiveRange,
      loadProviderDetail,
      navigate,
      onNavigateDone,
      routeNodeParam,
      setSelectedProviderId,
    ],
  );

  const handleOpenNodes = React.useCallback(() => {
    if (activeNodeId) {
      openSettingsModal('devices');
    } else {
      void navigate({ to: '/connect' });
    }
    onNavigateDone?.();
  }, [activeNodeId, navigate, onNavigateDone, openSettingsModal]);

  const handleOpenSettings = React.useCallback(() => {
    if (activeNodeId) {
      openSettingsModal('appearance');
    } else {
      void navigate({ to: '/connect' });
    }
    onNavigateDone?.();
  }, [activeNodeId, navigate, onNavigateDone, openSettingsModal]);

  const handleManageAgents = React.useCallback(() => {
    openSettingsModal('agents');
    onNavigateDone?.();
  }, [onNavigateDone, openSettingsModal]);

  return (
    <aside
      data-slot="usage-sidebar-panel"
      data-integrated={integrated ? 'true' : 'false'}
      data-in-drawer={inDrawer ? 'true' : 'false'}
      data-peek={isPeek ? 'true' : 'false'}
      aria-label={t('usage.sidebar.asideAria')}
      style={!inDrawer && !integrated ? { width: sidebarWidth } : undefined}
      className={cn(
        'contain-panel flex flex-col overflow-hidden bg-sidebar text-sidebar-foreground select-none',
        isPeek
          ? cn(floatingShellVariants({ surface: 'sidebar' }), 'h-full w-full')
          : integrated
            ? 'relative h-full min-w-0 w-full'
            : inDrawer
              ? 'h-full w-full'
              : 'h-full shrink-0 border-r border-sidebar-border',
        className,
      )}
    >
      {integrated ? (
        <div
          aria-hidden="true"
          className={cn('verdor-drag-region shrink-0', isElectron ? 'h-[52px]' : 'h-12')}
        />
      ) : null}

      {/* 1. 顶栏：纯净 Verdor 字标 + 用量板块标识 / 折叠按钮 */}
      <div
        data-slot="usage-sidebar-header"
        className={cn(
          'flex shrink-0 items-center justify-between px-3',
          enableHeaderDragRegion && 'verdor-drag-region',
          integrated ? 'mb-2 h-8' : showTrafficLightSpacer ? 'h-[52px]' : 'h-12',
        )}
        style={
          enableHeaderDragRegion
            ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties)
            : undefined
        }
      >
        <div
          className={cn(
            'flex items-center px-1 py-1 select-none',
            showTrafficLightSpacer && 'pl-[80px]',
          )}
        >
          <span className="verdor-brand-script text-foreground">Verdor</span>
        </div>

        <div
          className="flex shrink-0 items-center gap-1"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          {isPeek ? (
            <button
              type="button"
              onClick={() => onPinSidebar?.()}
              className="flex size-7 cursor-pointer items-center justify-center rounded-md text-emphasis tx-fast hover:bg-sidebar-accent"
              aria-label={t('usage.sidebar.pinAria')}
              title={t('usage.sidebar.pinAria')}
            >
              <PanelLeftOpen className="size-4" strokeWidth={1.75} />
            </button>
          ) : integrated ? (
            <span className="rounded-sm bg-sidebar-accent px-1.5 py-0.5 text-[11px] text-muted-foreground">
              {t('usage.canvas.title')}
            </span>
          ) : (
            <button
              type="button"
              onClick={onCollapse ?? toggleSidebar}
              className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-sidebar-accent hover:text-foreground"
              aria-label={t('usage.sidebar.collapseAria')}
              title={t('usage.sidebar.collapseTitle')}
            >
              <PanelLeftClose className="size-4" strokeWidth={1.75} />
            </button>
          )}
        </div>
      </div>

      {/* 2. 搜索筛选框 + 置顶「全局总览」 */}
      <div className={integrated ? 'shrink-0 space-y-2 px-2 pb-1.5' : 'shrink-0 space-y-2 px-2.5 pb-1.5'}>
        <div className="relative flex items-center">
          <Search
            className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
            strokeWidth={1.75}
          />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && query) {
                event.stopPropagation();
                setQuery('');
              }
            }}
            placeholder={t('usage.sidebar.searchPlaceholder')}
            aria-label={t('usage.sidebar.searchAria')}
            className={cn(
              'h-8 w-full select-text border border-sidebar-border pl-8 pr-12 text-[12.5px] text-foreground placeholder:text-muted-foreground tx-fast focus:border-primary focus-visible:outline-none',
              integrated ? 'rounded-lg bg-transparent' : 'rounded-md bg-background',
            )}
          />
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            className="absolute right-2.5 cursor-pointer font-mono text-[10.5px] font-medium text-muted-foreground/80 tx-fast hover:text-foreground"
            title={t('usage.sidebar.commandPaletteTitle', { shortcut: commandPaletteHint })}
            aria-label={t('usage.sidebar.commandPaletteAria')}
          >
            {commandPaletteHint}
          </button>
        </div>

        <button
          type="button"
          data-slot="usage-sidebar-overview-btn"
          aria-current={isOverviewSelected ? 'page' : undefined}
          onClick={() => navigateUsageTarget(null)}
          className={cn(
            'relative flex h-[38px] w-full cursor-pointer items-center justify-between rounded-lg pr-2.5 pl-3 text-left tx-fast',
            isOverviewSelected
              ? 'bg-sidebar-accent font-medium text-foreground'
              : 'text-sidebar-foreground hover:bg-sidebar-accent/65 hover:text-foreground',
          )}
        >
          <StatusSpine
            tone={isOverviewSelected ? 'primary' : 'none'}
            className="top-2.5 bottom-2.5"
          />
          <span className="flex min-w-0 items-center gap-2 text-[13px]">
            <TrendingUp className="size-[15px] shrink-0 text-emphasis" strokeWidth={1.8} />
            <span className="truncate">{t('usage.sidebar.globalOverview')}</span>
          </span>
          {!unsupportedByOldDaemon ? (
            <span className="shrink-0 rounded-full bg-background px-2 py-0.5 font-mono text-[11px] font-normal text-muted-foreground">
              {providers.length}
            </span>
          ) : null}
        </button>

        <div className="mx-1.5 h-px bg-sidebar-border" role="separator" />
      </div>

      {/* 3. 中部唯一滚动区：订阅额度 / 按量与本地记录导览流 */}
      <div className="min-h-0 flex-1 overflow-y-auto no-scrollbar px-2 py-0.5">
        {unsupportedByOldDaemon ? (
          <div className="px-2.5 py-6 text-[12px] leading-relaxed text-muted-foreground">
            {t('usage.canvas.unsupportedTitle')}
          </div>
        ) : loading && !displayOverview ? (
          <div className="space-y-2 px-1 py-2" aria-busy="true">
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="h-[54px] animate-pulse rounded-lg bg-sidebar-accent/55 px-3 py-2"
              />
            ))}
          </div>
        ) : providers.length === 0 ? (
          <div className="px-2.5 py-5 text-[12px] leading-relaxed text-muted-foreground">
            {t('usage.sidebar.emptyHint')}
          </div>
        ) : filteredProviders.length === 0 ? (
          <div className="px-2.5 py-5 text-[12px] text-muted-foreground">
            {t('usage.sidebar.noMatchQuery', { query: query.trim() })}
          </div>
        ) : (
          <div
            ref={listHoverPlate.containerRef}
            onMouseLeave={listHoverPlate.hide}
            className="relative space-y-1 pb-2"
          >
            <div
              ref={listHoverPlate.plateRef}
              aria-hidden="true"
              className="pointer-events-none absolute top-0 left-0 rounded-lg bg-sidebar-accent/70 opacity-0 transition-[transform,height,width,opacity] duration-150 ease-out"
            />

            {livePlan.length > 0 ? (
              <div className="space-y-0.5">
                <div className="flex items-center justify-between px-2 pt-1.5 pb-1 text-[11px] font-medium text-muted-foreground">
                  <span>{t('usage.sidebar.groupLivePlan')}</span>
                  <span className="font-mono text-[10.5px] opacity-80">{livePlan.length}</span>
                </div>

                {livePlan.map((snap, idx) => {
                  const aggSnap = snap as Partial<AggregatedProviderQuotaSnapshot>;
                  const ownerNodeId = aggSnap.ownerNodeId;
                  const scopeKey = accountScopeKey(snap.providerId, snap.accountId);
                  const isSelected =
                    (selectedScopeLower === scopeKey ||
                      selectedScopeLower === snap.providerId.trim().toLowerCase()) &&
                    (!selectedProviderNodeId || !ownerNodeId || selectedProviderNodeId === ownerNodeId);
                  const showAccountBadge =
                    (providerAccountCounts.get(snap.providerId.trim().toLowerCase()) ?? 0) > 1 ||
                    (Boolean(snap.accountId) && snap.accountId !== 'default');
                  const primaryWin = pickPrimaryWindow(snap.windows);
                  const used = primaryWin
                    ? Math.max(
                        0,
                        Math.min(
                          100,
                          Number.isFinite(primaryWin.usedPercent) ? primaryWin.usedPercent : 0,
                        ),
                      )
                    : 0;
                  const rem = computeRemainingPercent(used);
                  const severity = getQuotaSeverityMeta(used);
                  const spineTone = resolveAgentSpineTone(snap, isSelected);
                  const winLabel = primaryWin ? formatQuotaWindowLabel(primaryWin) : '';
                  const resetText = primaryWin
                    ? formatResetDisplay(primaryWin.resetsAtUnixMs, nowMs)
                    : '';
                  const leftSub = [snap.planLabel, winLabel].filter(Boolean).join(' · ');
                  const sharedDots =
                    isMultiDeviceAll && aggSnap.sharedDevices && aggSnap.sharedDevices.length > 1
                      ? aggSnap.sharedDevices
                      : null;
                  const singleOwner =
                    isMultiDeviceAll && !sharedDots && aggSnap.ownerDevice
                      ? aggSnap.ownerDevice
                      : null;

                  return (
                    <button
                      key={`${ownerNodeId ?? ''}:${scopeKey}:${idx}`}
                      type="button"
                      data-slot="usage-sidebar-agent-item"
                      data-provider-scope={scopeKey}
                      aria-current={isSelected ? 'page' : undefined}
                      onClick={() => navigateUsageTarget(scopeKey, ownerNodeId)}
                      onMouseEnter={(event) => listHoverPlate.moveTo(event.currentTarget)}
                      onFocus={(event) => listHoverPlate.moveTo(event.currentTarget)}
                      className={cn(
                        'relative z-[1] flex w-full cursor-pointer items-center gap-2.5 rounded-lg py-2 pr-2.5 pl-3 text-left tx-fast',
                        isSelected && 'bg-sidebar-accent',
                      )}
                    >
                      <StatusSpine tone={spineTone} className="top-2.5 bottom-2.5" />
                      <AiBrandIcon
                        brand={snap.iconKey || snap.providerId}
                        providerId={snap.providerId}
                        harnessKind={snap.harnessKind}
                        size={18}
                        framed
                        fallbackName={snap.displayName || snap.providerId}
                      />
                      <span className="flex min-w-0 flex-1 flex-col gap-1">
                        <span className="flex min-w-0 items-center justify-between gap-1.5">
                          <span className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate text-[12.5px] font-medium text-foreground">
                              {snap.displayName || snap.providerId}
                            </span>
                            {sharedDots ? (
                              <span
                                aria-hidden="true"
                                className="inline-flex shrink-0 items-center -space-x-1"
                              >
                                {sharedDots.slice(0, 3).map((dev) => (
                                  <span
                                    key={dev.nodeId}
                                    className="size-1.5 rounded-full ring-1 ring-sidebar"
                                    style={{
                                      backgroundColor: resolveDeviceColorTone(
                                        dev.colorToken || DEFAULT_LOCAL_DEVICE_COLOR,
                                      ).dotColor,
                                    }}
                                  />
                                ))}
                              </span>
                            ) : singleOwner ? (
                              <span
                                aria-hidden="true"
                                className="size-1.5 shrink-0 rounded-full"
                                style={{
                                  backgroundColor: resolveDeviceColorTone(
                                    singleOwner.colorToken || DEFAULT_LOCAL_DEVICE_COLOR,
                                  ).dotColor,
                                }}
                              />
                            ) : null}
                            {showAccountBadge && snap.accountLabel ? (
                              <span className="shrink-0 rounded-sm bg-background px-1 py-px text-[10px] text-muted-foreground">
                                {snap.accountLabel}
                              </span>
                            ) : null}
                          </span>
                          {primaryWin ? (
                            <span
                              className={cn(
                                'shrink-0 font-mono text-[11px] font-medium tabular',
                                severity.tier === 'critical'
                                  ? 'text-destructive'
                                  : severity.tier === 'warning'
                                    ? 'text-[var(--verdor-amber)]'
                                    : 'text-muted-foreground',
                              )}
                            >
                              {formatRemainingPercent(used)}
                            </span>
                          ) : null}
                        </span>

                        {primaryWin ? (
                          <span className="h-[3px] w-full overflow-hidden rounded-full bg-foreground/[0.085]">
                            <span
                              className={cn(
                                'block h-full rounded-full transition-[width] duration-250 ease-out',
                                severity.barClass,
                              )}
                              style={{ width: `${rem}%` }}
                            />
                          </span>
                        ) : null}

                        <span className="flex min-w-0 items-center justify-between gap-1.5 whitespace-nowrap text-[10.5px] text-muted-foreground">
                          <span className="min-w-0 truncate">
                            {leftSub || t('usage.sidebar.subscribedFallback')}
                          </span>
                          {resetText ? <span className="shrink-0">{resetText}</span> : null}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}

            {localOrPayg.length > 0 ? (
              <div className="space-y-0.5 pt-1">
                <div className="flex items-center justify-between px-2 pt-2 pb-1 text-[11px] font-medium text-muted-foreground">
                  <span>{t('usage.canvas.localPaygTitle')}</span>
                  <span className="font-mono text-[10.5px] opacity-80">{localOrPayg.length}</span>
                </div>

                {localOrPayg.map((snap, idx) => {
                  const aggSnap = snap as Partial<AggregatedProviderQuotaSnapshot>;
                  const ownerNodeId = aggSnap.ownerNodeId;
                  const scopeKey = accountScopeKey(snap.providerId, snap.accountId);
                  const isSelected =
                    (selectedScopeLower === scopeKey ||
                      selectedScopeLower === snap.providerId.trim().toLowerCase()) &&
                    (!selectedProviderNodeId || !ownerNodeId || selectedProviderNodeId === ownerNodeId);
                  const showAccountBadge =
                    (providerAccountCounts.get(snap.providerId.trim().toLowerCase()) ?? 0) > 1 ||
                    (Boolean(snap.accountId) && snap.accountId !== 'default');
                  const totalTokens = sumUsageTokens(snap.rangeLocalUsage);
                  const costText = formatUsageUsd(snap.rangeLocalUsage.costUsd);
                  const modeLabel =
                    snap.supportKind === 'pay_as_you_go'
                      ? t('usage.card.paygBadge')
                      : t('usage.card.localBadge');
                  const singleOwner = isMultiDeviceAll ? aggSnap.ownerDevice : undefined;

                  return (
                    <button
                      key={`${ownerNodeId ?? ''}:${scopeKey}:${idx}`}
                      type="button"
                      data-slot="usage-sidebar-agent-item"
                      data-provider-scope={scopeKey}
                      aria-current={isSelected ? 'page' : undefined}
                      onClick={() => navigateUsageTarget(scopeKey, ownerNodeId)}
                      onMouseEnter={(event) => listHoverPlate.moveTo(event.currentTarget)}
                      onFocus={(event) => listHoverPlate.moveTo(event.currentTarget)}
                      className={cn(
                        'relative z-[1] flex w-full cursor-pointer items-center gap-2.5 rounded-lg py-2 pr-2.5 pl-3 text-left tx-fast',
                        isSelected && 'bg-sidebar-accent',
                      )}
                    >
                      <StatusSpine
                        tone={isSelected ? 'primary' : 'none'}
                        className="top-2.5 bottom-2.5"
                      />
                      <AiBrandIcon
                        brand={snap.iconKey || snap.providerId}
                        providerId={snap.providerId}
                        harnessKind={snap.harnessKind}
                        size={18}
                        framed
                        fallbackName={snap.displayName || snap.providerId}
                      />
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="flex min-w-0 items-center justify-between gap-1.5">
                          <span className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate text-[12.5px] font-medium text-foreground">
                              {snap.displayName || snap.providerId}
                            </span>
                            {singleOwner ? (
                              <span
                                aria-hidden="true"
                                className="size-1.5 shrink-0 rounded-full"
                                style={{
                                  backgroundColor: resolveDeviceColorTone(
                                    singleOwner.colorToken || DEFAULT_LOCAL_DEVICE_COLOR,
                                  ).dotColor,
                                }}
                              />
                            ) : null}
                            {showAccountBadge && snap.accountLabel ? (
                              <span className="shrink-0 rounded-sm bg-background px-1 py-px text-[10px] text-muted-foreground">
                                {snap.accountLabel}
                              </span>
                            ) : null}
                          </span>
                          <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular">
                            {formatUsageTokens(totalTokens)}
                          </span>
                        </span>
                        <span className="flex min-w-0 items-center justify-between gap-1.5 whitespace-nowrap text-[10.5px] text-muted-foreground">
                          <span className="truncate">{modeLabel}</span>
                          <span className="shrink-0 font-mono">
                            {costText !== '—'
                              ? costText
                              : t('usage.chart.turnsUnit', { count: snap.rangeTurnCount })}
                          </span>
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}

            {displayOverview && displayOverview.unsignedProviderCount > 0 ? (
              <button
                type="button"
                data-slot="usage-sidebar-unsigned-link"
                onClick={handleManageAgents}
                className="mt-2 flex w-full cursor-pointer items-center justify-between rounded-md px-2.5 py-1.5 text-[11.5px] text-muted-foreground tx-fast hover:bg-sidebar-accent/65 hover:text-foreground"
              >
                <span className="truncate">
                  {t('usage.sidebar.unsignedCount', {
                    count: displayOverview.unsignedProviderCount,
                  })}
                </span>
                <span className="inline-flex shrink-0 items-center gap-0.5">
                  <span>{t('usage.canvas.goToSettings')}</span>
                  <ArrowUpRight className="size-3" strokeWidth={1.75} aria-hidden="true" />
                </span>
              </button>
            ) : null}
          </div>
        )}
      </div>

      {/* 4. 固定底部收口区：设备节点切换 */}
      <div
        className={
          integrated
            ? 'shrink-0 px-2 pt-2.5 pb-3'
            : 'shrink-0 border-t border-sidebar-border p-2.5'
        }
      >
        <div className="flex items-center justify-between gap-1 rounded-lg px-1 py-0.5">
          <NodeSwitcher
            onOpenNodes={handleOpenNodes}
            onOpenChange={setNodeSwitcherLocked}
          />
          {!integrated ? (
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
                className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-sidebar-accent hover:text-foreground"
                aria-label={t('usage.sidebar.toggleThemeAria')}
                title={t('usage.sidebar.toggleThemeAria')}
              >
                {resolvedTheme === 'dark' ? (
                  <Sun className="size-[15px]" strokeWidth={1.75} />
                ) : (
                  <Moon className="size-[15px]" strokeWidth={1.75} />
                )}
              </button>
              <button
                type="button"
                onClick={handleOpenSettings}
                className={cn(
                  'flex size-7 cursor-pointer items-center justify-center rounded-md tx-fast hover:bg-sidebar-accent hover:text-foreground',
                  settingsModalOpen
                    ? 'bg-sidebar-accent text-foreground'
                    : 'text-muted-foreground',
                )}
                aria-label={t('usage.sidebar.openSettingsAria')}
                title={t('usage.sidebar.openSettingsAria')}
              >
                <Settings className="size-[15px]" strokeWidth={1.75} />
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {canResize ? (
        <ResizeHandle
          orientation="vertical"
          data-sidebar-resize="true"
          aria-label={t('usage.sidebar.resizeAria')}
          title={t('usage.sidebar.resizeAria')}
          onMouseDown={handleStartResize}
          className="absolute top-[52px] right-0 bottom-3 z-[var(--z-local-float)] w-[6px] justify-end pr-[1px]"
        />
      ) : null}
    </aside>
  );
};
UsageSidebarPanel.displayName = 'UsageSidebarPanel';

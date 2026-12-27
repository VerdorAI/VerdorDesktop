/**
 * `[Renderer]` 自动化管理画布专属 240px 左侧计划导航栏组件（对应 `/nodes/$nodeId/automations`）。
 *
 * @remarks
 * 与 {@link @/features/sidebar#SidebarPanel} 及 {@link @/features/projects#WorkspaceSidebarPanel}
 * 共享同一套 `WorkbenchShell` 240px 左侧槽位、macOS 红绿灯留白、`ResizeHandle` 拖拽调宽与底部 `NodeSwitcher` 收口，
 * 避免在自动化画布右侧再嵌套重复列表列造成三栏拥挤。
 */

import * as React from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import {
  CalendarClock,
  GitBranch,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Search,
  Settings,
  SquarePen,
  Sun,
  Webhook,
} from 'lucide-react';
import type {
  AutomationScheduleDto,
  AutomationTriggerKindDto,
} from '@shared/types/index';
import { Button } from '@/components/ui/button';
import {
  DEFAULT_LOCAL_DEVICE_COLOR,
  resolveDeviceColorTone,
} from '@/components/ui/device-color-registry';
import { floatingShellVariants } from '@/components/ui/floating-panel';
import { ResizeHandle } from '@/components/ui/resize-handle';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { StatusSpine } from '@/components/ui/status-badge';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import { NodeSwitcher } from '@/features/sidebar';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { formatRelativeTimeIntl } from '@/lib/formatIntl';
import { isMacPlatform } from '@/lib/keybindings';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import {
  useAutomationStore,
  type AutomationScheduleWithNode,
  type AutomationTriggerFilter,
} from '@/stores/automation.store';
import { useConnectionStore } from '@/stores/connection.store';
import {
  ACTIVITY_BAR_WIDTH,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  useUiStore,
} from '@/stores/ui.store';
import {
  TRIGGER_KIND_SHORT_LABEL,
  getRunStatusPresentation,
  summarizeScheduleTrigger,
} from './automationHelpers';

// ==============================
// 导出组件属性与私有辅助
// ==============================

/** `[Renderer]` {@link AutomationSidebarPanel} 组件属性。 */
export interface AutomationSidebarPanelProps {
  /** 是否以主壳体一体化模式挂载（紧邻 ActivityBar 右侧）。 */
  readonly integrated?: boolean;
  /** 是否挂载于窄屏抽屉内。 */
  readonly inDrawer?: boolean;
  /** 是否以折叠悬停浮窗（Hover Peek）形态呈现。 */
  readonly isPeek?: boolean;
  readonly onCollapse?: () => void;
  readonly onNavigateDone?: () => void;
  readonly onPinSidebar?: () => void;
  readonly onOverlayLockChange?: (locked: boolean) => void;
  readonly className?: string;
}

const SIDEBAR_FILTER_VALUES: readonly AutomationTriggerFilter[] = [
  'all',
  'time',
  'manual',
  'git',
  'webhook',
];

function TriggerKindIcon({
  kind,
  className,
}: {
  readonly kind: AutomationTriggerKindDto;
  readonly className?: string;
}) {
  switch (kind) {
    case 'time':
      return <CalendarClock className={className} strokeWidth={1.75} aria-hidden="true" />;
    case 'manual':
      return <Play className={className} strokeWidth={1.75} aria-hidden="true" />;
    case 'git':
      return <GitBranch className={className} strokeWidth={1.75} aria-hidden="true" />;
    case 'webhook':
      return <Webhook className={className} strokeWidth={1.75} aria-hidden="true" />;
  }
}

function spineToneForSchedule(
  schedule: AutomationScheduleDto,
  isSelected: boolean,
): { readonly tone: 'primary' | 'amber' | 'lapis' | 'none'; readonly pulse: boolean } {
  const latest = schedule.latestRun ? getRunStatusPresentation(schedule.latestRun.state) : null;
  if (latest?.active) {
    return { tone: latest.tone === 'amber' ? 'amber' : 'primary', pulse: true };
  }
  if (schedule.latestRun?.state === 'unknown' || schedule.latestRun?.state === 'failed') {
    return { tone: 'amber', pulse: false };
  }
  if (isSelected) {
    return { tone: 'primary', pulse: false };
  }
  return { tone: 'none', pulse: false };
}

// ==============================
// 导出自动化专属左侧边栏组件
// ==============================

/**
 * `[Renderer]` 自动化画布专属 240px 左侧计划导航栏。
 */
export const AutomationSidebarPanel: React.FC<AutomationSidebarPanelProps> = ({
  integrated = false,
  inDrawer = false,
  isPeek = false,
  onCollapse,
  onNavigateDone,
  onPinSidebar,
  onOverlayLockChange,
  className,
}) => {
  const { t, locale } = useAppTranslation('market');
  const navigate = useNavigate();
  const location = useLocation();

  const resolvedTheme = useUiStore((s) => s.resolvedTheme);
  const setTheme = useUiStore((s) => s.setTheme);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const sidebarWidth = useUiStore((s) => s.sidebarWidth);
  const setSidebarWidth = useUiStore((s) => s.setSidebarWidth);
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const settingsModalOpen = useUiStore((s) => s.settingsModalOpen);
  const isWindowFullscreen = useUiStore((s) => s.isWindowFullscreen);

  const devices = useConnectionStore((s) => s.devices);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const viewScope = useConnectionStore((s) => s.viewScope);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);

  const byNode = useAutomationStore((s) => s.byNode);
  const schedules = useAutomationStore((s) => s.schedules);
  const selectedScheduleId = useAutomationStore((s) => s.selectedScheduleId);
  const selectedScheduleNodeId = useAutomationStore((s) => s.selectedScheduleNodeId);
  const triggerFilter = useAutomationStore((s) => s.triggerFilter);
  const loading = useAutomationStore((s) => s.loading);
  const unsupportedByOldDaemon = useAutomationStore((s) => s.unsupportedByOldDaemon);
  const setTriggerFilter = useAutomationStore((s) => s.setTriggerFilter);
  const selectSchedule = useAutomationStore((s) => s.selectSchedule);
  const getSchedulesForScope = useAutomationStore((s) => s.getSchedulesForScope);
  const loadForNode = useAutomationStore((s) => s.loadForNode);
  const loadForConnectedNodes = useAutomationStore((s) => s.loadForConnectedNodes);
  const loadAutomations = useAutomationStore((s) => s.loadAutomations);

  const [query, setQuery] = React.useState('');
  const [nodeSwitcherLocked, setNodeSwitcherLocked] = React.useState(false);
  const listHoverPlate = useHoverPlate();

  const connectedDevices = React.useMemo(
    () => devices.filter((d) => d.status === 'connected'),
    [devices],
  );
  const connectedIdsKey = React.useMemo(
    () => connectedDevices.map((d) => d.deviceId).sort().join(','),
    [connectedDevices],
  );
  const effectiveScope: 'all' | string =
    devices.length > 0 ? viewScope || 'all' : activeNodeId || endpointAddress || 'default';
  const isMultiDeviceAll = devices.length > 0 && effectiveScope === 'all' && connectedDevices.length > 1;
  const routeNodeParam =
    devices.length > 0
      ? effectiveScope === 'all'
        ? 'all'
        : effectiveScope
      : activeNodeId || 'default';

  React.useEffect(() => {
    if (devices.length > 0) {
      if (effectiveScope === 'all') {
        void loadForConnectedNodes({ silent: true });
      } else {
        void loadForNode(effectiveScope, { silent: true });
      }
      return;
    }
    void loadAutomations({ silent: true });
  }, [connectedIdsKey, devices.length, effectiveScope, loadAutomations, loadForConnectedNodes, loadForNode]);

  const scopedSchedules = React.useMemo<readonly AutomationScheduleWithNode[]>(
    () => getSchedulesForScope(effectiveScope),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [byNode, devices, effectiveScope, getSchedulesForScope, schedules],
  );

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

  const searchObj = (location.search ?? {}) as {
    schedule?: string;
    tab?: 'config' | 'runs';
  };

  const handleCreateSchedule = React.useCallback(() => {
    if (!routeNodeParam || unsupportedByOldDaemon) return;
    void navigate({
      to: '/nodes/$nodeId/automations' as never,
      params: { nodeId: routeNodeParam } as never,
      search: {
        ...(selectedScheduleId ? { schedule: selectedScheduleId } : {}),
        ...(searchObj.tab ? { tab: searchObj.tab } : {}),
        create: true,
      } as never,
    });
    onNavigateDone?.();
  }, [
    navigate,
    onNavigateDone,
    routeNodeParam,
    searchObj.tab,
    selectedScheduleId,
    unsupportedByOldDaemon,
  ]);

  const handleSelectSchedule = React.useCallback(
    (scheduleId: string, scheduleNodeId: string) => {
      selectSchedule(scheduleId, scheduleNodeId);
      if (routeNodeParam) {
        void navigate({
          to: '/nodes/$nodeId/automations' as never,
          params: { nodeId: routeNodeParam } as never,
          search: {
            schedule: scheduleId,
            ...(searchObj.tab ? { tab: searchObj.tab } : {}),
          } as never,
          replace: true,
        });
      }
      onNavigateDone?.();
    },
    [navigate, onNavigateDone, routeNodeParam, searchObj.tab, selectSchedule],
  );

  const handleOpenNodes = React.useCallback(() => {
    if (activeNodeId) {
      useUiStore.getState().openSettingsModal('devices');
    } else {
      void navigate({ to: '/connect' });
    }
    onNavigateDone?.();
  }, [activeNodeId, navigate, onNavigateDone]);

  const handleOpenSettings = React.useCallback(() => {
    if (activeNodeId) {
      useUiStore.getState().openSettingsModal('appearance');
    } else {
      void navigate({ to: '/connect' });
    }
    onNavigateDone?.();
  }, [activeNodeId, navigate, onNavigateDone]);

  const filtered = React.useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return scopedSchedules.filter((item) => {
      if (triggerFilter !== 'all' && item.triggerKind !== triggerFilter) {
        return false;
      }
      if (!keyword) return true;
      return (
        item.title.toLowerCase().includes(keyword) ||
        item.instructionText.toLowerCase().includes(keyword) ||
        summarizeScheduleTrigger(item).toLowerCase().includes(keyword)
      );
    });
  }, [query, scopedSchedules, triggerFilter]);

  const enabledList = React.useMemo(
    () => filtered.filter((item) => item.enabled),
    [filtered],
  );
  const pausedList = React.useMemo(
    () => filtered.filter((item) => !item.enabled),
    [filtered],
  );

  const sidebarFilterItems = React.useMemo<
    ReadonlyArray<{ readonly value: AutomationTriggerFilter; readonly label: string }>
  >(
    () =>
      SIDEBAR_FILTER_VALUES.map((value) => ({
        value,
        label:
          value === 'all'
            ? t('automation.sidebar.filterAll')
            : TRIGGER_KIND_SHORT_LABEL[value],
      })),
    [t, locale],
  );

  const renderGroup = (label: string, items: readonly AutomationScheduleWithNode[]) => {
    if (items.length === 0) return null;
    return (
      <div key={label} className="space-y-0.5">
        <div className="flex items-center justify-between px-2 pt-3 pb-1 text-[11px] font-medium text-muted-foreground first:pt-1.5">
          <span>{label}</span>
          <span className="font-mono text-[10.5px] opacity-80">{items.length}</span>
        </div>

        {items.map((schedule) => {
          const isSelected =
            schedule.scheduleId === selectedScheduleId &&
            (!selectedScheduleNodeId || selectedScheduleNodeId === schedule.nodeId);
          const spine = spineToneForSchedule(schedule, isSelected);
          const latestStatus = schedule.latestRun
            ? getRunStatusPresentation(schedule.latestRun.state)
            : null;
          const timeStampMs = schedule.latestRun?.triggeredUnixMs || schedule.updatedUnixMs;
          const ownerDevice = isMultiDeviceAll ? devicesById[schedule.nodeId] : undefined;
          const ownerTone = ownerDevice
            ? resolveDeviceColorTone(ownerDevice.colorToken || DEFAULT_LOCAL_DEVICE_COLOR)
            : null;
          const ownerAlias = ownerDevice
            ? ownerDevice.alias?.trim() || ownerDevice.hostname?.trim() || ownerDevice.deviceId
            : '';

          return (
            <button
              key={`${schedule.nodeId}::${schedule.scheduleId}`}
              type="button"
              data-slot="automation-schedule-item"
              data-schedule-id={schedule.scheduleId}
              data-node-id={schedule.nodeId}
              aria-current={isSelected ? 'page' : undefined}
              onClick={() => handleSelectSchedule(schedule.scheduleId, schedule.nodeId)}
              onMouseEnter={(event) => listHoverPlate.moveTo(event.currentTarget)}
              onFocus={(event) => listHoverPlate.moveTo(event.currentTarget)}
              className={cn(
                'relative z-[1] flex h-[54px] w-full cursor-pointer flex-col justify-center gap-0.5 rounded-lg pr-2.5 pl-3 text-left tx-fast',
                isSelected && 'bg-sidebar-accent',
              )}
            >
              <StatusSpine
                tone={spine.tone}
                pulse={spine.pulse}
                className="top-2.5 bottom-2.5"
              />
              <div className="flex min-w-0 items-center gap-1.5">
                <TriggerKindIcon
                  kind={schedule.triggerKind}
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">
                  {schedule.title || t('automation.sidebar.untitledSchedule')}
                </span>
                {timeStampMs > 0 ? (
                  <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">
                    {formatRelativeTimeIntl(timeStampMs, { locale })}
                  </span>
                ) : null}
              </div>
              <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                {ownerTone && ownerAlias ? (
                  <span
                    data-slot="automation-row-device-badge"
                    className="inline-flex max-w-[82px] shrink-0 items-center gap-1 text-[10.5px] text-foreground/80"
                  >
                    <span
                      aria-hidden="true"
                      className="size-[6px] shrink-0 rounded-full"
                      style={{ backgroundColor: ownerTone.dotColor }}
                    />
                    <span className="truncate">{ownerAlias}</span>
                  </span>
                ) : null}
                <span className="min-w-0 flex-1 truncate">
                  {summarizeScheduleTrigger(schedule)}
                </span>
                {latestStatus ? (
                  <span className="shrink-0 text-[10.5px] text-muted-foreground/90">
                    {latestStatus.label}
                  </span>
                ) : null}
              </div>
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <aside
      data-slot="automation-sidebar-panel"
      data-integrated={integrated ? 'true' : 'false'}
      data-in-drawer={inDrawer ? 'true' : 'false'}
      data-peek={isPeek ? 'true' : 'false'}
      aria-label={t('automation.sidebar.asideAria')}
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

      {/* 1. 顶栏：纯净 Verdor 字标 + 新建计划图标按钮 */}
      <div
        data-slot="automation-sidebar-header"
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
          <button
            type="button"
            data-slot="automation-sidebar-new-btn"
            disabled={unsupportedByOldDaemon}
            onClick={handleCreateSchedule}
            className="flex size-7 cursor-pointer items-center justify-center rounded-md text-foreground/80 tx-fast hover:bg-sidebar-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
            aria-label={t('automation.sidebar.createAria')}
            title={t('automation.sidebar.createAria')}
          >
            <SquarePen className="size-4" strokeWidth={1.75} />
          </button>

          {isPeek ? (
            <button
              type="button"
              onClick={() => onPinSidebar?.()}
              className="flex size-7 cursor-pointer items-center justify-center rounded-md text-emphasis tx-fast hover:bg-sidebar-accent"
              aria-label={t('automation.sidebar.pinAria')}
              title={t('automation.sidebar.pinAria')}
            >
              <PanelLeftOpen className="size-4" strokeWidth={1.75} />
            </button>
          ) : integrated ? null : (
            <button
              type="button"
              onClick={onCollapse ?? toggleSidebar}
              className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-sidebar-accent hover:text-foreground"
              aria-label={t('automation.sidebar.collapseAria')}
              title={t('automation.sidebar.collapseTitle')}
            >
              <PanelLeftClose className="size-4" strokeWidth={1.75} />
            </button>
          )}
        </div>
      </div>

      {/* 2. 搜索框 + 紧凑触发方式筛选 */}
      <div className={integrated ? 'shrink-0 space-y-2 px-2 pb-2' : 'shrink-0 space-y-2 px-2.5 pb-2'}>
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
            placeholder={t('automation.sidebar.searchPlaceholder')}
            aria-label={t('automation.sidebar.searchAria')}
            className={cn(
              'h-8 w-full select-text border border-sidebar-border pl-8 pr-12 text-[12.5px] text-foreground placeholder:text-muted-foreground tx-fast focus:border-primary focus-visible:outline-none',
              integrated ? 'rounded-lg bg-transparent' : 'rounded-md bg-background',
            )}
          />
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            className="absolute right-2.5 cursor-pointer font-mono text-[10.5px] font-medium text-muted-foreground/80 tx-fast hover:text-foreground"
            title={t('automation.sidebar.commandPaletteTitle', { shortcut: commandPaletteHint })}
            aria-label={t('automation.sidebar.commandPaletteAria')}
          >
            {commandPaletteHint}
          </button>
        </div>

        <SegmentedControl
          role="tablist"
          layout="grid"
          size="xs"
          ariaLabel={t('automation.sidebar.filterAria')}
          dataSlot="automation-filter-tabs"
          value={triggerFilter}
          onChange={setTriggerFilter}
          options={sidebarFilterItems}
          className="w-full grid-cols-5 bg-sidebar-accent/45"
          itemClassName="px-0 text-[11px]"
        />
      </div>

      {/* 3. 中部唯一滚动区：已启用 / 已暂停自动化计划分组 */}
      <div className="min-h-0 flex-1 overflow-y-auto no-scrollbar px-2 py-1">
        {unsupportedByOldDaemon ? (
          <div className="px-2.5 py-6 text-[12px] leading-relaxed text-muted-foreground">
            {t('automation.sidebar.unsupported')}
          </div>
        ) : loading && scopedSchedules.length === 0 ? (
          <div className="px-2.5 py-6 text-[12px] text-muted-foreground">{t('automation.sidebar.loading')}</div>
        ) : filtered.length > 0 ? (
          <div
            ref={listHoverPlate.containerRef}
            onMouseLeave={listHoverPlate.hide}
            className="relative space-y-1"
          >
            <div
              ref={listHoverPlate.plateRef}
              aria-hidden="true"
              className="pointer-events-none absolute top-0 left-0 rounded-lg bg-sidebar-accent/70 opacity-0 transition-[transform,height,width,opacity] duration-150 ease-out"
            />
            {renderGroup(t('automation.sidebar.groupEnabled'), enabledList)}
            {renderGroup(t('automation.sidebar.groupPaused'), pausedList)}
          </div>
        ) : query.trim() || triggerFilter !== 'all' ? (
          <div className="px-2.5 py-6 text-[12px] text-muted-foreground">
            {query.trim()
              ? t('automation.sidebar.noMatchQuery', { query: query.trim() })
              : t('automation.sidebar.noMatchFilter')}
          </div>
        ) : (
          <div
            data-slot="automation-list-empty"
            className="space-y-2.5 px-2.5 py-6 text-center"
          >
            <p className="text-[12px] leading-relaxed text-muted-foreground">
              {t('automation.sidebar.emptyHint')}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleCreateSchedule}
            >
              {t('automation.sidebar.createBtn')}
            </Button>
          </div>
        )}
      </div>

      {/* 4. 固定底部收口区 */}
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
                aria-label={t('automation.sidebar.toggleThemeAria')}
                title={t('automation.sidebar.toggleThemeAria')}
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
                aria-label={t('automation.sidebar.openSettingsAria')}
                title={t('automation.sidebar.openSettingsAria')}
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
          aria-label={t('automation.sidebar.resizeAria')}
          title={t('automation.sidebar.resizeAria')}
          onMouseDown={handleStartResize}
          className="absolute top-[52px] right-0 bottom-3 z-[var(--z-local-float)] w-[6px] justify-end pr-[1px]"
        />
      ) : null}
    </aside>
  );
};
AutomationSidebarPanel.displayName = 'AutomationSidebarPanel';

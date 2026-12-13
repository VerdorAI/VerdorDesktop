import * as React from 'react';
import { useNavigate, useRouter } from '@tanstack/react-router';
import {
  FolderGit2,
  Gauge,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  Store,
  Sun,
} from 'lucide-react';
import { floatingShellVariants } from '@/components/ui/floating-panel';
import { StatusSpine } from '@/components/ui/status-badge';
import { isMacPlatform } from '@/lib/keybindings';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useMarketStore } from '@/stores/market.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUsageStore } from '@/stores/usage.store';
import {
  FLOATING_EDGE_GAP,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  type SidebarKindFilter,
  useUiStore,
} from '@/stores/ui.store';
import { NodeSwitcher } from './NodeSwitcher';
import { ArchiveList, ArchiveToggle } from '@/features/archive/ArchiveList';
import { useArchiveStore } from '@/stores/archive.store';
import { ProjectTree } from './ProjectTree';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import { ActiveSessionRecap } from './SessionRecapCard';
import { countSidebarSessionKinds } from './projectTreeHelpers';

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link SidebarPanel} 组件属性。
 */
export interface SidebarPanelProps {
  /** 折叠按钮点击回调；未传入时默认触发 `useUiStore().toggleSidebar()`。 */
  onCollapse?: () => void;

  /** 侧栏内触发导航跳转（新建对话、节点管理、设置或选中会话）后的通知回调。 */
  onNavigateDone?: () => void;

  /**
   * 是否渲染于窄屏左滑抽屉（`Drawer`）内部；为 `true` 时铺满抽屉容器且不显示右缘拖拽调宽手柄。
   *
   * @defaultValue false
   */
  inDrawer?: boolean;

  /**
   * 是否以桌面悬浮全高圆角卡片形态渲染（`fixed top-2.5 left-2.5 bottom-2.5`）。
   *
   * @defaultValue false
   */
  floating?: boolean;

  /**
   * 是否作为 {@link ./SidebarHoverPeek#SidebarHoverPeek | SidebarHoverPeek} 的左缘悬停预览卡片运行；为 `true` 时顶栏展示固定按钮而非折叠按钮。
   *
   * @defaultValue false
   */
  isPeek?: boolean;

  /** 在悬停预览模式（`isPeek`）下点击固定侧栏按钮时触发的回调。 */
  onPinSidebar?: () => void;

  /** 汇总子级 {@link ProjectTree} 与 {@link NodeSwitcher} 浮层锁定状态后向上传播的回调。 */
  onOverlayLockChange?: (locked: boolean) => void;

  /** 可选附加根容器类名。 */
  className?: string;
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 悬浮双全高工作台左侧主导航边栏。
 *
 * @remarks
 * 依赖 TanStack Router（`useNavigate`）及 `uiStore` / `connectionStore` / `sessionStore`：
 * - **严格五段式布局**：顶栏、搜索栏、快捷操作带与底部收口区均保持 `shrink-0` 静止，仅中部 {@link ProjectTree} 承担 `overflow-y-auto no-scrollbar` 滚动；
 * - **Electron macOS 平台适配**：在桌面端非抽屉非预览态（`isElectron && !inDrawer && !isPeek`）下，顶栏启用 `-webkit-app-region: drag` 拖拽区，并保留 `pl-[68px]` 红绿灯窗口控制安全留白，内部按钮标记 `no-drag`；
 * - **右缘 6px 调宽手柄**：仅在桌面固定悬浮卡片模式下挂载，拖拽受 `[SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_MAX]` 约束，组件卸载时自动注销全局鼠标监听并清理 `resizing-col` 类名。
 *
 * @param props - 组件属性 {@link SidebarPanelProps}
 * @returns 左侧边栏 `<aside>` 元素
 */
export const SidebarPanel: React.FC<SidebarPanelProps> = ({
  onCollapse,
  onNavigateDone,
  inDrawer = false,
  floating = false,
  isPeek = false,
  onPinSidebar,
  onOverlayLockChange,
  className,
}) => {
  const navigate = useNavigate();
  const router = useRouter({ warn: false });
  const currentPathname = router?.state?.location?.pathname ?? '';

  const resolvedTheme = useUiStore((s) => s.resolvedTheme);
  const setTheme = useUiStore((s) => s.setTheme);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const sidebarWidth = useUiStore((s) => s.sidebarWidth);
  const setSidebarWidth = useUiStore((s) => s.setSidebarWidth);
  const viewingArchive = useArchiveStore((s) => s.supported && s.viewing);
  const sidebarQuery = useUiStore((s) => s.sidebarQuery);
  const setSidebarQuery = useUiStore((s) => s.setSidebarQuery);
  const sidebarKindFilter = useUiStore((s) => s.sidebarKindFilter);
  const setSidebarKindFilter = useUiStore((s) => s.setSidebarKindFilter);
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const settingsModalOpen = useUiStore((s) => s.settingsModalOpen);

  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const hasUntrustedPlugins = usePluginStore((s) =>
    s.plugins.some((plugin) => !plugin.trusted || plugin.state === 'untrusted'),
  );
  const hasMarketUpdates = useMarketStore((s) =>
    s.updates.some((u) => u.updateAvailable || u.yanked),
  );
  const isMarketActive = currentPathname.endsWith('/market');
  const isUsageActive = currentPathname.endsWith('/usage');
  const usageUnsupported = useUsageStore((s) => s.unsupportedByOldDaemon);
  const quotaAlertsByProvider = useUsageStore((s) => s.quotaAlertsByProvider);
  const usageHighestAlert = React.useMemo(() => {
    if (usageUnsupported) return null;
    let highest: {
      readonly level: 'warning' | 'critical';
      readonly label: string;
      readonly usedPercent: number;
    } | null = null;
    for (const alert of Object.values(quotaAlertsByProvider)) {
      if (alert.level !== 'warning' && alert.level !== 'critical') continue;
      if (
        !highest ||
        (alert.level === 'critical' && highest.level !== 'critical') ||
        (alert.level === highest.level && alert.usedPercent > highest.usedPercent)
      ) {
        const pct = Math.round(alert.usedPercent);
        highest = {
          level: alert.level,
          usedPercent: alert.usedPercent,
          label: `${alert.displayName || alert.providerId} 额度已用 ${pct}%`,
        };
      }
    }
    return highest;
  }, [quotaAlertsByProvider, usageUnsupported]);

  const sessions = useSessionStore((s) => s.sessions);
  const openNewSessionDraft = useSessionStore((s) => s.openNewSessionDraft);
  const registeredRepos = useProjectStore((s) => s.registeredRepos);
  const projectsById = useProjectStore((s) => s.projectsById);
  const selectedFilterRepoId = useProjectStore((s) => s.selectedFilterRepoId);
  const setSelectedFilterRepoId = useProjectStore((s) => s.setSelectedFilterRepoId);
  const setDraftRepoIds = useProjectStore((s) => s.setDraftRepoIds);

  const kindCounts = React.useMemo(
    () => countSidebarSessionKinds(sessions, projectsById),
    [projectsById, sessions],
  );
  const selectedFilterRepo = React.useMemo(
    () =>
      selectedFilterRepoId
        ? registeredRepos.find((r) => r.repoId === selectedFilterRepoId) ?? null
        : null,
    [registeredRepos, selectedFilterRepoId],
  );

  const [treeOverlayLocked, setTreeOverlayLocked] = React.useState(false);
  const [nodeSwitcherLocked, setNodeSwitcherLocked] = React.useState(false);
  const navHoverPlate = useHoverPlate();

  React.useEffect(() => {
    onOverlayLockChange?.(treeOverlayLocked || nodeSwitcherLocked);
  }, [nodeSwitcherLocked, onOverlayLockChange, treeOverlayLocked]);

  React.useEffect(() => {
    return () => {
      onOverlayLockChange?.(false);
    };
  }, [onOverlayLockChange]);

  // 组件卸载时兜底清理可能尚未结束的侧栏拖拽调宽监听器
  const resizeCleanupRef = React.useRef<(() => void) | null>(null);
  React.useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
      resizeCleanupRef.current = null;
    };
  }, []);

  const capabilities = getPlatformCapabilities();
  const isElectron = capabilities.runtime === 'electron';
  const commandPaletteHint = React.useMemo(
    () => (isMacPlatform() ? '⌘K' : 'Ctrl+K'),
    [],
  );
  // Electron macOS 红绿灯固定位于窗口左上角 (x=20, y=24，垂直中心 y≈31px)，无论是常驻浮动、Hover Peek 还是窄屏 Drawer 都需让位
  const showTrafficLightSpacer = isElectron;
  const enableHeaderDragRegion = isElectron && !inDrawer && !isPeek;

  const handleOpenNewChat = React.useCallback(() => {
    openNewSessionDraft('');
    if (sidebarKindFilter !== 'free' && selectedFilterRepoId) {
      setDraftRepoIds([selectedFilterRepoId]);
    } else {
      setDraftRepoIds([]);
    }
    if (activeNodeId) {
      void navigate({
        to: '/nodes/$nodeId',
        params: { nodeId: activeNodeId },
      });
    } else {
      void navigate({ to: '/connect' });
    }
    onNavigateDone?.();
  }, [
    activeNodeId,
    navigate,
    onNavigateDone,
    openNewSessionDraft,
    selectedFilterRepoId,
    setDraftRepoIds,
    sidebarKindFilter,
  ]);

  const handleOpenMarket = React.useCallback(() => {
    if (activeNodeId) {
      void navigate({
        to: '/nodes/$nodeId/market',
        params: { nodeId: activeNodeId },
      });
    } else {
      void navigate({ to: '/connect' });
    }
    onNavigateDone?.();
  }, [activeNodeId, navigate, onNavigateDone]);

  const handleOpenUsage = React.useCallback(() => {
    if (activeNodeId) {
      void navigate({
        to: '/nodes/$nodeId/usage' as never,
        params: { nodeId: activeNodeId } as never,
      });
    } else {
      void navigate({ to: '/connect' });
    }
    onNavigateDone?.();
  }, [activeNodeId, navigate, onNavigateDone]);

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

  const handleToggleTheme = () => {
    setTheme(resolvedTheme === 'dark' ? 'light' : 'dark');
  };

  const handleStartResize = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (!floating || inDrawer || isPeek) return;
      event.preventDefault();
      event.stopPropagation();

      if (typeof document === 'undefined' || typeof window === 'undefined') return;

      document.body.classList.add('resizing-col');
      useUiStore.getState().setSidebarDragging(true);

      const handleMouseMove = (moveEvent: MouseEvent) => {
        const rawWidth = moveEvent.clientX - FLOATING_EDGE_GAP;
        const nextWidth = Math.max(SIDEBAR_WIDTH_MIN, Math.min(SIDEBAR_WIDTH_MAX, rawWidth));
        setSidebarWidth(nextWidth);
      };

      const cleanup = () => {
        document.body.classList.remove('resizing-col');
        useUiStore.getState().setSidebarDragging(false);
        window.removeEventListener('mousemove', handleMouseMove);
        window.removeEventListener('mouseup', cleanup);
        window.removeEventListener('blur', cleanup);
        resizeCleanupRef.current = null;
      };

      resizeCleanupRef.current = cleanup;
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', cleanup);
      window.addEventListener('blur', cleanup);
    },
    [floating, inDrawer, isPeek, setSidebarWidth],
  );

  const isSettingsActive = settingsModalOpen;
  const isFloatingCard = floating && !inDrawer;

  return (
    <aside
      data-slot="sidebar-panel"
      data-floating={isFloatingCard ? 'true' : 'false'}
      data-peek={isPeek ? 'true' : 'false'}
      style={!inDrawer ? { width: sidebarWidth } : undefined}
      className={cn(
        'contain-panel flex flex-col overflow-hidden bg-sidebar text-sidebar-foreground',
        isFloatingCard
          ? cn(
              floatingShellVariants({ surface: 'sidebar' }),
              'fixed top-2.5 left-2.5 bottom-2.5 z-[var(--z-side-float)] tx-panel',
            )
          : inDrawer
            ? 'h-full w-full'
            : 'h-full shrink-0 border-r border-sidebar-border',
        className,
      )}
    >
      {/* 1. 固定顶栏（strict shrink-0） */}
      <div
        data-slot="sidebar-header"
        className={cn(
          'flex shrink-0 items-center justify-between px-3',
          enableHeaderDragRegion && 'verdor-drag-region',
          isFloatingCard ? 'h-10' : showTrafficLightSpacer ? 'h-[52px] pt-2.5' : 'h-12',
        )}
        style={
          enableHeaderDragRegion
            ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties)
            : undefined
        }
      >
        <div
          data-slot="sidebar-brand"
          className={cn(
            'flex items-center gap-2',
            showTrafficLightSpacer && (isFloatingCard ? 'pl-[68px]' : 'pl-[80px]'),
          )}
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <div className="flex items-center px-1 py-1 select-none">
            <span
              data-slot="sidebar-brand-title"
              className="verdor-brand-script text-foreground"
            >
              Verdor
            </span>
          </div>
        </div>

        <div
          className="flex shrink-0 items-center gap-0.5"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          {isPeek ? (
            <button
              type="button"
              onClick={() => onPinSidebar?.()}
              className="flex size-7 items-center justify-center rounded-md text-primary tx-fast cursor-pointer hover:bg-sidebar-accent"
              aria-label="固定侧栏"
              title="固定侧栏"
            >
              <PanelLeftOpen className="size-4" strokeWidth={1.75} />
            </button>
          ) : (
            <button
              type="button"
              onClick={onCollapse ?? toggleSidebar}
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-sidebar-accent hover:text-foreground"
              aria-label="折叠侧边栏"
              title="折叠侧边栏 (⌘\)"
            >
              <PanelLeftClose className="size-4" strokeWidth={1.75} />
            </button>
          )}
        </div>
      </div>

      {/* 2. 固定搜索框与新建对话（strict shrink-0） */}
      <div data-slot="sidebar-search" className="shrink-0 space-y-1.5 px-2.5 pb-2">
        <div className="relative flex items-center">
          <Search
            className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
            strokeWidth={1.75}
          />
          <input
            type="text"
            value={sidebarQuery}
            onChange={(event) => setSidebarQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && sidebarQuery) {
                event.stopPropagation();
                setSidebarQuery('');
              }
            }}
            placeholder="搜索对话、标签或模型…"
            aria-label="搜索对话、标签或模型"
            className="h-8 w-full rounded-md border border-sidebar-border bg-background pl-8 pr-12 text-[12.5px] text-foreground placeholder:text-muted-foreground tx-fast focus:border-primary focus-visible:outline-none"
          />
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            className="absolute right-2.5 font-mono text-[10.5px] font-medium text-muted-foreground/80 tx-fast cursor-pointer hover:text-foreground select-none"
            title={`打开全局命令面板 (${commandPaletteHint})`}
            aria-label="打开全局命令面板"
          >
            {commandPaletteHint}
          </button>
        </div>

        <div
          ref={navHoverPlate.containerRef}
          onMouseLeave={navHoverPlate.hide}
          className="relative space-y-1"
        >
          <div
            ref={navHoverPlate.plateRef}
            data-slot="sidebar-nav-hover-plate"
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 rounded-md bg-sidebar-accent/70 opacity-0 transition-[transform,height,width,opacity] duration-150 ease-out"
          />

          <button
            type="button"
            data-slot="sidebar-new-chat"
            onClick={handleOpenNewChat}
            onMouseEnter={(event) => navHoverPlate.moveTo(event.currentTarget)}
            onFocus={(event) => navHoverPlate.moveTo(event.currentTarget)}
            className="relative z-[1] flex h-8 w-full items-center justify-between rounded-md bg-sidebar-accent/45 px-2.5 text-[13px] font-medium text-foreground tx-fast cursor-pointer"
          >
            <span className="flex min-w-0 items-center gap-2">
              <Plus className="size-4 shrink-0 text-primary" strokeWidth={1.75} />
              <span className="shrink-0">新对话</span>
              {sidebarKindFilter === 'free' ? (
                <span className="truncate font-mono text-[11px] font-normal text-muted-foreground">
                  · 自由对话
                </span>
              ) : selectedFilterRepo ? (
                <span className="truncate font-mono text-[11px] font-normal text-muted-foreground">
                  · {selectedFilterRepo.displayName}
                </span>
              ) : null}
            </span>
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground/75">⌘N</span>
          </button>

          <button
            type="button"
            data-slot="sidebar-market-nav"
            aria-current={isMarketActive ? 'page' : undefined}
            onClick={handleOpenMarket}
            onMouseEnter={(event) => navHoverPlate.moveTo(event.currentTarget)}
            onFocus={(event) => navHoverPlate.moveTo(event.currentTarget)}
            className={cn(
              'relative z-[1] flex h-8 w-full items-center justify-between overflow-hidden rounded-md pl-3 pr-2.5 text-[13px] tx-fast cursor-pointer',
              isMarketActive
                ? 'bg-card font-medium text-foreground shadow-2xs'
                : 'font-normal text-muted-foreground hover:text-foreground',
            )}
          >
            <StatusSpine
              tone={isMarketActive ? 'primary' : 'none'}
              className="top-1.5 bottom-1.5"
            />
            <span className="flex min-w-0 items-center gap-2">
              <Store
                className={cn(
                  'size-4 shrink-0',
                  isMarketActive ? 'text-primary' : 'text-muted-foreground',
                )}
                strokeWidth={1.75}
              />
              <span className="truncate">市场</span>
            </span>
            {hasUntrustedPlugins ? (
              <span
                data-slot="sidebar-market-dot-untrusted"
                aria-label="存在待确认信任的插件"
                title="存在待确认信任的插件"
                className="size-[7px] shrink-0 rounded-full bg-[var(--verdor-amber)]"
              />
            ) : hasMarketUpdates ? (
              <span
                data-slot="sidebar-market-dot-update"
                aria-label="有可用的扩展更新"
                title="有可用的扩展更新"
                className="size-[7px] shrink-0 rounded-full bg-primary"
              />
            ) : null}
          </button>

          <button
            type="button"
            data-slot="sidebar-usage-nav"
            aria-current={isUsageActive ? 'page' : undefined}
            onClick={handleOpenUsage}
            onMouseEnter={(event) => navHoverPlate.moveTo(event.currentTarget)}
            onFocus={(event) => navHoverPlate.moveTo(event.currentTarget)}
            className={cn(
              'relative z-[1] flex h-8 w-full items-center justify-between overflow-hidden rounded-md pl-3 pr-2.5 text-[13px] tx-fast cursor-pointer',
              isUsageActive
                ? 'bg-card font-medium text-foreground shadow-2xs'
                : 'font-normal text-muted-foreground hover:text-foreground',
            )}
          >
            <StatusSpine
              tone={isUsageActive ? 'primary' : 'none'}
              className="top-1.5 bottom-1.5"
            />
            <span className="flex min-w-0 items-center gap-2">
              <Gauge
                className={cn(
                  'size-4 shrink-0',
                  isUsageActive ? 'text-primary' : 'text-muted-foreground',
                )}
                strokeWidth={1.75}
              />
              <span className="truncate">用量</span>
            </span>
            {usageHighestAlert ? (
              <span
                data-slot={
                  usageHighestAlert.level === 'critical'
                    ? 'sidebar-usage-dot-critical'
                    : 'sidebar-usage-dot-warning'
                }
                aria-label={usageHighestAlert.label}
                title={usageHighestAlert.label}
                className={cn(
                  'size-[7px] shrink-0 rounded-full',
                  usageHighestAlert.level === 'critical'
                    ? 'bg-destructive'
                    : 'bg-[var(--verdor-amber)]',
                )}
              />
            ) : null}
          </button>
        </div>
      </div>

      {/* 3. 三段对话类型切换器（全部 / 自由对话 / 项目）+ 项目细筛胶囊（strict shrink-0） */}
      {viewingArchive ? <ArchiveList onNavigateDone={onNavigateDone} /> : <>
      <div
        data-slot="sidebar-shortcuts"
        className="shrink-0 space-y-1.5 border-y border-sidebar-border/70 px-2.5 py-2"
      >
        <div
          data-slot="sidebar-kind-filter"
          role="tablist"
          aria-label="按对话类型筛选"
          className="grid grid-cols-3 gap-0.5 rounded-lg border border-sidebar-border bg-background p-0.5"
        >
          {(
            [
              { id: 'all', label: '全部', count: kindCounts.all },
              { id: 'free', label: '自由对话', count: kindCounts.free },
              { id: 'project', label: '项目', count: kindCounts.project },
            ] as const
          ).map((tab) => {
            const active = sidebarKindFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-kind-filter={tab.id}
                onClick={() => {
                  setSidebarKindFilter(tab.id as SidebarKindFilter);
                  if (tab.id === 'free') {
                    setSelectedFilterRepoId(null);
                  }
                }}
                className={cn(
                  'inline-flex h-6 items-center justify-center gap-1 rounded-md text-[11.5px] tx-fast cursor-pointer whitespace-nowrap',
                  active
                    ? 'bg-sidebar-accent font-medium text-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <span>{tab.label}</span>
                <span className="font-mono text-[10px] tabular opacity-65">{tab.count}</span>
              </button>
            );
          })}
        </div>

        {sidebarKindFilter !== 'free' && registeredRepos.length > 0 ? (
          <div
            data-slot="sidebar-repo-filter"
            role="group"
            aria-label="按项目筛选"
            className="flex items-center gap-1 overflow-x-auto no-scrollbar"
          >
            <button
              type="button"
              aria-pressed={selectedFilterRepoId === null}
              onClick={() => setSelectedFilterRepoId(null)}
              className={cn(
                'shrink-0 rounded-sm px-2 py-0.5 text-[11px] tx-fast cursor-pointer',
                selectedFilterRepoId === null
                  ? 'bg-primary/15 font-medium text-primary'
                  : 'text-muted-foreground hover:bg-sidebar-accent/70 hover:text-foreground',
              )}
            >
              全部项目
            </button>
            {registeredRepos.map((repo) => {
              const active = selectedFilterRepoId === repo.repoId;
              return (
                <button
                  key={repo.repoId}
                  type="button"
                  data-filter-repo-id={repo.repoId}
                  aria-pressed={active}
                  title={repo.originRootPath}
                  onClick={() => {
                    const nextId = active ? null : repo.repoId;
                    setSelectedFilterRepoId(nextId);
                    if (nextId) {
                      setSidebarKindFilter('project');
                    }
                  }}
                  className={cn(
                    'inline-flex max-w-[124px] shrink-0 items-center gap-1 truncate rounded-sm px-2 py-0.5 font-mono text-[11px] tx-fast cursor-pointer',
                    active
                      ? 'bg-primary/15 font-medium text-primary'
                      : 'text-muted-foreground hover:bg-sidebar-accent/70 hover:text-foreground',
                  )}
                >
                  <FolderGit2 className="size-2.5 shrink-0 opacity-80" strokeWidth={1.75} />
                  <span className="truncate">{repo.displayName}</span>
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      {/* 4. 中部唯一滚动区：项目 -> 对话树（隐藏滚动条） */}
      <ProjectTree
        onSelectSession={() => onNavigateDone?.()}
        onNewSessionInProject={() => onNavigateDone?.()}
        onOverlayLockChange={setTreeOverlayLocked}
      />
      </>}
      <ArchiveToggle />

      {/* 5. 固定底部收口区（strict shrink-0） */}
      <div
        data-slot="sidebar-footer"
        className="shrink-0 space-y-1.5 border-t border-sidebar-border p-2.5"
      >

        <ActiveSessionRecap />
        <div className="flex items-center justify-between gap-1 rounded-lg px-1 py-0.5">
          <NodeSwitcher
            onOpenNodes={handleOpenNodes}
            onOpenChange={setNodeSwitcherLocked}
          />

          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={handleToggleTheme}
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-sidebar-accent hover:text-foreground"
              aria-label="切换明暗主题"
              title={
                resolvedTheme === 'dark'
                  ? '切换至日和竹影浅色主题'
                  : '切换至墨竹夜露暗色主题'
              }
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
                'flex size-7 items-center justify-center rounded-md tx-fast cursor-pointer hover:bg-sidebar-accent hover:text-foreground',
                isSettingsActive
                  ? 'bg-sidebar-accent text-foreground'
                  : 'text-muted-foreground',
              )}
              aria-label="偏好与系统设置"
              title="偏好与系统设置"
            >
              <Settings className="size-[15px]" strokeWidth={1.75} />
            </button>
          </div>
        </div>
      </div>

      {/* 右侧边缘 6px 拖拽调宽手柄（仅非悬停预览的悬浮固定态挂载） */}
      {isFloatingCard && !isPeek ? (
        <div
          data-sidebar-resize="true"
          role="separator"
          aria-orientation="vertical"
          aria-label="拖拽调整侧边栏宽度"
          title="拖拽调整悬浮侧边栏宽度"
          onMouseDown={handleStartResize}
          className="absolute right-0 top-3 bottom-3 w-1.5 cursor-col-resize rounded-full tx-fast hover:bg-primary/25"
        />
      ) : null}
    </aside>
  );
};
SidebarPanel.displayName = 'SidebarPanel';

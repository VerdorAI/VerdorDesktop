import * as React from 'react';
import { useNavigate, useRouter } from '@tanstack/react-router';
import {
  FolderGit2,
  Gauge,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  SquarePen,
  Search,
  Settings,
  Store,
  Sun,
} from 'lucide-react';
import { floatingShellVariants } from '@/components/ui/floating-panel';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { StatusSpine } from '@/components/ui/status-badge';
import { ResizeHandle } from '@/components/ui/resize-handle';
import { isMacPlatform } from '@/lib/keybindings';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { MarketBadge, UsageBadge } from './NavigationBadges';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import {
  ACTIVITY_BAR_WIDTH,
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
import { countSidebarSessionKinds } from './projectTreeHelpers';

// ==============================
// 导出组件 Props 接口
// ==============================

/**
 * {@link SidebarPanel} 组件属性。
 */
export interface SidebarPanelProps {
  /** 桌面嵌入模式：外壳负责宽度布局，ActivityBar 提供全局导航。 */
  integrated?: boolean;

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
 * - **右缘 6px 调宽手柄**：桌面嵌入模式及固定悬浮卡片模式下挂载，拖拽受 `[SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_MAX]` 约束，组件卸载时自动注销全局鼠标监听并清理 `resizing-col` 类名。
 *
 * @param props - 组件属性 {@link SidebarPanelProps}
 * @returns 左侧边栏 `<aside>` 元素
 */
export const SidebarPanel: React.FC<SidebarPanelProps> = ({
  onCollapse,
  onNavigateDone,
  integrated = false,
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
  const isMarketActive = currentPathname.endsWith('/market');
  const isUsageActive = currentPathname.endsWith('/usage');

  const sessions = useSessionStore((s) => s.sessions);
  const openNewSessionDraft = useSessionStore((s) => s.openNewSessionDraft);
  const registeredRepos = useProjectStore((s) => s.registeredRepos);
  const projectsById = useProjectStore((s) => s.projectsById);
  const selectedFilterRepoId = useProjectStore((s) => s.selectedFilterRepoId);
  const setSelectedFilterRepoId = useProjectStore((s) => s.setSelectedFilterRepoId);
  const setDraftRepoIds = useProjectStore((s) => s.setDraftRepoIds);

  const kindCounts = React.useMemo(
    () => integrated ? null : countSidebarSessionKinds(sessions, projectsById),
    [integrated, projectsById, sessions],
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
  const showTrafficLightSpacer = isElectron && !integrated;
  const enableHeaderDragRegion = isElectron && !inDrawer && !isPeek;

  const handleOpenNewChat = React.useCallback(() => {
    openNewSessionDraft('');
    if (sidebarKindFilter !== 'free' && selectedFilterRepoId) {
      setDraftRepoIds([selectedFilterRepoId]);
    } else {
      setDraftRepoIds([]);
    }
    React.startTransition(() => {
      if (activeNodeId) {
        void navigate({
          to: '/nodes/$nodeId',
          params: { nodeId: activeNodeId },
        });
      } else {
        void navigate({ to: '/connect' });
      }
    });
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
    React.startTransition(() => {
      if (activeNodeId) {
        void navigate({
          to: '/nodes/$nodeId/market',
          params: { nodeId: activeNodeId },
        });
      } else {
        void navigate({ to: '/connect' });
      }
    });
    onNavigateDone?.();
  }, [activeNodeId, navigate, onNavigateDone]);

  const handleOpenUsage = React.useCallback(() => {
    React.startTransition(() => {
      if (activeNodeId) {
        void navigate({
          to: '/nodes/$nodeId/usage' as never,
          params: { nodeId: activeNodeId } as never,
        });
      } else {
        void navigate({ to: '/connect' });
      }
    });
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

  const canResize = (integrated || floating) && !inDrawer && !isPeek;
  const handleStartResize = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (!canResize) return;
      event.preventDefault();
      event.stopPropagation();

      if (typeof document === 'undefined' || typeof window === 'undefined') return;

      document.body.classList.add('resizing-col');
      useUiStore.getState().setSidebarDragging(true);

      const handleMouseMove = (moveEvent: MouseEvent) => {
        const rawWidth = moveEvent.clientX - (integrated ? ACTIVITY_BAR_WIDTH : FLOATING_EDGE_GAP);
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
    [canResize, integrated, setSidebarWidth],
  );

  const isSettingsActive = settingsModalOpen;
  const isFloatingCard = floating && !inDrawer && !integrated;

  return (
    <aside
      data-slot="sidebar-panel"
      data-floating={isFloatingCard ? 'true' : 'false'}
      data-peek={isPeek ? 'true' : 'false'}
      data-integrated={integrated}
      style={!inDrawer && !integrated ? { width: sidebarWidth } : undefined}
      className={cn(
        'contain-panel flex flex-col overflow-hidden bg-sidebar text-sidebar-foreground',
        isFloatingCard
          ? cn(
              floatingShellVariants({ surface: 'sidebar' }),
              'fixed top-2.5 left-2.5 bottom-2.5 z-[var(--z-side-float)] tx-panel',
            )
          : integrated
            ? 'relative h-full min-w-0 w-full select-none'
            : inDrawer
            ? 'h-full w-full'
            : 'h-full shrink-0 border-r border-sidebar-border',
        className,
      )}
    >
      {integrated && <div aria-hidden="true" className="verdor-drag-region h-[52px] shrink-0" />}
      {/* 1. 固定顶栏（strict shrink-0） */}
      <div
        data-slot="sidebar-header"
        className={cn(
          'flex shrink-0 items-center justify-between px-3',
          enableHeaderDragRegion && 'verdor-drag-region',
          integrated ? 'h-8 mb-2' : isFloatingCard ? 'h-10' : showTrafficLightSpacer ? 'h-[52px] pt-2.5' : 'h-12',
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
          ) : integrated && isElectron && isMacPlatform() ? null : (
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
      <div data-slot="sidebar-search" className={integrated ? 'shrink-0 space-y-2.5 px-2 pb-3.5' : 'shrink-0 space-y-1.5 px-2.5 pb-2'}>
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
            className={cn(
              'h-8 w-full select-text border border-sidebar-border pl-8 pr-12 text-[12.5px] text-foreground placeholder:text-muted-foreground tx-fast focus:border-primary focus-visible:outline-none',
              integrated ? 'rounded-lg bg-transparent' : 'rounded-md bg-background',
            )}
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
              <SquarePen className="size-4 shrink-0" strokeWidth={1.75} />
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

          {!integrated && <button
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
            <MarketBadge />
          </button>}

          {!integrated && <button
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
            <UsageBadge />
          </button>}
        </div>
      </div>

      {/* 3. 三段对话类型切换器（全部 / 自由对话 / 项目）+ 项目细筛胶囊（strict shrink-0） */}
      {viewingArchive ? <>
        {integrated && <ArchiveToggle />}
        <ArchiveList onNavigateDone={onNavigateDone} />
      </> : <>
      <div
        data-slot="sidebar-shortcuts"
        className={integrated ? 'shrink-0 space-y-1.5 px-2' : 'shrink-0 space-y-1.5 border-y border-sidebar-border/70 px-2.5 py-2'}
      >
        <SegmentedControl
          role="tablist"
          layout="grid"
          tone={integrated ? 'sidebar' : 'bordered'}
          ariaLabel="按对话类型筛选"
          dataSlot="sidebar-kind-filter"
          value={sidebarKindFilter}
          onChange={(next) => {
            setSidebarKindFilter(next);
            if (next === 'free') {
              setSelectedFilterRepoId(null);
            }
          }}
          className={
            integrated
              ? 'grid-cols-3 gap-[5px]'
              : 'grid-cols-3 gap-0.5 border-sidebar-border bg-background'
          }
          itemClassName={
            integrated
              ? 'h-[27px] min-h-0 gap-1 px-1.5 py-0 text-[12.5px]'
              : 'h-6 min-h-0 gap-1 px-1.5 py-0 text-[11.5px]'
          }
          activeIndicatorClassName={
            integrated ? undefined : 'bg-sidebar-accent shadow-none ring-0'
          }
          options={(
            [
              { id: 'all', label: '全部' },
              { id: 'free', label: '自由对话' },
              { id: 'project', label: '项目' },
            ] as const
          ).map((tab) => ({
            value: tab.id as SidebarKindFilter,
            dataAttributes: { 'data-kind-filter': tab.id },
            label: (
              <>
                <span>{tab.label}</span>
                {kindCounts ? (
                  <span className="font-mono text-[10px] tabular opacity-65">
                    {kindCounts[tab.id]}
                  </span>
                ) : null}
              </>
            ),
          }))}
        />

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
        deferSelectNotifyMs={isPeek ? 220 : 0}
      />
      </>}
      {!integrated && <ArchiveToggle />}

      {/* 5. 固定底部收口区（strict shrink-0） */}
      <div
        data-slot="sidebar-footer"
        className={integrated ? 'shrink-0 px-2 pt-2.5 pb-3' : 'shrink-0 space-y-1.5 border-t border-sidebar-border p-2.5'}
      >
        <div className="flex items-center justify-between gap-1 rounded-lg px-1 py-0.5">
          <NodeSwitcher
            onOpenNodes={handleOpenNodes}
            onOpenChange={setNodeSwitcherLocked}
          />

          {!integrated && <div className="flex shrink-0 items-center gap-0.5">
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
          </div>}
        </div>
      </div>

      {/* 右侧边缘 6px 拖拽调宽手柄（复用统一 ResizeHandle，与 RSide 镜像对称） */}
      {canResize ? (
        <ResizeHandle
          orientation="vertical"
          data-sidebar-resize="true"
          aria-label="拖拽调整侧边栏宽度"
          title="拖拽调整侧边栏宽度"
          onMouseDown={handleStartResize}
          className={cn(
            'absolute right-0 bottom-3 z-[var(--z-local-float)] w-[6px] justify-end pr-[1px]',
            integrated ? 'top-[52px]' : 'top-3',
          )}
        />
      ) : null}
    </aside>
  );
};
SidebarPanel.displayName = 'SidebarPanel';

/**
 * `[Renderer]` 悬浮双全高工作台左侧主导航边栏（支持桌面嵌入、独立悬浮与窄屏抽屉形态，对应 `design/0007`）。
 */

import * as React from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import {
  CalendarClock,
  Gauge,
  Layers,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  SquarePen,
  Settings,
  Store,
  Sun,
} from 'lucide-react';
import { floatingShellVariants } from '@/components/ui/floating-panel';
import { SegmentedControl, type SegmentedControlOption } from '@/components/ui/segmented-control';
import { StatusSpine } from '@/components/ui/status-badge';
import { ResizeHandle } from '@/components/ui/resize-handle';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { isMacPlatform } from '@/lib/keybindings';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import {
  hasAnyLiveDeviceInStore,
  resolvePreferredTargetNodeId,
  useConnectionStore,
} from '@/stores/connection.store';
import { ArtifactsBadge, MarketBadge, UsageBadge } from './NavigationBadges';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import {
  ACTIVITY_BAR_WIDTH,
  FLOATING_EDGE_GAP,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  type SidebarViewMode,
  useUiStore,
} from '@/stores/ui.store';
import { NodeSwitcher } from './NodeSwitcher';
import { ArchiveList, ArchiveToggle } from '@/features/archive/ArchiveList';
import { useArchiveStore } from '@/stores/archive.store';
import { ProjectTree } from './ProjectTree';
import { SidebarSearchInput } from './SidebarSearchInput';
import { useHoverPlate } from '@/components/ui/useHoverPlate';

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
// 私有导航路由识别辅助
// ==============================

type SidebarNavRouteKind = 'market' | 'usage' | 'artifacts' | 'automations' | '';

function useSafeSidebarNavRoute(enabled: boolean): SidebarNavRouteKind {
  try {
    return useLocation({
      select: (loc) => {
        if (!enabled) return '';
        const pathname = loc.pathname;
        if (pathname.endsWith('/market')) return 'market';
        if (pathname.endsWith('/usage')) return 'usage';
        if (pathname.endsWith('/artifacts')) return 'artifacts';
        if (pathname.endsWith('/automations')) return 'automations';
        return '';
      },
    });
  } catch {
    return '';
  }
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 悬浮双全高工作台左侧主导航边栏。
 *
 * @remarks
 * 依赖 TanStack Router（`useNavigate`）及 `uiStore` / `connectionStore` / `sessionStore`：
 * - **四段式固定布局**：顶栏（集成态直接融合至窗口顶部 `52px`/`48px` 顶栏，左侧展示「Verdor」字标并在 macOS 非全屏下避让红绿灯与折叠键，右侧展示「新对话」图标按钮）、置顶共享搜索栏（{@link SidebarSearchInput}）、中部唯一滚动的 {@link ProjectTree}（`overflow-y-auto no-scrollbar`）与底部收口区（其余区段均 `shrink-0` 静止）；
 * - **Electron macOS 平台适配**：在桌面端非抽屉非预览态（`isElectron && !inDrawer && !isPeek`）下，顶栏启用 `-webkit-app-region: drag` 拖拽区，并保留 `pl-[68px]` 红绿灯窗口控制安全留白，内部按钮标记 `no-drag`；
 * - **右缘 6px 调宽手柄**：桌面嵌入模式及固定悬浮卡片模式下挂载，拖拽受 `[SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_MAX]` 约束，组件卸载时自动注销全局鼠标监听并清理 `resizing-col` 类名。
 *
 * @param props - 组件属性 {@link SidebarPanelProps}
 * @returns 左侧边栏 `<aside>` 元素
 */
export const SidebarPanel: React.FC<SidebarPanelProps> = React.memo(function SidebarPanel({
  onCollapse,
  onNavigateDone,
  integrated = false,
  inDrawer = false,
  floating = false,
  isPeek = false,
  onPinSidebar,
  onOverlayLockChange,
  className,
}) {
  const { t } = useAppTranslation('nav');
  const navigate = useNavigate();
  const activeNavRoute = useSafeSidebarNavRoute(!integrated);

  const resolvedTheme = useUiStore((s) => s.resolvedTheme);
  const setTheme = useUiStore((s) => s.setTheme);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const needsSidebarWidth = !inDrawer && !integrated;
  const sidebarWidth = useUiStore((s) => (needsSidebarWidth ? s.sidebarWidth : 0));
  const setSidebarWidth = useUiStore((s) => s.setSidebarWidth);
  const viewingArchive = useArchiveStore((s) => s.supported && s.viewing);
  const sidebarQuery = useUiStore((s) => s.sidebarQuery);
  const setSidebarQuery = useUiStore((s) => s.setSidebarQuery);
  const sidebarViewMode = useUiStore((s) => s.sidebarViewMode ?? 'status');
  const setSidebarViewMode = useUiStore((s) => s.setSidebarViewMode);
  const sidebarKindFilter = useUiStore((s) => s.sidebarKindFilter);
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const settingsModalOpen = useUiStore((s) => s.settingsModalOpen);

  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const viewScope = useConnectionStore((s) => s.viewScope);
  const hasDevices = useConnectionStore((s) => s.devices.length > 0);
  const isMarketActive = activeNavRoute === 'market';
  const isUsageActive = activeNavRoute === 'usage';
  const isArtifactsActive = activeNavRoute === 'artifacts';
  const isAutomationsActive = activeNavRoute === 'automations';

  const resolveScopeRouteNodeId = React.useCallback((): string | null => {
    const conn = useConnectionStore.getState();
    if (!hasAnyLiveDeviceInStore(conn)) return null;
    if (hasDevices) {
      return viewScope === 'all' ? 'all' : viewScope;
    }
    return activeNodeId;
  }, [activeNodeId, hasDevices, viewScope]);

  const resolveMarketNodeId = React.useCallback((): string | null => {
    const conn = useConnectionStore.getState();
    const preferred = resolvePreferredTargetNodeId(conn);
    if (preferred && preferred !== 'all') return preferred;
    return activeNodeId && activeNodeId !== 'all' ? activeNodeId : null;
  }, [activeNodeId]);

  const openNewSessionDraft = useSessionStore((s) => s.openNewSessionDraft);
  const selectedFilterRepoId = useProjectStore((s) => s.selectedFilterRepoId);
  const setDraftRepoIds = useProjectStore((s) => s.setDraftRepoIds);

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
  const isWindowFullscreen = useUiStore((s) => s.isWindowFullscreen);
  const commandPaletteHint = React.useMemo(
    () => (isMacPlatform() ? '⌘K' : 'Ctrl+K'),
    [],
  );
  const newChatHint = React.useMemo(
    () => (isMacPlatform() ? '⌘N' : 'Ctrl+N'),
    [],
  );
  const viewModeOptions = React.useMemo<readonly SegmentedControlOption<SidebarViewMode>[]>(
    () => [
      {
        value: 'status',
        label: t('sidebar.panel.viewModeStatus'),
        dataSlot: 'sidebar-view-mode-status',
      },
      {
        value: 'workspace',
        label: t('sidebar.panel.viewModeGroup'),
        dataSlot: 'sidebar-view-mode-workspace',
      },
      {
        value: 'free',
        label: t('sidebar.panel.viewModeFree'),
        dataSlot: 'sidebar-view-mode-free',
      },
    ],
    [t],
  );
  // Electron macOS 非全屏窗口左上角存在原生红绿灯与固定折叠键（左缘占 0..124px），集成与非集成态均需为其让位
  const hasMacTrafficLights = isElectron && isMacPlatform() && !isWindowFullscreen;
  const showTrafficLightSpacer = hasMacTrafficLights && !integrated;
  const enableHeaderDragRegion = isElectron && !inDrawer && !isPeek;

  const handleOpenNewChat = React.useCallback(() => {
    openNewSessionDraft('');
    if (sidebarViewMode !== 'free' && sidebarKindFilter !== 'free' && selectedFilterRepoId) {
      setDraftRepoIds([selectedFilterRepoId]);
    } else {
      setDraftRepoIds([]);
    }
    const targetNodeId = resolveScopeRouteNodeId();
    React.startTransition(() => {
      if (targetNodeId) {
        void navigate({
          to: '/nodes/$nodeId',
          params: { nodeId: targetNodeId },
        });
      } else {
        void navigate({ to: '/connect' });
      }
    });
    onNavigateDone?.();
  }, [
    navigate,
    onNavigateDone,
    openNewSessionDraft,
    resolveScopeRouteNodeId,
    selectedFilterRepoId,
    setDraftRepoIds,
    sidebarKindFilter,
    sidebarViewMode,
  ]);

  const handleOpenMarket = React.useCallback(() => {
    const targetNodeId = resolveMarketNodeId();
    React.startTransition(() => {
      if (targetNodeId) {
        void navigate({
          to: '/nodes/$nodeId/market',
          params: { nodeId: targetNodeId },
        });
      } else {
        void navigate({ to: '/connect' });
      }
    });
    onNavigateDone?.();
  }, [navigate, onNavigateDone, resolveMarketNodeId]);

  const handleOpenUsage = React.useCallback(() => {
    const targetNodeId = resolveScopeRouteNodeId();
    React.startTransition(() => {
      if (targetNodeId) {
        void navigate({
          to: '/nodes/$nodeId/usage' as never,
          params: { nodeId: targetNodeId } as never,
        });
      } else {
        void navigate({ to: '/connect' });
      }
    });
    onNavigateDone?.();
  }, [navigate, onNavigateDone, resolveScopeRouteNodeId]);

  const handleOpenArtifacts = React.useCallback(() => {
    const targetNodeId = resolveScopeRouteNodeId();
    React.startTransition(() => {
      if (targetNodeId) {
        void navigate({
          to: '/nodes/$nodeId/artifacts' as never,
          params: { nodeId: targetNodeId } as never,
        });
      } else {
        void navigate({ to: '/connect' });
      }
    });
    onNavigateDone?.();
  }, [navigate, onNavigateDone, resolveScopeRouteNodeId]);

  const handleOpenAutomations = React.useCallback(() => {
    const targetNodeId = resolveScopeRouteNodeId();
    React.startTransition(() => {
      if (targetNodeId) {
        void navigate({
          to: '/nodes/$nodeId/automations' as never,
          params: { nodeId: targetNodeId } as never,
        });
      } else {
        void navigate({ to: '/connect' });
      }
    });
    onNavigateDone?.();
  }, [navigate, onNavigateDone, resolveScopeRouteNodeId]);

  const handleOpenNodes = React.useCallback(() => {
    if (hasAnyLiveDeviceInStore(useConnectionStore.getState()) || activeNodeId) {
      useUiStore.getState().openSettingsModal('devices');
    } else {
      void navigate({ to: '/connect' });
    }
    onNavigateDone?.();
  }, [activeNodeId, navigate, onNavigateDone]);

  const handleOpenSettings = React.useCallback(() => {
    if (hasAnyLiveDeviceInStore(useConnectionStore.getState()) || activeNodeId) {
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

      const handleMouseMove = (moveEvent: MouseEvent) => {
        const rawWidth = moveEvent.clientX - (integrated ? ACTIVITY_BAR_WIDTH : FLOATING_EDGE_GAP);
        pendingWidth = Math.max(SIDEBAR_WIDTH_MIN, Math.min(SIDEBAR_WIDTH_MAX, Math.round(rawWidth)));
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

  const onNavigateDoneRef = React.useRef(onNavigateDone);
  onNavigateDoneRef.current = onNavigateDone;
  const handleProjectSelectSession = React.useCallback(() => {
    onNavigateDoneRef.current?.();
  }, []);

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
      {/* 1. 固定顶栏（strict shrink-0；集成态直接占据顶部 52px/48px 顶栏承接 Verdor 字标与新建对话按钮） */}
      <div
        data-slot="sidebar-header"
        className={cn(
          'flex shrink-0 items-center justify-between gap-2',
          enableHeaderDragRegion && 'verdor-drag-region',
          integrated
            ? cn(isElectron ? 'h-[52px]' : 'h-12', hasMacTrafficLights ? 'pl-[80px] pr-2' : 'pl-1 pr-2')
            : isFloatingCard
              ? 'h-10 px-3'
              : showTrafficLightSpacer
                ? 'h-[52px] px-3'
                : 'h-12 px-3',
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
            'flex shrink-0 items-center gap-2',
            showTrafficLightSpacer && (isFloatingCard ? 'pl-[68px]' : 'pl-[80px]'),
          )}
        >
          <div className={cn('flex items-center py-1 select-none', !integrated && 'px-1')}>
            <span
              data-slot="sidebar-brand-title"
              className="verdor-brand-script whitespace-nowrap text-foreground"
            >
              Verdor
            </span>
          </div>
        </div>

        <div
          className="flex shrink-0 items-center gap-1"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <button
            type="button"
            data-slot="sidebar-new-chat"
            onClick={handleOpenNewChat}
            className={cn(
              'flex items-center justify-center rounded-md text-foreground/80 tx-fast cursor-pointer hover:bg-sidebar-accent hover:text-foreground',
              integrated ? 'size-8' : 'size-7',
            )}
            aria-label={t('sidebar.panel.newChat')}
            title={t('sidebar.panel.newChatWithHint', { hint: newChatHint })}
          >
            <SquarePen className="size-4" strokeWidth={1.75} />
          </button>

          {isPeek ? (
            <button
              type="button"
              onClick={() => onPinSidebar?.()}
              className="flex size-7 items-center justify-center rounded-md text-emphasis tx-fast cursor-pointer hover:bg-sidebar-accent"
              aria-label={t('sidebar.panel.pinSidebar')}
              title={t('sidebar.panel.pinSidebar')}
            >
              <PanelLeftOpen className="size-4" strokeWidth={1.75} />
            </button>
          ) : integrated ? null : (
            <button
              type="button"
              onClick={onCollapse ?? toggleSidebar}
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-sidebar-accent hover:text-foreground"
              aria-label={t('sidebar.panel.collapseSidebar')}
              title={t('sidebar.panel.collapseSidebarWithHint')}
            >
              <PanelLeftClose className="size-4" strokeWidth={1.75} />
            </button>
          )}
        </div>
      </div>

      {/* 2. 固定搜索框与状态/分组切换器（集成态直落内容区最顶部，与左侧活动栏首页入口齐平；非桌面集成模式保留市场与用量入口） */}
      <div data-slot="sidebar-search" className={integrated ? 'shrink-0 space-y-2 pl-1 pr-2 pb-2' : 'shrink-0 space-y-1.5 px-2.5 pb-2'}>
        <SidebarSearchInput
          value={sidebarQuery}
          onChange={setSidebarQuery}
          placeholder={t('sidebar.panel.searchPlaceholder')}
          ariaLabel={t('sidebar.panel.searchAriaLabel')}
          integrated={integrated}
          commandPaletteTitle={t('sidebar.panel.openCommandPaletteWithHint', { hint: commandPaletteHint })}
          commandPaletteAriaLabel={t('sidebar.panel.openCommandPalette')}
          onOpenCommandPalette={() => setCommandPaletteOpen(true)}
        />

        {!viewingArchive ? (
          <SegmentedControl
            role="tablist"
            layout="grid"
            size="md"
            ariaLabel={t('sidebar.panel.viewModeAria')}
            dataSlot="sidebar-view-mode"
            value={sidebarViewMode}
            onChange={setSidebarViewMode}
            options={viewModeOptions}
            className="w-full grid-cols-3 bg-sidebar-accent/45 p-[3px]"
            itemClassName="px-0 text-[12px]"
          />
        ) : null}

        {!integrated && (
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
              data-slot="sidebar-artifacts-nav"
              aria-current={isArtifactsActive ? 'page' : undefined}
              onClick={handleOpenArtifacts}
              onMouseEnter={(event) => navHoverPlate.moveTo(event.currentTarget)}
              onFocus={(event) => navHoverPlate.moveTo(event.currentTarget)}
              className={cn(
                'relative z-[1] flex h-8 w-full items-center justify-between overflow-hidden rounded-md pl-3 pr-2.5 text-[13px] tx-fast cursor-pointer',
                isArtifactsActive
                  ? 'bg-card font-medium text-foreground shadow-2xs'
                  : 'font-normal text-muted-foreground hover:text-foreground',
              )}
            >
              <StatusSpine
                tone={isArtifactsActive ? 'primary' : 'none'}
                className="top-1.5 bottom-1.5"
              />
              <span className="flex min-w-0 items-center gap-2">
                <Layers
                  className={cn(
                    'size-4 shrink-0',
                    isArtifactsActive ? 'text-emphasis' : 'text-muted-foreground',
                  )}
                  strokeWidth={1.75}
                />
                <span className="truncate">{t('sidebar.panel.artifacts')}</span>
              </span>
              <ArtifactsBadge />
            </button>

            <button
              type="button"
              data-slot="sidebar-automations-nav"
              aria-current={isAutomationsActive ? 'page' : undefined}
              onClick={handleOpenAutomations}
              onMouseEnter={(event) => navHoverPlate.moveTo(event.currentTarget)}
              onFocus={(event) => navHoverPlate.moveTo(event.currentTarget)}
              className={cn(
                'relative z-[1] flex h-8 w-full items-center justify-between overflow-hidden rounded-md pl-3 pr-2.5 text-[13px] tx-fast cursor-pointer',
                isAutomationsActive
                  ? 'bg-card font-medium text-foreground shadow-2xs'
                  : 'font-normal text-muted-foreground hover:text-foreground',
              )}
            >
              <StatusSpine
                tone={isAutomationsActive ? 'primary' : 'none'}
                className="top-1.5 bottom-1.5"
              />
              <span className="flex min-w-0 items-center gap-2">
                <CalendarClock
                  className={cn(
                    'size-4 shrink-0',
                    isAutomationsActive ? 'text-emphasis' : 'text-muted-foreground',
                  )}
                  strokeWidth={1.75}
                />
                <span className="truncate">{t('sidebar.panel.automations')}</span>
              </span>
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
                    isMarketActive ? 'text-emphasis' : 'text-muted-foreground',
                  )}
                  strokeWidth={1.75}
                />
                <span className="truncate">{t('sidebar.panel.market')}</span>
              </span>
              <MarketBadge />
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
                    isUsageActive ? 'text-emphasis' : 'text-muted-foreground',
                  )}
                  strokeWidth={1.75}
                />
                <span className="truncate">{t('sidebar.panel.usage')}</span>
              </span>
              <UsageBadge />
            </button>
          </div>
        )}
      </div>

      {/* 3. 中部唯一滚动区：归档列表或全部对话列表（隐藏滚动条） */}
      {viewingArchive ? <>
        {integrated && <ArchiveToggle integrated />}
        <ArchiveList integrated={integrated} onNavigateDone={onNavigateDone} />
      </> : (
        <ProjectTree
          onSelectSession={handleProjectSelectSession}
          onOverlayLockChange={setTreeOverlayLocked}
          deferSelectNotifyMs={isPeek ? 220 : 0}
          className={integrated ? 'pl-1 pr-2.5' : undefined}
        />
      )}
      {!integrated && <ArchiveToggle />}

      {/* 4. 固定底部收口区（strict shrink-0） */}
      <div
        data-slot="sidebar-footer"
        className={integrated ? 'shrink-0 pl-1 pr-2 pt-2.5 pb-3' : 'shrink-0 space-y-1.5 border-t border-sidebar-border p-2.5'}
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
              aria-label={t('sidebar.panel.toggleTheme')}
              title={
                resolvedTheme === 'dark'
                  ? t('sidebar.panel.switchToLightTheme')
                  : t('sidebar.panel.switchToDarkTheme')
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
              aria-label={t('sidebar.panel.preferencesAndSettings')}
              title={t('sidebar.panel.preferencesAndSettings')}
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
          aria-label={t('sidebar.panel.resizeSidebar')}
          title={t('sidebar.panel.resizeSidebar')}
          onMouseDown={handleStartResize}
          className={cn(
            'absolute right-0 bottom-3 z-[var(--z-local-float)] w-[6px] justify-end pr-[1px]',
            integrated ? 'top-[52px]' : 'top-3',
          )}
        />
      ) : null}
    </aside>
  );
});
SidebarPanel.displayName = 'SidebarPanel';

/**
 * `[Renderer]` 扩展与插件中心专属 240px 左侧导览栏组件（对应 `/nodes/$nodeId/market`）。
 *
 * @remarks
 * 与 {@link @/features/sidebar#SidebarPanel}、{@link @/features/projects#WorkspaceSidebarPanel}、
 * {@link @/features/automation/AutomationSidebarPanel#AutomationSidebarPanel} 及
 * {@link @/features/usage/UsageSidebarPanel#UsageSidebarPanel} 像素级对齐 `WorkbenchShell` 240px 左侧槽位：
 * - `integrated` 模式采用「顶部 52px 拖拽留白行（避让 macOS 红绿灯与固定折叠按钮）+ 下方 `Verdor` 字标操作行」，
 *   容器严格 `w-full` 贴合外层 `sidebarWidth`，彻底杜绝双重扣除 `ACTIVITY_BAR_WIDTH` 产生的 52px 空白死缝；
 * - 置顶「发现市场」「已安装总览」「市场源」一级导览，下方按「已启用插件」「未启用 / 待确认」「MCP 服务」「独立技能」分组，
 *   配合平滑 `useHoverPlate` 滑板（`transition` + 行 `z-[1]`）与底部 `NodeSwitcher` 收口（`integrated` 下隐藏与 `ActivityBar` 重复的主题/设置按钮）。
 */

import * as React from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import {
  AppWindow,
  BookOpen,
  Compass,
  Globe,
  Layers,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plug,
  Plus,
  Puzzle,
  Search,
  Settings,
  Sun,
  X,
} from 'lucide-react';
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
import { useMarketStore, type MarketSelection } from '@/stores/market.store';
import { usePluginStore } from '@/stores/plugin.store';
import {
  ACTIVITY_BAR_WIDTH,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  useUiStore,
} from '@/stores/ui.store';
import { isExternalNeedsApproval, isUntrustedPlugin } from './marketHelpers';

// ==============================
// 导出侧栏属性契约
// ==============================

/** `[Renderer]` {@link MarketSidebarPanel} 组件属性。 */
export interface MarketSidebarPanelProps {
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

function isSelectionEqual(a: MarketSelection | null, b: MarketSelection | null): boolean {
  if (!a || !b || a.kind !== b.kind) return false;
  switch (a.kind) {
    case 'plugin':
      return b.kind === 'plugin' && a.pluginId === b.pluginId;
    case 'mcp':
      return b.kind === 'mcp' && a.name === b.name;
    case 'skill':
      return b.kind === 'skill' && a.name === b.name && a.path === b.path;
    case 'sources':
      return b.kind === 'sources';
    case 'add':
      return b.kind === 'add';
    default:
      return false;
  }
}

// ==============================
// 导出市场与插件左侧 240px 导览栏组件
// ==============================

/**
 * `[Renderer]` `/nodes/$nodeId/market` 路由专属 240px 左侧扩展导览栏。
 */
export const MarketSidebarPanel: React.FC<MarketSidebarPanelProps> = ({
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

  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId);
  const viewScope = useConnectionStore((s) => s.viewScope);
  const devicesById = useConnectionStore((s) => s.devicesById);

  const targetNodeId = useMarketStore((s) => s.targetNodeId);
  const setTargetNodeId = useMarketStore((s) => s.setTargetNodeId);
  const activeSelection = useMarketStore((s) => s.activeSelection);
  const setActiveSelection = useMarketStore((s) => s.setActiveSelection);
  const sources = useMarketStore((s) => s.sources);
  const mcpServers = useMarketStore((s) => s.mcpServers);
  const skills = useMarketStore((s) => s.skills);

  const effectiveNodeId = targetNodeId || focusedNodeId || activeNodeId || null;

  const plugins = usePluginStore((s) =>
    effectiveNodeId && s.byNode[effectiveNodeId]
      ? s.byNode[effectiveNodeId].plugins
      : s.plugins,
  );
  const openPluginWindows = usePluginStore((s) => s.openPluginWindows);

  const [query, setQuery] = React.useState('');
  const [nodeSwitcherLocked, setNodeSwitcherLocked] = React.useState(false);
  const listHoverPlate = useHoverPlate();
  const bindRow = React.useMemo(
    () => ({
      onMouseEnter: (e: React.MouseEvent<HTMLElement>) => listHoverPlate.moveTo(e.currentTarget),
      onFocus: (e: React.FocusEvent<HTMLElement>) => listHoverPlate.moveTo(e.currentTarget),
    }),
    [listHoverPlate],
  );

  React.useEffect(() => {
    onOverlayLockChange?.(nodeSwitcherLocked);
  }, [nodeSwitcherLocked, onOverlayLockChange]);

  React.useEffect(() => {
    return () => {
      onOverlayLockChange?.(false);
    };
  }, [onOverlayLockChange]);

  // 底部 NodeSwitcher 切换至具体单台在线设备时，同步联动市场目标设备（防止左下角与右上角目标分裂）
  const prevViewScopeRef = React.useRef(viewScope);
  React.useEffect(() => {
    if (viewScope === prevViewScopeRef.current) return;
    prevViewScopeRef.current = viewScope;
    if (
      viewScope &&
      viewScope !== 'all' &&
      viewScope !== targetNodeId &&
      devicesById[viewScope]?.status === 'connected'
    ) {
      setActiveSelection(null);
      void setTargetNodeId(viewScope, { reload: false });
      void navigate({
        to: '/nodes/$nodeId/market' as never,
        params: { nodeId: viewScope } as never,
        replace: true,
      });
    }
  }, [devicesById, navigate, setActiveSelection, setTargetNodeId, targetNodeId, viewScope]);

  const resizeCleanupRef = React.useRef<(() => void) | null>(null);
  React.useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
      resizeCleanupRef.current = null;
    };
  }, []);

  const searchParams = (location.search ?? {}) as { view?: string };
  const routeView = searchParams.view || 'verdor';
  const normalizedQuery = query.trim().toLowerCase();

  // 未过滤独立技能总数（防止在搜索框输入时「已安装总览」角标失真）
  const standaloneSkillsTotal = React.useMemo(
    () =>
      skills.filter(
        (sk) => !sk.sourcePluginId && !sk.sourceMarketId && sk.scope !== 'plugin',
      ).length,
    [skills],
  );

  const { enabledPlugins, otherPlugins, filteredMcp, filteredSkills } = React.useMemo(() => {
    const matchText = (...parts: Array<string | undefined>) => {
      if (!normalizedQuery) return true;
      return parts.some((p) => (p ?? '').toLowerCase().includes(normalizedQuery));
    };

    const enabled: typeof plugins = [];
    const others: typeof plugins = [];
    for (const p of plugins) {
      if (!matchText(p.displayName, p.pluginId, p.description)) continue;
      const needsReview = p.readonlyExternal
        ? isExternalNeedsApproval(p.readonlyExternal, p.discoveryApprovalState)
        : isUntrustedPlugin(p) || p.requiresPermissionReview;
      if (p.enabled && p.trusted && !needsReview) {
        enabled.push(p);
      } else {
        others.push(p);
      }
    }

    const mcp = mcpServers.filter((srv) => matchText(srv.name, srv.transport));
    const standaloneSkills = skills.filter(
      (sk) =>
        !sk.sourcePluginId &&
        !sk.sourceMarketId &&
        sk.scope !== 'plugin' &&
        matchText(sk.name, sk.description),
    );
    return {
      enabledPlugins: enabled,
      otherPlugins: others,
      filteredMcp: mcp,
      filteredSkills: standaloneSkills,
    };
  }, [mcpServers, normalizedQuery, plugins, skills]);

  const openWindowCountByPlugin = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const win of openPluginWindows) {
      if (effectiveNodeId && win.nodeId && win.nodeId !== effectiveNodeId) continue;
      if (!win.pluginId) continue;
      counts.set(win.pluginId, (counts.get(win.pluginId) ?? 0) + 1);
    }
    return counts;
  }, [effectiveNodeId, openPluginWindows]);

  const navigateMarketRoot = React.useCallback(
    (view: 'verdor' | 'installed') => {
      setActiveSelection(null);
      const nodeParam = effectiveNodeId || activeNodeId || 'local';
      void navigate({
        to: '/nodes/$nodeId/market' as never,
        params: { nodeId: nodeParam } as never,
        search: { view } as never,
        replace: true,
      });
      onNavigateDone?.();
    },
    [activeNodeId, effectiveNodeId, navigate, onNavigateDone, setActiveSelection],
  );

  const selectCenterItem = React.useCallback(
    (next: MarketSelection) => {
      setActiveSelection(next);
      onNavigateDone?.();
    },
    [onNavigateDone, setActiveSelection],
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
      openSettingsModal('marketplace');
    } else {
      void navigate({ to: '/connect' });
    }
    onNavigateDone?.();
  }, [activeNodeId, navigate, onNavigateDone, openSettingsModal]);

  const capabilities = getPlatformCapabilities();
  const isElectron = capabilities.runtime === 'electron';
  const showTrafficLightSpacer =
    isElectron && isMacPlatform() && !isWindowFullscreen && !integrated;
  const enableHeaderDragRegion = isElectron && !inDrawer && !isPeek;
  const commandPaletteHint = React.useMemo(
    () => (isMacPlatform() ? '⌘K' : 'Ctrl+K'),
    [],
  );

  const isDiscoverActive = activeSelection === null && routeView !== 'installed';
  const isInstalledOverviewActive = activeSelection === null && routeView === 'installed';
  const isSourcesActive =
    activeSelection?.kind === 'sources' ||
    activeSelection?.kind === 'source' ||
    activeSelection?.kind === 'source_create';

  return (
    <aside
      data-slot="market-sidebar-panel"
      data-integrated={integrated ? 'true' : 'false'}
      data-in-drawer={inDrawer ? 'true' : 'false'}
      data-peek={isPeek ? 'true' : 'false'}
      aria-label={t('market.sidebar.title')}
      style={!inDrawer && !integrated && !isPeek ? { width: sidebarWidth } : undefined}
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
      {/* 顶栏安全拖拽留白（对齐 UsageSidebarPanel / WorkspaceSidebarPanel：彻底避让 macOS 红绿灯与固定折叠按钮） */}
      {integrated ? (
        <div
          aria-hidden="true"
          className={cn('verdor-drag-region shrink-0', isElectron ? 'h-[52px]' : 'h-12')}
        />
      ) : null}

      {/* 1. 品牌与快捷操作行 */}
      <div
        data-slot="market-sidebar-header"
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
            data-slot="market-sidebar-add-btn"
            aria-label={t('market.sidebar.addButtonTitle')}
            title={t('market.sidebar.addButtonTitle')}
            onClick={() => selectCenterItem({ kind: 'add' })}
            className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-sidebar-accent hover:text-foreground"
          >
            <Plus className="size-4" strokeWidth={1.85} />
          </button>
          {isPeek ? (
            <button
              type="button"
              onClick={() => onPinSidebar?.()}
              className="flex size-7 cursor-pointer items-center justify-center rounded-md text-emphasis tx-fast hover:bg-sidebar-accent"
              aria-label={t('market.sidebar.pinSidebar')}
              title={t('market.sidebar.pinSidebar')}
            >
              <PanelLeftOpen className="size-4" strokeWidth={1.75} />
            </button>
          ) : !integrated ? (
            <button
              type="button"
              onClick={onCollapse ?? toggleSidebar}
              className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-sidebar-accent hover:text-foreground"
              aria-label={t('market.sidebar.collapseSidebar')}
              title={t('market.sidebar.collapseSidebar')}
            >
              <PanelLeftClose className="size-4" strokeWidth={1.75} />
            </button>
          ) : null}
        </div>
      </div>

      {/* 2. 搜索筛选框 */}
      <div className={integrated ? 'shrink-0 px-2 pb-1.5' : 'shrink-0 px-2.5 pb-1.5'}>
        <div className="relative flex items-center">
          <Search
            className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query) {
                e.stopPropagation();
                setQuery('');
              }
            }}
            aria-label={t('market.sidebar.searchAria')}
            placeholder={t('market.sidebar.searchPlaceholder')}
            className={cn(
              'h-8 w-full select-text border border-sidebar-border pl-8 pr-12 text-[12.5px] text-foreground placeholder:text-muted-foreground tx-fast focus:border-primary focus-visible:outline-none',
              integrated ? 'rounded-lg bg-transparent' : 'rounded-md bg-background',
            )}
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label={t('market.sidebar.clearSearch')}
              className="absolute right-2 flex size-5 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
            >
              <X className="size-3" strokeWidth={1.85} />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              className="absolute right-2.5 cursor-pointer font-mono text-[10.5px] font-medium text-muted-foreground/80 tx-fast hover:text-foreground"
              title={t('usage.sidebar.commandPaletteTitle', { shortcut: commandPaletteHint })}
              aria-label={t('usage.sidebar.commandPaletteAria')}
            >
              {commandPaletteHint}
            </button>
          )}
        </div>
      </div>

      {/* 3. 中部唯一滚动区（平滑悬停滑板 + 无原生滚动条） */}
      <div className="min-h-0 flex-1 overflow-y-auto no-scrollbar px-2 py-0.5">
        <div
          ref={listHoverPlate.containerRef}
          onMouseLeave={() => listHoverPlate.hide()}
          className="relative pb-2"
        >
          <div
            ref={listHoverPlate.plateRef}
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 rounded-lg bg-sidebar-accent/70 opacity-0 transition-[transform,height,width,opacity] duration-150 ease-out"
          />

          {/* 固定一级导航：发现市场 / 已安装总览 / 市场源 */}
          <div className="space-y-0.5 pb-1.5">
            <button
              type="button"
              data-slot="market-sidebar-nav-discover"
              aria-current={isDiscoverActive ? 'page' : undefined}
              onClick={() => navigateMarketRoot('verdor')}
              {...bindRow}
              className={cn(
                'relative z-[1] flex h-[34px] w-full cursor-pointer items-center gap-2 rounded-lg pr-2.5 pl-3 text-left text-[12.5px] font-medium tx-fast',
                isDiscoverActive
                  ? 'bg-sidebar-accent text-foreground'
                  : 'text-sidebar-foreground hover:text-foreground',
              )}
            >
              <StatusSpine tone={isDiscoverActive ? 'primary' : 'none'} className="top-2 bottom-2" />
              <Compass className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.8} />
              <span className="truncate">{t('market.sidebar.discover')}</span>
            </button>

            <button
              type="button"
              data-slot="market-sidebar-nav-installed"
              aria-current={isInstalledOverviewActive ? 'page' : undefined}
              onClick={() => navigateMarketRoot('installed')}
              {...bindRow}
              className={cn(
                'relative z-[1] flex h-[34px] w-full cursor-pointer items-center justify-between gap-2 rounded-lg pr-2.5 pl-3 text-left text-[12.5px] font-medium tx-fast',
                isInstalledOverviewActive
                  ? 'bg-sidebar-accent text-foreground'
                  : 'text-sidebar-foreground hover:text-foreground',
              )}
            >
              <StatusSpine
                tone={isInstalledOverviewActive ? 'primary' : 'none'}
                className="top-2 bottom-2"
              />
              <span className="flex min-w-0 items-center gap-2">
                <Layers className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.8} />
                <span className="truncate">{t('market.sidebar.installedOverview')}</span>
              </span>
              <span className="tabular shrink-0 rounded-full bg-background px-1.5 py-0.5 font-mono text-[10.5px] leading-none text-muted-foreground">
                {plugins.length + mcpServers.length + standaloneSkillsTotal}
              </span>
            </button>

            <button
              type="button"
              data-slot="market-sidebar-nav-sources"
              aria-current={isSourcesActive ? 'page' : undefined}
              onClick={() => selectCenterItem({ kind: 'sources' })}
              {...bindRow}
              className={cn(
                'relative z-[1] flex h-[34px] w-full cursor-pointer items-center justify-between gap-2 rounded-lg pr-2.5 pl-3 text-left text-[12.5px] font-medium tx-fast',
                isSourcesActive
                  ? 'bg-sidebar-accent text-foreground'
                  : 'text-sidebar-foreground hover:text-foreground',
              )}
            >
              <StatusSpine tone={isSourcesActive ? 'primary' : 'none'} className="top-2 bottom-2" />
              <span className="flex min-w-0 items-center gap-2">
                <Globe className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.8} />
                <span className="truncate">{t('market.sidebar.sources')}</span>
              </span>
              <span className="tabular font-mono text-[10.5px] text-muted-foreground">
                {sources.length}
              </span>
            </button>
          </div>

          <div className="mx-1.5 my-1.5 h-px bg-sidebar-border" role="separator" />

          {/* 分组 1：已启用插件 */}
          {enabledPlugins.length > 0 ? (
            <div className="space-y-0.5 pt-0.5 pb-1.5">
              <div className="flex items-center justify-between px-2 pt-1 pb-1 text-[11px] font-medium text-muted-foreground">
                <span>{t('market.sidebar.sectionEnabledPlugins')}</span>
                <span className="font-mono text-[10.5px] opacity-80">{enabledPlugins.length}</span>
              </div>
              {enabledPlugins.map((plugin) => {
                const targetSel: MarketSelection = { kind: 'plugin', pluginId: plugin.pluginId };
                const active = isSelectionEqual(activeSelection, targetSel);
                const openCount = openWindowCountByPlugin.get(plugin.pluginId) ?? 0;
                const hasWindowAbility = (plugin.windows?.length ?? 0) > 0;
                return (
                  <button
                    key={plugin.pluginId}
                    type="button"
                    data-slot="market-sidebar-plugin-row"
                    data-plugin-id={plugin.pluginId}
                    data-enabled="true"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => selectCenterItem(targetSel)}
                    {...bindRow}
                    className={cn(
                      'relative z-[1] flex min-h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-lg py-1.5 pr-2 pl-3 text-left tx-fast',
                      active
                        ? 'bg-sidebar-accent text-foreground'
                        : 'text-sidebar-foreground hover:text-foreground',
                    )}
                  >
                    <StatusSpine tone={active ? 'primary' : 'none'} className="top-2 bottom-2" />
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      {hasWindowAbility ? (
                        <AppWindow className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.8} />
                      ) : (
                        <Puzzle className="size-3.5 shrink-0 text-emphasis" strokeWidth={1.8} />
                      )}
                      <span className="truncate text-[12.5px] font-medium">
                        {plugin.displayName || plugin.pluginId}
                      </span>
                    </div>
                    {openCount > 0 ? (
                      <span className="shrink-0 rounded-sm bg-emphasis/12 px-1.5 py-0.5 font-mono text-[10px] font-medium text-emphasis">
                        {t('market.sidebar.windowsActiveCount', { count: openCount })}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : null}

          {/* 分组 2：未启用 / 待确认插件 */}
          {otherPlugins.length > 0 ? (
            <div className="space-y-0.5 pt-0.5 pb-1.5">
              <div className="flex items-center justify-between px-2 pt-1 pb-1 text-[11px] font-medium text-muted-foreground">
                <span>{t('market.sidebar.sectionOtherPlugins')}</span>
                <span className="font-mono text-[10.5px] opacity-80">{otherPlugins.length}</span>
              </div>
              {otherPlugins.map((plugin) => {
                const targetSel: MarketSelection = { kind: 'plugin', pluginId: plugin.pluginId };
                const active = isSelectionEqual(activeSelection, targetSel);
                const needsApproval = plugin.readonlyExternal
                  ? isExternalNeedsApproval(plugin.readonlyExternal, plugin.discoveryApprovalState)
                  : isUntrustedPlugin(plugin) || plugin.requiresPermissionReview;
                const spineTone: StatusSpineTone = active
                  ? 'primary'
                  : needsApproval
                    ? 'amber'
                    : 'none';
                return (
                  <button
                    key={plugin.pluginId}
                    type="button"
                    data-slot="market-sidebar-plugin-row"
                    data-plugin-id={plugin.pluginId}
                    data-enabled="false"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => selectCenterItem(targetSel)}
                    {...bindRow}
                    className={cn(
                      'relative z-[1] flex min-h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-lg py-1.5 pr-2 pl-3 text-left tx-fast',
                      active
                        ? 'bg-sidebar-accent text-foreground'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <StatusSpine tone={spineTone} className="top-2 bottom-2" />
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <Puzzle className="size-3.5 shrink-0 opacity-75" strokeWidth={1.75} />
                      <span className="truncate text-[12.5px]">
                        {plugin.displayName || plugin.pluginId}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : null}

          {/* 分组 3：MCP 服务 */}
          {filteredMcp.length > 0 ? (
            <div className="space-y-0.5 pt-0.5 pb-1.5">
              <div className="flex items-center justify-between px-2 pt-1 pb-1 text-[11px] font-medium text-muted-foreground">
                <span>{t('market.sidebar.sectionMcp')}</span>
                <span className="font-mono text-[10.5px] opacity-80">{filteredMcp.length}</span>
              </div>
              {filteredMcp.map((srv) => {
                const targetSel: MarketSelection = { kind: 'mcp', name: srv.name };
                const active = isSelectionEqual(activeSelection, targetSel);
                const spineTone: StatusSpineTone = active
                  ? 'primary'
                  : srv.status === 'error'
                    ? 'amber'
                    : 'none';
                return (
                  <button
                    key={srv.name}
                    type="button"
                    data-slot="market-sidebar-mcp-row"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => selectCenterItem(targetSel)}
                    {...bindRow}
                    className={cn(
                      'relative z-[1] flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-lg py-1 pr-2 pl-3 text-left text-[12px] tx-fast',
                      active
                        ? 'bg-sidebar-accent text-foreground'
                        : 'text-sidebar-foreground hover:text-foreground',
                    )}
                  >
                    <StatusSpine tone={spineTone} className="top-2 bottom-2" />
                    <Plug className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                    <span className="truncate">{srv.name}</span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {/* 分组 4：独立技能 */}
          {filteredSkills.length > 0 ? (
            <div className="space-y-0.5 pt-0.5 pb-1.5">
              <div className="flex items-center justify-between px-2 pt-1 pb-1 text-[11px] font-medium text-muted-foreground">
                <span>{t('market.sidebar.sectionSkills')}</span>
                <span className="font-mono text-[10.5px] opacity-80">{filteredSkills.length}</span>
              </div>
              {filteredSkills.map((sk) => {
                const targetSel: MarketSelection = {
                  kind: 'skill',
                  name: sk.name,
                  scope: sk.scope || 'user',
                  path: sk.path || '',
                };
                const active = isSelectionEqual(activeSelection, targetSel);
                return (
                  <button
                    key={`${sk.scope}:${sk.name}:${sk.path}`}
                    type="button"
                    data-slot="market-sidebar-skill-row"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => selectCenterItem(targetSel)}
                    {...bindRow}
                    className={cn(
                      'relative z-[1] flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-lg py-1 pr-2 pl-3 text-left text-[12px] tx-fast',
                      active
                        ? 'bg-sidebar-accent text-foreground'
                        : 'text-sidebar-foreground hover:text-foreground',
                    )}
                  >
                    <StatusSpine tone={active ? 'primary' : 'none'} className="top-2 bottom-2" />
                    <BookOpen className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                    <span className="truncate">{sk.name}</span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {enabledPlugins.length === 0 &&
          otherPlugins.length === 0 &&
          filteredMcp.length === 0 &&
          filteredSkills.length === 0 ? (
            <div className="px-3 py-6 text-center text-[12px] text-muted-foreground">
              {normalizedQuery
                ? t('market.sidebar.emptyMatches')
                : t('market.sidebar.emptyPlugins')}
            </div>
          ) : null}
        </div>
      </div>

      {/* 4. 固定底部收口区：设备节点切换（桌面 integrated 态不再重复渲染 ActivityBar 已有之主题与设置按钮） */}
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
                aria-label={t('market.sidebar.switchTheme')}
                title={t('market.sidebar.switchTheme')}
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
                aria-label={t('market.sidebar.openSettings')}
                title={t('market.sidebar.openSettings')}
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
          aria-label={t('market.canvas.resizeDetailAria')}
          title={t('market.canvas.resizeDetailAria')}
          onMouseDown={handleStartResize}
          className="absolute top-[52px] right-0 bottom-3 z-[var(--z-local-float)] w-[6px] justify-end pr-[1px]"
        />
      ) : null}
    </aside>
  );
};
MarketSidebarPanel.displayName = 'MarketSidebarPanel';

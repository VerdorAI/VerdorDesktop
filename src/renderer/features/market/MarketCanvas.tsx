/**
 * `[Renderer]` 幽篁「市场」（Market）独立工作台画布（`Market LSide + Market RSide`，对应 `design/0037` v2）。
 *
 * @remarks
 * - 顶栏收敛为左 `发现 / 已安装` 双核导航 + 右侧固定 {@link ContextualDeviceScopePill}、`市场源 (N)` 次级按钮
 *   与唯一主按钮 `+ 添加 / 导入`，彻底消除按钮随 Tab 跳变；
 * - 向后兼容旧深链 `?view=sources`：自动停留在「发现」主画布并展开右侧「市场源订阅」抽屉；
 * - 统一收口外部插件导入、MCP 配置接入与技能导入至 `Market RSide` 宽抽屉（默认宽抽屉态 `504px`），
 *   不再在市场画布叠加独立模态导入弹窗；
 * - 拖拽调节 `Market RSide` 宽度时严格遵守 `minWidth: 360px` 且左侧列表保底 `>= 420px`。
 */

import * as React from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { AnimatePresence, m, type Transition } from 'motion/react';
import { Globe, PanelLeftOpen, Plus } from 'lucide-react';
import { ContextualDeviceScopePill } from '@/components/common/ContextualDeviceScopePill';
import { Button } from '@/components/ui/button';
import { floatingShellVariants } from '@/components/ui/floating-panel';
import { cn } from '@/lib/utils';
import { getPlatformCapabilities } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import {
  useMarketStore,
  type MarketAddTrack,
  type MarketInstalledTab,
  type MarketPrimaryView,
  type MarketSelection,
} from '@/stores/market.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useSessionStore } from '@/stores/session.store';
import {
  MARKET_DETAIL_WIDTH_MAX,
  MARKET_DETAIL_WIDTH_MIN,
  MOBILE_BREAKPOINT_PX,
  RIGHT_BASE_CHAT_MIN_RESERVE,
  useUiStore,
} from '@/stores/ui.store';
import { MarketDiscoverView } from './MarketDiscoverView';
import { MarketInstalledView } from './MarketInstalledView';
import { MarketRSide } from './MarketRSide';
import { isUntrustedPlugin } from './marketHelpers';

// ==============================
// 私有动画与断点常量
// ==============================

const SPRING_DETAIL_ENTER: Transition = { type: 'spring', stiffness: 380, damping: 32, mass: 0.9 };
const SPRING_DETAIL_EXIT: Transition = { type: 'spring', stiffness: 460, damping: 38, mass: 0.85 };
const REDUCED_TRANSITION: Transition = { duration: 0.12, ease: 'easeOut' };
const INSTANT_TRANSITION: Transition = { duration: 0 };
const NARROW_SIDEBAR_BREAKPOINT = 1024;
const DETAIL_MARGIN_GAP = 10;
const WIDE_DRAWER_DEFAULT_PX = 504;

export interface OpenAddWizardOptions {
  readonly track?: MarketAddTrack;
  readonly agentSubTab?: 'mcp' | 'skill';
  readonly pluginSubTab?: 'scan' | 'git' | 'local';
}

// ==============================
// 导出独立市场画布组件
// ==============================

/**
 * `[Renderer]` `/nodes/$nodeId/market` 路由挂载的「市场」独立画布组件。
 */
export const MarketCanvas: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();

  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const activeWorkspaceRoot = useSessionStore(
    (s) => s.view.session?.workspaceRoot || s.draftWorkspaceRoot || '',
  );

  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const marketDetailWidthPx = useUiStore((s) => s.marketDetailWidthPx);
  const setMarketDetailWidthPx = useUiStore((s) => s.setMarketDetailWidthPx);

  const plugins = usePluginStore((s) => s.plugins);
  const refreshPlugins = usePluginStore((s) => s.refreshPlugins);

  const sources = useMarketStore((s) => s.sources);
  const mcpServers = useMarketStore((s) => s.mcpServers);
  const skills = useMarketStore((s) => s.skills);
  const loadSources = useMarketStore((s) => s.loadSources);
  const searchCatalog = useMarketStore((s) => s.searchCatalog);
  const checkUpdates = useMarketStore((s) => s.checkUpdates);
  const loadMcpServers = useMarketStore((s) => s.loadMcpServers);
  const loadSkills = useMarketStore((s) => s.loadSkills);
  const updates = useMarketStore((s) => s.updates);
  const setEcosystem = useMarketStore((s) => s.setEcosystem);

  const search = (location.search ?? {}) as {
    view?: string;
    tab?: string;
    section?: string;
    item?: string;
  };

  // 旧版 `?view=sources` 深链向后兼容：主视图保持 discover，自动展开右侧市场源抽屉
  const primaryView: Exclude<MarketPrimaryView, 'sources'> =
    search.view === 'installed' ? 'installed' : 'discover';
  const installedTab: MarketInstalledTab =
    search.tab === 'plugins' || search.tab === 'mcp' || search.tab === 'skills'
      ? search.tab
      : 'all';

  const [selection, setSelection] = React.useState<MarketSelection | null>(() => {
    if (typeof search.item === 'string' && search.item.includes('/')) {
      const idx = search.item.indexOf('/');
      return {
        kind: 'catalog',
        sourceId: search.item.slice(0, idx),
        listingId: search.item.slice(idx + 1),
      };
    }
    if (search.view === 'sources') {
      return { kind: 'sources' };
    }
    return null;
  });
  const [wideRead, setWideRead] = React.useState(false);
  const [draggingDetail, setDraggingDetail] = React.useState(false);
  const [draftDetailWidth, setDraftDetailWidth] = React.useState<number | null>(null);
  const [viewportWidth, setViewportWidth] = React.useState<number>(() =>
    typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1440,
  );
  const canvasRef = React.useRef<HTMLDivElement | null>(null);
  const resizeCleanupRef = React.useRef<(() => void) | null>(null);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setViewportWidth(window.innerWidth || 1440);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      resizeCleanupRef.current?.();
    };
  }, []);

  // 同步外部深链 `?section=`、`?item=` 与旧版 `?view=sources`
  React.useEffect(() => {
    if (search.section === 'plugins') {
      setEcosystem('verdor_plugin');
    } else if (search.section === 'mcp_skills') {
      setEcosystem('agent_capability');
    }
  }, [search.section, setEcosystem]);

  React.useEffect(() => {
    if (typeof search.item === 'string' && search.item.includes('/')) {
      const idx = search.item.indexOf('/');
      const sourceId = search.item.slice(0, idx);
      const listingId = search.item.slice(idx + 1);
      setSelection((prev) =>
        prev?.kind === 'catalog' && prev.sourceId === sourceId && prev.listingId === listingId
          ? prev
          : { kind: 'catalog', sourceId, listingId },
      );
      return;
    }
    if (search.view === 'sources') {
      setSelection((prev) =>
        prev?.kind === 'sources' || prev?.kind === 'source' || prev?.kind === 'source_create'
          ? prev
          : { kind: 'sources' },
      );
    }
  }, [search.item, search.view]);

  // 节点切换时并行刷新市场全量数据（各自内部带单调代次守卫）
  const nodeKey = activeNodeId || endpointAddress || 'default';
  React.useEffect(() => {
    void loadSources(false);
    void searchCatalog();
    void refreshPlugins(activeWorkspaceRoot);
    void loadMcpServers();
    void loadSkills(activeWorkspaceRoot);
    void checkUpdates();
  }, [
    nodeKey,
    activeWorkspaceRoot,
    loadSources,
    searchCatalog,
    refreshPlugins,
    loadMcpServers,
    loadSkills,
    checkUpdates,
  ]);

  // 单层 Escape 退栈：宽屏阅读 → 关闭右侧详情（高优先级模态窗打开时不拦截）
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
      if (wideRead) {
        event.preventDefault();
        event.stopPropagation();
        setWideRead(false);
        return;
      }
      if (selection) {
        event.preventDefault();
        event.stopPropagation();
        setSelection(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selection, wideRead]);

  const updateRouteSearch = React.useCallback(
    (patch: Partial<{ view: Exclude<MarketPrimaryView, 'sources'>; tab: MarketInstalledTab; item?: string }>) => {
      if (!activeNodeId) return;
      const nextView = patch.view ?? primaryView;
      const nextSearch: Record<string, string | undefined> = {
        view: nextView,
        ...(nextView === 'installed' ? { tab: patch.tab ?? installedTab } : {}),
        ...(patch.item ? { item: patch.item } : {}),
      };
      void navigate({
        to: '/nodes/$nodeId/market' as never,
        params: { nodeId: activeNodeId } as never,
        search: nextSearch as never,
        replace: true,
      });
    },
    [activeNodeId, installedTab, navigate, primaryView],
  );

  const handleSelectPrimaryView = React.useCallback(
    (nextView: Exclude<MarketPrimaryView, 'sources'>) => {
      setWideRead(false);
      updateRouteSearch({ view: nextView });
    },
    [updateRouteSearch],
  );

  const handleSelectInstalledTab = React.useCallback(
    (nextTab: MarketInstalledTab) => {
      setWideRead(false);
      updateRouteSearch({ view: 'installed', tab: nextTab });
    },
    [updateRouteSearch],
  );

  const handleOpenAddWizard = React.useCallback((opts?: OpenAddWizardOptions) => {
    setWideRead(false);
    setSelection({
      kind: 'add',
      track: opts?.track,
      agentSubTab: opts?.agentSubTab,
      pluginSubTab: opts?.pluginSubTab,
    });
  }, []);

  const handleOpenSourcesDrawer = React.useCallback(() => {
    setWideRead(false);
    setSelection({ kind: 'sources' });
  }, []);

  const handleCloseDetail = React.useCallback(() => {
    setWideRead(false);
    setSelection(null);
  }, []);

  // 动态拖拽调宽 Market RSide（严格保证 minWidth=360 且左侧 Market LSide >= 420px）
  const handleStartResizeDetail = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (wideRead) return;
      event.preventDefault();
      event.stopPropagation();
      const canvasRect = canvasRef.current?.getBoundingClientRect();
      if (!canvasRect) return;

      document.body.classList.add('resizing-col');
      setDraggingDetail(true);

      const maxAllowed = Math.min(
        MARKET_DETAIL_WIDTH_MAX,
        Math.max(
          MARKET_DETAIL_WIDTH_MIN,
          Math.floor(canvasRect.width - RIGHT_BASE_CHAT_MIN_RESERVE - DETAIL_MARGIN_GAP * 3),
        ),
      );
      let latestWidth = marketDetailWidthPx;

      const onMove = (moveEvent: MouseEvent) => {
        const raw = Math.round(canvasRect.right - moveEvent.clientX - DETAIL_MARGIN_GAP);
        latestWidth = Math.max(MARKET_DETAIL_WIDTH_MIN, Math.min(maxAllowed, raw));
        setDraftDetailWidth(latestWidth);
      };

      const cleanup = () => {
        document.body.classList.remove('resizing-col');
        setDraggingDetail(false);
        setDraftDetailWidth(null);
        setMarketDetailWidthPx(latestWidth);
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
    [marketDetailWidthPx, setMarketDetailWidthPx, wideRead],
  );

  const capabilities = getPlatformCapabilities();
  const isElectron = capabilities.runtime === 'electron';
  const isNarrowViewport = viewportWidth < NARROW_SIDEBAR_BREAKPOINT;
  const isMobileViewport = viewportWidth < MOBILE_BREAKPOINT_PX;
  const showExpandSidebarBtn = isNarrowViewport || !sidebarOpen;
  const needsTrafficLightOffset = isElectron && showExpandSidebarBtn;

  const hasUntrustedPlugins = React.useMemo(
    () => plugins.some((p) => isUntrustedPlugin(p)),
    [plugins],
  );
  const hasUpdates = React.useMemo(
    () => updates.some((u) => u.updateAvailable || u.yanked),
    [updates],
  );
  const installedTotalCount = plugins.length + mcpServers.length + skills.length;

  const isWideDrawerSelection =
    selection?.kind === 'add' ||
    selection?.kind === 'sources' ||
    selection?.kind === 'source' ||
    selection?.kind === 'source_create';
  const isSourcesDrawerActive =
    selection?.kind === 'sources' ||
    selection?.kind === 'source' ||
    selection?.kind === 'source_create';

  // 计算生效中的右侧详情宽（桌面端限幅保底左侧 >= 420px；向导与市场源抽屉默认至少 504px）
  const canvasAvailWidth = canvasRef.current?.clientWidth || viewportWidth;
  const dynamicMaxDetailWidth = Math.min(
    MARKET_DETAIL_WIDTH_MAX,
    Math.max(
      MARKET_DETAIL_WIDTH_MIN,
      Math.floor(canvasAvailWidth - RIGHT_BASE_CHAT_MIN_RESERVE - DETAIL_MARGIN_GAP * 3),
    ),
  );
  const preferredWidth =
    draftDetailWidth ??
    (isWideDrawerSelection
      ? Math.max(marketDetailWidthPx, WIDE_DRAWER_DEFAULT_PX)
      : marketDetailWidthPx);
  const effectiveDetailWidth = Math.max(
    MARKET_DETAIL_WIDTH_MIN,
    Math.min(dynamicMaxDetailWidth, preferredWidth),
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

  const primaryTabs: ReadonlyArray<{
    readonly id: Exclude<MarketPrimaryView, 'sources'>;
    readonly label: string;
    readonly badge?: number;
    readonly dot?: 'amber' | 'primary';
  }> = [
    { id: 'discover', label: '发现' },
    {
      id: 'installed',
      label: '已安装',
      badge: installedTotalCount > 0 ? installedTotalCount : undefined,
      dot: hasUntrustedPlugins ? 'amber' : hasUpdates ? 'primary' : undefined,
    },
  ];

  return (
    <div
      ref={canvasRef}
      data-slot="market-canvas"
      className="relative flex h-full min-h-0 w-full overflow-hidden select-none"
    >
      {/* Market LSide：底层无边框主列表画布 */}
      <div
        data-slot="market-lside"
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      >
        {/* 统一 48px 顶部上下文栏（双核导航 + 固定右侧操作带） */}
        <header
          data-slot="market-topbar"
          style={
            isElectron
              ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties)
              : undefined
          }
          className={cn(
            'flex shrink-0 items-center justify-between gap-3 border-b border-border/70 px-5',
            isElectron ? 'h-[52px] pt-2.5' : 'h-12',
            needsTrafficLightOffset && 'pl-[92px]',
          )}
        >
          <div
            className="flex min-w-0 items-center gap-2.5"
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

            <div
              role="tablist"
              aria-label="市场主视图"
              data-slot="market-primary-tabs"
              className="inline-flex h-8 items-center gap-0.5 rounded-lg border border-border/80 bg-muted/60 p-0.5"
            >
              {primaryTabs.map((tab) => {
                const active = primaryView === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-slot={`market-primary-tab-${tab.id}`}
                    onClick={() => handleSelectPrimaryView(tab.id)}
                    className={cn(
                      'inline-flex h-6.5 items-center gap-1.5 rounded-md px-3 text-[12.5px] tx-fast cursor-pointer whitespace-nowrap',
                      active
                        ? 'bg-card font-medium text-foreground shadow-2xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <span>{tab.label}</span>
                    {tab.badge !== undefined ? (
                      <span className="tabular rounded-full bg-secondary px-1.5 py-0.5 font-mono text-[10px] leading-none text-muted-foreground">
                        {tab.badge}
                      </span>
                    ) : null}
                    {tab.dot ? (
                      <span
                        aria-hidden="true"
                        className={cn(
                          'size-[6px] rounded-full',
                          tab.dot === 'amber' ? 'bg-[var(--verdor-amber)]' : 'bg-primary',
                        )}
                      />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 固定右侧动作带：设备切换 + 市场源抽屉 + 唯一主按钮「添加 / 导入」 */}
          <div
            className="flex shrink-0 items-center gap-2"
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          >
            <ContextualDeviceScopePill
              compact={isMobileViewport}
              popoverTitle="当前安装与管理的设备"
              switchToastPrefix="已切换市场目标设备至"
            />
            {!isMobileViewport ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-slot="market-topbar-action-sources"
                aria-pressed={isSourcesDrawerActive}
                onClick={handleOpenSourcesDrawer}
                className={cn(
                  isSourcesDrawerActive && 'border-primary/50 bg-primary/8 text-primary',
                )}
              >
                <Globe className="size-3.5" strokeWidth={1.75} />
                <span>市场源 ({sources.length})</span>
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              data-slot="market-topbar-action-add"
              onClick={() => handleOpenAddWizard()}
            >
              <Plus className="size-3.5" strokeWidth={1.75} />
              <span>{isMobileViewport ? '添加' : '添加 / 导入'}</span>
            </Button>
          </div>
        </header>

        {/* Market LSide 唯一主滚动容器 */}
        <div className="contain-panel min-h-0 flex-1 overflow-y-auto px-5 py-5">
          <div className="mx-auto w-full max-w-[1120px]">
            {primaryView === 'discover' ? (
              <MarketDiscoverView
                selection={selection}
                workspaceRoot={activeWorkspaceRoot}
                onSelectListing={(item) => {
                  setSelection({
                    kind: 'catalog',
                    sourceId: item.sourceId,
                    listingId: item.listingId,
                  });
                }}
                onGoInstalled={() => handleSelectPrimaryView('installed')}
                onOpenAddWizard={handleOpenAddWizard}
                onOpenSources={handleOpenSourcesDrawer}
              />
            ) : (
              <MarketInstalledView
                activeTab={installedTab}
                onChangeTab={handleSelectInstalledTab}
                selection={selection}
                onSelect={(next) => setSelection(next)}
                onOpenAddWizard={handleOpenAddWizard}
                workspaceRoot={activeWorkspaceRoot}
              />
            )}
          </div>
        </div>
      </div>

      {/* 宽屏阅读模式 Z-25 遮罩层 */}
      <AnimatePresence>
        {selection && wideRead && !isMobileViewport ? (
          <m.div
            key="market-wide-backdrop"
            data-slot="market-rside-wide-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={REDUCED_TRANSITION}
            onClick={() => setWideRead(false)}
            className="fixed inset-0 z-[calc(var(--z-sheet)-1)] bg-black/20 dark:bg-black/40"
          />
        ) : null}
      </AnimatePresence>

      {/* Market RSide：圆角 12px 全高悬浮详情/向导抽屉（桌面并排 / Z-25 宽屏覆盖 / 移动端全屏推入） */}
      <AnimatePresence initial={false}>
        {selection ? (
          isMobileViewport ? (
            <m.aside
              key="market-rside-mobile"
              initial={resolvedMotionMode === 'off' ? false : { x: '100%' }}
              animate={{ x: 0, transition: detailEnterTransition }}
              exit={{ x: '100%', transition: detailExitTransition }}
              className="fixed inset-0 z-[var(--z-sheet)] flex flex-col bg-card"
            >
              <MarketRSide
                selection={selection}
                workspaceRoot={activeWorkspaceRoot}
                wideRead={false}
                isMobile
                onToggleWideRead={() => {}}
                onClose={handleCloseDetail}
                onSelect={(next) => setSelection(next)}
              />
            </m.aside>
          ) : wideRead ? (
            <m.aside
              key="market-rside-wide"
              initial={resolvedMotionMode === 'off' ? false : { opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0, transition: detailEnterTransition }}
              exit={{ opacity: 0, x: 24, transition: detailExitTransition }}
              style={{ width: 'min(900px, calc(100% - 48px))' }}
              className={cn(
                floatingShellVariants({ surface: 'card' }),
                'fixed top-2.5 right-2.5 bottom-2.5 z-[var(--z-sheet)] overflow-hidden rounded-xl border border-border bg-card',
              )}
            >
              <MarketRSide
                selection={selection}
                workspaceRoot={activeWorkspaceRoot}
                wideRead
                isMobile={false}
                onToggleWideRead={() => setWideRead(false)}
                onClose={handleCloseDetail}
                onSelect={(next) => setSelection(next)}
              />
            </m.aside>
          ) : (
            <m.aside
              key="market-rside-docked"
              initial={
                resolvedMotionMode === 'full'
                  ? { opacity: 0.01, x: 24 }
                  : { opacity: 0 }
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
                aria-label="拖拽调整市场详情面板宽度"
                data-slot="market-rside-resize-handle"
                onMouseDown={handleStartResizeDetail}
                className="absolute top-3 bottom-3 -left-1.5 z-10 w-2 cursor-col-resize rounded-full tx-fast hover:bg-primary/25"
              />

              <div
                className={cn(
                  floatingShellVariants({ surface: 'card' }),
                  'h-full w-full overflow-hidden rounded-xl border border-border bg-card',
                )}
              >
                <MarketRSide
                  selection={selection}
                  workspaceRoot={activeWorkspaceRoot}
                  wideRead={false}
                  isMobile={false}
                  onToggleWideRead={() => setWideRead(true)}
                  onClose={handleCloseDetail}
                  onSelect={(next) => setSelection(next)}
                />
              </div>
            </m.aside>
          )
        ) : null}
      </AnimatePresence>
    </div>
  );
};
MarketCanvas.displayName = 'MarketCanvas';

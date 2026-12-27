/**
 * `[Renderer]` 幽篁「市场」（Market）独立工作台画布（`Market LSide + Market RSide`，双市场 × Codex 清爽样式）。
 *
 * @remarks
 * - 顶栏收敛为平级 3 段导航：**`Verdor 插件`**（Verdor 插件市场）、**`Claude / Codex`**（Agent 插件市场）
 *   与 **`已安装`**，彻底取消主画布内冗余的多层体系分流卡片；
 * - 向后兼容历史深链 `?view=discover`（按 `section` 自动分流至对应市场）与 `?view=sources`（自动展开右侧市场源抽屉）；
 * - 保留幽篁原生 `Market RSide` 全高悬浮详情卡与 `ResizeHandle` 拖拽调宽（`minWidth: 360px` 且左侧保底 `>= 420px`）。
 */

import * as React from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { AnimatePresence, m, type Transition } from 'motion/react';
import { Globe, PanelLeftOpen, Plus, Settings } from 'lucide-react';
import { ContextualDeviceScopePill } from '@/components/common/ContextualDeviceScopePill';
import { WindowControls } from '@/components/layout/WindowControls';
import { Button } from '@/components/ui/button';
import { resolveDeviceColorTone } from '@/components/ui/device-color-registry';
import { useSettingsTargetNodeStore } from '@/features/settings/settingsTargetNode';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { floatingShellVariants } from '@/components/ui/floating-panel';
import { ResizeHandle } from '@/components/ui/resize-handle';
import { SegmentedControl } from '@/components/ui/segmented-control';
import {
  SPRING_VELVET_DISMISS,
  SPRING_VELVET_PANEL,
  TRANSITION_REDUCED_FADE,
  resolveVelvetTransition,
} from '@/lib/motion';
import { cn } from '@/lib/utils';
import { isMacPlatform } from '@/lib/keybindings';
import { getPlatformCapabilities } from '@/platform/runtime';
import {
  resolvePreferredTargetNodeId,
  useConnectionStore,
} from '@/stores/connection.store';
import {
  useMarketStore,
  type MarketAddTrack,
  type MarketInstalledTab,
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
import { isExternalNeedsApproval, isUntrustedPlugin } from './marketHelpers';

// ==============================
// 私有动画与断点常量
// ==============================

const NARROW_SIDEBAR_BREAKPOINT = 1024;
const DETAIL_MARGIN_GAP = 10;
const WIDE_DRAWER_DEFAULT_PX = 504;

export type ActiveMarketTab = 'verdor' | 'agent' | 'installed';

export interface OpenAddWizardOptions {
  readonly track?: MarketAddTrack;
  readonly agentSubTab?: 'mcp' | 'skill';
  readonly pluginSubTab?: 'scan' | 'git' | 'local';
}

function resolveActiveMarketTab(view?: string, section?: string): ActiveMarketTab {
  if (view === 'installed') return 'installed';
  if (view === 'agent') return 'agent';
  if (view === 'verdor') return 'verdor';
  if (section === 'agent_plugins') return 'agent';
  return 'verdor';
}

function resolveInstalledSubTab(raw?: string): MarketInstalledTab {
  if (
    raw === 'plugins' ||
    raw === 'agent_plugins' ||
    raw === 'mcp' ||
    raw === 'skills'
  ) {
    return raw;
  }
  return 'all';
}

// ==============================
// 导出独立市场画布组件
// ==============================

/**
 * `[Renderer]` `/nodes/$nodeId/market` 路由挂载的「市场」独立画布组件。
 */
export const MarketCanvas: React.FC = () => {
  const { t } = useAppTranslation('market');
  const location = useLocation();
  const navigate = useNavigate();

  const devices = useConnectionStore((s) => s.devices);
  const devicesById = useConnectionStore((s) => s.devicesById);
  const localDeviceId = useConnectionStore((s) => s.localDeviceId);
  const viewScope = useConnectionStore((s) => s.viewScope);
  const focusedNodeId = useConnectionStore((s) => s.focusedNodeId);
  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const connection = useConnectionStore((s) => s.connection);
  const nodes = useConnectionStore((s) => s.nodes);
  const endpointAddress = useConnectionStore((s) => s.connection.endpointAddress);
  const rawWorkspaceRoot = useSessionStore(
    (s) => s.view.session?.workspaceRoot || s.draftWorkspaceRoot || '',
  );

  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const marketDetailWidthPx = useUiStore((s) => s.marketDetailWidthPx);
  const setMarketDetailWidthPx = useUiStore((s) => s.setMarketDetailWidthPx);

  const targetNodeId = useMarketStore((s) => s.targetNodeId);
  const setTargetNodeId = useMarketStore((s) => s.setTargetNodeId);

  const connectedDevices = React.useMemo(
    () => devices.filter((d) => d.status === 'connected'),
    [devices],
  );
  const routeNodeId = React.useMemo(() => {
    const match = location.pathname.match(/^\/nodes\/([^/]+)\/market(?:\/|$)/);
    if (!match?.[1]) return null;
    const decoded = decodeURIComponent(match[1]).trim();
    return decoded && decoded !== 'all' ? decoded : null;
  }, [location.pathname]);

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

  const isTargetNodeConnected = React.useCallback(
    (candidate: string | null | undefined): candidate is string => {
      const clean = (candidate ?? '').trim();
      if (!clean || clean === 'all') return false;
      if (devices.length === 0) return true;
      return devicesById[clean]?.status === 'connected';
    },
    [devices.length, devicesById],
  );

  // 市场严格锁定单台目标设备（永不为 'all'）：优先当前受控 targetNodeId -> 路由 nodeId -> 首选在线设备
  const effectiveTargetNodeId = React.useMemo<string | null>(() => {
    if (isTargetNodeConnected(targetNodeId)) return targetNodeId;
    if (isTargetNodeConnected(routeNodeId)) return routeNodeId;
    if (isTargetNodeConnected(preferredTargetNodeId)) return preferredTargetNodeId;
    if (isTargetNodeConnected(activeNodeId)) return activeNodeId;
    return connectedDevices[0]?.deviceId ?? preferredTargetNodeId ?? activeNodeId ?? null;
  }, [
    activeNodeId,
    connectedDevices,
    isTargetNodeConnected,
    preferredTargetNodeId,
    routeNodeId,
    targetNodeId,
  ]);

  const targetDevice = React.useMemo(
    () => (effectiveTargetNodeId ? devicesById[effectiveTargetNodeId] ?? null : null),
    [devicesById, effectiveTargetNodeId],
  );
  const targetDeviceAlias = React.useMemo(() => {
    if (!targetDevice) return effectiveTargetNodeId ?? '';
    return targetDevice.alias?.trim() || targetDevice.hostname?.trim() || targetDevice.deviceId;
  }, [effectiveTargetNodeId, targetDevice]);
  const showTargetDeviceBanner = connectedDevices.length > 1 && Boolean(targetDevice);

  // 当市场目标设备与主工作台当前聚焦设备不一致时，不把另一台设备的本机路径泄漏给目标设备
  const activeWorkspaceRoot =
    effectiveTargetNodeId && focusedNodeId && effectiveTargetNodeId !== focusedNodeId
      ? ''
      : rawWorkspaceRoot;

  const plugins = usePluginStore((s) =>
    effectiveTargetNodeId && s.byNode[effectiveTargetNodeId]
      ? s.byNode[effectiveTargetNodeId].plugins
      : s.plugins,
  );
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
    plugin?: string;
  };

  const activeTab: ActiveMarketTab = resolveActiveMarketTab(search.view, search.section);
  const installedTab: MarketInstalledTab = resolveInstalledSubTab(search.tab);

  const [selection, setSelection] = React.useState<MarketSelection | null>(() => {
    if (typeof search.plugin === 'string' && search.plugin.trim().length > 0) {
      return { kind: 'plugin', pluginId: search.plugin.trim() };
    }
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

  React.useEffect(() => {
    if (typeof search.plugin === 'string' && search.plugin.trim().length > 0) {
      const targetPluginId = search.plugin.trim();
      setSelection((prev) =>
        prev?.kind === 'plugin' && prev.pluginId === targetPluginId
          ? prev
          : { kind: 'plugin', pluginId: targetPluginId },
      );
      return;
    }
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
  }, [search.item, search.plugin, search.view]);

  const lastRouteNodeIdRef = React.useRef<string | null>(routeNodeId);

  // 外部路由进入特定 /nodes/$nodeId/market 或初始化时，将单机目标设备同步到 market.store（绝不断开其他设备）
  React.useEffect(() => {
    const routeChanged = routeNodeId !== lastRouteNodeIdRef.current;
    lastRouteNodeIdRef.current = routeNodeId;

    if (routeChanged && isTargetNodeConnected(routeNodeId) && routeNodeId !== targetNodeId) {
      setWideRead(false);
      setSelection(null);
      void setTargetNodeId(routeNodeId, { workspaceRoot: activeWorkspaceRoot, reload: false });
      return;
    }

    if (effectiveTargetNodeId && targetNodeId !== effectiveTargetNodeId) {
      void setTargetNodeId(effectiveTargetNodeId, {
        workspaceRoot: activeWorkspaceRoot,
        reload: false,
      });
    }
  }, [
    activeWorkspaceRoot,
    effectiveTargetNodeId,
    isTargetNodeConnected,
    routeNodeId,
    setTargetNodeId,
    targetNodeId,
  ]);

  // 目标设备切换时并行刷新该设备的已安装资产、市场源与更新状态
  const nodeKey = effectiveTargetNodeId || activeNodeId || endpointAddress || 'default';
  React.useEffect(() => {
    void loadSources(false);
    void refreshPlugins(activeWorkspaceRoot, effectiveTargetNodeId ?? undefined);
    void loadMcpServers();
    void loadSkills(activeWorkspaceRoot);
    void checkUpdates();
  }, [
    nodeKey,
    effectiveTargetNodeId,
    activeWorkspaceRoot,
    loadSources,
    refreshPlugins,
    loadMcpServers,
    loadSkills,
    checkUpdates,
  ]);

  // 切换主市场分区或目标设备时，自动按目标市场加载目录（Verdor 市场 vs Claude / Codex 市场）
  React.useEffect(() => {
    if (activeTab === 'verdor') {
      setEcosystem('verdor_plugin');
      void searchCatalog({ section: 'plugins', sourceId: '', kind: '' });
    } else if (activeTab === 'agent') {
      setEcosystem('agent_plugin');
      void searchCatalog({ section: 'agent_plugins', sourceId: '', kind: '' });
    }
  }, [activeTab, nodeKey, setEcosystem, searchCatalog]);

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
    (
      patch: Partial<{ view: ActiveMarketTab; tab: MarketInstalledTab; item?: string }>,
      overrideNodeId?: string,
    ) => {
      const routeTarget = overrideNodeId || effectiveTargetNodeId || activeNodeId;
      if (!routeTarget) return;
      const nextView = patch.view ?? activeTab;
      const nextSearch: Record<string, string | undefined> = {
        view: nextView,
        ...(nextView === 'installed' ? { tab: patch.tab ?? installedTab } : {}),
        ...(patch.item ? { item: patch.item } : {}),
      };
      void navigate({
        to: '/nodes/$nodeId/market' as never,
        params: { nodeId: routeTarget } as never,
        search: nextSearch as never,
        replace: true,
      });
    },
    [activeNodeId, activeTab, effectiveTargetNodeId, installedTab, navigate],
  );

  const handleTargetDeviceChange = React.useCallback(
    (nextNodeId: string) => {
      const clean = nextNodeId.trim();
      if (!clean || clean === 'all') return;
      setWideRead(false);
      setSelection(null);
      lastRouteNodeIdRef.current = clean;
      const nextWorkspaceRoot =
        focusedNodeId && clean !== focusedNodeId ? '' : rawWorkspaceRoot;
      void setTargetNodeId(clean, { workspaceRoot: nextWorkspaceRoot, reload: false });
      updateRouteSearch({}, clean);
    },
    [focusedNodeId, rawWorkspaceRoot, setTargetNodeId, updateRouteSearch],
  );

  const handleSelectActiveTab = React.useCallback(
    (nextTab: ActiveMarketTab) => {
      setWideRead(false);
      updateRouteSearch({ view: nextTab });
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

  const handleOpenMarketplaceSettings = React.useCallback(() => {
    if (effectiveTargetNodeId) {
      useSettingsTargetNodeStore.getState().setSelectedNodeId(effectiveTargetNodeId);
    }
    useUiStore.getState().openSettingsModal('marketplace');
  }, [effectiveTargetNodeId]);

  const handleOpenAddSource = React.useCallback(() => {
    setWideRead(false);
    setSelection({ kind: 'source_create' });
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
  const isWindowFullscreen = useUiStore((s) => s.isWindowFullscreen);
  const hasMacTrafficLights = isElectron && isMacPlatform() && !isWindowFullscreen;
  const isNarrowViewport = viewportWidth < NARROW_SIDEBAR_BREAKPOINT;
  const isMobileViewport = viewportWidth < MOBILE_BREAKPOINT_PX;
  const showExpandSidebarBtn = isNarrowViewport;
  const needsTrafficLightOffset = hasMacTrafficLights && isNarrowViewport;

  const hasUntrustedPlugins = React.useMemo(
    () =>
      plugins.some((p) =>
        p.readonlyExternal
          ? isExternalNeedsApproval(p.readonlyExternal, p.discoveryApprovalState)
          : isUntrustedPlugin(p) || p.requiresPermissionReview,
      ) ||
      mcpServers.some((srv) =>
        isExternalNeedsApproval(srv.readonlyExternal, srv.approvalState),
      ) ||
      skills.some((sk) =>
        isExternalNeedsApproval(sk.readonlyExternal, sk.discoveryApprovalState),
      ),
    [mcpServers, plugins, skills],
  );
  const hasUpdates = React.useMemo(
    () => updates.some((u) => u.updateAvailable || u.yanked),
    [updates],
  );
  // 独立技能数排除插件内含伴生技能，避免把完整插件拆散计数
  const standaloneSkillCount = React.useMemo(
    () => skills.filter((sk) => !sk.sourcePluginId && !sk.sourceMarketId && sk.scope !== 'plugin').length,
    [skills],
  );
  const installedTotalCount = plugins.length + mcpServers.length + standaloneSkillCount;

  const isWideDrawerSelection =
    selection?.kind === 'add' ||
    selection?.kind === 'sources' ||
    selection?.kind === 'source' ||
    selection?.kind === 'source_create';
  const isSourcesDrawerActive =
    selection?.kind === 'sources' ||
    selection?.kind === 'source' ||
    selection?.kind === 'source_create';
  const isCompactTopbar =
    isMobileViewport || Boolean(selection) || viewportWidth < 1280;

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

  const detailEnterTransition: Transition = resolveVelvetTransition(
    resolvedMotionMode,
    SPRING_VELVET_PANEL,
  );
  const detailExitTransition: Transition = resolveVelvetTransition(
    resolvedMotionMode,
    SPRING_VELVET_DISMISS,
  );

  const primaryTabs: ReadonlyArray<{
    readonly id: ActiveMarketTab;
    readonly label: string;
    readonly badge?: number;
    readonly dot?: 'amber' | 'primary';
  }> = [
    { id: 'verdor', label: t('market.canvas.tabs.verdor') },
    { id: 'agent', label: t('market.canvas.tabs.agent') },
    {
      id: 'installed',
      label: t('market.canvas.tabs.installed'),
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
        {/* 统一顶部上下文栏（双市场平级导航 + 固定右侧精简操作带） */}
        <header
          data-slot="market-topbar"
          style={
            isElectron
              ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties)
              : undefined
          }
          className={cn(
            'flex shrink-0 items-center justify-between gap-2 border-b border-border/70 px-4',
            isElectron ? 'verdor-drag-region h-[52px]' : 'h-12',
            needsTrafficLightOffset && 'pl-[92px]',
          )}
        >
          <div className="flex min-w-0 shrink-0 items-center gap-2">
            {showExpandSidebarBtn ? (
              <button
                type="button"
                onClick={toggleSidebar}
                aria-label={t('market.canvas.expandSidebar')}
                title={t('market.canvas.expandSidebarTitle')}
                className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                <PanelLeftOpen className="size-4" strokeWidth={1.75} />
              </button>
            ) : null}

            <SegmentedControl
              role="tablist"
              tone="bordered"
              ariaLabel={t('market.canvas.primaryTabsAria')}
              dataSlot="market-primary-tabs"
              value={activeTab}
              onChange={handleSelectActiveTab}
              className="h-8 shrink-0 flex-nowrap gap-0.5"
              itemClassName="h-6.5 min-h-0 shrink-0 whitespace-nowrap px-2.5 py-0 text-[12.5px]"
              options={primaryTabs.map((tab) => ({
                value: tab.id,
                dataSlot: `market-primary-tab-${tab.id}`,
                label: (
                  <>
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
                  </>
                ),
              }))}
            />
          </div>

          <div
            className="flex min-w-0 shrink-0 items-center gap-1.5"
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          >
            <ContextualDeviceScopePill
              mode="target"
              value={effectiveTargetNodeId}
              onChange={handleTargetDeviceChange}
              compact={isCompactTopbar}
              popoverTitle={t('market.canvas.devicePopoverTitle')}
              switchToastPrefix={t('market.canvas.deviceSwitchToastPrefix')}
            />
            {!isMobileViewport ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-slot="market-topbar-action-sources"
                aria-pressed={isSourcesDrawerActive}
                title={t('market.canvas.sourcesTitle', { count: sources.length })}
                onClick={handleOpenSourcesDrawer}
                className={cn(
                  'shrink-0 whitespace-nowrap',
                  isCompactTopbar && 'px-2.5',
                  isSourcesDrawerActive && 'border-emphasis/50 bg-emphasis/8 text-emphasis',
                )}
              >
                <Globe className="size-3.5" strokeWidth={1.75} />
                <span>
                  {isCompactTopbar
                    ? t('market.canvas.sourcesShort', { count: sources.length })
                    : t('market.canvas.sourcesFull', { count: sources.length })}
                </span>
              </Button>
            ) : null}
            {!isMobileViewport ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-slot="market-topbar-action-settings"
                title={t('market.canvas.openSettingsTitle')}
                onClick={handleOpenMarketplaceSettings}
                className={cn(
                  'shrink-0 whitespace-nowrap',
                  isCompactTopbar && 'px-2.5',
                )}
              >
                <Settings className="size-3.5" strokeWidth={1.75} />
                <span>{t('market.canvas.openSettings')}</span>
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              data-slot="market-topbar-action-add"
              onClick={() => handleOpenAddWizard()}
              className="shrink-0 whitespace-nowrap"
            >
              <Plus className="size-3.5" strokeWidth={1.75} />
              <span>{isCompactTopbar ? t('market.canvas.addShort') : t('market.canvas.addFull')}</span>
            </Button>
            {!(selection && !isMobileViewport) ? (
              <WindowControls size="topbar" withDivider />
            ) : null}
          </div>
        </header>

        {/* Market LSide 唯一主滚动容器 */}
        <div className="contain-panel min-h-0 flex-1 overflow-y-auto px-6 py-6">
          <div className="mx-auto w-full max-w-[1040px]">
            {showTargetDeviceBanner && targetDevice ? (
              <div
                data-slot="market-target-device-banner"
                data-target-node-id={targetDevice.deviceId}
                className="mb-4 flex items-center gap-2 rounded-lg border border-border/75 bg-secondary/35 px-3 py-2 text-[12px] text-muted-foreground"
              >
                <span
                  aria-hidden="true"
                  className="size-2 shrink-0 rounded-full"
                  style={{
                    backgroundColor: resolveDeviceColorTone(targetDevice.colorToken).dotColor,
                  }}
                />
                <span className="min-w-0 truncate">
                  {t('market.targetDeviceBanner', { device: targetDeviceAlias })}
                </span>
              </div>
            ) : null}
            {activeTab === 'installed' ? (
              <MarketInstalledView
                activeTab={installedTab}
                onChangeTab={handleSelectInstalledTab}
                selection={selection}
                onSelect={(next) => setSelection(next)}
                onOpenAddWizard={handleOpenAddWizard}
                workspaceRoot={activeWorkspaceRoot}
              />
            ) : (
              <MarketDiscoverView
                marketMode={activeTab}
                selection={selection}
                workspaceRoot={activeWorkspaceRoot}
                onSelectListing={(item) => {
                  setSelection({
                    kind: 'catalog',
                    sourceId: item.sourceId,
                    listingId: item.listingId,
                  });
                }}
                onGoInstalled={() => handleSelectActiveTab('installed')}
                onOpenAddWizard={handleOpenAddWizard}
                onOpenSources={handleOpenSourcesDrawer}
                onOpenAddSource={handleOpenAddSource}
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
            transition={TRANSITION_REDUCED_FADE}
            onClick={() => setWideRead(false)}
            className="fixed inset-0 z-[calc(var(--z-sheet)-1)] bg-black/20 dark:bg-black/40"
          />
        ) : null}
      </AnimatePresence>

      {/* Market RSide：圆角 12px 全高悬浮详情/向导抽屉 */}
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
                showWindowControls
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
              <ResizeHandle
                orientation="vertical"
                active={draggingDetail}
                aria-label={t('market.canvas.resizeDetailAria')}
                data-slot="market-rside-resize-handle"
                onMouseDown={handleStartResizeDetail}
                className="absolute top-3 bottom-3 left-0 z-[var(--z-local-float)] w-[6px] justify-start pl-[1px]"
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
                  showWindowControls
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

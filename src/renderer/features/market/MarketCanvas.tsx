/**
 * `[Renderer]` 幽篁「市场」（Market）独立工作台画布（`Market LSide + Market RSide`，对应 `design/0037`、`design/0087`、`design/0088`）。
 *
 * @remarks
 * - 顶栏收敛为平级 3 段导航：**`Verdor 插件`**（Verdor 插件市场）、**`Claude / Codex`**（Agent 插件市场）
 *   与 **`已安装`**，彻底取消主画布内冗余的多层体系分流卡片；
 * - 向后兼容历史深链 `?view=discover`（按 `section` 自动分流至对应市场）与 `?view=sources`（自动展开右侧市场源抽屉）；
 * - 保留幽篁原生 `Market RSide` 全高悬浮详情卡与 `ResizeHandle` 拖拽调宽（`minWidth: 360px` 且左侧保底 `>= 420px`）。
 */

import * as React from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { ChevronLeft, Globe, PanelLeftOpen, Plus, Settings } from 'lucide-react';
import { ContextualDeviceScopePill } from '@/components/common/ContextualDeviceScopePill';
import { WindowControls } from '@/components/layout/WindowControls';
import { Button } from '@/components/ui/button';
import { resolveDeviceColorTone } from '@/components/ui/device-color-registry';
import { useSettingsTargetNodeStore } from '@/features/settings/settingsTargetNode';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { cn } from '@/lib/utils';
import { isMacPlatform } from '@/lib/keybindings';
import { getPlatformCapabilities } from '@/platform/runtime';
import {
  resolvePreferredTargetNodeId,
  useConnectionStore,
} from '@/stores/connection.store';
import {
  buildMarketItemKey,
  useMarketStore,
  type MarketAddTrack,
  type MarketInstalledTab,
  type MarketSelection,
} from '@/stores/market.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useSessionStore } from '@/stores/session.store';
import {
  MOBILE_BREAKPOINT_PX,
  useUiStore,
} from '@/stores/ui.store';
import { MarketDiscoverView } from './MarketDiscoverView';
import { MarketInstalledView } from './MarketInstalledView';
import { MarketRSide } from './MarketRSide';
import { isExternalNeedsApproval, isUntrustedPlugin } from './marketHelpers';

// ==============================
// 私有断点常量与导出类型
// ==============================

const NARROW_SIDEBAR_BREAKPOINT = 1024;

/** 市场画布顶栏三段一级页签标识。 */
export type ActiveMarketTab = 'verdor' | 'agent' | 'installed';

/** 打开右侧「添加 / 导入扩展」向导时的预定位选项。 */
export interface OpenAddWizardOptions {
  /** 预设导入轨道（Verdor 插件或 Agent MCP/技能）。 */
  readonly track?: MarketAddTrack;
  /** 轨道 B（Agent 扩展）默认激活的子页签。 */
  readonly agentSubTab?: 'mcp' | 'skill';
  /** 轨道 A（Verdor 插件）默认激活的子页签。 */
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
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);

  const targetNodeId = useMarketStore((s) => s.targetNodeId);
  const setTargetNodeId = useMarketStore((s) => s.setTargetNodeId);
  const selection = useMarketStore((s) => s.activeSelection);
  const setSelection = useMarketStore((s) => s.setActiveSelection);
  const detailByKey = useMarketStore((s) => s.detailByKey);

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

  const [viewportWidth, setViewportWidth] = React.useState<number>(() =>
    typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1440,
  );
  const canvasRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setViewportWidth(window.innerWidth || 1440);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
    };
  }, []);

  React.useEffect(() => {
    if (typeof search.plugin === 'string' && search.plugin.trim().length > 0) {
      const targetPluginId = search.plugin.trim();
      setSelection({ kind: 'plugin', pluginId: targetPluginId });
      return;
    }
    if (typeof search.item === 'string' && search.item.includes('/')) {
      const idx = search.item.indexOf('/');
      const sourceId = search.item.slice(0, idx);
      const listingId = search.item.slice(idx + 1);
      setSelection({ kind: 'catalog', sourceId, listingId });
      return;
    }
    if (search.view === 'sources') {
      setSelection({ kind: 'sources' });
    }
  }, [search.item, search.plugin, search.view, setSelection]);

  const lastRouteNodeIdRef = React.useRef<string | null>(routeNodeId);

  // 外部路由进入特定 /nodes/$nodeId/market 或初始化时，将单机目标设备同步到 market.store（绝不断开其他设备）
  React.useEffect(() => {
    const routeChanged = routeNodeId !== lastRouteNodeIdRef.current;
    lastRouteNodeIdRef.current = routeNodeId;

    if (routeChanged && isTargetNodeConnected(routeNodeId) && routeNodeId !== targetNodeId) {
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

  // 单层 Escape 退栈：从详情页返回列表（高优先级模态窗打开时不拦截）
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
      if (selection) {
        event.preventDefault();
        event.stopPropagation();
        setSelection(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selection, setSelection]);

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
      setSelection(null);
      lastRouteNodeIdRef.current = clean;
      const nextWorkspaceRoot =
        focusedNodeId && clean !== focusedNodeId ? '' : rawWorkspaceRoot;
      void setTargetNodeId(clean, { workspaceRoot: nextWorkspaceRoot, reload: false });
      updateRouteSearch({}, clean);
    },
    [focusedNodeId, rawWorkspaceRoot, setSelection, setTargetNodeId, updateRouteSearch],
  );

  const handleSelectActiveTab = React.useCallback(
    (nextTab: ActiveMarketTab) => {
      setSelection(null);
      updateRouteSearch({ view: nextTab });
    },
    [setSelection, updateRouteSearch],
  );

  const handleSelectInstalledTab = React.useCallback(
    (nextTab: MarketInstalledTab) => {
      setSelection(null);
      updateRouteSearch({ view: 'installed', tab: nextTab });
    },
    [setSelection, updateRouteSearch],
  );

  const handleOpenAddWizard = React.useCallback(
    (opts?: OpenAddWizardOptions) => {
      setSelection({
        kind: 'add',
        track: opts?.track,
        agentSubTab: opts?.agentSubTab,
        pluginSubTab: opts?.pluginSubTab,
      });
    },
    [setSelection],
  );

  const handleOpenSourcesDrawer = React.useCallback(() => {
    setSelection({ kind: 'sources' });
  }, [setSelection]);

  const handleOpenMarketplaceSettings = React.useCallback(() => {
    if (effectiveTargetNodeId) {
      useSettingsTargetNodeStore.getState().setSelectedNodeId(effectiveTargetNodeId);
    }
    useUiStore.getState().openSettingsModal('marketplace');
  }, [effectiveTargetNodeId]);

  const handleOpenAddSource = React.useCallback(() => {
    setSelection({ kind: 'source_create' });
  }, [setSelection]);

  const handleCloseDetail = React.useCallback(() => {
    setSelection(null);
  }, [setSelection]);

  const capabilities = getPlatformCapabilities();
  const isElectron = capabilities.runtime === 'electron';
  const isWindowFullscreen = useUiStore((s) => s.isWindowFullscreen);
  const hasMacTrafficLights = isElectron && isMacPlatform() && !isWindowFullscreen;
  const isNarrowViewport = viewportWidth < NARROW_SIDEBAR_BREAKPOINT;
  const isMobileViewport = viewportWidth < MOBILE_BREAKPOINT_PX;
  const showExpandSidebarBtn = isNarrowViewport;
  const needsTrafficLightOffset = hasMacTrafficLights && isNarrowViewport;
  const needsCollapsedToggleOffset = !isNarrowViewport && !sidebarOpen;

  const selectionTitle = React.useMemo(() => {
    if (!selection) return '';
    switch (selection.kind) {
      case 'plugin':
        return (
          plugins.find((p) => p.pluginId === selection.pluginId)?.displayName ||
          selection.pluginId
        );
      case 'catalog': {
        const key = buildMarketItemKey(selection.sourceId, selection.listingId);
        return detailByKey[key]?.summary.displayName || selection.listingId;
      }
      case 'mcp':
        return selection.name;
      case 'mcp_create':
        return t('market.rside.title.mcpCreate');
      case 'mcp_edit':
        return t('market.rside.title.mcpEdit', { name: selection.name });
      case 'skill':
        return selection.name;
      case 'sources':
        return t('market.rside.title.sources');
      case 'source':
        return sources.find((s) => s.id === selection.sourceId)?.name || selection.sourceId;
      case 'source_create':
        return t('market.rside.title.sourceCreate');
      case 'add':
        return t('market.rside.title.add');
    }
  }, [detailByKey, plugins, selection, sources, t]);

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

  const isSourcesDrawerActive =
    selection?.kind === 'sources' ||
    selection?.kind === 'source' ||
    selection?.kind === 'source_create';
  const isCompactTopbar = isMobileViewport || viewportWidth < 1180;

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
      className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-sidebar select-none"
    >
      {/* 1. 单层 52px 无底线 L 型顶栏（与侧栏共享 bg-sidebar；选中详情时原地切面包屑返回，零双重顶栏） */}
      <header
        data-slot="market-topbar"
        style={
          isElectron
            ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties)
            : undefined
        }
        className={cn(
          'flex shrink-0 items-center justify-between gap-2 bg-sidebar px-5',
          isElectron ? 'verdor-drag-region h-[52px]' : 'h-12',
          needsTrafficLightOffset && 'pl-[92px]',
          needsCollapsedToggleOffset && (hasMacTrafficLights ? 'pl-[84px]' : 'pl-[48px]'),
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          {showExpandSidebarBtn ? (
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label={t('market.canvas.expandSidebar')}
              title={t('market.canvas.expandSidebarTitle')}
              className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-sidebar-accent hover:text-foreground"
            >
              <PanelLeftOpen className="size-4" strokeWidth={1.75} />
            </button>
          ) : null}

          {selection ? (
            <div className="flex min-w-0 items-center gap-1.5">
              <button
                type="button"
                data-slot="market-rside-mobile-back"
                onClick={handleCloseDetail}
                className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md pr-2 pl-1.5 text-[13px] text-muted-foreground tx-fast hover:bg-sidebar-accent hover:text-foreground"
              >
                <ChevronLeft className="size-3.5" strokeWidth={1.8} />
                <span>{t('market.rside.back')}</span>
              </button>
              <span aria-hidden="true" className="text-[13px] text-muted-foreground/45">
                /
              </span>
              <h1 className="truncate text-[15px] font-medium text-foreground">
                {selectionTitle}
              </h1>
            </div>
          ) : (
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
          )}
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
          {!isMobileViewport && !selection ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-slot="market-topbar-action-sources"
              aria-pressed={isSourcesDrawerActive}
              title={t('market.canvas.sourcesTitle', { count: sources.length })}
              onClick={handleOpenSourcesDrawer}
              className={cn(
                'shrink-0 whitespace-nowrap bg-background',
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
          {!isMobileViewport && !selection ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-slot="market-topbar-action-settings"
              title={t('market.canvas.openSettingsTitle')}
              onClick={handleOpenMarketplaceSettings}
              className={cn(
                'shrink-0 whitespace-nowrap bg-background',
                isCompactTopbar && 'px-2.5',
              )}
            >
              <Settings className="size-3.5" strokeWidth={1.75} />
              <span>{t('market.canvas.openSettings')}</span>
            </Button>
          ) : null}
          {!selection ? (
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
          ) : null}
          <WindowControls size="topbar" withDivider />
        </div>
      </header>

      {/* 2. 左上 12px 圆角无缝纸墨主舞台（与 WorkbenchShell navigation-corners 像素级咬合） */}
      <div
        data-slot="market-lside"
        className={cn(
          'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background',
          sidebarOpen && !isNarrowViewport && 'rounded-tl-xl',
        )}
      >
        {selection ? (
          <div className="min-h-0 flex-1 overflow-hidden">
            <MarketRSide
              layoutMode="center"
              selection={selection}
              workspaceRoot={activeWorkspaceRoot}
              wideRead={false}
              isMobile={isMobileViewport}
              onToggleWideRead={() => {}}
              onClose={handleCloseDetail}
              onSelect={(next) => setSelection(next)}
            />
          </div>
        ) : (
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
        )}
      </div>
    </div>
  );
};
MarketCanvas.displayName = 'MarketCanvas';

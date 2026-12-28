/**
 * `[Renderer]` 市场「已安装」视图：按「Verdor 插件」「Claude / Codex 插件」「MCP 服务」「独立技能」清晰分管（`design/0037`、`design/0087`、`design/0088`）。
 *
 * @remarks
 * - **完整插件归位**：Claude Code / Codex 插件独立成栏，按完整插件展示其内含能力摘要（如「7 个技能 · 1 个命令」），
 *   点击在右侧 `Market RSide` 展开全部内含 Skills / Commands / MCP / Agents / Hooks 及 README；
 * - **独立技能去噪**：伴生于已安装插件内部的技能默认收纳进底部折叠提示条，不再把完整插件打散刷屏到独立技能列表。
 */

import * as React from 'react';
import { presentError } from '@/lib/presentError';
import {
  AlertTriangle,
  ArrowUpCircle,
  BookOpen,
  Boxes,
  ChevronDown,
  ChevronUp,
  Download,
  Loader2,
  Plug,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  Wrench,
  X,
} from 'lucide-react';
import type {
  McpServerSummaryDto,
  PluginInfoDto,
  SetExternalCapabilityDecisionInput,
  SkillInfo__Output,
} from '@shared/types/index';
import { AsyncActionButton, EmptyState } from '@/components/common';
import { Button } from '@/components/ui/button';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { PluginTrustCard } from '@/features/plugins';
import { SettingsSwitch } from '@/features/settings/components/SettingRow';
import { useSettingsTargetNodeStore } from '@/features/settings/settingsTargetNode';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import {
  useMarketStore,
  type MarketInstalledTab,
  type MarketSelection,
} from '@/stores/market.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useUiStore } from '@/stores/ui.store';
import type { OpenAddWizardOptions } from './MarketCanvas';
import {
  formatBundleComponentsSummary,
  formatEcosystemDisplayName,
  formatMcpTransportLabel,
  formatRuntimeKindLabel,
  formatShadowedEcosystemsLabel,
  formatSkillScopeLabel,
  getMcpStatusMeta,
  groupSkillsByOrigin,
  isAgentBundlePlugin,
  isExternalCapabilityEnabled,
  isExternalNeedsApproval,
  isUntrustedPlugin,
} from './marketHelpers';

// ==============================
// 导出属性契约与组件实现
// ==============================

/** {@link MarketInstalledView} 组件输入属性。 */
export interface MarketInstalledViewProps {
  /** 当前激活的子页签。 */
  readonly activeTab: MarketInstalledTab;
  /** 切换子页签回调。 */
  readonly onChangeTab: (tab: MarketInstalledTab) => void;
  /** 当前右侧详情选中态。 */
  readonly selection: MarketSelection | null;
  /** 选择条目查看右侧详情回调。 */
  readonly onSelect: (selection: MarketSelection) => void;
  /** 唤起右侧统一「添加 / 导入」向导。 */
  readonly onOpenAddWizard: (opts?: OpenAddWizardOptions) => void;
  /** 当前工作区根路径。 */
  readonly workspaceRoot: string;
}

/**
 * `[Renderer]` 已安装扩展总览列表，承接内置插件阶段微标、自动发现待审批条目、停用守卫与跨生态覆盖提示。
 */
export const MarketInstalledView: React.FC<MarketInstalledViewProps> = ({
  activeTab,
  onChangeTab,
  selection,
  onSelect,
  onOpenAddWizard,
  workspaceRoot,
}) => {
  const { t } = useAppTranslation('market');
  const pushToast = useUiStore((s) => s.pushToast);

  const targetNodeId = useMarketStore((s) => s.targetNodeId);
  const setTargetPluginTrust = useMarketStore((s) => s.setTargetPluginTrust);
  const setTargetExternalCapabilityDecision = useMarketStore(
    (s) => s.setTargetExternalCapabilityDecision,
  );

  const plugins = usePluginStore((s) =>
    targetNodeId && s.byNode[targetNodeId] ? s.byNode[targetNodeId].plugins : s.plugins,
  );
  const pluginsEnabled = usePluginStore((s) =>
    targetNodeId && s.byNode[targetNodeId]
      ? s.byNode[targetNodeId].pluginsEnabled
      : s.pluginsEnabled,
  );
  const pluginsLoading = usePluginStore((s) =>
    targetNodeId && s.byNode[targetNodeId] ? s.byNode[targetNodeId].loading : s.loading,
  );
  const pluginsUnimplemented = usePluginStore((s) =>
    targetNodeId && s.byNode[targetNodeId]
      ? s.byNode[targetNodeId].unimplemented
      : s.unimplemented,
  );
  const openPluginWindows = usePluginStore((s) => s.openPluginWindows);
  const refreshPlugins = usePluginStore((s) => s.refreshPlugins);

  const updates = useMarketStore((s) => s.updates);
  const updatesChecking = useMarketStore((s) => s.updatesChecking);
  const batchUpdating = useMarketStore((s) => s.batchUpdating);
  const checkUpdates = useMarketStore((s) => s.checkUpdates);
  const updateAllInstalled = useMarketStore((s) => s.updateAllInstalled);

  const mcpServers = useMarketStore((s) => s.mcpServers);
  const mcpLoading = useMarketStore((s) => s.mcpLoading);
  const mcpError = useMarketStore((s) => s.mcpError);
  const mcpUnsupported = useMarketStore((s) => s.mcpUnsupported);
  const reconnectingMcpName = useMarketStore((s) => s.reconnectingMcpName);
  const loadMcpServers = useMarketStore((s) => s.loadMcpServers);
  const setMcpServerEnabled = useMarketStore((s) => s.setMcpServerEnabled);
  const reconnectMcpServer = useMarketStore((s) => s.reconnectMcpServer);

  const skills = useMarketStore((s) => s.skills);
  const skillsLoading = useMarketStore((s) => s.skillsLoading);
  const skillsError = useMarketStore((s) => s.skillsError);
  const loadSkills = useMarketStore((s) => s.loadSkills);

  const [filterText, setFilterText] = React.useState('');
  const [trustExpanded, setTrustExpanded] = React.useState(false);
  const [pluginSkillsExpanded, setPluginSkillsExpanded] = React.useState(false);
  const [togglingPluginId, setTogglingPluginId] = React.useState<string | null>(null);
  const [togglingMcpName, setTogglingMcpName] = React.useState<string | null>(null);
  const [externalDecisionBusyKey, setExternalDecisionBusyKey] = React.useState<string | null>(null);

  const normalizedQuery = filterText.trim().toLowerCase();

  const matchesPluginQuery = React.useCallback(
    (p: PluginInfoDto) => {
      if (!normalizedQuery) return true;
      return (
        (p.displayName || '').toLowerCase().includes(normalizedQuery) ||
        p.pluginId.toLowerCase().includes(normalizedQuery) ||
        (p.description || '').toLowerCase().includes(normalizedQuery) ||
        (p.origin?.marketplaceName || '').toLowerCase().includes(normalizedQuery)
      );
    },
    [normalizedQuery],
  );

  const untrustedPlugins = React.useMemo(
    () => plugins.filter((p) => isUntrustedPlugin(p)),
    [plugins],
  );

  const { verdorPlugins, agentPlugins } = React.useMemo(() => {
    const verdor: PluginInfoDto[] = [];
    const agent: PluginInfoDto[] = [];
    for (const p of plugins) {
      if (isUntrustedPlugin(p)) continue;
      if (!matchesPluginQuery(p)) continue;
      if (isAgentBundlePlugin(p)) agent.push(p);
      else verdor.push(p);
    }
    return { verdorPlugins: verdor, agentPlugins: agent };
  }, [matchesPluginQuery, plugins]);

  const totalVerdorCount = React.useMemo(
    () => plugins.filter((p) => !isAgentBundlePlugin(p)).length,
    [plugins],
  );
  const totalAgentPluginCount = React.useMemo(
    () => plugins.filter((p) => isAgentBundlePlugin(p)).length,
    [plugins],
  );

  const filteredMcpServers = React.useMemo(
    () =>
      mcpServers.filter((srv) => {
        if (!normalizedQuery) return true;
        return (
          srv.name.toLowerCase().includes(normalizedQuery) ||
          (srv.sourcePluginId || '').toLowerCase().includes(normalizedQuery)
        );
      }),
    [mcpServers, normalizedQuery],
  );

  // 将「独立技能」与「已安装插件附带的技能」清晰解耦，避免插件内部技能刷屏独立技能页
  const { standaloneSkills, bundledPluginSkills } = React.useMemo(() => {
    const standalone: SkillInfo__Output[] = [];
    const bundled: SkillInfo__Output[] = [];
    for (const sk of skills) {
      const match =
        !normalizedQuery ||
        (sk.name || '').toLowerCase().includes(normalizedQuery) ||
        (sk.description || '').toLowerCase().includes(normalizedQuery) ||
        (sk.sourcePluginId || '').toLowerCase().includes(normalizedQuery);
      if (!match) continue;
      const scope = (sk.scope || '').trim().toLowerCase();
      if (sk.sourcePluginId || sk.sourceMarketId || scope === 'plugin') {
        bundled.push(sk);
      } else {
        standalone.push(sk);
      }
    }
    return { standaloneSkills: standalone, bundledPluginSkills: bundled };
  }, [normalizedQuery, skills]);

  const standaloneSkillGroups = React.useMemo(
    () => groupSkillsByOrigin(standaloneSkills),
    [standaloneSkills],
  );
  const totalStandaloneSkillCount = React.useMemo(
    () =>
      skills.filter((sk) => !sk.sourcePluginId && !sk.sourceMarketId && sk.scope !== 'plugin')
        .length,
    [skills],
  );

  const updatesByPluginId = React.useMemo(() => {
    const map = new Map<string, (typeof updates)[number]>();
    for (const u of updates) {
      map.set(u.pluginId, u);
    }
    return map;
  }, [updates]);

  const updatableCount = React.useMemo(
    () => updates.filter((u) => u.updateAvailable && !u.yanked).length,
    [updates],
  );

  const totalInstalledCount = plugins.length + mcpServers.length + totalStandaloneSkillCount;

  const handleOpenMarketplaceSettings = React.useCallback(() => {
    if (targetNodeId) {
      useSettingsTargetNodeStore.getState().setSelectedNodeId(targetNodeId);
    }
    useUiStore.getState().openSettingsModal('marketplace');
  }, [targetNodeId]);

  const handleTogglePlugin = React.useCallback(
    async (plugin: PluginInfoDto, nextEnabled: boolean) => {
      if (!pluginsEnabled || togglingPluginId) return;
      setTogglingPluginId(plugin.pluginId);
      try {
        await setTargetPluginTrust({
          pluginId: plugin.pluginId,
          workspaceRoot: plugin.workspaceRoot,
          manifestHash: plugin.manifestHash,
          trusted: true,
          enabled: nextEnabled,
          grantedPermissions: [...plugin.grantedPermissions],
          enabledOverrideOp: 'set_explicit',
        });
        pushToast(
          nextEnabled
            ? t('market.installed.toastPluginEnabled', { name: plugin.displayName || plugin.pluginId })
            : t('market.installed.toastPluginDisabled', { name: plugin.displayName || plugin.pluginId }),
        );
        void loadMcpServers();
        void loadSkills(workspaceRoot);
      } catch (err) {
        pushToast(
          presentError(err, t('market.installed.toastPluginToggleFailed')).message,
          'error',
        );
      } finally {
        setTogglingPluginId(null);
      }
    },
    [
      loadMcpServers,
      loadSkills,
      pluginsEnabled,
      pushToast,
      setTargetPluginTrust,
      t,
      togglingPluginId,
      workspaceRoot,
    ],
  );

  const handleToggleMcp = React.useCallback(
    async (server: McpServerSummaryDto, nextEnabled: boolean) => {
      if (!pluginsEnabled || togglingMcpName) return;
      setTogglingMcpName(server.name);
      try {
        await setMcpServerEnabled(server.name, nextEnabled);
        pushToast(
          nextEnabled
            ? t('market.installed.toastMcpEnabled', { name: server.name })
            : t('market.installed.toastMcpDisabled', { name: server.name }),
        );
      } catch (err) {
        pushToast(
          presentError(err, t('market.installed.toastMcpToggleFailed')).message,
          'error',
        );
      } finally {
        setTogglingMcpName(null);
      }
    },
    [pluginsEnabled, pushToast, setMcpServerEnabled, t, togglingMcpName],
  );

  const handleReconnectMcp = React.useCallback(
    async (serverName: string) => {
      if (!pluginsEnabled) return;
      try {
        await reconnectMcpServer(serverName);
        pushToast(t('market.installed.toastMcpReconnected', { name: serverName }));
      } catch (err) {
        pushToast(
          presentError(err, t('market.installed.toastMcpReconnectFailed')).message,
          'error',
        );
      }
    },
    [pluginsEnabled, pushToast, reconnectMcpServer, t],
  );

  const handleExternalCapabilityDecision = React.useCallback(
    async (
      req: SetExternalCapabilityDecisionInput,
      displayName: string,
      action: 'approve' | 'disable' | 'enable',
    ) => {
      if (!pluginsEnabled || externalDecisionBusyKey) return;
      setExternalDecisionBusyKey(req.originKey);
      try {
        await setTargetExternalCapabilityDecision(req, workspaceRoot);
        if (action === 'approve') {
          pushToast(t('market.installed.toastExternalApproved', { name: displayName }));
        } else if (action === 'disable') {
          pushToast(t('market.installed.toastExternalDisabled', { name: displayName }));
        } else {
          pushToast(t('market.installed.toastExternalEnabled', { name: displayName }));
        }
      } catch (err) {
        pushToast(
          presentError(err, t('market.installed.toastExternalDecisionFailed')).message,
          'error',
        );
      } finally {
        setExternalDecisionBusyKey(null);
      }
    },
    [
      externalDecisionBusyKey,
      pluginsEnabled,
      pushToast,
      setTargetExternalCapabilityDecision,
      t,
      workspaceRoot,
    ],
  );

  const handleUpdateAll = React.useCallback(async () => {
    const res = await updateAllInstalled(workspaceRoot);
    const parts: string[] = [];
    if (res.succeeded > 0) parts.push(t('market.installed.updateAllSucceeded', { count: res.succeeded }));
    if (res.needsConfig > 0) parts.push(t('market.installed.updateAllNeedsConfig', { count: res.needsConfig }));
    if (res.failed > 0) parts.push(t('market.installed.updateAllFailed', { count: res.failed }));
    pushToast(
      parts.length > 0 ? parts.join('，') : t('market.installed.updateAllNone'),
      res.failed > 0 ? 'warning' : 'info',
    );
  }, [pushToast, t, updateAllInstalled, workspaceRoot]);

  const handleRefreshAll = React.useCallback(async () => {
    await Promise.allSettled([
      refreshPlugins(workspaceRoot, targetNodeId ?? undefined),
      loadMcpServers(),
      loadSkills(workspaceRoot),
    ]);
  }, [loadMcpServers, loadSkills, refreshPlugins, targetNodeId, workspaceRoot]);

  const hasExternalVerdorPending = plugins.some(
    (p) => !isAgentBundlePlugin(p) && isExternalNeedsApproval(p.readonlyExternal, p.discoveryApprovalState),
  );
  const hasExternalAgentPending = plugins.some(
    (p) => isAgentBundlePlugin(p) && isExternalNeedsApproval(p.readonlyExternal, p.discoveryApprovalState),
  );
  const hasExternalMcpPending = mcpServers.some((srv) =>
    isExternalNeedsApproval(srv.readonlyExternal, srv.approvalState),
  );
  const hasExternalSkillPending = skills.some((sk) =>
    isExternalNeedsApproval(sk.readonlyExternal, sk.discoveryApprovalState),
  );

  const subTabs: ReadonlyArray<{
    readonly id: MarketInstalledTab;
    readonly label: string;
    readonly count: number;
    readonly alertDot?: boolean;
  }> = [
    {
      id: 'all',
      label: t('market.installed.tabs.all'),
      count: totalInstalledCount,
      alertDot:
        untrustedPlugins.length > 0 ||
        hasExternalVerdorPending ||
        hasExternalAgentPending ||
        hasExternalMcpPending ||
        hasExternalSkillPending,
    },
    {
      id: 'plugins',
      label: t('market.installed.tabs.plugins'),
      count: totalVerdorCount,
      alertDot: untrustedPlugins.some((p) => !isAgentBundlePlugin(p)) || hasExternalVerdorPending,
    },
    {
      id: 'agent_plugins',
      label: t('market.installed.tabs.agent_plugins'),
      count: totalAgentPluginCount,
      alertDot: untrustedPlugins.some((p) => isAgentBundlePlugin(p)) || hasExternalAgentPending,
    },
    {
      id: 'mcp',
      label: t('market.installed.tabs.mcp'),
      count: mcpServers.length,
      alertDot: hasExternalMcpPending,
    },
    {
      id: 'skills',
      label: t('market.installed.tabs.skills'),
      count: totalStandaloneSkillCount,
      alertDot: hasExternalSkillPending,
    },
  ];

  const showVerdorPlugins = activeTab === 'all' || activeTab === 'plugins';
  const showAgentPlugins = activeTab === 'all' || activeTab === 'agent_plugins';
  const showMcp = activeTab === 'all' || activeTab === 'mcp';
  const showSkills = activeTab === 'all' || activeTab === 'skills';
  const anyLoading = pluginsLoading || mcpLoading || skillsLoading;

  const renderPluginRow = (plugin: PluginInfoDto, isAgent: boolean) => {
    const isSelected = selection?.kind === 'plugin' && selection.pluginId === plugin.pluginId;
    const updateInfo = updatesByPluginId.get(plugin.pluginId);
    const bundleSummary = formatBundleComponentsSummary(plugin.bundleComponents);
    const isReadonlyExternal = Boolean(plugin.readonlyExternal);
    const needsExternalApproval = isExternalNeedsApproval(
      plugin.readonlyExternal,
      plugin.discoveryApprovalState,
    );
    const externalEnabled = isExternalCapabilityEnabled(
      plugin.discoveryApprovalState,
      plugin.enabled,
    );
    const resolvedOriginEco =
      (plugin.originEcosystem || '').trim() ||
      (plugin.origin && plugin.origin.ecosystem !== 'unspecified'
        ? plugin.origin.ecosystem
        : 'claude_code');
    const resolvedOriginKey =
      (plugin.originKey || '').trim() || `plugin:${resolvedOriginEco}:${plugin.pluginId}`;
    const shadowedText = formatShadowedEcosystemsLabel(plugin.shadowedEcosystems);
    const isExternalBusy = externalDecisionBusyKey === resolvedOriginKey;
    const ecoLabel =
      plugin.origin && plugin.origin.ecosystem !== 'unspecified'
        ? formatEcosystemDisplayName(plugin.origin.ecosystem)
        : plugin.originEcosystem
          ? formatEcosystemDisplayName(plugin.originEcosystem)
          : isAgent
            ? t('market.installed.agentPluginFallback')
            : formatRuntimeKindLabel(plugin.runtimeKind);
    const mktName =
      plugin.origin?.marketplaceName || plugin.marketOrigin?.sourceId || '';
    const hasPanelBlueprint = Boolean(plugin.windows?.some((w) => w.preset === 'panel'));
    const hasOverlayBlueprint = Boolean(plugin.windows?.some((w) => w.preset === 'overlay'));
    const openWindowCount = openPluginWindows.filter(
      (w) =>
        w.pluginId === plugin.pluginId &&
        (!targetNodeId || !w.nodeId || w.nodeId === targetNodeId),
    ).length;

    return (
      <div
        key={`trusted:${plugin.pluginId}:${plugin.workspaceRoot}`}
        data-slot="market-installed-plugin-row"
        data-plugin-id={plugin.pluginId}
        data-readonly-external={isReadonlyExternal ? 'true' : 'false'}
        onClick={() => onSelect({ kind: 'plugin', pluginId: plugin.pluginId })}
        className={cn(
          'flex items-center justify-between gap-3 px-4 py-3 tx-fast cursor-pointer',
          isSelected ? 'bg-emphasis/8' : 'hover:bg-accent/45',
        )}
      >
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span
            aria-hidden="true"
            className={cn(
              'mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-border/75 bg-secondary/65',
              isAgent ? 'text-[var(--verdor-lapis)]' : 'text-emphasis',
            )}
          >
            {isAgent ? (
              <Boxes className="size-4" strokeWidth={1.75} />
            ) : (
              <Puzzle className="size-4" strokeWidth={1.75} />
            )}
          </span>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="truncate text-[13.5px] font-semibold text-foreground">
                {plugin.displayName || plugin.pluginId}
              </span>
              {plugin.version ? (
                <span className="font-mono text-[11px] text-muted-foreground">
                  v{plugin.version}
                </span>
              ) : null}
              {plugin.releaseStage === 'beta' ? (
                <span
                  data-slot="market-plugin-beta-badge"
                  className="rounded-sm border border-[var(--verdor-amber)]/30 bg-[var(--verdor-amber)]/10 px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--verdor-amber)]"
                >
                  {t('market.installed.betaBadge')}
                </span>
              ) : null}
              {plugin.trusted && plugin.requiresPermissionReview && !isReadonlyExternal ? (
                <span
                  data-slot="market-plugin-permission-review-badge"
                  className="rounded-sm border border-[var(--verdor-amber)]/35 bg-[var(--verdor-amber)]/10 px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--verdor-amber)]"
                >
                  {t('market.installed.permissionReviewBadge')}
                </span>
              ) : null}
              <span className="rounded-sm bg-secondary px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                {ecoLabel}
              </span>
              {hasPanelBlueprint ? (
                <span
                  data-slot="market-plugin-window-badge"
                  data-preset="panel"
                  className="rounded-sm border border-emphasis/25 bg-emphasis/8 px-1.5 py-0.5 text-[10.5px] font-medium text-emphasis"
                >
                  {t('plugins.windows.badgeIndependentWindow')}
                </span>
              ) : null}
              {hasOverlayBlueprint ? (
                <span
                  data-slot="market-plugin-window-badge"
                  data-preset="overlay"
                  className="rounded-sm border border-[var(--verdor-lapis)]/30 bg-[var(--verdor-lapis)]/10 px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--verdor-lapis)]"
                >
                  {t('plugins.windows.badgeFloatingOverlay')}
                </span>
              ) : null}
              {openWindowCount > 0 ? (
                <span
                  data-slot="market-plugin-open-windows-count"
                  className="rounded-sm border border-border bg-card px-1.5 py-0.5 font-mono text-[10px] text-foreground"
                >
                  {t('plugins.windows.openCount', { count: openWindowCount })}
                </span>
              ) : null}
              {isReadonlyExternal ? (
                <span
                  data-slot="market-readonly-external-badge"
                  className="rounded-sm border border-[var(--verdor-lapis)]/30 bg-[var(--verdor-lapis)]/10 px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--verdor-lapis)]"
                >
                  {t('market.installed.readonlyExternalBadge')}
                </span>
              ) : null}
              {mktName ? (
                <span className="text-[11px] text-muted-foreground/85">
                  {t('market.installed.fromMarket', { name: mktName })}
                </span>
              ) : null}
              {updateInfo?.yanked ? (
                <span className="rounded-sm border border-destructive/35 bg-destructive/10 px-1.5 py-0.5 text-[10.5px] font-medium text-destructive">
                  {t('market.installed.securityYanked')}
                </span>
              ) : updateInfo?.updateAvailable ? (
                <span className="inline-flex items-center gap-1 rounded-sm border border-emphasis/35 bg-emphasis/10 px-1.5 py-0.5 text-[10.5px] font-medium text-emphasis">
                  <ArrowUpCircle className="size-3" strokeWidth={1.75} />
                  <span>{t('market.installed.newVersion', { version: updateInfo.latestVersion })}</span>
                </span>
              ) : null}
            </div>
            {plugin.description ? (
              <p className="truncate text-[12px] text-muted-foreground">{plugin.description}</p>
            ) : null}
            {bundleSummary ? (
              <div className="text-[11px] text-muted-foreground/85">
                {t('market.installed.includesSummary', { summary: bundleSummary })}
              </div>
            ) : null}
            {isReadonlyExternal ? (
              <div className="text-[11px] text-muted-foreground/85">
                {t('market.installed.readonlyExternalNote')}
              </div>
            ) : null}
            {needsExternalApproval && plugin.workspaceRoot ? (
              <div className="text-[11px] text-[var(--verdor-amber)]">
                {t('market.installed.workspaceDefaultDenyHint')}
              </div>
            ) : null}
            {plugin.hasNativeHooks ? (
              <div
                data-slot="market-hooks-skipped-hint"
                className="text-[11px] text-muted-foreground"
              >
                {t('market.installed.hooksSkippedHint')}
              </div>
            ) : null}
            {shadowedText ? (
              <div
                data-slot="market-shadowed-notice"
                className="text-[11px] text-muted-foreground/85"
              >
                {t('market.installed.shadowedNotice', { ecosystems: shadowedText })}
              </div>
            ) : null}
          </div>
        </div>

        <div
          className="flex shrink-0 items-center gap-2.5"
          onClick={(event) => event.stopPropagation()}
        >
          {isReadonlyExternal ? (
            needsExternalApproval ? (
              <Button
                type="button"
                size="sm"
                disabled={!pluginsEnabled || isExternalBusy}
                data-slot="market-external-review-confirm-btn"
                onClick={() =>
                  void handleExternalCapabilityDecision(
                    {
                      originKey: resolvedOriginKey,
                      workspaceRoot: plugin.workspaceRoot || '',
                      capabilityKind: 'plugin',
                      originEcosystem: resolvedOriginEco,
                      expectedSourceSha256: plugin.sourceSha256 || '',
                      approved: true,
                      enabled: true,
                    },
                    plugin.displayName || plugin.pluginId,
                    'approve',
                  )
                }
                className="border border-[var(--verdor-amber)]/45 bg-[var(--verdor-amber)]/15 text-[var(--verdor-amber)] hover:bg-[var(--verdor-amber)]/25"
              >
                {isExternalBusy ? <Loader2 className="size-3 animate-spin" strokeWidth={1.75} /> : null}
                <span>{t('market.installed.reviewAndConfirm')}</span>
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!pluginsEnabled || isExternalBusy}
                data-slot="market-external-toggle-btn"
                onClick={() =>
                  void handleExternalCapabilityDecision(
                    {
                      originKey: resolvedOriginKey,
                      workspaceRoot: plugin.workspaceRoot || '',
                      capabilityKind: 'plugin',
                      originEcosystem: resolvedOriginEco,
                      expectedSourceSha256: plugin.sourceSha256 || '',
                      enabled: !externalEnabled,
                    },
                    plugin.displayName || plugin.pluginId,
                    externalEnabled ? 'disable' : 'enable',
                  )
                }
              >
                {isExternalBusy ? <Loader2 className="size-3 animate-spin" strokeWidth={1.75} /> : null}
                <span>
                  {externalEnabled
                    ? t('market.installed.disableInVerdor')
                    : t('market.installed.enableInVerdor')}
                </span>
              </Button>
            )
          ) : (
            <SettingsSwitch
              checked={plugin.enabled}
              disabled={
                !pluginsEnabled ||
                togglingPluginId === plugin.pluginId ||
                (plugin.source === 'builtin' &&
                  !plugin.enabled &&
                  plugin.lastError.toLowerCase().includes('disabled by settings.json'))
              }
              ariaLabel={t('market.installed.togglePluginAria', { name: plugin.displayName || plugin.pluginId })}
              onCheckedChange={(checked) => void handleTogglePlugin(plugin, checked)}
            />
          )}
        </div>
      </div>
    );
  };

  return (
    <div data-slot="market-installed-view" className="space-y-5">
      {/* 二级子页签 + 更新/刷新动作栏 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl
          role="tablist"
          tone="bordered"
          ariaLabel={t('market.installed.subtabsAria')}
          dataSlot="market-installed-subtabs"
          value={activeTab}
          onChange={onChangeTab}
          className="gap-0.5 border-border"
          itemClassName="h-7 min-h-0 py-0"
          options={subTabs.map((tab) => ({
            value: tab.id,
            dataSlot: `market-installed-tab-${tab.id}`,
            label: (
              <>
                <span>{tab.label}</span>
                <span className="tabular rounded-full bg-secondary px-1.5 py-0.5 font-mono text-[10.5px] leading-none text-muted-foreground">
                  {tab.count}
                </span>
                {tab.alertDot ? (
                  <span
                    aria-label={t('market.installed.untrustedDotAria')}
                    className="size-1.5 shrink-0 rounded-full bg-[var(--verdor-amber)]"
                  />
                ) : null}
              </>
            ),
          }))}
        />

        <div className="flex flex-wrap items-center gap-1.5">
          {updatableCount > 0 ? (
            <AsyncActionButton
              size="sm"
              loading={batchUpdating}
              loadingText={t('market.installed.updatingAll')}
              data-slot="market-update-all-btn"
              onClick={handleUpdateAll}
            >
              <ArrowUpCircle className="size-3.5" strokeWidth={1.75} />
              <span>{t('market.installed.updateAll', { count: updatableCount })}</span>
            </AsyncActionButton>
          ) : null}
          <AsyncActionButton
            variant="outline"
            size="sm"
            loading={updatesChecking}
            loadingText={t('market.installed.checkingUpdates')}
            data-slot="market-check-updates-btn"
            onClick={() => checkUpdates()}
          >
            <ArrowUpCircle className="size-3.5" strokeWidth={1.75} />
            <span>{t('market.installed.checkUpdates')}</span>
          </AsyncActionButton>
          <AsyncActionButton
            variant="outline"
            size="sm"
            loading={anyLoading}
            loadingText={t('market.installed.refreshing')}
            onClick={handleRefreshAll}
          >
            <RefreshCw className="size-3.5" strokeWidth={1.75} />
            <span>{t('market.installed.refresh')}</span>
          </AsyncActionButton>
        </div>
      </div>

      {/* 本地快捷过滤输入 */}
      {totalInstalledCount > 0 ? (
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground"
            strokeWidth={1.75}
          />
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder={t('market.installed.filterPlaceholder')}
            aria-label={t('market.installed.filterAria')}
            data-slot="market-installed-search"
            className="h-9 w-full rounded-lg border border-border/85 bg-card pr-8 pl-8.5 text-[12.5px] text-foreground placeholder:text-muted-foreground/75 select-text tx-fast focus:border-primary/70 focus:outline-none"
          />
          {filterText ? (
            <button
              type="button"
              aria-label={t('market.installed.clearFilter')}
              onClick={() => setFilterText('')}
              className="absolute top-1/2 right-2 inline-flex size-5 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <X className="size-3.5" strokeWidth={1.75} />
            </button>
          ) : null}
        </div>
      ) : null}

      {/* M6 / design/0087：插件宿主停用时在顶部呈现统一提示横幅并锁定全部子栏开关 */}
      {!pluginsEnabled && !pluginsUnimplemented ? (
        <div
          role="status"
          data-slot="market-plugins-disabled-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--verdor-amber)]/35 bg-[var(--verdor-amber)]/8 px-4 py-3 text-[12.5px]"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <AlertTriangle
              className="mt-0.5 size-4 shrink-0 text-[var(--verdor-amber)]"
              strokeWidth={1.75}
            />
            <div className="min-w-0 space-y-0.5">
              <div className="font-semibold text-foreground">
                {t('market.installed.disabledBannerTitle')}
              </div>
              <p className="text-[12px] text-muted-foreground">
                {t('market.installed.disabledBannerDesc')}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-slot="market-disabled-open-settings-btn"
            onClick={handleOpenMarketplaceSettings}
            className="shrink-0"
          >
            <Settings className="size-3.5" strokeWidth={1.75} />
            <span>{t('market.installed.openSettingsAction')}</span>
          </Button>
        </div>
      ) : null}

      {/* 单行紧凑琥珀待信任提醒条 */}
      {(showVerdorPlugins || showAgentPlugins) && untrustedPlugins.length > 0 ? (
        <section
          data-slot="market-untrusted-plugins-group"
          className="space-y-2.5 rounded-lg border border-[var(--verdor-amber)]/35 bg-[var(--verdor-amber)]/8 px-3.5 py-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <div className="flex min-w-0 items-center gap-2">
              <ShieldAlert
                className="size-4 shrink-0 text-[var(--verdor-amber)]"
                strokeWidth={1.75}
              />
              <span className="font-semibold text-foreground">
                {t('market.installed.untrustedBannerTitle', { count: untrustedPlugins.length })}
              </span>
              <span className="truncate text-[11.5px] text-muted-foreground">
                {t('market.installed.untrustedBannerDesc')}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-slot="market-untrusted-review-btn"
                onClick={() => setTrustExpanded((v) => !v)}
              >
                <span>
                  {trustExpanded
                    ? t('market.installed.collapseReview')
                    : t('market.installed.reviewNow')}
                </span>
                {trustExpanded ? (
                  <ChevronUp className="size-3.5" strokeWidth={1.75} />
                ) : (
                  <ChevronDown className="size-3.5" strokeWidth={1.75} />
                )}
              </Button>
            </div>
          </div>

          {trustExpanded ? (
            <div className="space-y-2 border-t border-[var(--verdor-amber)]/25 pt-2.5">
              {untrustedPlugins.map((plugin) => (
                <PluginTrustCard
                  key={`untrusted:${plugin.pluginId}:${plugin.workspaceRoot}`}
                  plugin={plugin}
                />
              ))}
            </div>
          ) : null}
        </section>
      ) : null}

      {/* 区块 1：Claude / Codex 完整插件 */}
      {showAgentPlugins ? (
        <section data-slot="market-installed-agent-plugins" className="space-y-2.5">
          {activeTab === 'all' && agentPlugins.length > 0 ? (
            <div className="flex items-center justify-between px-0.5">
              <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-foreground">
                <Boxes className="size-3.5 text-[var(--verdor-lapis)]" strokeWidth={1.75} />
                <span>{t('market.installed.tabs.agent_plugins')}</span>
                <span className="tabular font-mono text-[11px] font-normal text-muted-foreground">
                  {agentPlugins.length}
                </span>
              </div>
              <button
                type="button"
                onClick={() => onOpenAddWizard({ track: 'verdor_plugin', pluginSubTab: 'scan' })}
                className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--verdor-lapis)] tx-fast cursor-pointer hover:underline"
              >
                <Plus className="size-3" strokeWidth={1.75} />
                <span>{t('market.installed.importBundlePlugin')}</span>
              </button>
            </div>
          ) : null}

          {agentPlugins.length === 0 ? (
            activeTab === 'agent_plugins' ? (
              <EmptyState
                bordered
                icon={<Boxes className="size-5 text-[var(--verdor-lapis)]" strokeWidth={1.75} />}
                title={
                  normalizedQuery
                    ? t('market.installed.emptyAgentFiltered')
                    : t('market.installed.emptyAgent')
                }
                description={t('market.installed.emptyAgentDesc')}
                action={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onOpenAddWizard({ track: 'verdor_plugin', pluginSubTab: 'scan' })}
                  >
                    <Download className="size-3.5" strokeWidth={1.75} />
                    <span>{t('market.installed.importAgentPlugin')}</span>
                  </Button>
                }
              />
            ) : null
          ) : (
            <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
              {agentPlugins.map((plugin) => renderPluginRow(plugin, true))}
            </div>
          )}
        </section>
      ) : null}

      {/* 区块 2：Verdor 插件 */}
      {showVerdorPlugins ? (
        <section data-slot="market-installed-plugins" className="space-y-2.5">
          {activeTab === 'all' && verdorPlugins.length > 0 ? (
            <div className="flex items-center justify-between px-0.5">
              <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-foreground">
                <Puzzle className="size-3.5 text-emphasis" strokeWidth={1.75} />
                <span>{t('market.installed.tabs.plugins')}</span>
                <span className="tabular font-mono text-[11px] font-normal text-muted-foreground">
                  {verdorPlugins.length}
                </span>
              </div>
              <button
                type="button"
                onClick={() => onOpenAddWizard({ track: 'verdor_plugin', pluginSubTab: 'git' })}
                className="inline-flex items-center gap-1 text-[11.5px] font-medium text-emphasis tx-fast cursor-pointer hover:underline"
              >
                <Plus className="size-3" strokeWidth={1.75} />
                <span>{t('market.installed.importPlugin')}</span>
              </button>
            </div>
          ) : null}

          {pluginsUnimplemented ? (
            <div
              role="status"
              className="flex items-start gap-2 rounded-lg border border-[var(--verdor-amber)]/35 bg-[var(--verdor-amber)]/10 px-3.5 py-2.5 text-[12.5px] text-foreground"
            >
              <AlertTriangle
                className="mt-0.5 size-4 shrink-0 text-[var(--verdor-amber)]"
                strokeWidth={1.75}
              />
              <span>{t('market.installed.pluginsUnimplemented')}</span>
            </div>
          ) : verdorPlugins.length === 0 ? (
            activeTab === 'plugins' ? (
              <EmptyState
                bordered
                icon={<Puzzle className="size-5 text-emphasis" strokeWidth={1.75} />}
                title={
                  normalizedQuery
                    ? t('market.installed.emptyVerdorFiltered')
                    : t('market.installed.emptyVerdor')
                }
                description={t('market.installed.emptyVerdorDesc')}
              />
            ) : null
          ) : (
            <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
              {verdorPlugins.map((plugin) => renderPluginRow(plugin, false))}
            </div>
          )}
        </section>
      ) : null}

      {/* 区块 3：MCP 工具服务 */}
      {showMcp ? (
        <section data-slot="market-installed-mcp" className="space-y-2.5">
          {activeTab === 'all' && filteredMcpServers.length > 0 ? (
            <div className="flex items-center justify-between px-0.5">
              <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-foreground">
                <Plug className="size-3.5 text-[var(--verdor-lapis)]" strokeWidth={1.75} />
                <span>{t('market.installed.tabs.mcp')}</span>
                <span className="tabular font-mono text-[11px] font-normal text-muted-foreground">
                  {filteredMcpServers.length}
                </span>
              </div>
              <button
                type="button"
                onClick={() => onOpenAddWizard({ track: 'agent_capability', agentSubTab: 'mcp' })}
                className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--verdor-lapis)] tx-fast cursor-pointer hover:underline"
              >
                <Plus className="size-3" strokeWidth={1.75} />
                <span>{t('market.installed.connectMcp')}</span>
              </button>
            </div>
          ) : null}

          {mcpUnsupported ? (
            activeTab === 'mcp' ? (
              <EmptyState
                bordered
                icon={<Plug className="size-5 text-[var(--verdor-lapis)]" strokeWidth={1.75} />}
                title={t('market.installed.mcpUnsupportedTitle')}
                description={t('market.installed.mcpUnsupportedDesc')}
              />
            ) : null
          ) : mcpError ? (
            <div
              role="alert"
              className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/8 px-4 py-3 text-[12.5px] text-foreground"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-destructive">{t('market.installed.mcpLoadError')}</span>
                <Button type="button" variant="outline" size="sm" onClick={() => void loadMcpServers()}>
                  {t('market.discover.retry')}
                </Button>
              </div>
            </div>
          ) : mcpLoading && mcpServers.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-10 text-[13px] text-muted-foreground">
              <Loader2 className="size-4 animate-spin text-emphasis" strokeWidth={1.75} />
              <span>{t('market.installed.mcpLoading')}</span>
            </div>
          ) : filteredMcpServers.length === 0 ? (
            activeTab === 'mcp' ? (
              <EmptyState
                bordered
                icon={<Plug className="size-5 text-[var(--verdor-lapis)]" strokeWidth={1.75} />}
                title={
                  normalizedQuery
                    ? t('market.installed.emptyMcpFiltered')
                    : t('market.installed.emptyMcp')
                }
                description={t('market.installed.emptyMcpDesc')}
                action={
                  <Button
                    type="button"
                    size="sm"
                    data-slot="market-empty-add-mcp-btn"
                    onClick={() => onOpenAddWizard({ track: 'agent_capability', agentSubTab: 'mcp' })}
                  >
                    <Plus className="size-3.5" strokeWidth={1.75} />
                    <span>{t('market.installed.connectMcpBtn')}</span>
                  </Button>
                }
              />
            ) : null
          ) : (
            <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
              {filteredMcpServers.map((server) => {
                const statusMeta = getMcpStatusMeta(server);
                const isSelected =
                  (selection?.kind === 'mcp' || selection?.kind === 'mcp_edit') &&
                  selection.name === server.name;
                const isPluginManaged = server.originKind === 'plugin';
                const isReadonlyExternal = Boolean(server.readonlyExternal);
                const needsExternalApproval = isExternalNeedsApproval(
                  server.readonlyExternal,
                  server.approvalState,
                );
                const externalEnabled = isExternalCapabilityEnabled(
                  server.approvalState,
                  server.enabled,
                );
                const resolvedOriginEco = (server.originEcosystem || '').trim() || 'claude_code';
                const resolvedOriginKey =
                  (server.originKey || '').trim() || `mcp:${resolvedOriginEco}:${server.name}`;
                const mcpWorkspaceRoot = server.originScope === 'workspace' ? workspaceRoot : '';
                const shadowedText = formatShadowedEcosystemsLabel(server.shadowedEcosystems);
                const isExternalBusy = externalDecisionBusyKey === resolvedOriginKey;
                const isReconnecting = reconnectingMcpName === server.name;

                return (
                  <div
                    key={server.name}
                    data-slot="market-mcp-row"
                    data-mcp-name={server.name}
                    data-readonly-external={isReadonlyExternal ? 'true' : 'false'}
                    onClick={() => onSelect({ kind: 'mcp', name: server.name })}
                    className={cn(
                      'flex items-center justify-between gap-3 px-4 py-3 tx-fast cursor-pointer',
                      isSelected ? 'bg-emphasis/8' : 'hover:bg-accent/45',
                    )}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          aria-hidden="true"
                          className={cn('size-2 shrink-0 rounded-full', statusMeta.dotClass)}
                        />
                        <span className="truncate text-[13.5px] font-medium text-foreground">
                          {server.name}
                        </span>
                        <span className={cn('text-[11.5px] font-medium', statusMeta.textClass)}>
                          {statusMeta.label}
                        </span>
                        <span className="rounded-sm bg-secondary px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                          {formatMcpTransportLabel(server.transport)}
                        </span>
                        {isReadonlyExternal ? (
                          <span
                            data-slot="market-readonly-external-badge"
                            className="rounded-sm border border-[var(--verdor-lapis)]/30 bg-[var(--verdor-lapis)]/10 px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--verdor-lapis)]"
                          >
                            {t('market.installed.readonlyExternalBadge')}
                          </span>
                        ) : null}
                        {server.originEcosystem ? (
                          <span className="rounded-sm bg-secondary px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                            {formatEcosystemDisplayName(server.originEcosystem)}
                          </span>
                        ) : null}
                        {isPluginManaged ? (
                          <span className="text-[11px] text-emphasis">
                            {t('market.installed.managedByPlugin', {
                              name: server.sourcePluginId || t('market.installed.extensionFallback'),
                            })}
                          </span>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-muted-foreground">
                        <span className="inline-flex items-center gap-1 tabular">
                          <Wrench className="size-3" strokeWidth={1.75} />
                          <span>{t('market.installed.availableToolsCount', { count: server.toolCount })}</span>
                        </span>
                        {server.lastError ? (
                          <span className="truncate text-destructive">
                            {presentError(server.lastError).message}
                          </span>
                        ) : null}
                      </div>

                      {isReadonlyExternal ? (
                        <div className="text-[11px] text-muted-foreground/85">
                          {t('market.installed.readonlyExternalNote')}
                        </div>
                      ) : null}
                      {needsExternalApproval && server.originScope === 'workspace' ? (
                        <div className="text-[11px] text-[var(--verdor-amber)]">
                          {t('market.installed.workspaceDefaultDenyHint')}
                        </div>
                      ) : null}
                      {shadowedText ? (
                        <div
                          data-slot="market-shadowed-notice"
                          className="text-[11px] text-muted-foreground/85"
                        >
                          {t('market.installed.shadowedNotice', { ecosystems: shadowedText })}
                        </div>
                      ) : null}
                    </div>

                    <div
                      className="flex shrink-0 items-center gap-2"
                      onClick={(event) => event.stopPropagation()}
                    >
                      {isReadonlyExternal ? (
                        needsExternalApproval ? (
                          <Button
                            type="button"
                            size="sm"
                            disabled={!pluginsEnabled || isExternalBusy}
                            data-slot="market-external-review-confirm-btn"
                            onClick={() =>
                              void handleExternalCapabilityDecision(
                                {
                                  originKey: resolvedOriginKey,
                                  workspaceRoot: mcpWorkspaceRoot,
                                  capabilityKind: 'mcp',
                                  originEcosystem: resolvedOriginEco,
                                  expectedSourceSha256: server.sourceSha256 || '',
                                  approved: true,
                                  enabled: true,
                                },
                                server.name,
                                'approve',
                              )
                            }
                            className="border border-[var(--verdor-amber)]/45 bg-[var(--verdor-amber)]/15 text-[var(--verdor-amber)] hover:bg-[var(--verdor-amber)]/25"
                          >
                            {isExternalBusy ? (
                              <Loader2 className="size-3 animate-spin" strokeWidth={1.75} />
                            ) : null}
                            <span>{t('market.installed.reviewAndConfirm')}</span>
                          </Button>
                        ) : (
                          <>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={!pluginsEnabled || isReconnecting || !externalEnabled}
                              data-slot={`market-mcp-reconnect-${server.name}`}
                              onClick={() => void handleReconnectMcp(server.name)}
                            >
                              <RefreshCw
                                className={cn('size-3.5', isReconnecting && 'animate-spin')}
                                strokeWidth={1.75}
                              />
                              <span>
                                {isReconnecting
                                  ? t('market.installed.reconnecting')
                                  : t('market.installed.reconnect')}
                              </span>
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={!pluginsEnabled || isExternalBusy}
                              data-slot="market-external-toggle-btn"
                              onClick={() =>
                                void handleExternalCapabilityDecision(
                                  {
                                    originKey: resolvedOriginKey,
                                    workspaceRoot: mcpWorkspaceRoot,
                                    capabilityKind: 'mcp',
                                    originEcosystem: resolvedOriginEco,
                                    expectedSourceSha256: server.sourceSha256 || '',
                                    enabled: !externalEnabled,
                                  },
                                  server.name,
                                  externalEnabled ? 'disable' : 'enable',
                                )
                              }
                            >
                              {isExternalBusy ? (
                                <Loader2 className="size-3 animate-spin" strokeWidth={1.75} />
                              ) : null}
                              <span>
                                {externalEnabled
                                  ? t('market.installed.disableInVerdor')
                                  : t('market.installed.enableInVerdor')}
                              </span>
                            </Button>
                          </>
                        )
                      ) : (
                        <>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={!pluginsEnabled || isReconnecting || !server.enabled}
                            data-slot={`market-mcp-reconnect-${server.name}`}
                            onClick={() => void handleReconnectMcp(server.name)}
                          >
                            <RefreshCw
                              className={cn('size-3.5', isReconnecting && 'animate-spin')}
                              strokeWidth={1.75}
                            />
                            <span>
                              {isReconnecting
                                ? t('market.installed.reconnecting')
                                : t('market.installed.reconnect')}
                            </span>
                          </Button>

                          {!isPluginManaged ? (
                            <SettingsSwitch
                              checked={server.enabled}
                              disabled={!pluginsEnabled || togglingMcpName === server.name}
                              ariaLabel={t('market.installed.toggleMcpAria', { name: server.name })}
                              onCheckedChange={(checked) => void handleToggleMcp(server, checked)}
                            />
                          ) : null}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : null}

      {/* 区块 4：独立技能（插件自带技能默认收口于折叠区，避免刷屏） */}
      {showSkills ? (
        <section data-slot="market-installed-skills" className="space-y-3">
          {activeTab === 'all' && (standaloneSkills.length > 0 || bundledPluginSkills.length > 0) ? (
            <div className="flex items-center justify-between px-0.5">
              <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-foreground">
                <BookOpen className="size-3.5 text-[var(--verdor-lapis)]" strokeWidth={1.75} />
                <span>{t('market.installed.tabs.skills')}</span>
                <span className="tabular font-mono text-[11px] font-normal text-muted-foreground">
                  {standaloneSkills.length}
                </span>
              </div>
              <button
                type="button"
                onClick={() => onOpenAddWizard({ track: 'agent_capability', agentSubTab: 'skill' })}
                className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--verdor-lapis)] tx-fast cursor-pointer hover:underline"
              >
                <Plus className="size-3" strokeWidth={1.75} />
                <span>{t('market.installed.importStandaloneSkill')}</span>
              </button>
            </div>
          ) : null}

          {skillsError ? (
            <div
              role="alert"
              className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/8 px-4 py-3 text-[12.5px] text-foreground"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-destructive">{t('market.installed.skillsLoadError')}</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void loadSkills(workspaceRoot)}
                >
                  {t('market.discover.retry')}
                </Button>
              </div>
            </div>
          ) : skillsLoading && skills.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-10 text-[13px] text-muted-foreground">
              <Loader2 className="size-4 animate-spin text-emphasis" strokeWidth={1.75} />
              <span>{t('market.installed.skillsLoading')}</span>
            </div>
          ) : standaloneSkills.length === 0 && bundledPluginSkills.length === 0 ? (
            activeTab === 'skills' ? (
              <EmptyState
                bordered
                icon={<BookOpen className="size-5 text-[var(--verdor-lapis)]" strokeWidth={1.75} />}
                title={
                  normalizedQuery
                    ? t('market.installed.emptySkillsFiltered')
                    : t('market.installed.emptySkills')
                }
                description={t('market.installed.emptySkillsDesc')}
                action={
                  <Button
                    type="button"
                    size="sm"
                    onClick={() =>
                      onOpenAddWizard({ track: 'agent_capability', agentSubTab: 'skill' })
                    }
                  >
                    <Plus className="size-3.5" strokeWidth={1.75} />
                    <span>{t('market.installed.importStandaloneSkill')}</span>
                  </Button>
                }
              />
            ) : null
          ) : (
            <>
              {standaloneSkillGroups.map((group) => (
                <div key={group.id} className="space-y-2">
                  <div className="flex items-center justify-between px-0.5 text-[11.5px] font-medium text-muted-foreground">
                    <span>{group.label}</span>
                    <span className="tabular font-mono text-[11px]">
                      {t('market.installed.itemCount', { count: group.items.length })}
                    </span>
                  </div>
                  <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
                    {group.items.map((skill: SkillInfo__Output) => {
                      const isSelected =
                        selection?.kind === 'skill' &&
                        selection.name === skill.name &&
                        selection.scope === skill.scope;
                      const isReadonlyExternal = Boolean(skill.readonlyExternal);
                      const needsExternalApproval = isExternalNeedsApproval(
                        skill.readonlyExternal,
                        skill.discoveryApprovalState,
                      );
                      const externalEnabled = isExternalCapabilityEnabled(
                        skill.discoveryApprovalState,
                        skill.enabled,
                      );
                      const resolvedOriginEco =
                        (skill.originEcosystem || '').trim() || 'claude_code';
                      const resolvedOriginKey =
                        (skill.originKey || '').trim() ||
                        `skill:${resolvedOriginEco}:${skill.name}`;
                      const skillScopeLower = (skill.originScope || skill.scope || '')
                        .trim()
                        .toLowerCase();
                      const skillWorkspaceRoot =
                        skillScopeLower === 'workspace' || skillScopeLower === 'project'
                          ? workspaceRoot
                          : '';
                      const shadowedText = formatShadowedEcosystemsLabel(skill.shadowedEcosystems);
                      const isExternalBusy = externalDecisionBusyKey === resolvedOriginKey;
                      const openSkillDetail = () =>
                        onSelect({
                          kind: 'skill',
                          name: skill.name,
                          scope: skill.scope,
                          path: skill.path,
                        });

                      return (
                        <div
                          key={`${skill.scope}:${skill.name}:${skill.path}`}
                          role="button"
                          tabIndex={0}
                          data-slot="market-skill-row"
                          data-skill-name={skill.name}
                          data-readonly-external={isReadonlyExternal ? 'true' : 'false'}
                          onClick={openSkillDetail}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              openSkillDetail();
                            }
                          }}
                          className={cn(
                            'flex w-full items-start justify-between gap-3 px-4 py-3 text-left tx-fast cursor-pointer',
                            isSelected ? 'bg-emphasis/8' : 'hover:bg-accent/45',
                          )}
                        >
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <BookOpen
                                className="size-3.5 shrink-0 text-[var(--verdor-lapis)]"
                                strokeWidth={1.75}
                              />
                              <span className="truncate text-[13.5px] font-medium text-foreground">
                                {skill.name || t('market.installed.unnamedSkill')}
                              </span>
                              <span className="rounded-sm bg-secondary px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                                {formatSkillScopeLabel(skill)}
                              </span>
                              {isReadonlyExternal ? (
                                <span
                                  data-slot="market-readonly-external-badge"
                                  className="rounded-sm border border-[var(--verdor-lapis)]/30 bg-[var(--verdor-lapis)]/10 px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--verdor-lapis)]"
                                >
                                  {t('market.installed.readonlyExternalBadge')}
                                </span>
                              ) : null}
                            </div>
                            {skill.description ? (
                              <p className="line-clamp-2 text-[12px] leading-relaxed text-muted-foreground">
                                {skill.description}
                              </p>
                            ) : null}
                            {isReadonlyExternal ? (
                              <div className="text-[11px] text-muted-foreground/85">
                                {t('market.installed.readonlyExternalNote')}
                              </div>
                            ) : null}
                            {shadowedText ? (
                              <div
                                data-slot="market-shadowed-notice"
                                className="text-[11px] text-muted-foreground/85"
                              >
                                {t('market.installed.shadowedNotice', { ecosystems: shadowedText })}
                              </div>
                            ) : null}
                          </div>

                          {isReadonlyExternal ? (
                            <div
                              className="flex shrink-0 items-center gap-2"
                              onClick={(event) => event.stopPropagation()}
                              onKeyDown={(event) => event.stopPropagation()}
                            >
                              {needsExternalApproval ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  disabled={!pluginsEnabled || isExternalBusy}
                                  data-slot="market-external-review-confirm-btn"
                                  onClick={() =>
                                    void handleExternalCapabilityDecision(
                                      {
                                        originKey: resolvedOriginKey,
                                        workspaceRoot: skillWorkspaceRoot,
                                        capabilityKind: 'skill',
                                        originEcosystem: resolvedOriginEco,
                                        expectedSourceSha256: skill.sourceSha256 || '',
                                        approved: true,
                                        enabled: true,
                                      },
                                      skill.name || t('market.installed.unnamedSkill'),
                                      'approve',
                                    )
                                  }
                                  className="border border-[var(--verdor-amber)]/45 bg-[var(--verdor-amber)]/15 text-[var(--verdor-amber)] hover:bg-[var(--verdor-amber)]/25"
                                >
                                  {isExternalBusy ? (
                                    <Loader2 className="size-3 animate-spin" strokeWidth={1.75} />
                                  ) : null}
                                  <span>{t('market.installed.reviewAndConfirm')}</span>
                                </Button>
                              ) : (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={!pluginsEnabled || isExternalBusy}
                                  data-slot="market-external-toggle-btn"
                                  onClick={() =>
                                    void handleExternalCapabilityDecision(
                                      {
                                        originKey: resolvedOriginKey,
                                        workspaceRoot: skillWorkspaceRoot,
                                        capabilityKind: 'skill',
                                        originEcosystem: resolvedOriginEco,
                                        expectedSourceSha256: skill.sourceSha256 || '',
                                        enabled: !externalEnabled,
                                      },
                                      skill.name || t('market.installed.unnamedSkill'),
                                      externalEnabled ? 'disable' : 'enable',
                                    )
                                  }
                                >
                                  {isExternalBusy ? (
                                    <Loader2 className="size-3 animate-spin" strokeWidth={1.75} />
                                  ) : null}
                                  <span>
                                    {externalEnabled
                                      ? t('market.installed.disableInVerdor')
                                      : t('market.installed.enableInVerdor')}
                                  </span>
                                </Button>
                              )}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}

              {/* 伴生于完整插件内部的技能默认收口在折叠提示条内 */}
              {bundledPluginSkills.length > 0 ? (
                <div
                  data-slot="market-bundled-skills-summary"
                  className="rounded-xl border border-border/80 bg-muted/25 px-3.5 py-2.5"
                >
                  <button
                    type="button"
                    onClick={() => setPluginSkillsExpanded((v) => !v)}
                    className="flex w-full items-center justify-between gap-2 text-left text-[12px] text-muted-foreground tx-fast cursor-pointer hover:text-foreground"
                  >
                    <span>
                      {t('market.installed.bundledSkillsLead')}{' '}
                      <strong className="font-semibold text-foreground">{bundledPluginSkills.length}</strong>{' '}
                      {t('market.installed.bundledSkillsTail')}
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-1 text-[11.5px] font-medium text-emphasis">
                      <span>
                        {pluginSkillsExpanded
                          ? t('market.installed.collapse')
                          : t('market.installed.expandToView')}
                      </span>
                      {pluginSkillsExpanded ? (
                        <ChevronUp className="size-3.5" strokeWidth={1.75} />
                      ) : (
                        <ChevronDown className="size-3.5" strokeWidth={1.75} />
                      )}
                    </span>
                  </button>

                  {pluginSkillsExpanded ? (
                    <div className="mt-2.5 divide-y divide-border/80 overflow-hidden rounded-lg border border-border bg-card">
                      {bundledPluginSkills.map((skill) => (
                        <div
                          key={`bundled:${skill.scope}:${skill.name}:${skill.path}`}
                          className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              onSelect({
                                kind: 'skill',
                                name: skill.name,
                                scope: skill.scope,
                                path: skill.path,
                              })
                            }
                            className="min-w-0 flex-1 text-left tx-fast cursor-pointer hover:opacity-85"
                          >
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-[12.5px] font-medium text-foreground">
                                {skill.name}
                              </span>
                              <span className="rounded-sm bg-secondary px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                                {formatSkillScopeLabel(skill)}
                              </span>
                            </div>
                            {skill.description ? (
                              <p className="mt-0.5 truncate text-[11.5px] text-muted-foreground">
                                {skill.description}
                              </p>
                            ) : null}
                          </button>
                          {skill.sourcePluginId ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                onSelect({ kind: 'plugin', pluginId: skill.sourcePluginId })
                              }
                            >
                              {t('market.installed.viewOwnerPlugin')}
                            </Button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </section>
      ) : null}

      {/* 「全部」视图完全为空时的统一引导空态 */}
      {activeTab === 'all' &&
      totalInstalledCount === 0 &&
      !anyLoading &&
      !pluginsUnimplemented ? (
        <EmptyState
          bordered
          icon={<Puzzle className="size-5 text-emphasis" strokeWidth={1.75} />}
          title={t('market.installed.emptyAllTitle')}
          description={t('market.installed.emptyAllDesc')}
          action={
            <Button type="button" size="sm" onClick={() => onOpenAddWizard()}>
              <Plus className="size-3.5" strokeWidth={1.75} />
              <span>{t('market.installed.addOrImportExtension')}</span>
            </Button>
          }
        />
      ) : null}
    </div>
  );
};
MarketInstalledView.displayName = 'MarketInstalledView';

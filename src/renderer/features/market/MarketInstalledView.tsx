/**
 * `[Renderer]` 市场 v2 左侧画布「已安装」视图：双体系分栏、单行紧凑待信任提醒条、批量安全更新与来源溯源（`design/0037` v2）。
 */

import * as React from 'react';
import { presentError } from '@/lib/presentError';
import {
  AlertTriangle,
  ArrowUpCircle,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Download,
  Loader2,
  Plug,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
  ShieldAlert,
  Wrench,
  X,
} from 'lucide-react';
import type { McpServerSummaryDto, PluginInfoDto, SkillInfo__Output } from '@shared/types/index';
import { AsyncActionButton, EmptyState } from '@/components/common';
import { Button } from '@/components/ui/button';
import { PluginTrustCard } from '@/features/plugins';
import { SettingsSwitch } from '@/features/settings/components/SettingRow';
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
  formatExternalEcosystemLabel,
  formatMcpTransportLabel,
  formatRuntimeKindLabel,
  formatSkillScopeLabel,
  getMcpStatusMeta,
  groupSkillsByOrigin,
  isUntrustedPlugin,
} from './marketHelpers';

// ==============================
// 导出属性契约与组件实现
// ==============================

export interface MarketInstalledViewProps {
  /** 当前激活的子页签（全部 / Verdor 插件 / MCP 服务 / Agent 技能）。 */
  readonly activeTab: MarketInstalledTab;
  /** 切换子页签回调。 */
  readonly onChangeTab: (tab: MarketInstalledTab) => void;
  /** 当前右侧详情选中态。 */
  readonly selection: MarketSelection | null;
  /** 选择条目查看右侧详情回调。 */
  readonly onSelect: (selection: MarketSelection) => void;
  /** 唤起右侧统一「添加 / 导入」双轨向导。 */
  readonly onOpenAddWizard: (opts?: OpenAddWizardOptions) => void;
  /** 当前工作区根路径（供插件与技能刷新）。 */
  readonly workspaceRoot: string;
}

/**
 * `[Renderer]` 市场 v2「已安装」主视图（`全部` / `Verdor 插件` / `MCP 服务` / `Agent 技能`）。
 */
export const MarketInstalledView: React.FC<MarketInstalledViewProps> = ({
  activeTab,
  onChangeTab,
  selection,
  onSelect,
  onOpenAddWizard,
  workspaceRoot,
}) => {
  const pushToast = useUiStore((s) => s.pushToast);

  const plugins = usePluginStore((s) => s.plugins);
  const pluginsEnabled = usePluginStore((s) => s.pluginsEnabled);
  const pluginsLoading = usePluginStore((s) => s.loading);
  const pluginsUnimplemented = usePluginStore((s) => s.unimplemented);
  const refreshPlugins = usePluginStore((s) => s.refreshPlugins);
  const setPluginTrust = usePluginStore((s) => s.setPluginTrust);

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
  const [togglingPluginId, setTogglingPluginId] = React.useState<string | null>(null);
  const [togglingMcpName, setTogglingMcpName] = React.useState<string | null>(null);

  const normalizedQuery = filterText.trim().toLowerCase();

  const untrustedPlugins = React.useMemo(
    () => plugins.filter((p) => isUntrustedPlugin(p)),
    [plugins],
  );
  const trustedPlugins = React.useMemo(
    () =>
      plugins
        .filter((p) => !isUntrustedPlugin(p))
        .filter((p) => {
          if (!normalizedQuery) return true;
          return (
            (p.displayName || '').toLowerCase().includes(normalizedQuery) ||
            p.pluginId.toLowerCase().includes(normalizedQuery) ||
            (p.description || '').toLowerCase().includes(normalizedQuery)
          );
        }),
    [normalizedQuery, plugins],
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

  const filteredSkills = React.useMemo(
    () =>
      skills.filter((sk) => {
        if (!normalizedQuery) return true;
        return (
          (sk.name || '').toLowerCase().includes(normalizedQuery) ||
          (sk.description || '').toLowerCase().includes(normalizedQuery) ||
          (sk.sourcePluginId || '').toLowerCase().includes(normalizedQuery)
        );
      }),
    [normalizedQuery, skills],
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

  const skillGroups = React.useMemo(() => groupSkillsByOrigin(filteredSkills), [filteredSkills]);
  const totalInstalledCount = plugins.length + mcpServers.length + skills.length;

  const handleTogglePlugin = React.useCallback(
    async (plugin: PluginInfoDto, nextEnabled: boolean) => {
      if (togglingPluginId) return;
      if (plugin.permissions.length > 0 && plugin.grantedPermissions.length === 0) {
        pushToast('请先在详情中确认该插件的权限授权', 'warning');
        onSelect({ kind: 'plugin', pluginId: plugin.pluginId });
        return;
      }
      setTogglingPluginId(plugin.pluginId);
      try {
        await setPluginTrust({
          pluginId: plugin.pluginId,
          workspaceRoot: plugin.workspaceRoot,
          manifestHash: plugin.manifestHash,
          trusted: true,
          enabled: nextEnabled,
          grantedPermissions: [...plugin.grantedPermissions],
        });
        pushToast(
          nextEnabled
            ? `已启用「${plugin.displayName || plugin.pluginId}」`
            : `已停用「${plugin.displayName || plugin.pluginId}」`,
        );
        void loadMcpServers();
        void loadSkills(workspaceRoot);
      } catch (err) {
        pushToast(err instanceof Error ? err.message : '切换插件状态失败', 'error');
      } finally {
        setTogglingPluginId(null);
      }
    },
    [loadMcpServers, loadSkills, onSelect, pushToast, setPluginTrust, togglingPluginId, workspaceRoot],
  );

  const handleToggleMcp = React.useCallback(
    async (server: McpServerSummaryDto, nextEnabled: boolean) => {
      if (togglingMcpName) return;
      setTogglingMcpName(server.name);
      try {
        await setMcpServerEnabled(server.name, nextEnabled);
        pushToast(
          nextEnabled ? `已启用 MCP 服务「${server.name}」` : `已停用 MCP 服务「${server.name}」`,
        );
      } catch (err) {
        pushToast(err instanceof Error ? err.message : '切换 MCP 服务状态失败', 'error');
      } finally {
        setTogglingMcpName(null);
      }
    },
    [pushToast, setMcpServerEnabled, togglingMcpName],
  );

  const handleReconnectMcp = React.useCallback(
    async (serverName: string) => {
      try {
        await reconnectMcpServer(serverName);
        pushToast(`已重新探测 MCP 服务「${serverName}」`);
      } catch (err) {
        pushToast(err instanceof Error ? err.message : '重连 MCP 服务失败', 'error');
      }
    },
    [pushToast, reconnectMcpServer],
  );

  const handleUpdateAll = React.useCallback(async () => {
    const res = await updateAllInstalled(workspaceRoot);
    const parts: string[] = [];
    if (res.succeeded > 0) parts.push(`已更新 ${res.succeeded} 项`);
    if (res.needsConfig > 0) parts.push(`${res.needsConfig} 项需在详情中手动确认`);
    if (res.failed > 0) parts.push(`${res.failed} 项更新失败`);
    pushToast(
      parts.length > 0 ? parts.join('，') : '当前暂无可自动更新的扩展',
      res.failed > 0 ? 'warning' : 'info',
    );
  }, [pushToast, updateAllInstalled, workspaceRoot]);

  const handleRefreshAll = React.useCallback(async () => {
    await Promise.allSettled([
      refreshPlugins(workspaceRoot),
      loadMcpServers(),
      loadSkills(workspaceRoot),
    ]);
  }, [loadMcpServers, loadSkills, refreshPlugins, workspaceRoot]);

  const subTabs: ReadonlyArray<{
    readonly id: MarketInstalledTab;
    readonly label: string;
    readonly count: number;
    readonly alertDot?: boolean;
  }> = [
    {
      id: 'all',
      label: '全部',
      count: totalInstalledCount,
      alertDot: untrustedPlugins.length > 0,
    },
    {
      id: 'plugins',
      label: 'Verdor 插件',
      count: plugins.length,
      alertDot: untrustedPlugins.length > 0,
    },
    { id: 'mcp', label: 'MCP 服务', count: mcpServers.length },
    { id: 'skills', label: 'Agent 技能', count: skills.length },
  ];

  const showPlugins = activeTab === 'all' || activeTab === 'plugins';
  const showMcp = activeTab === 'all' || activeTab === 'mcp';
  const showSkills = activeTab === 'all' || activeTab === 'skills';
  const anyLoading = pluginsLoading || mcpLoading || skillsLoading;

  return (
    <div data-slot="market-installed-view" className="space-y-4">
      {/* 二级子页签 + 更新/刷新动作栏 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="已安装扩展分类"
          data-slot="market-installed-subtabs"
          className="inline-flex flex-wrap items-center gap-0.5 rounded-lg border border-border bg-muted/60 p-0.5"
        >
          {subTabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-slot={`market-installed-tab-${tab.id}`}
                onClick={() => onChangeTab(tab.id)}
                className={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12px] tx-fast cursor-pointer whitespace-nowrap',
                  active
                    ? 'bg-card font-medium text-foreground shadow-2xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <span>{tab.label}</span>
                <span className="tabular rounded-full bg-secondary px-1.5 py-0.5 font-mono text-[10.5px] leading-none text-muted-foreground">
                  {tab.count}
                </span>
                {tab.alertDot ? (
                  <span
                    aria-label="存在待确认信任插件"
                    className="size-1.5 shrink-0 rounded-full bg-[var(--verdor-amber)]"
                  />
                ) : null}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {updatableCount > 0 ? (
            <AsyncActionButton
              size="sm"
              loading={batchUpdating}
              loadingText="正在更新…"
              data-slot="market-update-all-btn"
              onClick={handleUpdateAll}
            >
              <ArrowUpCircle className="size-3.5" strokeWidth={1.75} />
              <span>全部更新 ({updatableCount})</span>
            </AsyncActionButton>
          ) : null}
          <AsyncActionButton
            variant="outline"
            size="sm"
            loading={updatesChecking}
            loadingText="检查中…"
            data-slot="market-check-updates-btn"
            onClick={() => checkUpdates()}
          >
            <ArrowUpCircle className="size-3.5" strokeWidth={1.75} />
            <span>检查更新</span>
          </AsyncActionButton>
          <AsyncActionButton
            variant="outline"
            size="sm"
            loading={anyLoading}
            loadingText="刷新中…"
            onClick={handleRefreshAll}
          >
            <RefreshCw className="size-3.5" strokeWidth={1.75} />
            <span>刷新</span>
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
            placeholder="筛选已安装的插件、MCP 服务或技能…"
            aria-label="筛选已安装扩展"
            data-slot="market-installed-search"
            className="h-8.5 w-full rounded-lg border border-border bg-card pr-8 pl-8.5 text-[12.5px] text-foreground placeholder:text-muted-foreground/75 select-text tx-fast focus:border-primary/70 focus:outline-none"
          />
          {filterText ? (
            <button
              type="button"
              aria-label="清空筛选"
              onClick={() => setFilterText('')}
              className="absolute top-1/2 right-2 inline-flex size-5 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <X className="size-3.5" strokeWidth={1.75} />
            </button>
          ) : null}
        </div>
      ) : null}

      {/* 单行紧凑琥珀待信任提醒条 */}
      {showPlugins && untrustedPlugins.length > 0 ? (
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
                有 {untrustedPlugins.length} 个扩展等待信任确认
              </span>
              <span className="truncate text-[11.5px] text-muted-foreground">
                未经确认的扩展不会自动运行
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
                <span>{trustExpanded ? '收起审批' : '立即审核'}</span>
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

      {/* 区块 1：Verdor 插件 */}
      {showPlugins ? (
        <section data-slot="market-installed-plugins" className="space-y-2.5">
          {activeTab === 'all' ? (
            <div className="flex items-center justify-between px-0.5">
              <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-foreground">
                <Puzzle className="size-3.5 text-primary" strokeWidth={1.75} />
                <span>Verdor 插件</span>
                <span className="tabular font-mono text-[11px] font-normal text-muted-foreground">
                  {trustedPlugins.length}
                </span>
              </div>
              <button
                type="button"
                onClick={() => onOpenAddWizard({ track: 'verdor_plugin', pluginSubTab: 'scan' })}
                className="inline-flex items-center gap-1 text-[11.5px] font-medium text-primary tx-fast cursor-pointer hover:underline"
              >
                <Plus className="size-3" strokeWidth={1.75} />
                <span>导入插件</span>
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
              <span>当前连接的设备服务版本暂不支持插件治理，升级后即可管理插件与信任审批。</span>
            </div>
          ) : !pluginsEnabled ? (
            <div
              role="status"
              className="rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-[12.5px] text-muted-foreground"
            >
              当前设备已关闭插件加载功能，如需使用请在设备配置中启用插件宿主。
            </div>
          ) : trustedPlugins.length === 0 && untrustedPlugins.length === 0 ? (
            activeTab === 'plugins' ? (
              <EmptyState
                bordered
                icon={<Puzzle className="size-5 text-primary" strokeWidth={1.75} />}
                title={normalizedQuery ? '未找到匹配的已安装插件' : '当前设备尚未安装插件'}
                description="可在「发现」页面从市场安装扩展，或直接从本机/Git 导入外部插件。"
                action={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onOpenAddWizard({ track: 'verdor_plugin', pluginSubTab: 'scan' })}
                  >
                    <Download className="size-3.5" strokeWidth={1.75} />
                    <span>导入外部插件</span>
                  </Button>
                }
              />
            ) : null
          ) : trustedPlugins.length > 0 ? (
            <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
              {trustedPlugins.map((plugin) => {
                const isSelected =
                  selection?.kind === 'plugin' && selection.pluginId === plugin.pluginId;
                const updateInfo = updatesByPluginId.get(plugin.pluginId);
                const extLabel = plugin.origin
                  ? formatExternalEcosystemLabel(plugin.origin.ecosystem)
                  : null;
                return (
                  <div
                    key={`trusted:${plugin.pluginId}:${plugin.workspaceRoot}`}
                    data-slot="market-installed-plugin-row"
                    data-plugin-id={plugin.pluginId}
                    onClick={() => onSelect({ kind: 'plugin', pluginId: plugin.pluginId })}
                    className={cn(
                      'flex items-center justify-between gap-3 px-4 py-3 tx-fast cursor-pointer',
                      isSelected ? 'bg-primary/8' : 'hover:bg-accent/50',
                    )}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-[13.5px] font-medium text-foreground">
                          {plugin.displayName || plugin.pluginId}
                        </span>
                        {plugin.version ? (
                          <span className="font-mono text-[11px] text-muted-foreground">
                            v{plugin.version}
                          </span>
                        ) : null}
                        <span className="rounded-sm bg-secondary px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                          {formatRuntimeKindLabel(plugin.runtimeKind)}
                        </span>
                        {plugin.marketOrigin ? (
                          <span className="rounded-sm border border-primary/25 bg-primary/8 px-1.5 py-0.5 text-[10.5px] font-medium text-primary">
                            市场安装 · {plugin.marketOrigin.sourceId}
                          </span>
                        ) : extLabel ? (
                          <span className="rounded-sm border border-border bg-secondary px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                            {extLabel}
                          </span>
                        ) : null}
                        {updateInfo?.yanked ? (
                          <span className="rounded-sm border border-destructive/35 bg-destructive/10 px-1.5 py-0.5 text-[10.5px] font-medium text-destructive">
                            安全撤回
                          </span>
                        ) : updateInfo?.updateAvailable ? (
                          <span className="inline-flex items-center gap-1 rounded-sm border border-primary/35 bg-primary/10 px-1.5 py-0.5 text-[10.5px] font-medium text-primary">
                            <ArrowUpCircle className="size-3" strokeWidth={1.75} />
                            <span>新版本 v{updateInfo.latestVersion}</span>
                          </span>
                        ) : null}
                      </div>
                      {plugin.description ? (
                        <p className="truncate text-[12px] text-muted-foreground">
                          {plugin.description}
                        </p>
                      ) : null}
                    </div>

                    <div
                      className="flex shrink-0 items-center gap-2.5"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <SettingsSwitch
                        checked={plugin.enabled}
                        disabled={togglingPluginId === plugin.pluginId}
                        ariaLabel={`启停插件 ${plugin.displayName || plugin.pluginId}`}
                        onCheckedChange={(checked) => void handleTogglePlugin(plugin, checked)}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}
        </section>
      ) : null}

      {/* 区块 2：MCP 工具服务 */}
      {showMcp ? (
        <section data-slot="market-installed-mcp" className="space-y-2.5">
          {activeTab === 'all' ? (
            <div className="flex items-center justify-between px-0.5">
              <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-foreground">
                <Plug className="size-3.5 text-[var(--verdor-lapis)]" strokeWidth={1.75} />
                <span>MCP 服务</span>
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
                <span>接入 MCP</span>
              </button>
            </div>
          ) : null}

          {mcpUnsupported ? (
            activeTab === 'mcp' ? (
              <EmptyState
                bordered
                icon={<Plug className="size-5 text-[var(--verdor-lapis)]" strokeWidth={1.75} />}
                title="当前设备服务暂不支持 MCP 服务管理"
                description="升级当前连接的设备服务后即可查看实时连接状态、管理自定义服务与重载工具清单。"
              />
            ) : null
          ) : mcpError ? (
            <div
              role="alert"
              className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/8 px-4 py-3 text-[12.5px] text-foreground"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-destructive">暂时无法获取 MCP 服务列表</span>
                <Button type="button" variant="outline" size="sm" onClick={() => void loadMcpServers()}>
                  重试
                </Button>
              </div>
              <details className="text-[11.5px] text-muted-foreground">
                <summary className="cursor-pointer select-none hover:text-foreground">查看详情</summary>
                <pre className="mt-1.5 max-h-20 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-background/80 p-2 font-mono text-[11px] select-text">
                  {presentError(mcpError).message}
                </pre>
              </details>
            </div>
          ) : mcpLoading && mcpServers.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-10 text-[13px] text-muted-foreground">
              <Loader2 className="size-4 animate-spin text-primary" strokeWidth={1.75} />
              <span>正在检查 MCP 服务状态…</span>
            </div>
          ) : filteredMcpServers.length === 0 ? (
            activeTab === 'mcp' ? (
              <EmptyState
                bordered
                icon={<Plug className="size-5 text-[var(--verdor-lapis)]" strokeWidth={1.75} />}
                title={normalizedQuery ? '未找到匹配的 MCP 服务' : '尚未接入任何 MCP 工具服务'}
                description="你可以粘贴标准 mcpServers JSON 一键填充接入，或从市场直接安装。"
                action={
                  <Button
                    type="button"
                    size="sm"
                    data-slot="market-empty-add-mcp-btn"
                    onClick={() => onOpenAddWizard({ track: 'agent_capability', agentSubTab: 'mcp' })}
                  >
                    <Plus className="size-3.5" strokeWidth={1.75} />
                    <span>接入 MCP 服务</span>
                  </Button>
                }
              />
            ) : null
          ) : (
            <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
              {filteredMcpServers.map((server) => {
                const statusMeta = getMcpStatusMeta(server);
                const isSelected =
                  (selection?.kind === 'mcp' || selection?.kind === 'mcp_edit') &&
                  selection.name === server.name;
                const isPluginManaged = server.originKind === 'plugin';
                const isReconnecting = reconnectingMcpName === server.name;

                return (
                  <div
                    key={server.name}
                    data-slot="market-mcp-row"
                    data-mcp-name={server.name}
                    onClick={() => onSelect({ kind: 'mcp', name: server.name })}
                    className={cn(
                      'flex items-center justify-between gap-3 px-4 py-3 tx-fast cursor-pointer',
                      isSelected ? 'bg-primary/8' : 'hover:bg-accent/50',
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
                        {isPluginManaged ? (
                          <span className="rounded-sm border border-primary/25 bg-primary/8 px-1.5 py-0.5 text-[10.5px] font-medium text-primary">
                            由插件 {server.sourcePluginId || '扩展'} 注入
                          </span>
                        ) : (
                          <span className="rounded-sm border border-[var(--verdor-lapis)]/25 bg-[var(--verdor-lapis)]/8 px-1.5 py-0.5 text-[10.5px] text-[var(--verdor-lapis)]">
                            手动配置
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-muted-foreground">
                        <span className="inline-flex items-center gap-1 tabular">
                          <Wrench className="size-3" strokeWidth={1.75} />
                          <span>{server.toolCount} 个可用工具</span>
                        </span>
                        {server.lastError ? (
                          <span className="truncate text-destructive">
                            {presentError(server.lastError).message}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div
                      className="flex shrink-0 items-center gap-2"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isReconnecting || !server.enabled}
                        data-slot={`market-mcp-reconnect-${server.name}`}
                        onClick={() => void handleReconnectMcp(server.name)}
                      >
                        <RefreshCw
                          className={cn('size-3.5', isReconnecting && 'animate-spin')}
                          strokeWidth={1.75}
                        />
                        <span>{isReconnecting ? '重连中' : '重连'}</span>
                      </Button>

                      {!isPluginManaged ? (
                        <SettingsSwitch
                          checked={server.enabled}
                          disabled={togglingMcpName === server.name}
                          ariaLabel={`启停 MCP 服务 ${server.name}`}
                          onCheckedChange={(checked) => void handleToggleMcp(server, checked)}
                        />
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : null}

      {/* 区块 3：Agent 托管技能 */}
      {showSkills ? (
        <section data-slot="market-installed-skills" className="space-y-3">
          {activeTab === 'all' ? (
            <div className="flex items-center justify-between px-0.5">
              <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-foreground">
                <BookOpen className="size-3.5 text-[var(--verdor-lapis)]" strokeWidth={1.75} />
                <span>Agent 技能</span>
                <span className="tabular font-mono text-[11px] font-normal text-muted-foreground">
                  {filteredSkills.length}
                </span>
              </div>
              <button
                type="button"
                onClick={() => onOpenAddWizard({ track: 'agent_capability', agentSubTab: 'skill' })}
                className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--verdor-lapis)] tx-fast cursor-pointer hover:underline"
              >
                <Plus className="size-3" strokeWidth={1.75} />
                <span>导入技能</span>
              </button>
            </div>
          ) : null}

          {skillsError ? (
            <div
              role="alert"
              className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/8 px-4 py-3 text-[12.5px] text-foreground"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-destructive">暂时无法读取技能清单</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void loadSkills(workspaceRoot)}
                >
                  重试
                </Button>
              </div>
              <details className="text-[11.5px] text-muted-foreground">
                <summary className="cursor-pointer select-none hover:text-foreground">查看详情</summary>
                <pre className="mt-1.5 max-h-20 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-background/80 p-2 font-mono text-[11px] select-text">
                  {presentError(skillsError).message}
                </pre>
              </details>
            </div>
          ) : skillsLoading && skills.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-10 text-[13px] text-muted-foreground">
              <Loader2 className="size-4 animate-spin text-primary" strokeWidth={1.75} />
              <span>正在扫描托管技能…</span>
            </div>
          ) : filteredSkills.length === 0 ? (
            activeTab === 'skills' ? (
              <EmptyState
                bordered
                icon={<BookOpen className="size-5 text-[var(--verdor-lapis)]" strokeWidth={1.75} />}
                title={normalizedQuery ? '未找到匹配的托管技能' : '当前尚未发现托管技能'}
                description="你可以从 Git 仓库或本地目录安全导入技能，也可以一键扫描托管本机已有的技能说明。"
                action={
                  <Button
                    type="button"
                    size="sm"
                    onClick={() =>
                      onOpenAddWizard({ track: 'agent_capability', agentSubTab: 'skill' })
                    }
                  >
                    <Plus className="size-3.5" strokeWidth={1.75} />
                    <span>导入 Agent 技能</span>
                  </Button>
                }
              />
            ) : null
          ) : (
            skillGroups.map((group) => (
              <div key={group.id} className="space-y-2">
                <div className="flex items-center justify-between px-0.5 text-[11.5px] font-medium text-muted-foreground">
                  <span>{group.label}</span>
                  <span className="tabular font-mono text-[11px]">{group.items.length} 项</span>
                </div>
                <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
                  {group.items.map((skill: SkillInfo__Output) => {
                    const isSelected =
                      selection?.kind === 'skill' &&
                      selection.name === skill.name &&
                      selection.scope === skill.scope;
                    return (
                      <button
                        key={`${skill.scope}:${skill.name}:${skill.path}`}
                        type="button"
                        data-slot="market-skill-row"
                        data-skill-name={skill.name}
                        onClick={() =>
                          onSelect({
                            kind: 'skill',
                            name: skill.name,
                            scope: skill.scope,
                            path: skill.path,
                          })
                        }
                        className={cn(
                          'flex w-full items-start justify-between gap-3 px-4 py-3 text-left tx-fast cursor-pointer',
                          isSelected ? 'bg-primary/8' : 'hover:bg-accent/50',
                        )}
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <BookOpen
                              className="size-3.5 shrink-0 text-[var(--verdor-lapis)]"
                              strokeWidth={1.75}
                            />
                            <span className="truncate text-[13.5px] font-medium text-foreground">
                              {skill.name || '未命名技能'}
                            </span>
                            <span className="rounded-sm bg-secondary px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                              {formatSkillScopeLabel(skill)}
                            </span>
                          </div>
                          {skill.description ? (
                            <p className="line-clamp-2 text-[12px] leading-relaxed text-muted-foreground">
                              {skill.description}
                            </p>
                          ) : null}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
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
          icon={<Puzzle className="size-5 text-primary" strokeWidth={1.75} />}
          title="当前设备尚未安装任何扩展能力"
          description="可在「发现」页面浏览官方与社区目录，或点击下方按钮直接添加 MCP 服务、导入技能或插件。"
          action={
            <Button type="button" size="sm" onClick={() => onOpenAddWizard()}>
              <Plus className="size-3.5" strokeWidth={1.75} />
              <span>添加 / 导入扩展</span>
            </Button>
          }
        />
      ) : null}
    </div>
  );
};
MarketInstalledView.displayName = 'MarketInstalledView';

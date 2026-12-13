/**
 * `[Renderer]` 市场 v2 左侧画布「发现」视图：3 卡双体系分流器、白话权限摘要、双列紧凑网格与卡片免配直装（`design/0037` v2）。
 */

import * as React from 'react';
import { presentError } from '@/lib/presentError';
import {
  AlertTriangle,
  ArrowUpCircle,
  CheckCircle2,
  Download,
  Layers,
  Loader2,
  Package,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Store,
  X,
} from 'lucide-react';
import type { MarketListingSummaryDto } from '@shared/types/index';
import { EmptyState } from '@/components/common';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  buildMarketItemKey,
  useMarketStore,
  type MarketEcosystemFilter,
  type MarketSelection,
} from '@/stores/market.store';
import { useUiStore } from '@/stores/ui.store';
import type { OpenAddWizardOptions } from './MarketCanvas';
import {
  formatListingCapabilitySummary,
  formatMarketKindLabel,
  getVerificationBadgeMeta,
} from './marketHelpers';

// ==============================
// 导出属性契约与私有常量
// ==============================

export interface MarketDiscoverViewProps {
  /** 当前右侧详情浮卡选中的市场上下文。 */
  readonly selection: MarketSelection | null;
  /** 当前工作区根路径（供卡片一键安装后同步刷新插件与技能列表）。 */
  readonly workspaceRoot: string;
  /** 点击任意市场卡片或「配置并安装」打开右侧详情的回调。 */
  readonly onSelectListing: (item: MarketListingSummaryDto) => void;
  /** 切换至「已安装」主视图（用于旧版服务降级或空态引导）。 */
  readonly onGoInstalled: () => void;
  /** 唤起右侧统一「添加 / 导入」双轨向导。 */
  readonly onOpenAddWizard: (opts?: OpenAddWizardOptions) => void;
  /** 唤起右侧「市场源订阅」抽屉。 */
  readonly onOpenSources: () => void;
}

const AGENT_SUB_PILLS = [
  { id: '', label: '全部' },
  { id: 'mcp_server', label: 'MCP 工具服务' },
  { id: 'skill', label: 'Agent 技能' },
] as const;

function isAgentCapabilityItem(item: MarketListingSummaryDto): boolean {
  const sec = (item.section || '').trim().toLowerCase();
  const kind = (item.kind || '').trim().toLowerCase();
  return sec === 'mcp_skills' || kind === 'mcp_server' || kind === 'skill' || kind === 'skill_pack';
}

// ==============================
// 导出市场「发现」视图组件
// ==============================

/**
 * `[Renderer]` 市场 v2「发现」主内容视图。
 */
export const MarketDiscoverView: React.FC<MarketDiscoverViewProps> = ({
  selection,
  workspaceRoot,
  onSelectListing,
  onGoInstalled,
  onOpenAddWizard,
  onOpenSources,
}) => {
  const pushToast = useUiStore((s) => s.pushToast);

  const sources = useMarketStore((s) => s.sources);
  const ecosystem = useMarketStore((s) => s.ecosystem);
  const filters = useMarketStore((s) => s.filters);
  const items = useMarketStore((s) => s.items);
  const totalEstimate = useMarketStore((s) => s.totalEstimate);
  const searchLoading = useMarketStore((s) => s.searchLoading);
  const searchError = useMarketStore((s) => s.searchError);
  const searchWarnings = useMarketStore((s) => s.searchWarnings);
  const searchUnimplemented = useMarketStore((s) => s.searchUnimplemented);
  const quickInstallingKey = useMarketStore((s) => s.quickInstallingKey);

  const setEcosystem = useMarketStore((s) => s.setEcosystem);
  const setFilters = useMarketStore((s) => s.setFilters);
  const resetFilters = useMarketStore((s) => s.resetFilters);
  const searchCatalog = useMarketStore((s) => s.searchCatalog);
  const loadSources = useMarketStore((s) => s.loadSources);
  const quickInstallItem = useMarketStore((s) => s.quickInstallItem);

  const [queryDraft, setQueryDraft] = React.useState(filters.query);

  React.useEffect(() => {
    setQueryDraft(filters.query);
  }, [filters.query]);

  // 220ms 防抖触发远端目录检索，避免逐字敲击产生冗余请求
  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      if (queryDraft !== filters.query) {
        setFilters({ query: queryDraft });
        void searchCatalog({ query: queryDraft });
      }
    }, 220);
    return () => window.clearTimeout(timer);
  }, [filters.query, queryDraft, searchCatalog, setFilters]);

  const handleSelectEcosystem = React.useCallback(
    (eco: MarketEcosystemFilter) => {
      const nextSection =
        eco === 'verdor_plugin' ? 'plugins' : eco === 'agent_capability' ? 'mcp_skills' : '';
      setEcosystem(eco);
      void searchCatalog({ section: nextSection, kind: '' });
    },
    [searchCatalog, setEcosystem],
  );

  const handleFilterChange = React.useCallback(
    (patch: Partial<typeof filters>) => {
      setFilters(patch);
      void searchCatalog(patch);
    },
    [searchCatalog, setFilters],
  );

  const handleClearFilters = React.useCallback(() => {
    setQueryDraft('');
    resetFilters();
    void searchCatalog({
      query: '',
      sourceId: '',
      section: '',
      kind: '',
      trustTier: '',
      verificationBadge: '',
      sort: 'featured',
    });
  }, [resetFilters, searchCatalog]);

  const handleQuickInstall = React.useCallback(
    async (item: MarketListingSummaryDto) => {
      const outcome = await quickInstallItem(item.sourceId, item.listingId, workspaceRoot);
      if (outcome.ok) {
        const displayName =
          outcome.result?.plugin.displayName || item.displayName || item.listingId;
        pushToast(`已安装「${displayName}」`);
        return;
      }
      if (outcome.needsConfiguration) {
        pushToast('该扩展需要确认权限或填写配置，请在右侧面板完成安装', 'warning');
        onSelectListing(item);
        return;
      }
      pushToast(outcome.error || '安装失败，请打开详情重试', 'error');
    },
    [onSelectListing, pushToast, quickInstallItem, workspaceRoot],
  );

  const hasActiveFilter = Boolean(
    filters.query || filters.sourceId || filters.kind || ecosystem !== 'all',
  );

  const selectedKey =
    selection?.kind === 'catalog'
      ? buildMarketItemKey(selection.sourceId, selection.listingId)
      : null;

  const enabledSources = React.useMemo(
    () => sources.filter((src) => src.enabled),
    [sources],
  );

  const { pluginItems, agentItems } = React.useMemo(() => {
    const p: MarketListingSummaryDto[] = [];
    const a: MarketListingSummaryDto[] = [];
    for (const item of items) {
      if (isAgentCapabilityItem(item)) a.push(item);
      else p.push(item);
    }
    return { pluginItems: p, agentItems: a };
  }, [items]);

  const gridClass = selection ? 'grid grid-cols-1 gap-2.5' : 'grid grid-cols-1 gap-3 md:grid-cols-2';

  const renderListingCard = (item: MarketListingSummaryDto) => {
    const key = buildMarketItemKey(item.sourceId, item.listingId);
    const active = selectedKey === key;
    const badgeMeta = getVerificationBadgeMeta(item.verificationBadge);
    const capabilitySummary = formatListingCapabilitySummary(item);
    const isAgent = isAgentCapabilityItem(item);
    const isQuickInstalling = quickInstallingKey === key;
    const canQuickInstall =
      Boolean(item.quickInstallable) && !item.installed && !item.yanked && item.compatOk;

    return (
      <div
        key={key}
        role="button"
        tabIndex={0}
        data-slot="market-listing-card"
        data-listing-key={key}
        aria-pressed={active}
        onClick={() => onSelectListing(item)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelectListing(item);
          }
        }}
        className={cn(
          'group flex flex-col justify-between gap-3 rounded-lg border bg-card p-3.5 text-left tx-fast cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40',
          active
            ? 'border-primary/65 bg-card shadow-xs ring-1 ring-primary/20'
            : 'border-border/85 hover:border-primary/40 hover:bg-card/95',
        )}
      >
        <div className="space-y-2">
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                aria-hidden="true"
                className={cn(
                  'inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-border/80 bg-secondary/70',
                  isAgent ? 'text-[var(--verdor-lapis)]' : 'text-primary',
                )}
              >
                {isAgent ? (
                  <Sparkles className="size-4" strokeWidth={1.75} />
                ) : (
                  <Package className="size-4" strokeWidth={1.75} />
                )}
              </span>
              <div className="min-w-0">
                <div className="truncate text-[13.5px] font-semibold text-foreground">
                  {item.displayName || item.listingId}
                </div>
                <div className="truncate text-[11.5px] text-muted-foreground">
                  {item.author || item.sourceId}
                  {item.latestVersion ? ` · v${item.latestVersion}` : ''}
                </div>
              </div>
            </div>

            {/* 卡片右侧单一动作按钮 */}
            <div
              className="shrink-0"
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => e.stopPropagation()}
            >
              {item.yanked ? (
                <span className="inline-flex items-center rounded-sm border border-destructive/35 bg-destructive/10 px-2 py-1 text-[11px] font-medium text-destructive">
                  已撤回
                </span>
              ) : item.installed && !item.updateAvailable ? (
                <span className="inline-flex items-center gap-1 rounded-md border border-border bg-secondary px-2 py-1 text-[11px] font-medium text-muted-foreground">
                  <CheckCircle2 className="size-3 text-primary" strokeWidth={1.75} />
                  <span>已安装</span>
                </span>
              ) : item.updateAvailable ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-slot="market-card-upgrade-btn"
                  onClick={() => onSelectListing(item)}
                >
                  <ArrowUpCircle className="size-3.5 text-primary" strokeWidth={1.75} />
                  <span>升级</span>
                </Button>
              ) : canQuickInstall ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={Boolean(quickInstallingKey)}
                  data-slot="market-card-quick-install"
                  onClick={() => void handleQuickInstall(item)}
                >
                  {isQuickInstalling ? (
                    <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
                  ) : (
                    <Download className="size-3.5" strokeWidth={1.75} />
                  )}
                  <span>{isQuickInstalling ? '安装中…' : '安装'}</span>
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-slot="market-card-configure-install"
                  onClick={() => onSelectListing(item)}
                >
                  <span>配置并安装</span>
                </Button>
              )}
            </div>
          </div>

          <p className="line-clamp-2 text-[12.5px] leading-[1.55] text-muted-foreground">
            {item.summary || '点击查看详细介绍、所需权限与安装说明。'}
          </p>
        </div>

        {/* 卡片底栏：白话能力摘要 + 来源认证（零 T0–T3 工程黑话） */}
        <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-border/60 pt-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded-sm border px-1.5 py-0.5 text-[10.5px] font-medium',
                badgeMeta.badgeClass,
              )}
            >
              {item.verificationBadge === 'official' ||
              item.verificationBadge === 'verified' ? (
                <ShieldCheck className="size-2.5" strokeWidth={1.75} />
              ) : null}
              <span>{badgeMeta.label}</span>
            </span>
            <span className="rounded-sm bg-secondary px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
              {formatMarketKindLabel(item.kind)}
            </span>
            <span
              data-slot="market-card-capability-summary"
              className="rounded-sm border border-border/80 bg-background/70 px-1.5 py-0.5 text-[10.5px] text-muted-foreground"
            >
              {capabilitySummary}
            </span>
          </div>

          {!item.compatOk && !item.yanked ? (
            <span className="rounded-sm border border-[var(--verdor-amber)]/35 bg-[var(--verdor-amber)]/10 px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--verdor-amber)]">
              版本受限
            </span>
          ) : null}
        </div>
      </div>
    );
  };

  if (searchUnimplemented) {
    return (
      <div
        data-slot="market-discover-unimplemented"
        className="mx-auto flex max-w-[560px] flex-col items-center justify-center py-14 text-center"
      >
        <EmptyState
          icon={<Store className="size-5 text-primary" strokeWidth={1.75} />}
          title="当前设备服务暂不支持在线市场目录"
          description="升级当前连接的设备服务后即可直接浏览并安装官方与私有市场扩展；现在仍可管理本机已安装的插件、MCP 服务与托管技能，或直接添加与导入。"
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button type="button" size="sm" onClick={onGoInstalled}>
                查看已安装扩展
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onOpenAddWizard({ track: 'verdor_plugin' })}
              >
                <Download className="size-3.5" strokeWidth={1.75} />
                <span>添加 / 导入扩展</span>
              </Button>
            </div>
          }
        />
      </div>
    );
  }

  return (
    <div data-slot="market-discover-view" className="space-y-4">
      {/* 3 卡双体系生态分流器 */}
      <div
        role="tablist"
        aria-label="能力体系筛选"
        data-slot="market-ecosystem-switcher"
        className="grid grid-cols-1 gap-2.5 sm:grid-cols-3"
      >
        <button
          type="button"
          role="tab"
          aria-selected={ecosystem === 'all'}
          data-slot="market-ecosystem-card-all"
          onClick={() => handleSelectEcosystem('all')}
          className={cn(
            'flex flex-col items-start gap-1 rounded-lg border p-3 text-left tx-fast cursor-pointer',
            ecosystem === 'all'
              ? 'border-primary/55 bg-card shadow-xs ring-1 ring-primary/20'
              : 'border-border/80 bg-card/70 hover:border-border hover:bg-card',
          )}
        >
          <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
            <Layers className="size-3.5 text-primary" strokeWidth={1.75} />
            <span>全部市场能力</span>
          </span>
          <span className="text-[11.5px] leading-snug text-muted-foreground">
            统一浏览插件扩展、MCP 工具服务与技能说明包
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={ecosystem === 'verdor_plugin'}
          data-slot="market-ecosystem-card-verdor_plugin"
          onClick={() => handleSelectEcosystem('verdor_plugin')}
          className={cn(
            'flex flex-col items-start gap-1 rounded-lg border p-3 text-left tx-fast cursor-pointer',
            ecosystem === 'verdor_plugin'
              ? 'border-primary/60 bg-primary/8 shadow-xs ring-1 ring-primary/20'
              : 'border-border/80 bg-card/70 hover:border-primary/35 hover:bg-card',
          )}
        >
          <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
            <Puzzle className="size-3.5 text-primary" strokeWidth={1.75} />
            <span>Verdor 插件体系</span>
          </span>
          <span className="text-[11.5px] leading-snug text-muted-foreground">
            原生界面扩展、沙箱能力与 Claude / Codex 兼容插件
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={ecosystem === 'agent_capability'}
          data-slot="market-ecosystem-card-agent_capability"
          onClick={() => handleSelectEcosystem('agent_capability')}
          className={cn(
            'flex flex-col items-start gap-1 rounded-lg border p-3 text-left tx-fast cursor-pointer',
            ecosystem === 'agent_capability'
              ? 'border-[var(--verdor-lapis)]/60 bg-[var(--verdor-lapis)]/8 shadow-xs ring-1 ring-[var(--verdor-lapis)]/20'
              : 'border-border/80 bg-card/70 hover:border-[var(--verdor-lapis)]/35 hover:bg-card',
          )}
        >
          <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
            <Sparkles className="size-3.5 text-[var(--verdor-lapis)]" strokeWidth={1.75} />
            <span>Agent MCP & 技能体系</span>
          </span>
          <span className="text-[11.5px] leading-snug text-muted-foreground">
            跨智能体通用的 MCP 工具连接器与技能规范文档
          </span>
        </button>
      </div>

      {/* 极简搜索与市场源筛选条（零 T0–T3 筛选墙） */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <div className="relative min-w-[210px] flex-1">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              strokeWidth={1.75}
            />
            <input
              type="text"
              value={queryDraft}
              onChange={(event) => setQueryDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && queryDraft) {
                  event.stopPropagation();
                  setQueryDraft('');
                  handleFilterChange({ query: '' });
                }
              }}
              placeholder="搜索插件、MCP 服务、技能或作者…"
              aria-label="搜索市场扩展"
              data-slot="market-discover-search"
              className="h-9 w-full rounded-lg border border-border bg-card pr-8 pl-9 text-[13px] text-foreground placeholder:text-muted-foreground/75 select-text tx-fast focus:border-primary/70 focus:outline-none"
            />
            {queryDraft ? (
              <button
                type="button"
                aria-label="清空搜索词"
                onClick={() => {
                  setQueryDraft('');
                  handleFilterChange({ query: '' });
                }}
                className="absolute top-1/2 right-2 inline-flex size-5 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              >
                <X className="size-3.5" strokeWidth={1.75} />
              </button>
            ) : null}
          </div>

          {ecosystem === 'agent_capability' ? (
            <div
              role="tablist"
              aria-label="Agent 能力细分"
              data-slot="market-agent-subpills"
              className="inline-flex h-9 items-center gap-0.5 rounded-lg border border-border bg-muted/60 p-0.5"
            >
              {AGENT_SUB_PILLS.map((pill) => {
                const active = filters.kind === pill.id;
                return (
                  <button
                    key={pill.id || 'all'}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => handleFilterChange({ kind: pill.id })}
                    className={cn(
                      'h-7 rounded-md px-2.5 text-[12px] tx-fast cursor-pointer whitespace-nowrap',
                      active
                        ? 'bg-card font-medium text-foreground shadow-2xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {pill.label}
                  </button>
                );
              })}
            </div>
          ) : null}

          {enabledSources.length > 1 ? (
            <select
              aria-label="按市场源筛选"
              value={filters.sourceId}
              onChange={(e) => handleFilterChange({ sourceId: e.target.value })}
              className="h-9 rounded-lg border border-border bg-card px-2.5 text-[12px] text-foreground tx-fast focus:border-primary/60 focus:outline-none"
            >
              <option value="">全部市场源</option>
              {enabledSources.map((src) => (
                <option key={src.id} value={src.id}>
                  {src.name}
                </option>
              ))}
            </select>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2 text-[11.5px] text-muted-foreground">
          {hasActiveFilter ? (
            <button
              type="button"
              onClick={handleClearFilters}
              className="text-primary tx-fast cursor-pointer hover:underline"
            >
              清除筛选
            </button>
          ) : null}
          <span className="tabular font-mono">
            {searchLoading ? '检索中…' : `共 ${totalEstimate || items.length} 项`}
          </span>
          <button
            type="button"
            aria-label="刷新市场目录"
            title="刷新市场目录"
            data-slot="market-discover-refresh-btn"
            onClick={() => {
              void loadSources(true);
              void searchCatalog();
            }}
            className="inline-flex size-7 items-center justify-center rounded-md border border-border bg-card text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            <RefreshCw className={cn('size-3.5', searchLoading && 'animate-spin')} strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {/* 部分源离线时的非阻断友好告警 */}
      {searchWarnings.length > 0 ? (
        <div
          role="status"
          data-slot="market-discover-warnings"
          className="flex items-start gap-2 rounded-lg border border-[var(--verdor-amber)]/35 bg-[var(--verdor-amber)]/10 px-3.5 py-2.5 text-[12px] text-foreground"
        >
          <AlertTriangle
            className="mt-0.5 size-4 shrink-0 text-[var(--verdor-amber)]"
            strokeWidth={1.75}
          />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="font-medium">部分市场源暂时无法访问，已展示其余可用源的结果</div>
            <details className="text-[11.5px] text-muted-foreground">
              <summary className="cursor-pointer select-none hover:text-foreground">
                查看同步提示（{searchWarnings.length} 条）
              </summary>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 select-text">
                {searchWarnings.map((w, idx) => (
                  <li key={`${idx}-${w}`} className="break-all">
                    {w}
                  </li>
                ))}
              </ul>
            </details>
          </div>
        </div>
      ) : null}

      {/* 目录加载错误 */}
      {searchError ? (
        <div
          role="alert"
          data-slot="market-discover-error"
          className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/8 px-4 py-3 text-[12.5px] text-foreground"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-destructive">暂时无法加载市场目录</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void searchCatalog()}
            >
              <RefreshCw className="size-3.5" strokeWidth={1.75} />
              <span>重试</span>
            </Button>
          </div>
          <details className="text-[11.5px] text-muted-foreground">
            <summary className="cursor-pointer select-none hover:text-foreground">查看详情</summary>
            <pre className="mt-1.5 max-h-24 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-background/80 p-2 font-mono text-[11px] select-text">
              {presentError(searchError).message}
            </pre>
          </details>
        </div>
      ) : null}

      {/* 骨架 / 空态 / 双体系卡片网格 */}
      {searchLoading && items.length === 0 ? (
        <div className="flex items-center justify-center gap-2 py-14 text-[13px] text-muted-foreground">
          <Loader2 className="size-4 animate-spin text-primary" strokeWidth={1.75} />
          <span>正在同步市场目录…</span>
        </div>
      ) : items.length === 0 ? (
        <div className="py-10">
          <EmptyState
            bordered
            icon={<Sparkles className="size-5 text-primary" strokeWidth={1.75} />}
            title={hasActiveFilter ? '未找到符合条件的扩展' : '当前市场源暂无可展示条目'}
            description={
              hasActiveFilter
                ? '试试放宽筛选条件或更换关键词，也可以点击「市场源」添加团队私有目录。'
                : '官方目录暂未返回条目或当前处于离线状态；你也可以查看「已安装」或直接从本机/Git 添加导入。'
            }
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                {hasActiveFilter ? (
                  <>
                    <Button type="button" variant="outline" size="sm" onClick={handleClearFilters}>
                      重置全部筛选
                    </Button>
                    <Button type="button" variant="outline" size="sm" onClick={onOpenSources}>
                      管理市场源
                    </Button>
                  </>
                ) : (
                  <>
                    <Button type="button" size="sm" onClick={onGoInstalled}>
                      查看已安装
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => onOpenAddWizard()}
                    >
                      添加 / 导入扩展
                    </Button>
                  </>
                )}
              </div>
            }
          />
        </div>
      ) : ecosystem === 'all' && pluginItems.length > 0 && agentItems.length > 0 ? (
        <div data-slot="market-discover-sections" className="space-y-6">
          {/* 区段一：Verdor 插件体系 */}
          <section data-slot="market-discover-section-plugins" className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Puzzle className="size-4 text-primary" strokeWidth={1.75} />
                <h3 className="text-[13.5px] font-semibold text-foreground">Verdor 插件体系</h3>
                <span className="tabular font-mono text-[11px] text-muted-foreground">
                  {pluginItems.length} 项
                </span>
              </div>
              <button
                type="button"
                data-slot="market-section-shortcut-plugin"
                onClick={() =>
                  onOpenAddWizard({ track: 'verdor_plugin', pluginSubTab: 'scan' })
                }
                className="inline-flex items-center gap-1 text-[12px] font-medium text-primary tx-fast cursor-pointer hover:underline"
              >
                <Plus className="size-3.5" strokeWidth={1.75} />
                <span>导入本地 / Git 插件</span>
              </button>
            </div>
            <div data-slot="market-discover-grid" className={gridClass}>
              {pluginItems.map((item) => renderListingCard(item))}
            </div>
          </section>

          {/* 区段二：Agent MCP & 技能体系 */}
          <section data-slot="market-discover-section-agent" className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="size-4 text-[var(--verdor-lapis)]" strokeWidth={1.75} />
                <h3 className="text-[13.5px] font-semibold text-foreground">
                  Agent MCP & 技能体系
                </h3>
                <span className="tabular font-mono text-[11px] text-muted-foreground">
                  {agentItems.length} 项
                </span>
              </div>
              <button
                type="button"
                data-slot="market-section-shortcut-agent"
                onClick={() =>
                  onOpenAddWizard({ track: 'agent_capability', agentSubTab: 'mcp' })
                }
                className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--verdor-lapis)] tx-fast cursor-pointer hover:underline"
              >
                <Plus className="size-3.5" strokeWidth={1.75} />
                <span>添加 MCP / 技能</span>
              </button>
            </div>
            <div data-slot="market-discover-grid-agent" className={gridClass}>
              {agentItems.map((item) => renderListingCard(item))}
            </div>
          </section>
        </div>
      ) : (
        <div data-slot="market-discover-grid" className={gridClass}>
          {items.map((item) => renderListingCard(item))}
        </div>
      )}
    </div>
  );
};
MarketDiscoverView.displayName = 'MarketDiscoverView';

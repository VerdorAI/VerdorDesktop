/**
 * `[Renderer]` 市场发现画廊视图（Codex 清爽网格风格 × Verdor 双市场分区）。
 *
 * @remarks
 * - **Verdor 插件市场（`marketMode === 'verdor'`）**：展示幽篁原生插件扩展与官方精选能力，支持轻量分类筛选；
 * - **Claude / Codex 插件市场（`marketMode === 'agent'`）**：原生浏览已订阅及本机自动发现的 Claude Code / Codex
 *   市场源，按市场源分组展示一个个**完整插件**（内含多少技能、命令、MCP、子代理一目了然），点击卡片在右侧
 *   `Market RSide` 展开完整插件构成并整包安装；
 * - 取消顶部臃肿的多层体系大卡片与底栏徽章墙，每张卡片保持「圆角图标 + 标题/精炼描述/纯文字能力组成 + 右侧单动作钮」
 *   的高呼吸感排版。
 */

import * as React from 'react';
import { presentError } from '@/lib/presentError';
import {
  AlertTriangle,
  ArrowUpCircle,
  Boxes,
  Check,
  Download,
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
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import {
  buildMarketItemKey,
  useMarketStore,
  type MarketSelection,
} from '@/stores/market.store';
import { useUiStore } from '@/stores/ui.store';
import type { ActiveMarketTab, OpenAddWizardOptions } from './MarketCanvas';
import {
  formatEcosystemDisplayName,
  formatListingBundleMeta,
  isAgentMarketSource,
} from './marketHelpers';

// ==============================
// 导出属性契约与私有辅助
// ==============================

/** {@link MarketDiscoverView} 组件输入属性。 */
export interface MarketDiscoverViewProps {
  /** 当前展示的市场分区：`'verdor'`（Verdor 插件市场）或 `'agent'`（Claude / Codex 插件市场）。 */
  readonly marketMode: Exclude<ActiveMarketTab, 'installed'>;
  /** 当前右侧详情浮卡选中的市场上下文。 */
  readonly selection: MarketSelection | null;
  /** 当前工作区根路径（供卡片一键安装后同步刷新插件与技能列表）。 */
  readonly workspaceRoot: string;
  /** 点击任意市场卡片打开右侧详情的回调。 */
  readonly onSelectListing: (item: MarketListingSummaryDto) => void;
  /** 切换至「已安装」视图。 */
  readonly onGoInstalled: () => void;
  /** 唤起右侧「添加 / 导入」抽屉。 */
  readonly onOpenAddWizard: (opts?: OpenAddWizardOptions) => void;
  /** 唤起右侧「市场源订阅」抽屉。 */
  readonly onOpenSources: () => void;
  /** 直达右侧「订阅新市场源」表单。 */
  readonly onOpenAddSource?: () => void;
}

const VERDOR_CATEGORY_PILL_IDS = ['plugins', 'all', 'mcp_skills'] as const;

interface GroupedListings {
  readonly key: string;
  readonly title: string;
  readonly ecosystem: string;
  readonly items: readonly MarketListingSummaryDto[];
}

function groupAgentListingsByMarketplace(
  items: readonly MarketListingSummaryDto[],
  defaultMarketplaceLabel: string,
): GroupedListings[] {
  const map = new Map<string, { title: string; ecosystem: string; items: MarketListingSummaryDto[] }>();
  for (const item of items) {
    const mkt = (item.marketplaceName || item.sourceId || defaultMarketplaceLabel).trim();
    const groupKey = `${item.sourceId}::${mkt}`;
    let bucket = map.get(groupKey);
    if (!bucket) {
      bucket = {
        title: mkt,
        ecosystem: item.ecosystem || 'claude_code',
        items: [],
      };
      map.set(groupKey, bucket);
    }
    bucket.items.push(item);
  }
  return Array.from(map.entries()).map(([key, v]) => ({
    key,
    title: v.title,
    ecosystem: v.ecosystem,
    items: v.items,
  }));
}

// ==============================
// 导出 Codex 风格发现画廊组件
// ==============================

/**
 * `[Renderer]` 市场发现画廊视图，按 Verdor 插件与 Claude / Codex 外部市场双轨展示检索结果与一键安装入口（`design/0037`）。
 */
export const MarketDiscoverView: React.FC<MarketDiscoverViewProps> = ({
  marketMode,
  selection,
  workspaceRoot,
  onSelectListing,
  onGoInstalled,
  onOpenAddWizard,
  onOpenSources,
  onOpenAddSource,
}) => {
  const { t } = useAppTranslation('market');
  const pushToast = useUiStore((s) => s.pushToast);

  const sources = useMarketStore((s) => s.sources);
  const filters = useMarketStore((s) => s.filters);
  const items = useMarketStore((s) => s.items);
  const searchLoading = useMarketStore((s) => s.searchLoading);
  const searchError = useMarketStore((s) => s.searchError);
  const searchWarnings = useMarketStore((s) => s.searchWarnings);
  const searchUnimplemented = useMarketStore((s) => s.searchUnimplemented);
  const quickInstallingKey = useMarketStore((s) => s.quickInstallingKey);

  const setFilters = useMarketStore((s) => s.setFilters);
  const searchCatalog = useMarketStore((s) => s.searchCatalog);
  const loadSources = useMarketStore((s) => s.loadSources);
  const quickInstallItem = useMarketStore((s) => s.quickInstallItem);

  const [queryDraft, setQueryDraft] = React.useState(filters.query);

  React.useEffect(() => {
    setQueryDraft(filters.query);
  }, [filters.query]);

  const isAgentMarket = marketMode === 'agent';
  const defaultSection = isAgentMarket ? 'agent_plugins' : 'plugins';

  // 200ms 防抖触发检索
  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      if (queryDraft !== filters.query) {
        setFilters({ query: queryDraft });
        void searchCatalog({
          query: queryDraft,
          section: filters.section || defaultSection,
        });
      }
    }, 200);
    return () => window.clearTimeout(timer);
  }, [defaultSection, filters.query, filters.section, queryDraft, searchCatalog, setFilters]);

  const handleFilterChange = React.useCallback(
    (patch: Partial<typeof filters>) => {
      setFilters(patch);
      void searchCatalog({
        section: patch.section ?? (filters.section || defaultSection),
        sourceId: patch.sourceId ?? filters.sourceId,
        query: patch.query ?? filters.query,
        kind: patch.kind ?? filters.kind,
      });
    },
    [defaultSection, filters.kind, filters.query, filters.section, filters.sourceId, searchCatalog, setFilters],
  );

  const handleClearFilters = React.useCallback(() => {
    setQueryDraft('');
    setFilters({ query: '', sourceId: '', kind: '', section: defaultSection });
    void searchCatalog({
      query: '',
      sourceId: '',
      kind: '',
      section: defaultSection,
    });
  }, [defaultSection, searchCatalog, setFilters]);

  const handleQuickInstall = React.useCallback(
    async (item: MarketListingSummaryDto) => {
      const outcome = await quickInstallItem(item.sourceId, item.listingId, workspaceRoot);
      if (outcome.ok) {
        const displayName =
          outcome.result?.plugin.displayName || item.displayName || item.listingId;
        pushToast(t('market.discover.quickInstallSuccess', { name: displayName }));
        return;
      }
      if (outcome.needsConfiguration) {
        pushToast(t('market.discover.quickInstallNeedsConfig'), 'warning');
        onSelectListing(item);
        return;
      }
      pushToast(
        presentError(
          outcome.errorCause ?? outcome.error,
          t('market.discover.quickInstallFailed'),
        ).message,
        'error',
      );
    },
    [onSelectListing, pushToast, quickInstallItem, t, workspaceRoot],
  );

  const relevantSources = React.useMemo(
    () =>
      sources.filter((src) =>
        src.enabled && (isAgentMarket ? isAgentMarketSource(src) : !isAgentMarketSource(src)),
      ),
    [isAgentMarket, sources],
  );

  // 客户端再做一次稳妥过滤，避免快速切 Tab 期间旧数据瞬闪
  const visibleItems = React.useMemo(() => {
    return items.filter((item) => {
      const sec = (item.section || '').trim().toLowerCase();
      if (isAgentMarket) {
        return sec === 'agent_plugins' || item.kind === 'agent_plugin';
      }
      return sec !== 'agent_plugins' && item.kind !== 'agent_plugin';
    });
  }, [isAgentMarket, items]);

  const defaultMarketplaceLabel = t('market.discover.defaultMarketplace');
  const agentGroups = React.useMemo(
    () => (isAgentMarket ? groupAgentListingsByMarketplace(visibleItems, defaultMarketplaceLabel) : []),
    [defaultMarketplaceLabel, isAgentMarket, visibleItems],
  );

  const selectedKey =
    selection?.kind === 'catalog'
      ? buildMarketItemKey(selection.sourceId, selection.listingId)
      : null;

  const hasActiveFilter = Boolean(filters.query || filters.sourceId);
  const gridClass = selection
    ? 'grid grid-cols-1 gap-2.5'
    : 'grid grid-cols-1 gap-3 md:grid-cols-2';

  const renderCodexPluginCard = (item: MarketListingSummaryDto) => {
    const key = buildMarketItemKey(item.sourceId, item.listingId);
    const active = selectedKey === key;
    const isQuickInstalling = quickInstallingKey === key;
    const canQuickInstall =
      Boolean(item.quickInstallable) && !item.installed && !item.yanked && item.compatOk;
    const isOfficial =
      item.verificationBadge === 'official' || item.verificationBadge === 'verified';
    const metaLine = formatListingBundleMeta(item);
    const eco = (item.ecosystem || '').trim().toLowerCase();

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
          'group flex items-start gap-3.5 rounded-xl border bg-card p-3.5 text-left tx-fast cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40',
          active
            ? 'border-emphasis/65 bg-card shadow-xs ring-1 ring-emphasis/20'
            : 'border-border/80 hover:border-border hover:bg-accent/30',
        )}
      >
        {/* Codex 风格圆角图标块 */}
        <span
          aria-hidden="true"
          className={cn(
            'mt-0.5 inline-flex size-10 shrink-0 items-center justify-center rounded-lg border border-border/75 bg-secondary/65',
            isAgentMarket
              ? eco === 'codex'
                ? 'text-foreground'
                : 'text-[var(--verdor-lapis)]'
              : 'text-emphasis',
          )}
        >
          {isAgentMarket ? (
            <Boxes className="size-4.5" strokeWidth={1.75} />
          ) : item.section === 'mcp_skills' ? (
            <Sparkles className="size-4.5" strokeWidth={1.75} />
          ) : (
            <Puzzle className="size-4.5" strokeWidth={1.75} />
          )}
        </span>

        {/* 中间主信息区：高信噪比三行结构 */}
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[13.5px] font-semibold text-foreground">
              {item.displayName || item.listingId}
            </span>
            {isOfficial ? (
              <ShieldCheck
                aria-label={t('market.discover.officialVerified')}
                className="size-3.5 shrink-0 text-emphasis"
                strokeWidth={2}
              />
            ) : null}
            {item.latestVersion ? (
              <span className="shrink-0 font-mono text-[11px] text-muted-foreground/75">
                v{item.latestVersion}
              </span>
            ) : null}
          </div>

          <p className="line-clamp-2 text-[12px] leading-[1.5] text-muted-foreground">
            {item.summary || t('market.discover.defaultSummary')}
          </p>

          <div
            data-slot="market-card-capability-summary"
            className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-0.5 text-[11px] text-muted-foreground/80"
          >
            <span>{metaLine}</span>
            {!item.compatOk && !item.yanked ? (
              <span className="font-medium text-[var(--verdor-amber)]">{t('market.discover.versionRestricted')}</span>
            ) : null}
          </div>
        </div>

        {/* 右侧克制单一操作钮 */}
        <div
          className="mt-0.5 shrink-0"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          {item.yanked ? (
            <span className="inline-flex h-7 items-center rounded-md border border-destructive/30 bg-destructive/10 px-2 text-[11px] font-medium text-destructive">
              {t('market.discover.yanked')}
            </span>
          ) : item.installed && !item.updateAvailable ? (
            <span className="inline-flex h-7 items-center gap-1 rounded-md bg-secondary/80 px-2.5 text-[11.5px] font-medium text-muted-foreground">
              <Check className="size-3 text-emphasis" strokeWidth={2} />
              <span>{t('market.discover.installed')}</span>
            </span>
          ) : item.updateAvailable ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-slot="market-card-upgrade-btn"
              onClick={() => onSelectListing(item)}
              className="h-7 px-2.5 text-[12px]"
            >
              <ArrowUpCircle className="size-3.5 text-emphasis" strokeWidth={1.75} />
              <span>{t('market.discover.upgrade')}</span>
            </Button>
          ) : canQuickInstall ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={Boolean(quickInstallingKey)}
              data-slot="market-card-quick-install"
              onClick={() => void handleQuickInstall(item)}
              className="h-7 px-2.5 text-[12px]"
            >
              {isQuickInstalling ? (
                <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} />
              ) : (
                <Plus className="size-3.5" strokeWidth={1.75} />
              )}
              <span>{isQuickInstalling ? t('market.discover.installing') : t('market.discover.install')}</span>
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-slot="market-card-configure-install"
              onClick={() => onSelectListing(item)}
              className="h-7 px-2.5 text-[12px]"
            >
              <Download className="size-3.5" strokeWidth={1.75} />
              <span>{t('market.discover.install')}</span>
            </Button>
          )}
        </div>
      </div>
    );
  };

  if (searchUnimplemented) {
    return (
      <div
        data-slot="market-discover-unimplemented"
        className="mx-auto flex max-w-[540px] flex-col items-center justify-center py-16 text-center"
      >
        <EmptyState
          icon={<Store className="size-5 text-emphasis" strokeWidth={1.75} />}
          title={t('market.discover.unimplementedTitle')}
          description={t('market.discover.unimplementedDescription')}
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button type="button" size="sm" onClick={onGoInstalled}>
                {t('market.discover.viewInstalled')}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onOpenAddWizard({ track: 'verdor_plugin' })}
              >
                <Download className="size-3.5" strokeWidth={1.75} />
                <span>{t('market.canvas.addFull')}</span>
              </Button>
            </div>
          }
        />
      </div>
    );
  }

  return (
    <div data-slot="market-discover-view" data-market-mode={marketMode} className="space-y-5">
      {/* Codex 风格极简页头 */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-[20px] font-semibold tracking-tight text-foreground">
            {isAgentMarket ? t('market.discover.agentTitle') : t('market.discover.verdorTitle')}
          </h1>
          <p className="text-[12.5px] text-muted-foreground">
            {isAgentMarket
              ? t('market.discover.agentSubtitle')
              : t('market.discover.verdorSubtitle')}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-slot="market-discover-add-source-btn"
            onClick={() => (onOpenAddSource ? onOpenAddSource() : onOpenSources())}
          >
            <Plus className="size-3.5" strokeWidth={1.75} />
            <span>
              {isAgentMarket
                ? t('market.discover.addSourceAgent')
                : t('market.discover.subscribePrivateSource')}
            </span>
          </Button>
          <button
            type="button"
            aria-label={t('market.discover.refreshCatalog')}
            title={t('market.discover.refreshCatalog')}
            data-slot="market-discover-refresh-btn"
            onClick={() => {
              void loadSources(true);
              void searchCatalog({ section: filters.section || defaultSection });
            }}
            className="inline-flex size-8 items-center justify-center rounded-md border border-border bg-card text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            <RefreshCw
              className={cn('size-3.5', searchLoading && 'animate-spin')}
              strokeWidth={1.75}
            />
          </button>
        </div>
      </div>

      {/* 通透单行搜索 + 轻量胶囊过滤带 */}
      <div className="space-y-2.5">
        <div className="relative">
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
            placeholder={
              isAgentMarket
                ? t('market.discover.searchPlaceholderAgent')
                : t('market.discover.searchPlaceholderVerdor')
            }
            aria-label={t('market.discover.searchAria')}
            data-slot="market-discover-search"
            className="h-9.5 w-full rounded-lg border border-border/85 bg-card pr-8 pl-9.5 text-[13px] text-foreground placeholder:text-muted-foreground/75 select-text tx-fast focus:border-primary/70 focus:outline-none"
          />
          {queryDraft ? (
            <button
              type="button"
              aria-label={t('market.discover.clearSearch')}
              onClick={() => {
                setQueryDraft('');
                handleFilterChange({ query: '' });
              }}
              className="absolute top-1/2 right-2.5 inline-flex size-5 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              <X className="size-3.5" strokeWidth={1.75} />
            </button>
          ) : null}
        </div>

        {/* 轻量横向胶囊筛选（Agent 市场按市场源，Verdor 市场按分类） */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label={t('market.discover.filterAria')}>
            {isAgentMarket ? (
              relevantSources.length > 0 ? (
                <>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={!filters.sourceId}
                    data-slot="market-agent-source-pill-all"
                    onClick={() => handleFilterChange({ sourceId: '', section: 'agent_plugins' })}
                    className={cn(
                      'inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-[12px] tx-fast cursor-pointer',
                      !filters.sourceId
                        ? 'border-foreground/20 bg-foreground text-background font-medium'
                        : 'border-border/80 bg-card text-muted-foreground hover:border-border hover:text-foreground',
                    )}
                  >
                    <span>{t('market.discover.allMarkets')}</span>
                  </button>
                  {relevantSources.map((src) => {
                    const active = filters.sourceId === src.id;
                    return (
                      <button
                        key={src.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        data-slot={`market-agent-source-pill-${src.id}`}
                        onClick={() =>
                          handleFilterChange({ sourceId: src.id, section: 'agent_plugins' })
                        }
                        className={cn(
                          'inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-[12px] tx-fast cursor-pointer',
                          active
                            ? 'border-foreground/20 bg-foreground text-background font-medium'
                            : 'border-border/80 bg-card text-muted-foreground hover:border-border hover:text-foreground',
                        )}
                      >
                        <span>{src.name}</span>
                        {src.itemCount > 0 ? (
                          <span
                            className={cn(
                              'tabular font-mono text-[10.5px]',
                              active ? 'opacity-80' : 'text-muted-foreground/75',
                            )}
                          >
                            {src.itemCount}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </>
              ) : null
            ) : (
              VERDOR_CATEGORY_PILL_IDS.map((pillId) => {
                const currentSec = filters.section || 'plugins';
                const active = currentSec === pillId;
                return (
                  <button
                    key={pillId}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-slot={`market-verdor-pill-${pillId}`}
                    onClick={() => handleFilterChange({ section: pillId, kind: '' })}
                    className={cn(
                      'inline-flex h-7 items-center rounded-full border px-3 text-[12px] tx-fast cursor-pointer',
                      active
                        ? 'border-foreground/20 bg-foreground text-background font-medium'
                        : 'border-border/80 bg-card text-muted-foreground hover:border-border hover:text-foreground',
                    )}
                  >
                    {t(`market.discover.verdorPills.${pillId}`)}
                  </button>
                );
              })
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2 text-[11.5px] text-muted-foreground">
            {hasActiveFilter ? (
              <button
                type="button"
                onClick={handleClearFilters}
                className="text-emphasis tx-fast cursor-pointer hover:underline"
              >
                {t('market.discover.clearFilters')}
              </button>
            ) : null}
            <span className="tabular font-mono">
              {searchLoading
                ? t('market.discover.syncing')
                : t('market.discover.pluginCount', { count: visibleItems.length })}
            </span>
          </div>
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
            <div className="font-medium">{t('market.discover.partialOfflineTitle')}</div>
            <details className="text-[11.5px] text-muted-foreground">
              <summary className="cursor-pointer select-none hover:text-foreground">
                {t('market.discover.viewWarnings', { count: searchWarnings.length })}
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
            <span className="font-medium text-destructive">{t('market.discover.loadErrorTitle')}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void searchCatalog({ section: filters.section || defaultSection })}
            >
              <RefreshCw className="size-3.5" strokeWidth={1.75} />
              <span>{t('market.discover.retry')}</span>
            </Button>
          </div>
          <details className="text-[11.5px] text-muted-foreground">
            <summary className="cursor-pointer select-none hover:text-foreground">{t('market.discover.viewDetails')}</summary>
            <pre className="mt-1.5 max-h-24 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-background/80 p-2 font-mono text-[11px] select-text">
              {presentError(searchError).message}
            </pre>
          </details>
        </div>
      ) : null}

      {/* 加载态 / 空态 / Codex 风格分组或网格 */}
      {searchLoading && visibleItems.length === 0 ? (
        <div className="flex items-center justify-center gap-2 py-16 text-[13px] text-muted-foreground">
          <Loader2 className="size-4 animate-spin text-emphasis" strokeWidth={1.75} />
          <span>{t('market.discover.loadingCatalog')}</span>
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="py-12">
          <EmptyState
            bordered
            icon={
              isAgentMarket ? (
                <Boxes className="size-5 text-[var(--verdor-lapis)]" strokeWidth={1.75} />
              ) : (
                <Package className="size-5 text-emphasis" strokeWidth={1.75} />
              )
            }
            title={
              hasActiveFilter
                ? t('market.discover.emptyFilteredTitle')
                : isAgentMarket
                  ? t('market.discover.emptyAgentTitle')
                  : t('market.discover.emptyVerdorTitle')
            }
            description={
              hasActiveFilter
                ? t('market.discover.emptyFilteredDesc')
                : isAgentMarket
                  ? t('market.discover.emptyAgentDesc')
                  : t('market.discover.emptyVerdorDesc')
            }
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                {hasActiveFilter ? (
                  <Button type="button" variant="outline" size="sm" onClick={handleClearFilters}>
                    {t('market.discover.clearFilters')}
                  </Button>
                ) : (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => (onOpenAddSource ? onOpenAddSource() : onOpenSources())}
                    >
                      <Plus className="size-3.5" strokeWidth={1.75} />
                      <span>
                        {isAgentMarket
                          ? t('market.discover.addAgentSource')
                          : t('market.discover.manageSources')}
                      </span>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        onOpenAddWizard({ track: 'verdor_plugin', pluginSubTab: 'scan' })
                      }
                    >
                      {t('market.discover.importLocalOrGit')}
                    </Button>
                  </>
                )}
              </div>
            }
          />
        </div>
      ) : isAgentMarket && !filters.sourceId && agentGroups.length > 1 ? (
        <div data-slot="market-agent-grouped-sections" className="space-y-7">
          {agentGroups.map((group) => (
            <section key={group.key} className="space-y-3">
              <div className="flex items-center justify-between gap-2 px-0.5">
                <div className="flex items-center gap-2">
                  <h2 className="text-[13.5px] font-semibold text-foreground">{group.title}</h2>
                  <span className="rounded-sm bg-secondary px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                    {formatEcosystemDisplayName(group.ecosystem)}
                  </span>
                  <span className="tabular font-mono text-[11px] text-muted-foreground">
                    {group.items.length}
                  </span>
                </div>
              </div>
              <div data-slot="market-discover-grid" className={gridClass}>
                {group.items.map((item) => renderCodexPluginCard(item))}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div data-slot="market-discover-grid" className={gridClass}>
          {visibleItems.map((item) => renderCodexPluginCard(item))}
        </div>
      )}
    </div>
  );
};
MarketDiscoverView.displayName = 'MarketDiscoverView';

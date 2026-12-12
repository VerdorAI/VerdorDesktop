/**
 * `[Renderer]` 市场左侧画布「发现」视图：跨源实时检索、分区与风险筛选、自适应卡片网格（`design/0037` §3.2）。
 */

import * as React from 'react';
import { presentError } from '@/lib/presentError';
import {
  AlertTriangle,
  ArrowUpCircle,
  CheckCircle2,
  Download,
  Loader2,
  Package,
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
  type MarketSelection,
} from '@/stores/market.store';
import {
  formatMarketKindLabel,
  getTrustTierMeta,
  getVerificationBadgeMeta,
} from './marketHelpers';

// ==============================
// 导出属性契约与组件实现
// ==============================

export interface MarketDiscoverViewProps {
  /** 当前右侧详情浮卡选中的市场上下文。 */
  readonly selection: MarketSelection | null;
  /** 点击任意市场卡片打开右侧详情的回调。 */
  readonly onSelectListing: (item: MarketListingSummaryDto) => void;
  /** 切换至「已安装」主视图（用于旧版服务降级或空态引导）。 */
  readonly onGoInstalled: () => void;
  /** 打开外部插件导入弹窗。 */
  readonly onOpenExternalImport: () => void;
}

const SECTION_PILLS = [
  { id: '', label: '全部' },
  { id: 'plugins', label: '插件扩展' },
  { id: 'mcp_skills', label: 'MCP 与技能' },
] as const;

const TIER_PILLS = [
  { id: '', label: '全部级别' },
  { id: 'T0', label: 'T0 文档' },
  { id: 'T1', label: 'T1 远程' },
  { id: 'T2', label: 'T2 沙箱' },
  { id: 'T3', label: 'T3 本机执行' },
] as const;

const BADGE_PILLS = [
  { id: '', label: '全部来源' },
  { id: 'official', label: '官方' },
  { id: 'verified', label: '已认证' },
  { id: 'community', label: '社区' },
] as const;

/**
 * `[Renderer]` 市场「发现」主内容视图。
 */
export const MarketDiscoverView: React.FC<MarketDiscoverViewProps> = ({
  selection,
  onSelectListing,
  onGoInstalled,
  onOpenExternalImport,
}) => {
  const sources = useMarketStore((s) => s.sources);
  const filters = useMarketStore((s) => s.filters);
  const items = useMarketStore((s) => s.items);
  const totalEstimate = useMarketStore((s) => s.totalEstimate);
  const searchLoading = useMarketStore((s) => s.searchLoading);
  const searchError = useMarketStore((s) => s.searchError);
  const searchWarnings = useMarketStore((s) => s.searchWarnings);
  const searchUnimplemented = useMarketStore((s) => s.searchUnimplemented);
  const setFilters = useMarketStore((s) => s.setFilters);
  const resetFilters = useMarketStore((s) => s.resetFilters);
  const searchCatalog = useMarketStore((s) => s.searchCatalog);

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

  const hasActiveFilter = Boolean(
    filters.query ||
      filters.sourceId ||
      filters.section ||
      filters.trustTier ||
      filters.verificationBadge,
  );

  const selectedKey =
    selection?.kind === 'catalog'
      ? buildMarketItemKey(selection.sourceId, selection.listingId)
      : null;

  const enabledSources = React.useMemo(
    () => sources.filter((src) => src.enabled),
    [sources],
  );

  if (searchUnimplemented) {
    return (
      <div
        data-slot="market-discover-unimplemented"
        className="mx-auto flex max-w-[560px] flex-col items-center justify-center py-14 text-center"
      >
        <EmptyState
          icon={<Store className="size-5 text-primary" strokeWidth={1.75} />}
          title="当前设备服务暂不支持在线市场目录"
          description="升级当前连接的设备服务后即可直接浏览并安装官方与私有市场扩展；现在仍可管理本机已安装的插件、MCP 服务与托管技能，或直接导入本地外部插件。"
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button type="button" size="sm" onClick={onGoInstalled}>
                查看已安装扩展
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={onOpenExternalImport}>
                <Download className="size-3.5" strokeWidth={1.75} />
                <span>导入外部插件</span>
              </Button>
            </div>
          }
        />
      </div>
    );
  }

  return (
    <div data-slot="market-discover-view" className="space-y-4">
      {/* 搜索与核心分区筛选带 */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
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

          {/* 双区分段切换 */}
          <div
            role="tablist"
            aria-label="扩展分区"
            className="inline-flex h-9 items-center gap-0.5 rounded-lg border border-border bg-muted/60 p-0.5"
          >
            {SECTION_PILLS.map((pill) => {
              const active = filters.section === pill.id;
              return (
                <button
                  key={pill.id || 'all'}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-slot={`market-section-pill-${pill.id || 'all'}`}
                  onClick={() => handleFilterChange({ section: pill.id })}
                  className={cn(
                    'h-7 rounded-md px-2.5 text-[12.5px] tx-fast cursor-pointer whitespace-nowrap',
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
        </div>

        {/* 二级精筛：认证来源、信任等级、市场源 */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
          <div className="flex flex-wrap items-center gap-1.5">
            {BADGE_PILLS.map((badge) => {
              const active = filters.verificationBadge === badge.id;
              return (
                <button
                  key={badge.id || 'all-badge'}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleFilterChange({ verificationBadge: badge.id })}
                  className={cn(
                    'rounded-md border px-2 py-1 text-[11.5px] tx-fast cursor-pointer',
                    active
                      ? 'border-primary/40 bg-primary/10 font-medium text-primary'
                      : 'border-border/80 bg-card text-muted-foreground hover:border-border hover:text-foreground',
                  )}
                >
                  {badge.label}
                </button>
              );
            })}

            <span className="mx-0.5 h-3.5 w-px bg-border/80" aria-hidden="true" />

            {TIER_PILLS.map((tier) => {
              const active = filters.trustTier === tier.id;
              return (
                <button
                  key={tier.id || 'all-tier'}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleFilterChange({ trustTier: tier.id })}
                  className={cn(
                    'rounded-md border px-2 py-1 text-[11.5px] tx-fast cursor-pointer',
                    active
                      ? 'border-primary/40 bg-primary/10 font-medium text-primary'
                      : 'border-border/80 bg-card text-muted-foreground hover:border-border hover:text-foreground',
                  )}
                >
                  {tier.label}
                </button>
              );
            })}

            {enabledSources.length > 1 ? (
              <>
                <span className="mx-0.5 h-3.5 w-px bg-border/80" aria-hidden="true" />
                <select
                  aria-label="按市场源筛选"
                  value={filters.sourceId}
                  onChange={(e) => handleFilterChange({ sourceId: e.target.value })}
                  className="h-7 rounded-md border border-border/80 bg-card px-2 text-[11.5px] text-foreground tx-fast focus:border-primary/60 focus:outline-none"
                >
                  <option value="">全部市场源</option>
                  {enabledSources.map((src) => (
                    <option key={src.id} value={src.id}>
                      {src.name}
                    </option>
                  ))}
                </select>
              </>
            ) : null}
          </div>

          <div className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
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

      {/* 骨架/加载态 */}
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
                ? '试试放宽筛选条件或更换关键词，也可以前往「市场源」添加团队私有源。'
                : '官方目录暂未返回条目或当前处于离线状态；你也可以先管理「已安装」扩展或直接导入本地插件。'
            }
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                {hasActiveFilter ? (
                  <Button type="button" variant="outline" size="sm" onClick={handleClearFilters}>
                    重置全部筛选
                  </Button>
                ) : (
                  <>
                    <Button type="button" size="sm" onClick={onGoInstalled}>
                      查看已安装
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={onOpenExternalImport}
                    >
                      导入外部插件
                    </Button>
                  </>
                )}
              </div>
            }
          />
        </div>
      ) : (
        <div
          data-slot="market-discover-grid"
          className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3"
        >
          {items.map((item) => {
            const key = buildMarketItemKey(item.sourceId, item.listingId);
            const active = selectedKey === key;
            const tierMeta = getTrustTierMeta(item.trustTier);
            const badgeMeta = getVerificationBadgeMeta(item.verificationBadge);

            return (
              <button
                key={key}
                type="button"
                data-slot="market-listing-card"
                data-listing-key={key}
                aria-pressed={active}
                onClick={() => onSelectListing(item)}
                className={cn(
                  'group flex flex-col justify-between gap-3 rounded-lg border bg-card p-4 text-left tx-fast cursor-pointer',
                  active
                    ? 'border-primary/65 bg-card shadow-xs ring-1 ring-primary/20'
                    : 'border-border/85 hover:border-primary/40 hover:bg-card/95',
                )}
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        aria-hidden="true"
                        className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-border/80 bg-secondary/70 text-primary"
                      >
                        <Package className="size-4" strokeWidth={1.75} />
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

                    {item.updateAvailable ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-sm border border-primary/35 bg-primary/10 px-1.5 py-0.5 text-[10.5px] font-medium text-primary">
                        <ArrowUpCircle className="size-3" strokeWidth={1.75} />
                        <span>可更新</span>
                      </span>
                    ) : item.installed ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-sm border border-border bg-secondary px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                        <CheckCircle2 className="size-3 text-primary" strokeWidth={1.75} />
                        <span>已安装</span>
                      </span>
                    ) : null}
                  </div>

                  <p className="line-clamp-2 text-[12.5px] leading-[1.55] text-muted-foreground">
                    {item.summary || '点击查看详细介绍、所需权限与安装说明。'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-border/60 pt-2.5">
                  <div className="flex flex-wrap items-center gap-1">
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
                    <span
                      className={cn(
                        'inline-flex items-center rounded-sm border px-1.5 py-0.5 text-[10.5px] font-medium',
                        tierMeta.badgeClass,
                      )}
                    >
                      {tierMeta.shortLabel}
                    </span>
                    <span className="rounded-sm bg-secondary px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                      {formatMarketKindLabel(item.kind)}
                    </span>
                  </div>

                  {item.yanked ? (
                    <span className="rounded-sm border border-destructive/35 bg-destructive/10 px-1.5 py-0.5 text-[10.5px] font-medium text-destructive">
                      已撤回
                    </span>
                  ) : !item.compatOk ? (
                    <span className="rounded-sm border border-[var(--verdor-amber)]/35 bg-[var(--verdor-amber)]/10 px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--verdor-amber)]">
                      版本受限
                    </span>
                  ) : null}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
MarketDiscoverView.displayName = 'MarketDiscoverView';

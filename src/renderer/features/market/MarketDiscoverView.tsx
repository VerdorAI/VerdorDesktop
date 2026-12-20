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

const VERDOR_CATEGORY_PILLS = [
  { id: 'plugins', label: '原生插件' },
  { id: 'all', label: '全部扩展' },
  { id: 'mcp_skills', label: 'MCP 与技能' },
] as const;

interface GroupedListings {
  readonly key: string;
  readonly title: string;
  readonly ecosystem: string;
  readonly items: readonly MarketListingSummaryDto[];
}

function groupAgentListingsByMarketplace(
  items: readonly MarketListingSummaryDto[],
): GroupedListings[] {
  const map = new Map<string, { title: string; ecosystem: string; items: MarketListingSummaryDto[] }>();
  for (const item of items) {
    const mkt = (item.marketplaceName || item.sourceId || '插件市场').trim();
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
        pushToast(`已安装完整插件「${displayName}」`);
        return;
      }
      if (outcome.needsConfiguration) {
        pushToast('该插件包含权限确认或环境变量配置，请在右侧详情完成安装', 'warning');
        onSelectListing(item);
        return;
      }
      pushToast(outcome.error || '安装失败，请打开详情重试', 'error');
    },
    [onSelectListing, pushToast, quickInstallItem, workspaceRoot],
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

  const agentGroups = React.useMemo(
    () => (isAgentMarket ? groupAgentListingsByMarketplace(visibleItems) : []),
    [isAgentMarket, visibleItems],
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
            ? 'border-primary/65 bg-card shadow-xs ring-1 ring-primary/20'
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
              : 'text-primary',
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
                aria-label="官方认证"
                className="size-3.5 shrink-0 text-primary"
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
            {item.summary || '点击查看该完整插件的详细介绍与包含能力。'}
          </p>

          <div
            data-slot="market-card-capability-summary"
            className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-0.5 text-[11px] text-muted-foreground/80"
          >
            <span>{metaLine}</span>
            {!item.compatOk && !item.yanked ? (
              <span className="font-medium text-[var(--verdor-amber)]">· 版本受限</span>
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
              已撤回
            </span>
          ) : item.installed && !item.updateAvailable ? (
            <span className="inline-flex h-7 items-center gap-1 rounded-md bg-secondary/80 px-2.5 text-[11.5px] font-medium text-muted-foreground">
              <Check className="size-3 text-primary" strokeWidth={2} />
              <span>已安装</span>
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
              <ArrowUpCircle className="size-3.5 text-primary" strokeWidth={1.75} />
              <span>升级</span>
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
              <span>{isQuickInstalling ? '安装中' : '安装'}</span>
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
              <span>安装</span>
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
          icon={<Store className="size-5 text-primary" strokeWidth={1.75} />}
          title="当前设备服务暂不支持在线市场目录"
          description="升级设备服务后即可浏览并安装 Verdor 与 Claude / Codex 市场插件；你仍可管理已安装扩展或直接导入。"
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button type="button" size="sm" onClick={onGoInstalled}>
                查看已安装
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onOpenAddWizard({ track: 'verdor_plugin' })}
              >
                <Download className="size-3.5" strokeWidth={1.75} />
                <span>添加 / 导入</span>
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
            {isAgentMarket ? 'Claude / Codex 插件' : 'Verdor 插件'}
          </h1>
          <p className="text-[12.5px] text-muted-foreground">
            {isAgentMarket
              ? '按完整插件浏览并安装 Claude Code 与 Codex 市场扩展，自动保留原包内技能、命令、MCP 与钩子。'
              : '发现并安装幽篁原生工作台扩展、沙箱能力与官方推荐工具。'}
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
            <span>{isAgentMarket ? '添加市场源' : '订阅私有源'}</span>
          </Button>
          <button
            type="button"
            aria-label="刷新市场目录"
            title="刷新市场目录"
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
                ? '搜索 Claude / Codex 插件名称、简介或市场名…'
                : '搜索 Verdor 插件、工具服务或作者…'
            }
            aria-label="搜索市场插件"
            data-slot="market-discover-search"
            className="h-9.5 w-full rounded-lg border border-border/85 bg-card pr-8 pl-9.5 text-[13px] text-foreground placeholder:text-muted-foreground/75 select-text tx-fast focus:border-primary/70 focus:outline-none"
          />
          {queryDraft ? (
            <button
              type="button"
              aria-label="清空搜索词"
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
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="市场筛选">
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
                    <span>全部市场</span>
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
              VERDOR_CATEGORY_PILLS.map((pill) => {
                const currentSec = filters.section || 'plugins';
                const active = currentSec === pill.id;
                return (
                  <button
                    key={pill.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-slot={`market-verdor-pill-${pill.id}`}
                    onClick={() => handleFilterChange({ section: pill.id, kind: '' })}
                    className={cn(
                      'inline-flex h-7 items-center rounded-full border px-3 text-[12px] tx-fast cursor-pointer',
                      active
                        ? 'border-foreground/20 bg-foreground text-background font-medium'
                        : 'border-border/80 bg-card text-muted-foreground hover:border-border hover:text-foreground',
                    )}
                  >
                    {pill.label}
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
                className="text-primary tx-fast cursor-pointer hover:underline"
              >
                清除筛选
              </button>
            ) : null}
            <span className="tabular font-mono">
              {searchLoading ? '同步中…' : `${visibleItems.length} 个插件`}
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
                查看提示（{searchWarnings.length} 条）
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
              onClick={() => void searchCatalog({ section: filters.section || defaultSection })}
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

      {/* 加载态 / 空态 / Codex 风格分组或网格 */}
      {searchLoading && visibleItems.length === 0 ? (
        <div className="flex items-center justify-center gap-2 py-16 text-[13px] text-muted-foreground">
          <Loader2 className="size-4 animate-spin text-primary" strokeWidth={1.75} />
          <span>正在加载插件目录…</span>
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="py-12">
          <EmptyState
            bordered
            icon={
              isAgentMarket ? (
                <Boxes className="size-5 text-[var(--verdor-lapis)]" strokeWidth={1.75} />
              ) : (
                <Package className="size-5 text-primary" strokeWidth={1.75} />
              )
            }
            title={
              hasActiveFilter
                ? '未找到匹配的插件'
                : isAgentMarket
                  ? '尚未订阅任何 Claude / Codex 插件市场'
                  : '当前 Verdor 市场源暂无可展示插件'
            }
            description={
              hasActiveFilter
                ? '试试更换关键词或清除筛选条件。'
                : isAgentMarket
                  ? '你可以直接添加 GitHub 仓库（如 owner/repo）、marketplace.json 链接或本地市场目录，整包安装完整插件。'
                  : '请确认官方市场源已启用且网络畅通，或添加团队私有 Verdor 插件市场源。'
            }
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                {hasActiveFilter ? (
                  <Button type="button" variant="outline" size="sm" onClick={handleClearFilters}>
                    清除筛选
                  </Button>
                ) : (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => (onOpenAddSource ? onOpenAddSource() : onOpenSources())}
                    >
                      <Plus className="size-3.5" strokeWidth={1.75} />
                      <span>{isAgentMarket ? '添加 Claude / Codex 市场源' : '管理市场源'}</span>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        onOpenAddWizard({ track: 'verdor_plugin', pluginSubTab: 'scan' })
                      }
                    >
                      从本机 / Git 直接导入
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

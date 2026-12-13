/**
 * `[Renderer]` 市场左侧画布「市场源」管理视图：官方内置源与自定义私有源列表（`design/0037` §3.2、§4）。
 */

import * as React from 'react';
import { presentError } from '@/lib/presentError';
import {
  AlertTriangle,
  Globe,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { MarketSourceInfoDto } from '@shared/types/index';
import { AsyncActionButton, EmptyState } from '@/components/common';
import { Button } from '@/components/ui/button';
import { SettingsSwitch } from '@/features/settings/components/SettingRow';
import { cn } from '@/lib/utils';
import { useMarketStore, type MarketSelection } from '@/stores/market.store';
import { useUiStore } from '@/stores/ui.store';
import { formatSyncTimestamp, getMarketScopeMeta } from './marketHelpers';

// ==============================
// 导出属性契约与组件实现
// ==============================

export interface MarketSourcesViewProps {
  /** 当前右侧详情选中态。 */
  readonly selection: MarketSelection | null;
  /** 选中某个市场源或新建源的回调。 */
  readonly onSelect: (selection: MarketSelection) => void;
}

/**
 * `[Renderer]` 市场「市场源」主视图。
 */
export const MarketSourcesView: React.FC<MarketSourcesViewProps> = ({
  selection,
  onSelect,
}) => {
  const pushToast = useUiStore((s) => s.pushToast);

  const sources = useMarketStore((s) => s.sources);
  const sourcesLoading = useMarketStore((s) => s.sourcesLoading);
  const sourcesError = useMarketStore((s) => s.sourcesError);
  const sourcesUnimplemented = useMarketStore((s) => s.sourcesUnimplemented);
  const loadSources = useMarketStore((s) => s.loadSources);
  const upsertSource = useMarketStore((s) => s.upsertSource);

  const [togglingSourceId, setTogglingSourceId] = React.useState<string | null>(null);

  const handleToggleSource = React.useCallback(
    async (source: MarketSourceInfoDto, nextEnabled: boolean) => {
      if (togglingSourceId) return;
      setTogglingSourceId(source.id);
      try {
        await upsertSource({
          id: source.id,
          name: source.name,
          kind: source.kind,
          url: source.url,
          enabled: nextEnabled,
          scope: source.scope,
          pinnedPubkeys: source.pinnedPubkeys,
        });
        pushToast(nextEnabled ? `已启用市场源「${source.name}」` : `已停用市场源「${source.name}」`);
      } catch (err) {
        pushToast(err instanceof Error ? err.message : '更新市场源状态失败', 'error');
      } finally {
        setTogglingSourceId(null);
      }
    },
    [pushToast, togglingSourceId, upsertSource],
  );

  if (sourcesUnimplemented) {
    return (
      <div data-slot="market-sources-unimplemented" className="py-12">
        <EmptyState
          bordered
          icon={<Globe className="size-5 text-primary" strokeWidth={1.75} />}
          title="当前设备服务暂不支持多源订阅管理"
          description="升级当前连接的设备服务后即可接入 Verdor 官方市场源与团队私有市场源。"
        />
      </div>
    );
  }

  return (
    <div data-slot="market-sources-view" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[12.5px] text-muted-foreground">
          已订阅 {sources.length} 个市场源，可同时接入官方市场与团队私有目录
        </div>
        <div className="flex items-center gap-1.5">
          <AsyncActionButton
            variant="outline"
            size="sm"
            loading={sourcesLoading}
            loadingText="同步中…"
            onClick={() => loadSources(true)}
          >
            <RefreshCw className="size-3.5" strokeWidth={1.75} />
            <span>同步全部源</span>
          </AsyncActionButton>
          <Button
            type="button"
            size="sm"
            data-slot="market-sources-add-inline-btn"
            onClick={() => onSelect({ kind: 'source_create' })}
          >
            <Plus className="size-3.5" strokeWidth={1.75} />
            <span>添加市场源</span>
          </Button>
        </div>
      </div>

      {sourcesError ? (
        <div
          role="alert"
          className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/8 px-4 py-3 text-[12.5px] text-foreground"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-destructive">暂时无法加载市场源列表</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void loadSources(false)}>
              重试
            </Button>
          </div>
          <details className="text-[11.5px] text-muted-foreground">
            <summary className="cursor-pointer select-none hover:text-foreground">查看详情</summary>
            <pre className="mt-1.5 max-h-20 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-background/80 p-2 font-mono text-[11px] select-text">
              {presentError(sourcesError).message}
            </pre>
          </details>
        </div>
      ) : sourcesLoading && sources.length === 0 ? (
        <div className="flex items-center justify-center gap-2 py-12 text-[13px] text-muted-foreground">
          <Loader2 className="size-4 animate-spin text-primary" strokeWidth={1.75} />
          <span>正在加载市场源…</span>
        </div>
      ) : (
        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
          {sources.map((source) => {
            const isSelected = selection?.kind === 'source' && selection.sourceId === source.id;
            const scopeMeta = getMarketScopeMeta(source.scope);
            return (
              <div
                key={source.id}
                data-slot="market-source-row"
                data-source-id={source.id}
                onClick={() => onSelect({ kind: 'source', sourceId: source.id })}
                className={cn(
                  'flex items-center justify-between gap-3 px-4 py-3.5 tx-fast cursor-pointer',
                  isSelected ? 'bg-primary/8' : 'hover:bg-accent/50',
                )}
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-[13.5px] font-medium text-foreground">
                      {source.name}
                    </span>
                    <span
                      data-slot="market-source-scope-badge"
                      className={cn(
                        'inline-flex items-center rounded-sm border px-1.5 py-0.5 text-[10.5px] font-medium',
                        scopeMeta.badgeClass,
                      )}
                    >
                      {scopeMeta.label}
                    </span>
                    {source.builtin ? (
                      <span className="inline-flex items-center gap-1 rounded-sm border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-[10.5px] font-medium text-primary">
                        <ShieldCheck className="size-3" strokeWidth={1.75} />
                        <span>内置官方源</span>
                      </span>
                    ) : null}
                    <span className="rounded-sm bg-secondary px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                      {source.kind === 'static_index' ? '静态索引' : '标准目录服务'}
                    </span>
                    {source.authConfigured ? (
                      <span className="inline-flex items-center gap-1 rounded-sm border border-border bg-secondary px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                        <KeyRound className="size-2.5" strokeWidth={1.75} />
                        <span>已配置令牌</span>
                      </span>
                    ) : null}
                  </div>

                  <div className="truncate font-mono text-[11.5px] text-muted-foreground select-text">
                    {source.url}
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-muted-foreground">
                    <span className="tabular">{source.itemCount} 项扩展</span>
                    <span>上次同步：{formatSyncTimestamp(source.lastSyncedUnixMs)}</span>
                    {source.lastError ? (
                      <span className="inline-flex items-center gap-1 text-[var(--verdor-amber)]">
                        <AlertTriangle className="size-3" strokeWidth={1.75} />
                        <span className="truncate max-w-[260px]">{presentError(source.lastError).message}</span>
                      </span>
                    ) : null}
                  </div>
                </div>

                <div
                  className="flex shrink-0 items-center gap-2"
                  onClick={(event) => event.stopPropagation()}
                >
                  <SettingsSwitch
                    checked={source.enabled}
                    disabled={togglingSourceId === source.id}
                    ariaLabel={`启停市场源 ${source.name}`}
                    onCheckedChange={(checked) => void handleToggleSource(source, checked)}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
MarketSourcesView.displayName = 'MarketSourcesView';

/**
 * `[Renderer]` 市场源订阅管理视图：按「Verdor 插件市场」与「Claude / Codex 插件市场」双市场分组管理（`design/0037`、`design/0087`）。
 */

import * as React from 'react';
import { presentError } from '@/lib/presentError';
import {
  AlertTriangle,
  Boxes,
  Globe,
  KeyRound,
  Loader2,
  Plus,
  Puzzle,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { MarketSourceInfoDto } from '@shared/types/index';
import { AsyncActionButton, EmptyState } from '@/components/common';
import { Button } from '@/components/ui/button';
import { SettingsSwitch } from '@/features/settings/components/SettingRow';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useMarketStore, type MarketSelection } from '@/stores/market.store';
import { useUiStore } from '@/stores/ui.store';
import {
  formatEcosystemDisplayName,
  formatMarketSourceKindLabel,
  formatSyncTimestamp,
  isAgentMarketSource,
  isUnimplementedRpcError,
} from './marketHelpers';

// ==============================
// 导出属性契约与组件实现
// ==============================

/** {@link MarketSourcesView} 组件输入属性。 */
export interface MarketSourcesViewProps {
  /** 当前右侧详情选中态。 */
  readonly selection: MarketSelection | null;
  /** 选中某个市场源或新建源的回调。 */
  readonly onSelect: (selection: MarketSelection) => void;
}

/**
 * `[Renderer]` 市场源分管视图（Verdor 插件市场源 × Claude / Codex 插件市场源）。
 */
export const MarketSourcesView: React.FC<MarketSourcesViewProps> = ({
  selection,
  onSelect,
}) => {
  const { t } = useAppTranslation('market');
  const pushToast = useUiStore((s) => s.pushToast);

  const sources = useMarketStore((s) => s.sources);
  const sourcesLoading = useMarketStore((s) => s.sourcesLoading);
  const sourcesError = useMarketStore((s) => s.sourcesError);
  const sourcesUnimplemented = useMarketStore((s) => s.sourcesUnimplemented);
  const loadSources = useMarketStore((s) => s.loadSources);
  const upsertSource = useMarketStore((s) => s.upsertSource);
  const setTargetExternalCapabilityDecision = useMarketStore(
    (s) => s.setTargetExternalCapabilityDecision,
  );

  const [togglingSourceId, setTogglingSourceId] = React.useState<string | null>(null);

  const handleToggleSource = React.useCallback(
    async (source: MarketSourceInfoDto, nextEnabled: boolean) => {
      if (togglingSourceId) return;
      setTogglingSourceId(source.id);
      try {
        if (source.autoDiscovered) {
          try {
            await setTargetExternalCapabilityDecision({
              originKey: `market_source:${source.id}`,
              capabilityKind: 'market_source',
              originEcosystem: source.ecosystem || 'claude_code',
              enabled: nextEnabled,
            });
          } catch (err) {
            if (!isUnimplementedRpcError(err)) {
              throw err;
            }
            await upsertSource({
              id: source.id,
              name: source.name,
              kind: source.kind,
              url: source.url,
              enabled: nextEnabled,
              scope: source.scope,
              pinnedPubkeys: source.pinnedPubkeys,
            });
          }
        } else {
          await upsertSource({
            id: source.id,
            name: source.name,
            kind: source.kind,
            url: source.url,
            enabled: nextEnabled,
            scope: source.scope,
            pinnedPubkeys: source.pinnedPubkeys,
          });
        }
        pushToast(
          nextEnabled
            ? t('market.sources.toastEnabled', { name: source.name })
            : t('market.sources.toastDisabled', { name: source.name }),
        );
      } catch (err) {
        pushToast(presentError(err, t('market.sources.toastToggleFailed')).message, 'error');
      } finally {
        setTogglingSourceId(null);
      }
    },
    [pushToast, setTargetExternalCapabilityDecision, t, togglingSourceId, upsertSource],
  );

  const { verdorSources, agentSources } = React.useMemo(() => {
    const verdor: MarketSourceInfoDto[] = [];
    const agent: MarketSourceInfoDto[] = [];
    for (const s of sources) {
      if (isAgentMarketSource(s)) agent.push(s);
      else verdor.push(s);
    }
    return { verdorSources: verdor, agentSources: agent };
  }, [sources]);

  if (sourcesUnimplemented) {
    return (
      <div data-slot="market-sources-unimplemented" className="py-12">
        <EmptyState
          bordered
          icon={<Globe className="size-5 text-emphasis" strokeWidth={1.75} />}
          title={t('market.sources.unimplementedTitle')}
          description={t('market.sources.unimplementedDesc')}
        />
      </div>
    );
  }

  const renderSourceRow = (source: MarketSourceInfoDto) => {
    const isSelected = selection?.kind === 'source' && selection.sourceId === source.id;
    const isAgent = isAgentMarketSource(source);
    return (
      <div
        key={source.id}
        data-slot="market-source-row"
        data-source-id={source.id}
        onClick={() => onSelect({ kind: 'source', sourceId: source.id })}
        className={cn(
          'flex items-center justify-between gap-3 px-3.5 py-3 tx-fast cursor-pointer',
          isSelected ? 'bg-emphasis/8' : 'hover:bg-accent/50',
        )}
      >
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-[13px] font-medium text-foreground">
              {source.name}
            </span>
            {source.builtin ? (
              <span className="inline-flex items-center gap-1 rounded-sm border border-emphasis/30 bg-emphasis/10 px-1.5 py-0.5 text-[10.5px] font-medium text-emphasis">
                <ShieldCheck className="size-2.5" strokeWidth={1.75} />
                <span>{t('market.sources.officialBuiltin')}</span>
              </span>
            ) : null}
            {source.autoDiscovered ? (
              <span className="rounded-sm border border-[var(--verdor-lapis)]/30 bg-[var(--verdor-lapis)]/10 px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--verdor-lapis)]">
                {t('market.sources.autoDiscovered')}
              </span>
            ) : null}
            {isAgent ? (
              <span className="rounded-sm bg-secondary px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                {formatEcosystemDisplayName(source.ecosystem)}
              </span>
            ) : null}
            <span className="rounded-sm bg-secondary px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
              {formatMarketSourceKindLabel(source.kind)}
            </span>
            {source.authConfigured ? (
              <span className="inline-flex items-center gap-1 rounded-sm border border-border bg-secondary px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                <KeyRound className="size-2.5" strokeWidth={1.75} />
                <span>{t('market.sources.tokenConfigured')}</span>
              </span>
            ) : null}
          </div>

          <div className="truncate font-mono text-[11px] text-muted-foreground select-text">
            {source.url}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
            <span className="tabular">{t('market.sources.pluginCount', { count: source.itemCount })}</span>
            <span>{t('market.sources.syncedAt', { time: formatSyncTimestamp(source.lastSyncedUnixMs) })}</span>
            {source.lastError ? (
              <span className="inline-flex items-center gap-1 text-[var(--verdor-amber)]">
                <AlertTriangle className="size-3" strokeWidth={1.75} />
                <span className="max-w-[220px] truncate">{presentError(source.lastError).message}</span>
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
            ariaLabel={t('market.sources.toggleSourceAria', { name: source.name })}
            onCheckedChange={(checked) => void handleToggleSource(source, checked)}
          />
        </div>
      </div>
    );
  };

  return (
    <div data-slot="market-sources-view" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[12px] text-muted-foreground">
          {t('market.sources.connectedCount', { count: sources.length })}
        </div>
        <div className="flex items-center gap-1.5">
          <AsyncActionButton
            variant="outline"
            size="sm"
            loading={sourcesLoading}
            loadingText={t('market.sources.syncing')}
            onClick={() => loadSources(true)}
          >
            <RefreshCw className="size-3.5" strokeWidth={1.75} />
            <span>{t('market.sources.syncAll')}</span>
          </AsyncActionButton>
          <Button
            type="button"
            size="sm"
            data-slot="market-sources-add-inline-btn"
            onClick={() => onSelect({ kind: 'source_create' })}
          >
            <Plus className="size-3.5" strokeWidth={1.75} />
            <span>{t('market.sources.addSource')}</span>
          </Button>
        </div>
      </div>

      {sourcesError ? (
        <div
          role="alert"
          className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/8 px-4 py-3 text-[12.5px] text-foreground"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-destructive">{t('market.sources.loadError')}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void loadSources(false)}>
              {t('market.discover.retry')}
            </Button>
          </div>
          <details className="text-[11.5px] text-muted-foreground">
            <summary className="cursor-pointer select-none hover:text-foreground">{t('market.discover.viewDetails')}</summary>
            <pre className="mt-1.5 max-h-20 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-background/80 p-2 font-mono text-[11px] select-text">
              {presentError(sourcesError).message}
            </pre>
          </details>
        </div>
      ) : sourcesLoading && sources.length === 0 ? (
        <div className="flex items-center justify-center gap-2 py-12 text-[13px] text-muted-foreground">
          <Loader2 className="size-4 animate-spin text-emphasis" strokeWidth={1.75} />
          <span>{t('market.sources.loading')}</span>
        </div>
      ) : (
        <div className="space-y-5">
          {/* 分组 1：Claude / Codex 插件市场源 */}
          <section data-slot="market-sources-group-agent" className="space-y-2">
            <div className="flex items-center justify-between px-0.5">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold text-foreground">
                <Boxes className="size-3.5 text-[var(--verdor-lapis)]" strokeWidth={1.75} />
                <span>{t('market.sources.agentGroupTitle')}</span>
                <span className="tabular font-mono text-[11px] font-normal text-muted-foreground">
                  {agentSources.length}
                </span>
              </div>
            </div>
            {agentSources.length === 0 ? (
              <div className="rounded-lg border border-border/80 bg-muted/20 px-3.5 py-3 text-[12px] text-muted-foreground">
                {t('market.sources.agentGroupEmpty')}
              </div>
            ) : (
              <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
                {agentSources.map(renderSourceRow)}
              </div>
            )}
          </section>

          {/* 分组 2：Verdor 插件市场源 */}
          <section data-slot="market-sources-group-verdor" className="space-y-2">
            <div className="flex items-center justify-between px-0.5">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold text-foreground">
                <Puzzle className="size-3.5 text-emphasis" strokeWidth={1.75} />
                <span>{t('market.sources.verdorGroupTitle')}</span>
                <span className="tabular font-mono text-[11px] font-normal text-muted-foreground">
                  {verdorSources.length}
                </span>
              </div>
            </div>
            <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
              {verdorSources.map(renderSourceRow)}
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
MarketSourcesView.displayName = 'MarketSourcesView';

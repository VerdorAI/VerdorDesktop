/**
 * `[Renderer]` 下半区双栏消耗透视排行（左栏「按智能体与模型」四色构成微轨 + 右栏「按项目分布」总览彩带，对应 `design/0056 §二.2.3`）。
 */

import * as React from 'react';
import { FolderGit2, MessageSquare } from 'lucide-react';
import type { ModelUsageRowDto, ProjectUsageRowDto } from '@shared/types/index';
import { AiBrandIcon } from '@/components/icons';
import { getVerdorChartColor } from '@/components/ui/chart';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import {
  buildTokenComposition,
  formatUsageTokens,
  formatUsageUsd,
  sumUsageTokens,
} from './usageHelpers';

// ==============================
// 导出组件属性契约
// ==============================

export interface UsageRankingsProps {
  readonly topModels: readonly ModelUsageRowDto[];
  readonly topProjects: readonly ProjectUsageRowDto[];
  readonly selectedProviderId: string | null;
  readonly onSelectProvider: (providerId: string) => void;
}

// ==============================
// 导出双栏消耗排行组件
// ==============================

/**
 * `[Renderer]` 基于容器宽度自适应的双栏消耗透视排行（`@[720px]/usage:grid-cols-2`）。
 */
export const UsageRankings: React.FC<UsageRankingsProps> = ({
  topModels,
  topProjects,
  selectedProviderId,
  onSelectProvider,
}) => {
  const { t } = useAppTranslation('market');
  const visibleModels = React.useMemo(() => topModels.slice(0, 8), [topModels]);
  const visibleProjects = React.useMemo(() => topProjects.slice(0, 8), [topProjects]);

  const totalModelTokens = React.useMemo(
    () => visibleModels.reduce((sum, row) => sum + sumUsageTokens(row.usage), 0),
    [visibleModels],
  );
  const maxModelTokens = React.useMemo(
    () => visibleModels.reduce((max, row) => Math.max(max, sumUsageTokens(row.usage)), 0),
    [visibleModels],
  );
  const totalProjectTokens = React.useMemo(
    () => visibleProjects.reduce((sum, row) => sum + sumUsageTokens(row.usage), 0),
    [visibleProjects],
  );
  const maxProjectTokens = React.useMemo(
    () => visibleProjects.reduce((max, row) => Math.max(max, sumUsageTokens(row.usage)), 0),
    [visibleProjects],
  );

  return (
    <div
      data-slot="usage-rankings-grid"
      className="grid grid-cols-1 gap-4 @[720px]/usage:grid-cols-2 select-none"
    >
      {/* 左栏：按智能体与模型（带四色 Token 构成微轨 + 份额百分比） */}
      <section
        data-slot="usage-ranking-models"
        className="flex flex-col gap-3 rounded-xl border border-border/75 bg-card p-4.5 shadow-2xs"
      >
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-[13.5px] font-medium text-foreground">{t('usage.rankings.modelsTitle')}</h3>
          {visibleModels.length > 0 ? (
            <span className="text-[11px] text-muted-foreground">{t('usage.rankings.modelsHint')}</span>
          ) : null}
        </div>

        {visibleModels.length === 0 ? (
          <div className="flex h-[144px] items-center justify-center rounded-lg bg-secondary/40 text-[12px] text-muted-foreground">
            {t('usage.rankings.modelsEmpty')}
          </div>
        ) : (
          <div className="space-y-1">
            {visibleModels.map((row) => {
              const tokens = sumUsageTokens(row.usage);
              const barPct =
                maxModelTokens > 0 ? Math.max(4, Math.round((tokens / maxModelTokens) * 100)) : 0;
              const sharePct = totalModelTokens > 0 ? (tokens / totalModelTokens) * 100 : 0;
              const compSegs = buildTokenComposition(row.usage);
              const costText = formatUsageUsd(row.usage.costUsd);
              const isSelected = Boolean(selectedProviderId && selectedProviderId === row.providerId);

              return (
                <button
                  key={`${row.providerId}:${row.modelId}`}
                  type="button"
                  data-slot="usage-ranking-model-row"
                  data-provider-id={row.providerId}
                  onClick={() => {
                    if (row.providerId) onSelectProvider(row.providerId);
                  }}
                  className={cn(
                    'flex w-full flex-col gap-1.5 rounded-lg px-2.5 py-2 text-left transition-colors duration-150 ease-out cursor-pointer',
                    isSelected ? 'bg-primary/10' : 'hover:bg-secondary/55',
                  )}
                >
                  <div className="flex items-center justify-between gap-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <AiBrandIcon
                        brand={row.iconKey || row.providerId}
                        providerId={row.providerId}
                        modelId={row.modelId}
                        size={16}
                        framed
                        fallbackName={row.providerDisplayName || row.providerId}
                      />
                      <div className="min-w-0">
                        <div className="truncate font-mono text-[12px] font-medium text-foreground">
                          {row.modelId || t('usage.rankings.unnamedModel')}
                        </div>
                        <div className="truncate text-[11px] text-muted-foreground tabular">
                          {t('usage.rankings.providerTurns', {
                            provider: row.providerDisplayName || row.providerId,
                            count: row.turnCount,
                          })}
                        </div>
                      </div>
                    </div>

                    <div className="shrink-0 text-right tabular">
                      <div className="font-mono text-[12px] font-medium text-foreground">
                        {formatUsageTokens(tokens)}
                      </div>
                      <div className="font-mono text-[10.5px] text-muted-foreground">
                        {costText !== '—' ? `${costText} · ` : ''}
                        {sharePct.toFixed(1)}%
                      </div>
                    </div>
                  </div>

                  {/* 四色 Token 构成微轨（反映相对规模 × 内部构成） */}
                  <div className="h-1 w-full overflow-hidden rounded-full bg-foreground/[0.07]">
                    <div
                      className="flex h-full gap-px overflow-hidden rounded-full"
                      style={{ width: `${barPct}%` }}
                    >
                      {compSegs.length > 0 ? (
                        compSegs.map((seg) => (
                          <span
                            key={seg.key}
                            style={{
                              width: `${seg.percent}%`,
                              backgroundColor: seg.colorVar,
                            }}
                          />
                        ))
                      ) : (
                        <span className="h-full w-full bg-primary/80" />
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* 右栏：按项目分布（顶部总览彩带 + 仓库明细） */}
      <section
        data-slot="usage-ranking-projects"
        className="flex flex-col gap-3 rounded-xl border border-border/75 bg-card p-4.5 shadow-2xs"
      >
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-[13.5px] font-medium text-foreground">{t('usage.rankings.projectsTitle')}</h3>
          {visibleProjects.length > 0 ? (
            <span className="text-[11px] text-muted-foreground">{t('usage.rankings.projectsHint')}</span>
          ) : null}
        </div>

        {visibleProjects.length === 0 ? (
          <div className="flex h-[144px] items-center justify-center rounded-lg bg-secondary/40 text-[12px] text-muted-foreground">
            {t('usage.rankings.projectsEmpty')}
          </div>
        ) : (
          <>
            {/* 项目份额总览彩带 */}
            {totalProjectTokens > 0 ? (
              <div aria-hidden="true" className="flex h-1.5 w-full gap-0.5">
                {visibleProjects.map((row, idx) => {
                  const tokens = sumUsageTokens(row.usage);
                  const pct = (tokens / totalProjectTokens) * 100;
                  if (pct <= 0) return null;
                  const isFreeChat = !row.projectId.trim();
                  const color = isFreeChat
                    ? 'var(--muted-foreground)'
                    : getVerdorChartColor(idx);
                  return (
                    <span
                      key={row.projectId || '__free_chat__'}
                      className="h-full rounded-xs"
                      style={{
                        width: `${Math.max(pct, 2)}%`,
                        backgroundColor: color,
                      }}
                    />
                  );
                })}
              </div>
            ) : null}

            <div className="space-y-1">
              {visibleProjects.map((row, idx) => {
                const isFreeChat = !row.projectId.trim();
                const label = isFreeChat
                  ? t('usage.rankings.freeChat')
                  : row.displayName.trim() || t('usage.rankings.freeChat');
                const tokens = sumUsageTokens(row.usage);
                const barPct =
                  maxProjectTokens > 0
                    ? Math.max(4, Math.round((tokens / maxProjectTokens) * 100))
                    : 0;
                const sharePct =
                  totalProjectTokens > 0 ? (tokens / totalProjectTokens) * 100 : 0;
                const costText = formatUsageUsd(row.usage.costUsd);
                const color = isFreeChat
                  ? 'var(--muted-foreground)'
                  : getVerdorChartColor(idx);

                return (
                  <div
                    key={row.projectId || '__free_chat__'}
                    data-slot="usage-ranking-project-row"
                    className="flex flex-col gap-1.5 rounded-lg px-2.5 py-2 transition-colors duration-150 ease-out hover:bg-secondary/40"
                  >
                    <div className="flex items-center justify-between gap-2.5">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          aria-hidden="true"
                          className="inline-flex size-5.5 shrink-0 items-center justify-center rounded-md bg-secondary/65"
                          style={{ color }}
                        >
                          {isFreeChat ? (
                            <MessageSquare className="size-3" strokeWidth={1.75} />
                          ) : (
                            <FolderGit2 className="size-3" strokeWidth={1.75} />
                          )}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-[12.5px] font-medium text-foreground">
                            {label}
                          </div>
                          <div className="truncate text-[11px] text-muted-foreground tabular">
                            {t('usage.rankings.projectSessionsTurns', {
                              sessions: row.sessionCount,
                              turns: row.turnCount,
                            })}
                          </div>
                        </div>
                      </div>

                      <div className="shrink-0 text-right tabular">
                        <div className="font-mono text-[12px] font-medium text-foreground">
                          {formatUsageTokens(tokens)}
                        </div>
                        <div className="font-mono text-[10.5px] text-muted-foreground">
                          {costText !== '—' ? `${costText} · ` : ''}
                          {sharePct.toFixed(1)}%
                        </div>
                      </div>
                    </div>

                    <div className="h-1 w-full overflow-hidden rounded-full bg-foreground/[0.07]">
                      <div
                        className="h-full rounded-full opacity-85"
                        style={{ width: `${barPct}%`, backgroundColor: color }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>
    </div>
  );
};
UsageRankings.displayName = 'UsageRankings';

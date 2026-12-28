/**
 * `[Renderer]` 幽篁「用量总览」第三章：双栏无框消耗对账（左栏「按智能体与模型」四色构成微轨 × 右栏「按项目分布」比例彩带，对应 `design/0056` V4、`spec/0008`）。
 */

import * as React from 'react';
import { FolderGit2, MessageSquare } from 'lucide-react';
import type { ModelUsageRowDto, ProjectUsageRowDto } from '@shared/types/index';
import { AiBrandIcon } from '@/components/icons';
import { getVerdorChartColor } from '@/components/ui/chart';
import {
  DEFAULT_LOCAL_DEVICE_COLOR,
  resolveDeviceColorTone,
} from '@/components/ui/device-color-registry';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import type { AggregatedProjectUsageRow } from '@/stores/usage.store';
import {
  buildTokenComposition,
  formatUsageTokens,
  formatUsageUsd,
  sumUsageTokens,
} from './usageHelpers';

// ==============================
// 导出组件属性契约
// ==============================

/** {@link UsageRankings} 组件输入属性。 */
export interface UsageRankingsProps {
  /** 按消耗排序的智能体与模型排行列表。 */
  readonly topModels: readonly ModelUsageRowDto[];
  /** 按消耗排序的项目排行列表（兼容单设备与多设备聚合行）。 */
  readonly topProjects: readonly (ProjectUsageRowDto | AggregatedProjectUsageRow)[];
  /** 当前处于选中高亮状态的提供方 ID。 */
  readonly selectedProviderId: string | null;
  /** 多机聚合视图下是否在项目行展示设备语义色标。 */
  readonly showDeviceBadges?: boolean;
  /** 点击模型行联动打开对应智能体详情的回调。 */
  readonly onSelectProvider: (providerId: string) => void;
}

// ==============================
// 导出双栏无框消耗对账组件
// ==============================

/**
 * `[Renderer]` 无外框双栏消耗构成对账表（`@[720px]/usage:grid-cols-2`）。
 */
export const UsageRankings: React.FC<UsageRankingsProps> = ({
  topModels,
  topProjects,
  selectedProviderId,
  showDeviceBadges = false,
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
      className="grid grid-cols-1 gap-x-11 gap-y-8 @[720px]/usage:grid-cols-2 select-none"
    >
      {/* 左栏：按智能体与模型（无外框，悬停柔底 + 四色 Token 构成微轨） */}
      <section data-slot="usage-ranking-models" className="flex min-w-0 flex-col gap-3">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-[15.5px] font-semibold tracking-[-0.015em] text-foreground">
            {t('usage.rankings.modelsTitle')}
          </h3>
          {visibleModels.length > 0 ? (
            <span className="text-[11.5px] text-muted-foreground">
              {t('usage.rankings.modelsHint')}
            </span>
          ) : null}
        </div>

        {visibleModels.length === 0 ? (
          <div className="flex h-[124px] items-center justify-center rounded-lg bg-secondary/35 text-[12px] text-muted-foreground">
            {t('usage.rankings.modelsEmpty')}
          </div>
        ) : (
          <div className="space-y-0.5">
            {visibleModels.map((row, idx) => {
              const tokens = sumUsageTokens(row.usage);
              const barPct =
                maxModelTokens > 0 ? Math.max(4, Math.round((tokens / maxModelTokens) * 100)) : 0;
              const sharePct = totalModelTokens > 0 ? (tokens / totalModelTokens) * 100 : 0;
              const compSegs = buildTokenComposition(row.usage);
              const costText = formatUsageUsd(row.usage.costUsd);
              const isSelected = Boolean(
                selectedProviderId && selectedProviderId === row.providerId,
              );

              return (
                <button
                  key={`${row.providerId}:${row.modelId}:${idx}`}
                  type="button"
                  data-slot="usage-ranking-model-row"
                  data-provider-id={row.providerId}
                  onClick={() => {
                    if (row.providerId) onSelectProvider(row.providerId);
                  }}
                  className={cn(
                    '-mx-2.5 flex w-[calc(100%+1.25rem)] cursor-pointer flex-col gap-1.5 rounded-lg px-2.5 py-2 text-left transition-colors duration-150 ease-out',
                    isSelected ? 'bg-emphasis/10' : 'hover:bg-accent/45',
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
                      <div className="font-mono text-[12.5px] font-medium text-foreground">
                        {formatUsageTokens(tokens)}
                      </div>
                      <div className="font-mono text-[10.5px] text-muted-foreground">
                        {costText !== '—' ? `${costText} · ` : ''}
                        {sharePct.toFixed(1)}%
                      </div>
                    </div>
                  </div>

                  {/* 四色 Token 构成微轨 */}
                  <div className="h-[3.5px] w-full overflow-hidden rounded-full bg-foreground/[0.08]">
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

      {/* 右栏：按项目分布（顶部总览比例彩带 + 无框仓库明细行） */}
      <section data-slot="usage-ranking-projects" className="flex min-w-0 flex-col gap-3">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-[15.5px] font-semibold tracking-[-0.015em] text-foreground">
            {t('usage.rankings.projectsTitle')}
          </h3>
          {visibleProjects.length > 0 ? (
            <span className="text-[11.5px] text-muted-foreground">
              {t('usage.rankings.projectsHint')}
            </span>
          ) : null}
        </div>

        {visibleProjects.length === 0 ? (
          <div className="flex h-[124px] items-center justify-center rounded-lg bg-secondary/35 text-[12px] text-muted-foreground">
            {t('usage.rankings.projectsEmpty')}
          </div>
        ) : (
          <div className="space-y-2.5">
            {/* 顶部项目份额连续光谱 */}
            {totalProjectTokens > 0 ? (
              <div
                aria-hidden="true"
                className="flex h-[4.5px] w-full gap-0.5 overflow-hidden rounded-full"
              >
                {visibleProjects.map((row, idx) => {
                  const tokens = sumUsageTokens(row.usage);
                  const share = (tokens / totalProjectTokens) * 100;
                  if (share <= 0) return null;
                  return (
                    <span
                      key={`ribbon:${row.projectId || 'free'}:${idx}`}
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.max(share, 2)}%`,
                        backgroundColor: getVerdorChartColor(idx),
                      }}
                    />
                  );
                })}
              </div>
            ) : null}

            <div className="space-y-0.5">
              {visibleProjects.map((row, idx) => {
                const aggRow = row as Partial<AggregatedProjectUsageRow>;
                const isFreeChat = !row.projectId.trim();
                const displayName =
                  row.displayName.trim() ||
                  (isFreeChat ? t('usage.rankings.freeChat') : row.projectId);
                const tokens = sumUsageTokens(row.usage);
                const barPct =
                  maxProjectTokens > 0
                    ? Math.max(4, Math.round((tokens / maxProjectTokens) * 100))
                    : 0;
                const sharePct = totalProjectTokens > 0 ? (tokens / totalProjectTokens) * 100 : 0;
                const costText = formatUsageUsd(row.usage.costUsd);
                const projectColor = getVerdorChartColor(idx);
                const deviceAlias = showDeviceBadges ? aggRow.deviceAlias : undefined;
                const deviceDotColor = deviceAlias
                  ? resolveDeviceColorTone(aggRow.deviceColorToken || DEFAULT_LOCAL_DEVICE_COLOR)
                      .dotColor
                  : null;

                return (
                  <div
                    key={`${aggRow.nodeId ?? ''}::${row.projectId || '__free_chat__'}:${idx}`}
                    data-slot="usage-ranking-project-row"
                    className="-mx-2.5 flex flex-col gap-1.5 rounded-lg px-2.5 py-2 transition-colors duration-150 ease-out hover:bg-accent/45"
                  >
                    <div className="flex items-center justify-between gap-2.5">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          aria-hidden="true"
                          className="inline-flex size-5.5 shrink-0 items-center justify-center rounded-md bg-secondary/75"
                          style={{ color: projectColor }}
                        >
                          {isFreeChat ? (
                            <MessageSquare className="size-3.5" strokeWidth={1.8} />
                          ) : (
                            <FolderGit2 className="size-3.5" strokeWidth={1.8} />
                          )}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[12.5px] font-medium text-foreground">
                              {displayName}
                            </span>
                            {deviceAlias && deviceDotColor ? (
                              <span
                                data-slot="usage-ranking-project-device-badge"
                                className="inline-flex max-w-[92px] shrink-0 items-center gap-1 rounded-sm bg-secondary px-1.5 py-px text-[10px] text-muted-foreground"
                              >
                                <span
                                  aria-hidden="true"
                                  className="size-[5px] shrink-0 rounded-full"
                                  style={{ backgroundColor: deviceDotColor }}
                                />
                                <span className="truncate">{deviceAlias}</span>
                              </span>
                            ) : null}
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
                        <div className="font-mono text-[12.5px] font-medium text-foreground">
                          {formatUsageTokens(tokens)}
                        </div>
                        <div className="font-mono text-[10.5px] text-muted-foreground">
                          {costText !== '—' ? `${costText} · ` : ''}
                          {sharePct.toFixed(1)}%
                        </div>
                      </div>
                    </div>

                    <div className="h-[3.5px] w-full overflow-hidden rounded-full bg-foreground/[0.08]">
                      <div
                        className="h-full rounded-full transition-[width] duration-300 ease-out"
                        style={{
                          width: `${barPct}%`,
                          backgroundColor: projectColor,
                          opacity: 0.85,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
UsageRankings.displayName = 'UsageRankings';

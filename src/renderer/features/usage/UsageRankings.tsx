/**
 * `[Renderer]` 下半区双栏消耗排行榜（左栏「按智能体与模型」+ 右栏「按项目分布」，对应 `design/0056 §二.2.3`）。
 */

import * as React from 'react';
import { FolderGit2, MessageSquare } from 'lucide-react';
import type { ModelUsageRowDto, ProjectUsageRowDto } from '@shared/types/index';
import { AiBrandIcon } from '@/components/icons';
import { cn } from '@/lib/utils';
import { formatUsageTokens, formatUsageUsd, sumUsageTokens } from './usageHelpers';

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
// 导出双栏排行榜组件
// ==============================

/**
 * `[Renderer]` 响应式双栏消耗排行（`grid-cols-1 lg:grid-cols-2`）。
 */
export const UsageRankings: React.FC<UsageRankingsProps> = ({
  topModels,
  topProjects,
  selectedProviderId,
  onSelectProvider,
}) => {
  const visibleModels = React.useMemo(() => topModels.slice(0, 8), [topModels]);
  const visibleProjects = React.useMemo(() => topProjects.slice(0, 8), [topProjects]);

  const maxModelTokens = React.useMemo(
    () =>
      visibleModels.reduce((max, row) => Math.max(max, sumUsageTokens(row.usage)), 0),
    [visibleModels],
  );
  const maxProjectTokens = React.useMemo(
    () =>
      visibleProjects.reduce((max, row) => Math.max(max, sumUsageTokens(row.usage)), 0),
    [visibleProjects],
  );

  return (
    <div
      data-slot="usage-rankings-grid"
      className="grid grid-cols-1 gap-4 lg:grid-cols-2 select-none"
    >
      {/* 左栏：按智能体与模型 */}
      <section
        data-slot="usage-ranking-models"
        className="rounded-lg border border-border bg-card p-4"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13.5px] font-medium text-foreground">按智能体与模型</h3>
          {visibleModels.length > 0 ? (
            <span className="text-[11px] text-muted-foreground">点击查看助手详情</span>
          ) : null}
        </div>

        {visibleModels.length === 0 ? (
          <div className="mt-4 flex h-[136px] items-center justify-center rounded-md bg-secondary/45 text-[12px] text-muted-foreground">
            所选时间范围内暂无模型消耗记录
          </div>
        ) : (
          <div className="mt-3 space-y-1.5">
            {visibleModels.map((row) => {
              const tokens = sumUsageTokens(row.usage);
              const pct =
                maxModelTokens > 0 ? Math.max(3, Math.round((tokens / maxModelTokens) * 100)) : 0;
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
                    'w-full rounded-md px-2.5 py-2 text-left tx-fast cursor-pointer',
                    isSelected ? 'bg-primary/8' : 'hover:bg-accent/55',
                  )}
                >
                  <div className="flex items-center justify-between gap-2.5">
                    <div className="flex min-w-0 items-center gap-2">
                      <AiBrandIcon
                        brand={row.iconKey || row.providerId}
                        providerId={row.providerId}
                        modelId={row.modelId}
                        size={16}
                        fallbackName={row.providerDisplayName || row.providerId}
                      />
                      <div className="min-w-0">
                        <div className="truncate font-mono text-[12px] font-medium text-foreground">
                          {row.modelId || '未命名模型'}
                        </div>
                        <div className="truncate text-[11px] text-muted-foreground">
                          {row.providerDisplayName || row.providerId} · {row.turnCount} 轮
                        </div>
                      </div>
                    </div>

                    <div className="shrink-0 text-right tabular">
                      <div className="font-mono text-[12px] font-medium text-foreground">
                        {formatUsageTokens(tokens)}
                      </div>
                      <div className="font-mono text-[11px] text-muted-foreground">
                        {costText}
                      </div>
                    </div>
                  </div>

                  <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-secondary">
                    <div
                      className="h-full rounded-full bg-primary/80"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* 右栏：按项目分布 */}
      <section
        data-slot="usage-ranking-projects"
        className="rounded-lg border border-border bg-card p-4"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13.5px] font-medium text-foreground">按项目分布</h3>
          {visibleProjects.length > 0 ? (
            <span className="text-[11px] text-muted-foreground">含自由对话统计</span>
          ) : null}
        </div>

        {visibleProjects.length === 0 ? (
          <div className="mt-4 flex h-[136px] items-center justify-center rounded-md bg-secondary/45 text-[12px] text-muted-foreground">
            所选时间范围内暂无项目消耗记录
          </div>
        ) : (
          <div className="mt-3 space-y-1.5">
            {visibleProjects.map((row) => {
              const isFreeChat = !row.projectId.trim();
              const label = isFreeChat ? '自由对话' : row.displayName.trim() || '自由对话';
              const tokens = sumUsageTokens(row.usage);
              const pct =
                maxProjectTokens > 0
                  ? Math.max(3, Math.round((tokens / maxProjectTokens) * 100))
                  : 0;
              const costText = formatUsageUsd(row.usage.costUsd);

              return (
                <div
                  key={row.projectId || '__free_chat__'}
                  data-slot="usage-ranking-project-row"
                  className="rounded-md px-2.5 py-2"
                >
                  <div className="flex items-center justify-between gap-2.5">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="inline-flex size-5 shrink-0 items-center justify-center rounded-sm bg-secondary text-muted-foreground"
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
                          {row.sessionCount} 个对话 · {row.turnCount} 轮
                        </div>
                      </div>
                    </div>

                    <div className="shrink-0 text-right tabular">
                      <div className="font-mono text-[12px] font-medium text-foreground">
                        {formatUsageTokens(tokens)}
                      </div>
                      <div className="font-mono text-[11px] text-muted-foreground">
                        {costText}
                      </div>
                    </div>
                  </div>

                  <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-secondary">
                    <div
                      className="h-full rounded-full bg-[var(--verdor-lapis)]/80"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
UsageRankings.displayName = 'UsageRankings';

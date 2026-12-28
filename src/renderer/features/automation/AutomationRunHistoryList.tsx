/**
 * `[Renderer]` 自动化计划运行记录与尝试明细列表组件（`design/0065`）。
 */

import * as React from 'react';
import {
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  History,
  Loader2,
  RotateCcw,
} from 'lucide-react';
import type {
  AutomationRunDetailDto,
  AutomationRunSummaryDto,
} from '@shared/types/index';
import { Button } from '@/components/ui/button';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { VelvetCollapse } from '@/components/ui/velvet-collapse';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import {
  TRIGGER_KIND_LABEL,
  formatAutomationDuration,
  formatAutomationTimestamp,
  getRunStatusPresentation,
} from './automationHelpers';

/** {@link AutomationRunHistoryList} 组件输入属性。 */
export interface AutomationRunHistoryListProps {
  /** 已加载的运行记录摘要列表。 */
  readonly runs: readonly AutomationRunSummaryDto[];
  /** 是否正在加载运行历史。 */
  readonly loading: boolean;
  /** 服务端是否还有更多分页记录可加载。 */
  readonly hasMore: boolean;
  /** 按 `runId` 缓存的运行明细（含多次尝试记录）。 */
  readonly runDetailById: Readonly<Record<string, AutomationRunDetailDto>>;
  /** 当前正在拉取明细的运行记录 ID。 */
  readonly runDetailLoadingId: string | null;
  /** 展开某条运行记录时按需加载尝试明细的回调。 */
  readonly onLoadDetail: (runId: string) => void;
  /** 点击加载更多分页历史的回调。 */
  readonly onLoadMore: () => void;
  /** 点击关联对话链接跳转到目标会话的回调。 */
  readonly onOpenSession: (sessionId: string) => void;
}

/**
 * `[Renderer]` 展示单条自动化计划的历史运行列表、状态徽章、丝绒折叠尝试明细与关联对话跳转。
 */
export const AutomationRunHistoryList: React.FC<AutomationRunHistoryListProps> = ({
  runs,
  loading,
  hasMore,
  runDetailById,
  runDetailLoadingId,
  onLoadDetail,
  onLoadMore,
  onOpenSession,
}) => {
  const { t } = useAppTranslation('market');
  const [expandedRunIds, setExpandedRunIds] = React.useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const toggleExpand = React.useCallback(
    (runId: string) => {
      setExpandedRunIds((prev) => {
        const next = new Set(prev);
        if (next.has(runId)) {
          next.delete(runId);
        } else {
          next.add(runId);
          if (!runDetailById[runId]) {
            onLoadDetail(runId);
          }
        }
        return next;
      });
    },
    [onLoadDetail, runDetailById],
  );

  if (loading && runs.length === 0) {
    return (
      <div
        data-slot="automation-runs-loading"
        className="flex items-center justify-center gap-2 py-12 text-[13px] text-muted-foreground"
      >
        <Loader2 className="size-4 animate-spin" strokeWidth={1.75} aria-hidden="true" />
        <span>{t('automation.runs.loading')}</span>
      </div>
    );
  }

  if (runs.length === 0) {
    return (
      <div
        data-slot="automation-runs-empty"
        className="flex flex-col items-center justify-center rounded-xl bg-muted/30 px-6 py-12 text-center"
      >
        <span
          aria-hidden="true"
          className="inline-flex size-10 items-center justify-center rounded-lg bg-secondary text-muted-foreground"
        >
          <History className="size-5" strokeWidth={1.75} />
        </span>
        <p className="mt-3 text-[13.5px] font-medium text-foreground">{t('automation.runs.emptyTitle')}</p>
        <p className="mt-1 text-[12px] text-muted-foreground">
          {t('automation.runs.emptyDesc')}
        </p>
      </div>
    );
  }

  return (
    <div data-slot="automation-run-history" className="space-y-1.5 select-none">
      {runs.map((run) => {
        const status = getRunStatusPresentation(run.state);
        const expanded = expandedRunIds.has(run.runId);
        const detail = runDetailById[run.runId];
        const loadingDetail = runDetailLoadingId === run.runId;
        const triggerTime = run.triggeredUnixMs || run.scheduledUnixMs || run.startedUnixMs;

        return (
          <div
            key={run.runId}
            data-slot="automation-run-row"
            className={cn(
              'rounded-xl tx-fast',
              expanded ? 'bg-muted/35' : 'bg-muted/20 hover:bg-muted/40',
            )}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
              <button
                type="button"
                onClick={() => toggleExpand(run.runId)}
                aria-expanded={expanded}
                className="flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer"
              >
                {expanded ? (
                  <ChevronDown
                    className="size-3.5 shrink-0 text-muted-foreground"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                ) : (
                  <ChevronRight
                    className="size-3.5 shrink-0 text-muted-foreground"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                )}

                <StatusMicroBadge tone={status.tone} pulseDot={status.active}>
                  {status.label}
                </StatusMicroBadge>

                <span className="text-[11.5px] text-muted-foreground">
                  {TRIGGER_KIND_LABEL[run.source] ?? t('automation.runs.autoTriggerFallback')}
                </span>

                <span className="truncate font-mono text-[12px] tabular-nums text-foreground">
                  {formatAutomationTimestamp(triggerTime)}
                </span>

                {run.durationMs > 0 ? (
                  <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[11.5px] tabular-nums text-muted-foreground">
                    <Clock className="size-3" strokeWidth={1.75} aria-hidden="true" />
                    {formatAutomationDuration(run.durationMs)}
                  </span>
                ) : null}

                {run.attemptNo > 1 ? (
                  <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-amber">
                    <RotateCcw className="size-3" strokeWidth={1.75} aria-hidden="true" />
                    {t('automation.runs.attemptBadge', { count: run.attemptNo })}
                  </span>
                ) : null}
              </button>

              {run.sessionId ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-slot="automation-open-session-btn"
                  onClick={() => onOpenSession(run.sessionId)}
                  className="h-7 px-2 text-[12px] text-emphasis hover:text-emphasis"
                >
                  <ExternalLink className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span>{t('automation.runs.openSession')}</span>
                </Button>
              ) : null}
            </div>

            {run.reasonMessage ? (
              <div className="px-9 pb-2.5 text-[12px] leading-relaxed text-muted-foreground select-text">
                {run.reasonMessage}
              </div>
            ) : null}

            {run.state === 'retry_wait' && run.retryUnixMs > 0 ? (
              <div className="px-9 pb-2.5 text-[11.5px] text-amber">
                {t('automation.runs.retryScheduled', {
                  time: formatAutomationTimestamp(run.retryUnixMs),
                  attempt: run.attemptNo,
                  total: run.maxRetries + 1,
                })}
              </div>
            ) : null}

            <VelvetCollapse open={expanded} lazyMount>
              <div className="px-9 pt-0.5 pb-3.5">
                {loadingDetail && !detail ? (
                  <div className="flex items-center gap-2 text-[12px] text-muted-foreground">
                    <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} aria-hidden="true" />
                    <span>{t('automation.runs.loadingAttempts')}</span>
                  </div>
                ) : detail && detail.attempts.length > 0 ? (
                  <div className="space-y-2">
                    <div className="text-[11.5px] font-medium text-muted-foreground">
                      {t('automation.runs.attemptsHeader', { count: detail.attempts.length })}
                    </div>
                    <div className="space-y-1.5">
                      {detail.attempts.map((attempt) => {
                        const attemptStatus = getRunStatusPresentation(attempt.state);
                        return (
                          <div
                            key={`${attempt.runId}-${attempt.attemptNo}`}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-background/70 px-3 py-2 text-[12px]"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="font-medium text-foreground">
                                {t('automation.runs.attemptOrdinal', { count: attempt.attemptNo })}
                              </span>
                              <StatusMicroBadge tone={attemptStatus.tone}>
                                {attemptStatus.label}
                              </StatusMicroBadge>
                              <span className="font-mono text-[11.5px] tabular-nums text-muted-foreground">
                                {formatAutomationTimestamp(attempt.startedUnixMs)}
                              </span>
                            </div>
                            <div className="flex items-center gap-3 text-[11.5px] text-muted-foreground">
                              {attempt.durationMs > 0 ? (
                                <span className="font-mono tabular-nums">
                                  {t('automation.runs.durationLabel', {
                                    duration: formatAutomationDuration(attempt.durationMs),
                                  })}
                                </span>
                              ) : null}
                              {attempt.reasonMessage ? (
                                <span
                                  className={cn(
                                    'max-w-[260px] truncate select-text',
                                    attemptStatus.tone === 'destructive' && 'text-destructive',
                                  )}
                                  title={attempt.reasonMessage}
                                >
                                  {attempt.reasonMessage}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="text-[12px] text-muted-foreground">
                    {t('automation.runs.noMoreAttempts')}
                  </div>
                )}
              </div>
            </VelvetCollapse>
          </div>
        );
      })}

      {hasMore ? (
        <div className="flex justify-center pt-1.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={loading}
            onClick={onLoadMore}
          >
            {loading ? (
              <Loader2 className="size-3.5 animate-spin" strokeWidth={1.75} aria-hidden="true" />
            ) : null}
            <span>{t('automation.runs.loadMore')}</span>
          </Button>
        </div>
      ) : null}
    </div>
  );
};
AutomationRunHistoryList.displayName = 'AutomationRunHistoryList';

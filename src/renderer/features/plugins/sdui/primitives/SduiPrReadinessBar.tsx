/**
 * `[Renderer]` PR 概览顶部三栏就绪摘要条（`Checks` / `Comments` / `Approvals`）。
 *
 * @remarks
 * - 零额外网络请求：直接消费 `pr:slug#n:discussion` 切片已返回的 `lifecycle`、`reviewsSummary` 与 `reviewDecision`；
 * - 严格遵守 `spec/0007`（自然中文/英文标签，无 Spec-Speak）与 `spec/0008`（100% 语义 Token、无硬编码 Hex、无 `transition-all`）；
 * - 仅在 PR 概览渲染，点击各栏直达「检查」标签页、未解决审阅对话或最新审阅锚点。
 */

import * as React from 'react';
import { ChevronRight } from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import type { NormalizedReviewsSummary } from './SduiThreadTimelineParts';

// ==============================
// 导出 PR 就绪摘要条属性与数据模型
// ==============================

export interface NormalizedPrReadinessLifecycle {
  readonly checkRollupState?: string;
  readonly checksTotalCount?: number;
  readonly checksPassedCount?: number;
  readonly checksFailedCount?: number;
  readonly checksPendingCount?: number;
  readonly checksWaitingCount?: number;
  readonly totalThreadCount?: number;
  readonly resolvedThreadCount?: number;
  readonly unresolvedThreadCount?: number;
  readonly requiredApprovals?: number;
}

export interface SduiPrReadinessBarProps {
  readonly lifecycle?: NormalizedPrReadinessLifecycle | null;
  readonly reviewsSummary?: NormalizedReviewsSummary | null;
  readonly reviewDecision?: string;
  readonly commentCount?: number;
  readonly onOpenChecks?: () => void;
  readonly onOpenComments?: () => void;
  readonly onOpenApprovals?: () => void;
}

/** 从 SDUI `lifecycle` 原始对象安全归一化 PR 就绪摘要所需计数。 */
export function normalizePrReadinessLifecycle(
  raw: unknown,
): NormalizedPrReadinessLifecycle | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const nonNegInt = (v: unknown): number | undefined => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : undefined;
  };
  const checkRollupState =
    typeof r.checkRollupState === 'string' && r.checkRollupState.trim()
      ? r.checkRollupState.trim().toUpperCase()
      : undefined;
  const checksTotalCount = nonNegInt(r.checksTotalCount);
  const checksFailedCount = nonNegInt(r.checksFailedCount);
  const checksPendingCount = nonNegInt(r.checksPendingCount);
  const checksWaitingCount = nonNegInt(r.checksWaitingCount);
  const explicitPassed = nonNegInt(r.checksPassedCount);
  const checksPassedCount =
    explicitPassed !== undefined
      ? explicitPassed
      : checksTotalCount !== undefined
        ? Math.max(
            0,
            checksTotalCount -
              (checksFailedCount ?? 0) -
              (checksPendingCount ?? 0) -
              (checksWaitingCount ?? 0),
          )
        : undefined;
  const unresolvedThreadCount = nonNegInt(r.unresolvedThreadCount);
  const resolvedThreadCount = nonNegInt(r.resolvedThreadCount);
  const explicitTotalThreads = nonNegInt(r.totalThreadCount);
  const totalThreadCount =
    explicitTotalThreads !== undefined
      ? explicitTotalThreads
      : resolvedThreadCount !== undefined || unresolvedThreadCount !== undefined
        ? (resolvedThreadCount ?? 0) + (unresolvedThreadCount ?? 0)
        : undefined;
  const requiredApprovals = nonNegInt(r.requiredApprovals);

  return {
    ...(checkRollupState ? { checkRollupState } : {}),
    ...(checksTotalCount !== undefined ? { checksTotalCount } : {}),
    ...(checksPassedCount !== undefined ? { checksPassedCount } : {}),
    ...(checksFailedCount !== undefined ? { checksFailedCount } : {}),
    ...(checksPendingCount !== undefined ? { checksPendingCount } : {}),
    ...(checksWaitingCount !== undefined ? { checksWaitingCount } : {}),
    ...(totalThreadCount !== undefined ? { totalThreadCount } : {}),
    ...(resolvedThreadCount !== undefined ? { resolvedThreadCount } : {}),
    ...(unresolvedThreadCount !== undefined ? { unresolvedThreadCount } : {}),
    ...(requiredApprovals !== undefined ? { requiredApprovals } : {}),
  };
}

// ==============================
// 私有进度条与单元格视图辅助
// ==============================

type ProgressTone = 'done' | 'danger' | 'amber' | 'muted';

interface ProgressSegment {
  readonly key: string;
  readonly ratio: number;
  readonly tone: ProgressTone;
}

type ProgressBarModel =
  | { readonly mode: 'hatched' }
  | { readonly mode: 'solid-muted' }
  | { readonly mode: 'segments'; readonly segments: readonly ProgressSegment[] };

const HATCHED_BAR_STYLE: React.CSSProperties = {
  backgroundImage:
    'repeating-linear-gradient(-45deg, color-mix(in srgb, var(--muted-foreground) 24%, transparent) 0px, color-mix(in srgb, var(--muted-foreground) 24%, transparent) 2px, transparent 2px, transparent 6px)',
};

function segmentToneClass(tone: ProgressTone): string {
  switch (tone) {
    case 'done':
      return 'bg-[var(--verdor-done)]';
    case 'danger':
      return 'bg-destructive';
    case 'amber':
      return 'bg-[var(--verdor-amber)]';
    case 'muted':
    default:
      return 'bg-muted-foreground/35';
  }
}

function ReadinessProgressBar({
  cellKey,
  model,
}: {
  readonly cellKey: 'checks' | 'comments' | 'approvals';
  readonly model: ProgressBarModel;
}) {
  if (model.mode === 'hatched') {
    return (
      <div
        data-slot={`sdui-pr-readiness-${cellKey}-bar`}
        data-bar-mode="hatched"
        style={HATCHED_BAR_STYLE}
        className="h-1.5 w-full overflow-hidden rounded-full border border-border/45 bg-muted/25"
      />
    );
  }
  if (model.mode === 'solid-muted') {
    return (
      <div
        data-slot={`sdui-pr-readiness-${cellKey}-bar`}
        data-bar-mode="solid-muted"
        className="h-1.5 w-full overflow-hidden rounded-full bg-muted-foreground/35"
      />
    );
  }
  return (
    <div
      data-slot={`sdui-pr-readiness-${cellKey}-bar`}
      data-bar-mode="segments"
      className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted-foreground/25"
    >
      {model.segments.map((seg) =>
        seg.ratio > 0 ? (
          <span
            key={seg.key}
            data-segment-tone={seg.tone}
            style={{ width: `${Math.min(100, Math.max(4, Math.round(seg.ratio * 1000) / 10))}%` }}
            className={cn('block h-full shrink-0', segmentToneClass(seg.tone))}
          />
        ) : null,
      )}
    </div>
  );
}

// ==============================
// 导出 PR 顶部三栏就绪摘要条组件
// ==============================

/**
 * `[Renderer]` PR 概览顶部三栏就绪摘要条（Checks / Comments / Approvals）。
 */
export const SduiPrReadinessBar: React.FC<SduiPrReadinessBarProps> = React.memo(
  function SduiPrReadinessBar({
    lifecycle,
    reviewsSummary,
    reviewDecision,
    commentCount = 0,
    onOpenChecks,
    onOpenComments,
    onOpenApprovals,
  }) {
    const { t } = useAppTranslation('rightSide');

    // 1. Checks 汇总
    const checksTotal = lifecycle?.checksTotalCount ?? 0;
    const checksFailed = lifecycle?.checksFailedCount ?? 0;
    const checksWaiting = lifecycle?.checksWaitingCount ?? 0;
    const checksPending = lifecycle?.checksPendingCount ?? 0;
    const checksPassed =
      lifecycle?.checksPassedCount ??
      Math.max(0, checksTotal - checksFailed - checksWaiting - checksPending);
    const rollup = (lifecycle?.checkRollupState ?? '').toUpperCase();

    let checksSubtitle = '';
    let checksSubtitleClass = 'text-muted-foreground';
    let checksBar: ProgressBarModel = { mode: 'hatched' };
    let checksState = 'empty';

    if (checksTotal > 0) {
      const segments: ProgressSegment[] = [];
      if (checksPassed > 0) {
        segments.push({ key: 'passed', ratio: checksPassed / checksTotal, tone: 'done' });
      }
      if (checksFailed > 0) {
        segments.push({ key: 'failed', ratio: checksFailed / checksTotal, tone: 'danger' });
      }
      if (checksPending + checksWaiting > 0) {
        segments.push({
          key: 'pending',
          ratio: (checksPending + checksWaiting) / checksTotal,
          tone: 'amber',
        });
      }
      checksBar = { mode: 'segments', segments };
      if (checksFailed > 0) {
        checksState = 'failed';
        checksSubtitle = t('sdui.readiness.checksFailed', { count: checksFailed });
        checksSubtitleClass = 'text-destructive';
      } else if (checksWaiting > 0) {
        checksState = 'waiting';
        checksSubtitle = t('sdui.readiness.checksWaiting', { count: checksWaiting });
        checksSubtitleClass = 'text-[var(--verdor-amber)]';
      } else if (checksPending > 0) {
        checksState = 'pending';
        checksSubtitle = t('sdui.readiness.checksRunning', { count: checksPending });
        checksSubtitleClass = 'text-[var(--verdor-amber)]';
      } else {
        checksState = 'passed';
        checksSubtitle = t('sdui.readiness.checksPassed', {
          passed: checksPassed,
          total: checksTotal,
        });
        checksSubtitleClass = 'text-[var(--verdor-done)]';
      }
    } else if (rollup === 'SUCCESS') {
      checksState = 'passed';
      checksSubtitle = t('sdui.readiness.checksAllPassed');
      checksSubtitleClass = 'text-[var(--verdor-done)]';
      checksBar = { mode: 'segments', segments: [{ key: 'passed', ratio: 1, tone: 'done' }] };
    } else if (rollup === 'FAILURE' || rollup === 'ERROR') {
      checksState = 'failed';
      checksSubtitle = t('sdui.readiness.checksFailedShort');
      checksSubtitleClass = 'text-destructive';
      checksBar = { mode: 'segments', segments: [{ key: 'failed', ratio: 1, tone: 'danger' }] };
    } else if (rollup === 'PENDING' || rollup === 'EXPECTED') {
      checksState = 'pending';
      checksSubtitle = t('sdui.readiness.checksRunningShort');
      checksSubtitleClass = 'text-[var(--verdor-amber)]';
      checksBar = { mode: 'segments', segments: [{ key: 'pending', ratio: 1, tone: 'amber' }] };
    } else {
      checksSubtitle = t('sdui.readiness.checksNone');
    }

    const checksTooltip =
      checksTotal > 0
        ? t('sdui.readiness.checksTooltip', {
            passed: checksPassed,
            failed: checksFailed,
            pending: checksPending + checksWaiting,
          })
        : t('sdui.readiness.checksOpenTitle');

    // 2. Comments / Review Threads 汇总
    const unresolvedThreads = lifecycle?.unresolvedThreadCount ?? 0;
    const resolvedThreads = lifecycle?.resolvedThreadCount ?? 0;
    const totalThreads = Math.max(
      lifecycle?.totalThreadCount ?? 0,
      resolvedThreads + unresolvedThreads,
    );

    let commentsSubtitle = '';
    let commentsSubtitleClass = 'text-muted-foreground';
    let commentsBar: ProgressBarModel = { mode: 'hatched' };
    let commentsState = 'empty';

    if (totalThreads > 0) {
      if (unresolvedThreads > 0) {
        commentsState = 'unresolved';
        commentsSubtitle = t('sdui.readiness.commentsUnresolved', { count: unresolvedThreads });
        commentsSubtitleClass = 'text-[var(--verdor-amber)]';
        const segments: ProgressSegment[] = [];
        if (resolvedThreads > 0) {
          segments.push({ key: 'resolved', ratio: resolvedThreads / totalThreads, tone: 'done' });
        }
        segments.push({
          key: 'unresolved',
          ratio: unresolvedThreads / totalThreads,
          tone: 'amber',
        });
        commentsBar = { mode: 'segments', segments };
      } else {
        commentsState = 'resolved';
        commentsSubtitle = t('sdui.readiness.commentsAllResolved', { count: totalThreads });
        commentsSubtitleClass = 'text-[var(--verdor-done)]';
        commentsBar = {
          mode: 'segments',
          segments: [{ key: 'resolved', ratio: 1, tone: 'done' }],
        };
      }
    } else if (commentCount > 0) {
      commentsSubtitle = t('sdui.readiness.commentsGeneralCount', { count: commentCount });
    } else {
      commentsSubtitle = t('sdui.readiness.commentsNone');
    }

    const commentsTooltip =
      totalThreads > 0
        ? t('sdui.readiness.commentsTooltip', {
            resolved: resolvedThreads,
            total: totalThreads,
            unresolved: unresolvedThreads,
          })
        : t('sdui.readiness.commentsOpenTitle');

    // 3. Approvals 汇总
    const reviewers = reviewsSummary?.reviewers ?? [];
    let approvedCount = 0;
    let changesRequestedCount = 0;
    let pendingReviewerCount = 0;
    for (const rev of reviewers) {
      if (rev.state === 'approved') approvedCount += 1;
      else if (rev.state === 'changes_requested') changesRequestedCount += 1;
      else if (rev.state === 'pending') pendingReviewerCount += 1;
    }
    const decision = String(reviewsSummary?.decision ?? reviewDecision ?? '')
      .trim()
      .toUpperCase();
    const requiredApprovals = lifecycle?.requiredApprovals ?? 0;

    let approvalsSubtitle = '';
    let approvalsSubtitleClass = 'text-muted-foreground';
    let approvalsBar: ProgressBarModel = { mode: 'hatched' };
    let approvalsState = 'none';

    if (changesRequestedCount > 0 || decision === 'CHANGES_REQUESTED') {
      approvalsState = 'changes_requested';
      approvalsSubtitle =
        changesRequestedCount > 0
          ? t('sdui.readiness.approvalsChangesRequestedCount', { count: changesRequestedCount })
          : t('sdui.readiness.approvalsChangesRequested');
      approvalsSubtitleClass = 'text-destructive';
      approvalsBar = {
        mode: 'segments',
        segments: [{ key: 'changes', ratio: 1, tone: 'danger' }],
      };
    } else if (requiredApprovals > 0) {
      const remaining = Math.max(0, requiredApprovals - approvedCount);
      if (remaining === 0) {
        approvalsState = 'approved';
        approvalsSubtitle = t('sdui.readiness.approvalsProgress', {
          approved: approvedCount,
          required: requiredApprovals,
        });
        approvalsSubtitleClass = 'text-[var(--verdor-done)]';
        approvalsBar = {
          mode: 'segments',
          segments: [{ key: 'approved', ratio: 1, tone: 'done' }],
        };
      } else {
        approvalsState = 'required';
        approvalsSubtitle = t('sdui.readiness.approvalsStillRequired', { count: remaining });
        approvalsSubtitleClass = 'text-muted-foreground';
        approvalsBar =
          approvedCount > 0
            ? {
                mode: 'segments',
                segments: [
                  { key: 'approved', ratio: approvedCount / requiredApprovals, tone: 'done' },
                ],
              }
            : { mode: 'solid-muted' };
      }
    } else if (decision === 'APPROVED' || approvedCount > 0) {
      approvalsState = 'approved';
      approvalsSubtitle =
        approvedCount > 0
          ? t('sdui.readiness.approvalsApprovedCount', { count: approvedCount })
          : t('sdui.readiness.approvalsApproved');
      approvalsSubtitleClass = 'text-[var(--verdor-done)]';
      approvalsBar = {
        mode: 'segments',
        segments: [{ key: 'approved', ratio: 1, tone: 'done' }],
      };
    } else if (decision === 'REVIEW_REQUIRED') {
      approvalsState = 'required';
      approvalsSubtitle = t('sdui.readiness.approvalsReviewRequired');
      approvalsBar = { mode: 'solid-muted' };
    } else if (pendingReviewerCount > 0) {
      approvalsState = 'pending';
      approvalsSubtitle = t('sdui.readiness.approvalsPendingCount', {
        count: pendingReviewerCount,
      });
      approvalsBar = { mode: 'solid-muted' };
    } else {
      approvalsSubtitle = t('sdui.readiness.approvalsNone');
    }

    const approvalsTooltip = t('sdui.readiness.approvalsTooltip', {
      approved: approvedCount,
      pending: pendingReviewerCount,
    });

    const cells: readonly {
      readonly key: 'checks' | 'comments' | 'approvals';
      readonly title: string;
      readonly subtitle: string;
      readonly subtitleClass: string;
      readonly state: string;
      readonly bar: ProgressBarModel;
      readonly tooltip: string;
      readonly onClick?: () => void;
    }[] = [
      {
        key: 'checks',
        title: t('sdui.readiness.checksTitle'),
        subtitle: checksSubtitle,
        subtitleClass: checksSubtitleClass,
        state: checksState,
        bar: checksBar,
        tooltip: checksTooltip,
        onClick: onOpenChecks,
      },
      {
        key: 'comments',
        title: t('sdui.readiness.commentsTitle'),
        subtitle: commentsSubtitle,
        subtitleClass: commentsSubtitleClass,
        state: commentsState,
        bar: commentsBar,
        tooltip: commentsTooltip,
        onClick: onOpenComments,
      },
      {
        key: 'approvals',
        title: t('sdui.readiness.approvalsTitle'),
        subtitle: approvalsSubtitle,
        subtitleClass: approvalsSubtitleClass,
        state: approvalsState,
        bar: approvalsBar,
        tooltip: approvalsTooltip,
        onClick: onOpenApprovals,
      },
    ];

    return (
      <section
        data-slot="sdui-pr-readiness-bar"
        aria-label={t('sdui.readiness.ariaLabel')}
        className="mb-4 grid grid-cols-1 divide-y divide-border/60 overflow-hidden rounded-lg border border-border/75 bg-card/55 select-none sm:grid-cols-3 sm:divide-x sm:divide-y-0"
      >
        {cells.map((cell) => (
          <button
            key={cell.key}
            type="button"
            data-sdui-readiness-cell={cell.key}
            data-sdui-readiness-state={cell.state}
            title={cell.tooltip}
            disabled={!cell.onClick}
            onClick={cell.onClick}
            className={cn(
              'group/cell flex min-w-0 flex-col gap-2 px-3.5 py-2.5 text-left tx-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
              cell.onClick ? 'cursor-pointer hover:bg-accent/45' : 'cursor-default',
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-baseline gap-1.5">
                <span className="shrink-0 text-[12px] font-semibold leading-none text-foreground">
                  {cell.title}
                </span>
                {cell.subtitle ? (
                  <span
                    data-slot={`sdui-pr-readiness-${cell.key}-subtitle`}
                    className={cn(
                      'min-w-0 truncate text-[11px] leading-none tabular-nums',
                      cell.subtitleClass,
                    )}
                  >
                    {cell.subtitle}
                  </span>
                ) : null}
              </div>
              {cell.onClick ? (
                <ChevronRight
                  className="size-3.5 shrink-0 text-muted-foreground/65 tx-fast group-hover/cell:translate-x-0.5 group-hover/cell:text-foreground"
                  strokeWidth={1.9}
                  aria-hidden="true"
                />
              ) : null}
            </div>
            <ReadinessProgressBar cellKey={cell.key} model={cell.bar} />
          </button>
        ))}
      </section>
    );
  },
);

/**
 * `[Renderer]` PR 合并就绪卡片三栏（Checks / Comments / Approvals）自动弹出与固定展开摘要面板。
 *
 * @remarks
 * - 零额外网络请求：直接消费 `pr:slug#n:discussion` 切片中的 `checksSummary`、`timeline`、`reviewsSummary` 与 `codeOwners`；
 * - 严格遵守 `spec/0007`（自然双语文案、无黑话）与 `spec/0008`（100% 语义 Token、零 `transition-all`、零硬编码 Hex）；
 * - 支持悬停自动浮出预览与点击固定展开两种容器形态，面板内可折叠分组并直接点击定位到检查工作台、代码变更或讨论锚点。
 */

import * as React from 'react';
import {
  ArrowUpRight,
  Ban,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  FileCode2,
  Loader2,
  MessageSquare,
  Pin,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import {
  formatLocalizedDateTimeString,
  formatLocalizedDateTimeTooltip,
} from '@/lib/formatIntl';
import { cn } from '@/lib/utils';
import { useSduiBlurTransition } from './SduiBlurTransition';
import type { NormalizedCodeOwnerEntry } from './SduiEntitySidebarPickers';
import type {
  NormalizedReviewsSummary,
  NormalizedTimelineEntry,
} from './SduiThreadTimelineParts';
import { SduiUserAvatar } from './SduiUserAvatar';

// ==============================
// 导出检查明细摘要与面板契约
// ==============================

export type PrReadinessTabKey = 'checks' | 'comments' | 'approvals';

export type PrCheckSummaryBucket = 'fail' | 'waiting' | 'pending' | 'skipped' | 'pass';

export interface NormalizedPrCheckSummaryItem {
  readonly id?: string;
  readonly name: string;
  readonly bucket: PrCheckSummaryBucket;
  readonly status?: string;
  readonly conclusion?: string;
  readonly appName?: string;
  readonly duration?: string;
  readonly url?: string;
}

/** 从 SDUI 原始 `checksSummary` 载荷归一化轻量检查摘要条目列表。 */
export function normalizePrChecksSummary(raw: unknown): NormalizedPrCheckSummaryItem[] {
  if (!Array.isArray(raw)) return [];
  const out: NormalizedPrCheckSummaryItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const name = String(rec.name ?? '').trim();
    if (!name) continue;
    const rawBucket = String(rec.bucket ?? '').trim().toLowerCase();
    const bucket: PrCheckSummaryBucket =
      rawBucket === 'fail' ||
      rawBucket === 'waiting' ||
      rawBucket === 'pending' ||
      rawBucket === 'skipped'
        ? rawBucket
        : 'pass';
    const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : undefined;
    const status = typeof rec.status === 'string' && rec.status.trim() ? rec.status.trim() : undefined;
    const conclusion =
      typeof rec.conclusion === 'string' && rec.conclusion.trim()
        ? rec.conclusion.trim()
        : undefined;
    const appName =
      typeof rec.appName === 'string' && rec.appName.trim() ? rec.appName.trim() : undefined;
    const duration =
      typeof rec.duration === 'string' && rec.duration.trim() ? rec.duration.trim() : undefined;
    const url = typeof rec.url === 'string' && rec.url.trim() ? rec.url.trim() : undefined;
    out.push({
      ...(id ? { id } : {}),
      name,
      bucket,
      ...(status ? { status } : {}),
      ...(conclusion ? { conclusion } : {}),
      ...(appName ? { appName } : {}),
      ...(duration ? { duration } : {}),
      ...(url ? { url } : {}),
    });
  }
  return out;
}

export interface SduiPrReadinessDetailPanelProps {
  readonly activeTab: PrReadinessTabKey;
  readonly isPinned: boolean;
  readonly checksSummary: readonly NormalizedPrCheckSummaryItem[];
  readonly checksCounts: {
    readonly total: number;
    readonly passed: number;
    readonly skipped: number;
    readonly failed: number;
    readonly pending: number;
    readonly waiting: number;
  };
  readonly timeline: readonly NormalizedTimelineEntry[];
  readonly reviewsSummary?: NormalizedReviewsSummary | null;
  readonly codeOwners?: readonly NormalizedCodeOwnerEntry[];
  readonly requiredApprovals: number;
  readonly inlineAvatarMap?: Readonly<Record<string, string>>;
  readonly avatarResolveDataKey?: string;
  readonly onTogglePin: (tab: PrReadinessTabKey) => void;
  readonly onOpenChecks?: () => void;
  readonly onOpenComments?: () => void;
  readonly onOpenApprovals?: () => void;
  readonly onJumpToAnchor?: (anchorId: string) => void;
  readonly onJumpToDiffFile?: (filePath: string) => void;
}

// ==============================
// 私有辅助：文本精简与状态图标
// ==============================

function toCompactSnippet(raw: string | undefined, maxLen = 76): string {
  const clean = (raw ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[`*_>#[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '';
  return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean;
}

function renderCheckBucketIcon(bucket: PrCheckSummaryBucket) {
  switch (bucket) {
    case 'fail':
      return <X className="size-3.5 shrink-0 text-destructive" strokeWidth={2.2} />;
    case 'waiting':
      return <Clock className="size-3.5 shrink-0 text-[var(--verdor-amber)]" strokeWidth={2} />;
    case 'pending':
      return (
        <Loader2 className="size-3.5 shrink-0 animate-spin text-[var(--verdor-amber)]" strokeWidth={2} />
      );
    case 'skipped':
      return <Ban className="size-3.5 shrink-0 text-muted-foreground/75" strokeWidth={1.85} />;
    case 'pass':
    default:
      return <Check className="size-3.5 shrink-0 text-[var(--verdor-done)]" strokeWidth={2.2} />;
  }
}

// ==============================
// 私有子面板：Checks / Comments / Approvals
// ==============================

function ChecksDetailSection({
  checksSummary,
  checksCounts,
  cornerControls,
  onOpenChecks,
}: {
  readonly checksSummary: readonly NormalizedPrCheckSummaryItem[];
  readonly checksCounts: SduiPrReadinessDetailPanelProps['checksCounts'];
  readonly cornerControls: React.ReactNode;
  readonly onOpenChecks?: () => void;
}) {
  const { t } = useAppTranslation('rightSide');

  const groups = React.useMemo(() => {
    const byBucket: Record<PrCheckSummaryBucket, NormalizedPrCheckSummaryItem[]> = {
      fail: [],
      waiting: [],
      pending: [],
      skipped: [],
      pass: [],
    };
    for (const item of checksSummary) {
      byBucket[item.bucket].push(item);
    }
    const order: readonly PrCheckSummaryBucket[] = ['fail', 'waiting', 'pending', 'skipped', 'pass'];
    return order
      .map((bucket) => ({ bucket, items: byBucket[bucket] }))
      .filter((g) => g.items.length > 0);
  }, [checksSummary]);

  const hasNonPassIssues = checksCounts.failed > 0 || checksCounts.waiting > 0 || checksCounts.pending > 0;
  const [collapsedBuckets, setCollapsedBuckets] = React.useState<
    Readonly<Partial<Record<PrCheckSummaryBucket, boolean>>>
  >({});

  const toggleBucket = (bucket: PrCheckSummaryBucket, currentlyCollapsed: boolean) => {
    setCollapsedBuckets((prev) => ({ ...prev, [bucket]: !currentlyCollapsed }));
  };

  if (groups.length === 0) {
    return (
      <div className="space-y-2 px-3.5 py-2.5 text-[12px] text-muted-foreground">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1 pt-0.5">
            {checksCounts.total > 0 ? (
              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums">
                {checksCounts.failed > 0 ? (
                  <span className="inline-flex items-center gap-1 text-destructive">
                    <XCircle className="size-3.5" strokeWidth={1.9} />
                    {t('sdui.readiness.checksFailed', { count: checksCounts.failed })}
                  </span>
                ) : null}
                {checksCounts.pending + checksCounts.waiting > 0 ? (
                  <span className="inline-flex items-center gap-1 text-[var(--verdor-amber)]">
                    <Clock className="size-3.5" strokeWidth={1.9} />
                    {t('sdui.readiness.checksRunning', {
                      count: checksCounts.pending + checksCounts.waiting,
                    })}
                  </span>
                ) : null}
                {checksCounts.skipped > 0 ? (
                  <span className="inline-flex items-center gap-1 text-muted-foreground">
                    <Ban className="size-3.5" strokeWidth={1.8} />
                    {t('sdui.readiness.checksGroupSkipped', { count: checksCounts.skipped })}
                  </span>
                ) : null}
                {checksCounts.passed > 0 ? (
                  <span className="inline-flex items-center gap-1 text-[var(--verdor-done)]">
                    <CheckCircle2 className="size-3.5" strokeWidth={1.9} />
                    {t('sdui.readiness.checksPassed', {
                      passed: checksCounts.passed,
                      total: checksCounts.total,
                    })}
                  </span>
                ) : null}
              </div>
            ) : (
              <p>{t('sdui.readiness.checksNone')}</p>
            )}
          </div>
          {cornerControls}
        </div>
        {checksCounts.total > 0 ? (
          <p className="text-[11.5px] text-muted-foreground/85">
            {t('sdui.readiness.checksSummaryOnlyHint')}
          </p>
        ) : null}
      </div>
    );
  }

  const groupLabelFor = (bucket: PrCheckSummaryBucket, count: number): string => {
    switch (bucket) {
      case 'fail':
        return t('sdui.readiness.checksGroupFailed', { count });
      case 'waiting':
        return t('sdui.readiness.checksGroupWaiting', { count });
      case 'pending':
        return t('sdui.readiness.checksGroupPending', { count });
      case 'skipped':
        return t('sdui.readiness.checksGroupSkipped', { count });
      case 'pass':
      default:
        return t('sdui.readiness.checksGroupPassed', { count });
    }
  };

  const statusMetaFor = (item: NormalizedPrCheckSummaryItem): string => {
    if (item.bucket === 'pass') {
      return item.duration
        ? t('sdui.readiness.checkDurationPassed', { duration: item.duration })
        : t('sdui.readiness.checkStatusPassed');
    }
    if (item.bucket === 'fail') {
      return item.duration
        ? t('sdui.readiness.checkDurationFailed', { duration: item.duration })
        : t('sdui.readiness.checkStatusFailed');
    }
    if (item.bucket === 'waiting') return t('sdui.readiness.checkStatusWaiting');
    if (item.bucket === 'pending') return t('sdui.readiness.checkStatusRunning');
    return t('sdui.readiness.checkStatusSkipped');
  };

  return (
    <div data-slot="sdui-readiness-checks-panel" className="divide-y divide-border/45">
      {groups.map(({ bucket, items }, groupIdx) => {
        const defaultCollapsed = bucket === 'pass' && hasNonPassIssues && items.length > 6;
        const isCollapsed = collapsedBuckets[bucket] ?? defaultCollapsed;
        return (
          <div key={bucket} data-sdui-readiness-check-group={bucket} className="py-1.5">
            <div className="flex items-center justify-between gap-2 px-3.5 py-0.5">
              <button
                type="button"
                onClick={() => toggleBucket(bucket, isCollapsed)}
                className="inline-flex min-w-0 items-center gap-1.5 py-0.5 text-left text-[11.5px] font-medium text-muted-foreground tx-fast cursor-pointer hover:text-foreground"
              >
                <span className="truncate">{groupLabelFor(bucket, items.length)}</span>
                {isCollapsed ? (
                  <ChevronRight className="size-3 shrink-0" strokeWidth={2} />
                ) : (
                  <ChevronDown className="size-3 shrink-0" strokeWidth={2} />
                )}
              </button>
              {groupIdx === 0 ? cornerControls : null}
            </div>
            {!isCollapsed ? (
              <div className="divide-y divide-border/35">
                {items.map((item, idx) => (
                  <button
                    key={`${item.id ?? item.name}-${idx}`}
                    type="button"
                    data-sdui-readiness-check-row={item.bucket}
                    disabled={!onOpenChecks}
                    onClick={onOpenChecks}
                    className={cn(
                      'flex w-full items-center justify-between gap-2.5 px-3.5 py-1.5 text-left text-[12px] tx-fast',
                      onOpenChecks ? 'cursor-pointer hover:bg-accent/55' : 'cursor-default',
                    )}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      {renderCheckBucketIcon(item.bucket)}
                      <span className="truncate font-medium text-foreground">{item.name}</span>
                      <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                        {statusMetaFor(item)}
                      </span>
                    </div>
                    {onOpenChecks ? (
                      <ChevronRight
                        className="size-3.5 shrink-0 text-muted-foreground/55"
                        strokeWidth={1.85}
                      />
                    ) : null}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

interface ExtractedInlineThreadSummary {
  readonly id: string;
  readonly reviewId: string;
  readonly path: string;
  readonly line: number;
  readonly author: string;
  readonly snippet: string;
  readonly resolved: boolean;
  readonly outdated: boolean;
}

function CommentsDetailSection({
  timeline,
  cornerControls,
  onJumpToAnchor,
  onJumpToDiffFile,
  onOpenComments,
}: {
  readonly timeline: readonly NormalizedTimelineEntry[];
  readonly cornerControls: React.ReactNode;
  readonly onJumpToAnchor?: (anchorId: string) => void;
  readonly onJumpToDiffFile?: (filePath: string) => void;
  readonly onOpenComments?: () => void;
}) {
  const { t, i18n } = useAppTranslation('rightSide');
  const activeLocale = i18n.language;

  const { unresolvedThreads, resolvedThreads, recentComments } = React.useMemo(() => {
    const unresolved: ExtractedInlineThreadSummary[] = [];
    const resolved: ExtractedInlineThreadSummary[] = [];
    const general: Array<{
      readonly id: string;
      readonly author: string;
      readonly createdAt: string;
      readonly snippet: string;
    }> = [];

    for (const entry of timeline) {
      if (entry.entryKind === 'review' && entry.inlineComments && entry.inlineComments.length > 0) {
        for (const ic of entry.inlineComments) {
          const item: ExtractedInlineThreadSummary = {
            id: ic.id,
            reviewId: entry.id,
            path: ic.path,
            line: ic.line,
            author: entry.author,
            snippet: toCompactSnippet(ic.body),
            resolved: Boolean(ic.resolved),
            outdated: Boolean(ic.outdated),
          };
          if (item.resolved) resolved.push(item);
          else unresolved.push(item);
        }
      } else if (entry.entryKind === 'comment') {
        general.push({
          id: entry.id,
          author: entry.author,
          createdAt: entry.createdAt ?? '',
          snippet: toCompactSnippet(entry.body),
        });
      }
    }

    return {
      unresolvedThreads: unresolved,
      resolvedThreads: resolved,
      recentComments: general.slice(-6).reverse(),
    };
  }, [timeline]);

  const handleOpenThread = (item: ExtractedInlineThreadSummary) => {
    if (onJumpToAnchor) {
      onJumpToAnchor(item.id || item.reviewId);
      return;
    }
    if (onJumpToDiffFile && item.path) {
      onJumpToDiffFile(item.path);
      return;
    }
    onOpenComments?.();
  };

  if (
    unresolvedThreads.length === 0 &&
    resolvedThreads.length === 0 &&
    recentComments.length === 0
  ) {
    return (
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-[12px] text-muted-foreground">
        <span className="min-w-0 flex-1">{t('sdui.readiness.commentsEmptyHint')}</span>
        {cornerControls}
      </div>
    );
  }

  const firstGroup: 'unresolved' | 'resolved' | 'general' =
    unresolvedThreads.length > 0
      ? 'unresolved'
      : resolvedThreads.length > 0
        ? 'resolved'
        : 'general';

  return (
    <div data-slot="sdui-readiness-comments-panel" className="divide-y divide-border/45">
      {unresolvedThreads.length > 0 ? (
        <div className="py-1.5">
          <div className="flex items-center justify-between gap-2 px-3.5 py-0.5 text-[11.5px] font-medium text-[var(--verdor-amber)]">
            <span className="min-w-0 truncate py-0.5">
              {t('sdui.readiness.commentsGroupUnresolved', { count: unresolvedThreads.length })}
            </span>
            {firstGroup === 'unresolved' ? cornerControls : null}
          </div>
          <div className="divide-y divide-border/35">
            {unresolvedThreads.slice(0, 12).map((item) => (
              <button
                key={`${item.reviewId}-${item.id}`}
                type="button"
                data-sdui-readiness-comment-row="unresolved"
                onClick={() => handleOpenThread(item)}
                className="flex w-full items-start justify-between gap-2 px-3.5 py-1.5 text-left tx-fast cursor-pointer hover:bg-accent/55"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-1.5 text-[11.5px]">
                    <FileCode2
                      className="size-3.5 shrink-0 text-[var(--verdor-amber)]"
                      strokeWidth={1.85}
                    />
                    <span className="truncate font-mono text-foreground">
                      {item.path}
                      {item.line > 0 ? `:${item.line}` : ''}
                    </span>
                    <span className="shrink-0 text-muted-foreground">@{item.author}</span>
                  </div>
                  {item.snippet ? (
                    <p className="truncate pl-5 text-[11.5px] text-muted-foreground">
                      {item.snippet}
                    </p>
                  ) : null}
                </div>
                <ChevronRight
                  className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/55"
                  strokeWidth={1.85}
                />
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {resolvedThreads.length > 0 ? (
        <div className="py-1.5">
          <div className="flex items-center justify-between gap-2 px-3.5 py-0.5 text-[11.5px] font-medium text-muted-foreground">
            <span className="min-w-0 truncate py-0.5">
              {t('sdui.readiness.commentsGroupResolved', { count: resolvedThreads.length })}
            </span>
            {firstGroup === 'resolved' ? cornerControls : null}
          </div>
          <div className="divide-y divide-border/35">
            {resolvedThreads.slice(0, 8).map((item) => (
              <button
                key={`${item.reviewId}-${item.id}`}
                type="button"
                data-sdui-readiness-comment-row="resolved"
                onClick={() => handleOpenThread(item)}
                className="flex w-full items-center justify-between gap-2 px-3.5 py-1.5 text-left text-[11.5px] tx-fast cursor-pointer hover:bg-accent/55"
              >
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <CheckCircle2
                    className="size-3.5 shrink-0 text-[var(--verdor-done)]"
                    strokeWidth={1.9}
                  />
                  <span className="truncate font-mono text-foreground/85">
                    {item.path}
                    {item.line > 0 ? `:${item.line}` : ''}
                  </span>
                  {item.snippet ? (
                    <span className="truncate text-muted-foreground">· {item.snippet}</span>
                  ) : null}
                </div>
                <ChevronRight
                  className="size-3.5 shrink-0 text-muted-foreground/50"
                  strokeWidth={1.85}
                />
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {unresolvedThreads.length === 0 &&
      resolvedThreads.length === 0 &&
      recentComments.length > 0 ? (
        <div className="py-1.5">
          <div className="flex items-center justify-between gap-2 px-3.5 py-0.5 text-[11.5px] font-medium text-muted-foreground">
            <span className="min-w-0 truncate py-0.5">
              {t('sdui.readiness.commentsGroupGeneral', { count: recentComments.length })}
            </span>
            {firstGroup === 'general' ? cornerControls : null}
          </div>
          <div className="divide-y divide-border/35">
            {recentComments.map((c) => (
              <button
                key={c.id}
                type="button"
                data-sdui-readiness-comment-row="general"
                onClick={() => {
                  if (onJumpToAnchor) onJumpToAnchor(c.id);
                  else onOpenComments?.();
                }}
                className="flex w-full items-center justify-between gap-2 px-3.5 py-1.5 text-left text-[11.5px] tx-fast cursor-pointer hover:bg-accent/55"
              >
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <MessageSquare
                    className="size-3.5 shrink-0 text-muted-foreground"
                    strokeWidth={1.8}
                  />
                  <span className="shrink-0 font-medium text-foreground">@{c.author}</span>
                  {c.snippet ? (
                    <span className="truncate text-muted-foreground">{c.snippet}</span>
                  ) : null}
                </div>
                {c.createdAt ? (
                  <span
                    title={formatLocalizedDateTimeTooltip(c.createdAt, activeLocale)}
                    className="shrink-0 font-mono text-[10.5px] text-muted-foreground/80 tabular-nums"
                  >
                    {formatLocalizedDateTimeString(c.createdAt, activeLocale)}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ApprovalsDetailSection({
  reviewsSummary,
  codeOwners,
  requiredApprovals,
  inlineAvatarMap,
  avatarResolveDataKey,
  cornerControls,
  onJumpToAnchor,
  onOpenApprovals,
}: {
  readonly reviewsSummary?: NormalizedReviewsSummary | null;
  readonly codeOwners?: readonly NormalizedCodeOwnerEntry[];
  readonly requiredApprovals: number;
  readonly inlineAvatarMap?: Readonly<Record<string, string>>;
  readonly avatarResolveDataKey?: string;
  readonly cornerControls: React.ReactNode;
  readonly onJumpToAnchor?: (anchorId: string) => void;
  readonly onOpenApprovals?: () => void;
}) {
  const { t } = useAppTranslation('rightSide');

  const reviewers = reviewsSummary?.reviewers ?? [];
  const extraOwners = React.useMemo(() => {
    if (!codeOwners || codeOwners.length === 0) return [];
    const seen = new Set(reviewers.map((r) => r.login.toLowerCase()));
    return codeOwners.filter((co) => !seen.has(co.login.toLowerCase()));
  }, [codeOwners, reviewers]);

  const approvedCount = reviewers.filter((r) => r.state === 'approved').length;
  const pendingCount = reviewers.filter((r) => r.state === 'pending').length;
  const remaining = Math.max(0, requiredApprovals - approvedCount);

  const summaryRuleLine =
    requiredApprovals > 0
      ? remaining > 0
        ? t('sdui.readiness.approvalsRuleNeedMore', {
            count: remaining,
            approved: approvedCount,
            required: requiredApprovals,
          })
        : t('sdui.readiness.approvalsRuleSatisfied', {
            approved: approvedCount,
            required: requiredApprovals,
          })
      : t('sdui.readiness.approvalsRuleGeneral', {
          approved: approvedCount,
          pending: pendingCount,
        });

  const renderReviewerState = (state: string) => {
    switch (state) {
      case 'approved':
        return (
          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[var(--verdor-done)]">
            <CheckCircle2 className="size-3.5" strokeWidth={2} />
            <span>{t('sdui.sidebar.reviewerApproved')}</span>
          </span>
        );
      case 'changes_requested':
        return (
          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-destructive">
            <XCircle className="size-3.5" strokeWidth={2} />
            <span>{t('sdui.sidebar.reviewerChangesRequested')}</span>
          </span>
        );
      case 'pending':
        return (
          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[var(--verdor-amber)]">
            <Clock className="size-3.5" strokeWidth={1.9} />
            <span>{t('sdui.sidebar.reviewerPending')}</span>
          </span>
        );
      case 'dismissed':
        return (
          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
            <Ban className="size-3.5" strokeWidth={1.8} />
            <span>{t('sdui.sidebar.reviewerDismissed')}</span>
          </span>
        );
      default:
        return (
          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
            <MessageSquare className="size-3.5" strokeWidth={1.8} />
            <span>{t('sdui.sidebar.reviewerCommented')}</span>
          </span>
        );
    }
  };

  return (
    <div data-slot="sdui-readiness-approvals-panel" className="divide-y divide-border/45">
      <div className="flex items-center justify-between gap-2 px-3.5 py-1.5 text-[11.5px] text-muted-foreground">
        <div className="flex min-w-0 items-center gap-2">
          <ShieldCheck className="size-3.5 shrink-0 text-muted-foreground/80" strokeWidth={1.85} />
          <span className="truncate">{summaryRuleLine}</span>
        </div>
        {cornerControls}
      </div>

      {reviewers.length === 0 && extraOwners.length === 0 ? (
        <div className="px-3.5 py-3 text-[12px] text-muted-foreground">
          {t('sdui.readiness.approvalsEmptyHint')}
        </div>
      ) : (
        <div className="divide-y divide-border/35 py-1">
          {reviewers.map((rev) => {
            const canJump = Boolean(rev.latestReviewAnchorId && onJumpToAnchor);
            const clickable = canJump || Boolean(onOpenApprovals);
            return (
              <button
                key={`${rev.isTeam ? 'team' : 'user'}-${rev.login}`}
                type="button"
                data-sdui-readiness-reviewer-row={rev.state}
                disabled={!clickable}
                onClick={() => {
                  if (rev.latestReviewAnchorId && onJumpToAnchor) {
                    onJumpToAnchor(rev.latestReviewAnchorId);
                  } else {
                    onOpenApprovals?.();
                  }
                }}
                className={cn(
                  'flex w-full items-center justify-between gap-2 px-3.5 py-1.5 text-left text-[12px] tx-fast',
                  clickable ? 'cursor-pointer hover:bg-accent/55' : 'cursor-default',
                )}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <SduiUserAvatar
                    name={rev.login}
                    avatarUrl={rev.avatarUrl}
                    resolveDataKey={avatarResolveDataKey}
                    inlineAvatarMap={inlineAvatarMap}
                    size="sm"
                  />
                  <span className="truncate font-medium text-foreground">@{rev.login}</span>
                  {rev.isCodeOwner ? (
                    <span className="shrink-0 rounded border border-border/75 bg-muted/60 px-1.5 py-px text-[10px] text-muted-foreground">
                      {t('sdui.readiness.codeOwnerTag')}
                    </span>
                  ) : null}
                </div>
                {renderReviewerState(rev.state)}
              </button>
            );
          })}
          {extraOwners.map((owner) => (
            <div
              key={`co-${owner.login}`}
              className="flex items-center justify-between gap-2 px-3.5 py-1.5 text-[12px]"
            >
              <div className="flex min-w-0 items-center gap-2">
                <SduiUserAvatar name={owner.login} size="sm" />
                <span className="truncate font-medium text-foreground/85">@{owner.login}</span>
                <span className="shrink-0 rounded border border-border/75 bg-muted/60 px-1.5 py-px text-[10px] text-muted-foreground">
                  {t('sdui.readiness.codeOwnerTag')}
                </span>
              </div>
              <span className="shrink-0 text-[11px] text-muted-foreground">
                {t('sdui.sidebar.reviewerPending')}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ==============================
// 导出三栏预览/固定详情面板壳体
// ==============================

/**
 * `[Renderer]` 渲染三栏（Checks / Comments / Approvals）共用的悬停浮出或点击固定展开明细面板。
 */
export const SduiPrReadinessDetailPanel: React.FC<SduiPrReadinessDetailPanelProps> = ({
  activeTab,
  isPinned,
  checksSummary,
  checksCounts,
  timeline,
  reviewsSummary,
  codeOwners,
  requiredApprovals,
  inlineAvatarMap,
  avatarResolveDataKey,
  onTogglePin,
  onOpenChecks,
  onOpenComments,
  onOpenApprovals,
  onJumpToAnchor,
  onJumpToDiffFile,
}) => {
  const { t } = useAppTranslation('rightSide');
  const contentBlurRef = useSduiBlurTransition<HTMLDivElement>(activeTab, {
    radiusPx: 2.3,
    yPx: 2,
    fromOpacity: 0.4,
    durationMs: 185,
  });

  const primaryAction =
    activeTab === 'checks'
      ? onOpenChecks
        ? { label: t('sdui.readiness.viewAllChecks'), onClick: onOpenChecks }
        : null
      : activeTab === 'comments'
        ? onOpenComments
          ? { label: t('sdui.readiness.viewAllComments'), onClick: onOpenComments }
          : null
        : onOpenApprovals
          ? { label: t('sdui.readiness.viewAllApprovals'), onClick: onOpenApprovals }
          : null;

  // 右上角极简图标组：单个图钉图标表达固定/非固定态 + 可选快捷跳转完整视图图标（无冗余文字条）
  const cornerControls = (
    <div
      data-slot="sdui-pr-readiness-panel-controls"
      className="flex shrink-0 items-center gap-0.5"
    >
      <button
        type="button"
        data-sdui-readiness-pin-toggle="true"
        data-pinned={isPinned ? 'true' : 'false'}
        aria-label={isPinned ? t('sdui.readiness.unpinPanel') : t('sdui.readiness.pinPanel')}
        title={isPinned ? t('sdui.readiness.unpinPanel') : t('sdui.readiness.pinPanel')}
        aria-pressed={isPinned}
        onClick={() => onTogglePin(activeTab)}
        className={cn(
          'inline-flex size-6 items-center justify-center rounded-md tx-fast cursor-pointer',
          isPinned
            ? 'bg-accent text-foreground'
            : 'text-muted-foreground/80 hover:bg-accent hover:text-foreground',
        )}
      >
        <Pin
          className={cn('size-3.5 shrink-0 tx-fast', isPinned ? 'rotate-0' : 'rotate-45')}
          fill={isPinned ? 'currentColor' : 'none'}
          fillOpacity={isPinned ? 0.22 : undefined}
          strokeWidth={1.85}
          aria-hidden="true"
        />
      </button>
      {primaryAction ? (
        <button
          type="button"
          data-sdui-readiness-panel-action={activeTab}
          aria-label={primaryAction.label}
          title={primaryAction.label}
          onClick={primaryAction.onClick}
          className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground/80 tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
        >
          <ArrowUpRight className="size-3.5 shrink-0" strokeWidth={1.9} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );

  return (
    <div
      data-slot="sdui-pr-readiness-panel"
      data-sdui-readiness-panel-tab={activeTab}
      data-sdui-readiness-panel-mode={isPinned ? 'pinned' : 'floating'}
    >
      {/* 可滚动明细区（独立最大高度，不撑爆主画幅） */}
      <div ref={contentBlurRef} className="max-h-[250px] overflow-y-auto">
        {activeTab === 'checks' ? (
          <ChecksDetailSection
            checksSummary={checksSummary}
            checksCounts={checksCounts}
            cornerControls={cornerControls}
            onOpenChecks={onOpenChecks}
          />
        ) : activeTab === 'comments' ? (
          <CommentsDetailSection
            timeline={timeline}
            cornerControls={cornerControls}
            onJumpToAnchor={onJumpToAnchor}
            onJumpToDiffFile={onJumpToDiffFile}
            onOpenComments={onOpenComments}
          />
        ) : (
          <ApprovalsDetailSection
            reviewsSummary={reviewsSummary}
            codeOwners={codeOwners}
            requiredApprovals={requiredApprovals}
            inlineAvatarMap={inlineAvatarMap}
            avatarResolveDataKey={avatarResolveDataKey}
            cornerControls={cornerControls}
            onJumpToAnchor={onJumpToAnchor}
            onOpenApprovals={onOpenApprovals}
          />
        )}
      </div>
    </div>
  );
};

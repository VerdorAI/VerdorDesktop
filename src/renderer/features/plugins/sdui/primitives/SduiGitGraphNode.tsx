/**
 * `[Renderer]` 开放宿主原生 Git 提交拓扑图 SDUI 原语（`kind: "git_graph"`）。
 *
 * @remarks
 * 严格对齐原生 {@link GitHistoryView}（`design/0070`）与 `design/0078` / `spec/0005` / `spec/0008`：
 * - 100% 复用 {@link appendCommitsToGraphLayout} 与 {@link computeSduiCommitGraphRows} 纯布局算法，
 *   支持「拓扑顺序 / 按时间」切换、分支筛选、搜索线性降级与刷新，泳道颜色全部消费 `--git-lane-0..7`；
 * - 镜像双栏态（`mode === 'mirrored'`）采用与原生 Git 历史 1:1 对齐的顶栏、共享列头
 *   （「时间 · 作者 · 提交信息 / 分支 ｜ 提交图 · 哈希」）与 `28px` 行高反向左表（提交信息与分支徽章贴中缝右对齐）+ 右 `280px` 泳道列；
 * - 紧凑态（`mode === 'compact'`）采用 `44px` 双行布局；
 * - 全态提供行锚定 `@base-ui/react/preview-card` 悬浮详情卡与 `@base-ui/react/context-menu` 右键菜单，
 *   点击提交行或短哈希即可 0ms 钻取单次提交代码变更。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import { ContextMenu } from '@base-ui/react/context-menu';
import { Popover } from '@base-ui/react/popover';
import { PreviewCard } from '@base-ui/react/preview-card';
import {
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  FileDiff,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  MessageSquarePlus,
  RefreshCw,
  Search,
  Tag,
  X,
} from 'lucide-react';
import {
  LANE_WIDTH,
  MAX_RENDERED_LANES,
  ROW_HEIGHT,
  clampLane,
  type CommitGraphRowLayout,
  type GraphCurveSegment,
} from '@/features/right-side/git/commitGraphLayout';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { formatDateTimeIntl, formatRelativeTimeIntl } from '@/lib/formatIntl';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import type { SduiNodeProps } from '../sduiStyles';
import { useSduiDataSlice, useSduiHostContext, type SduiActionHandler } from './context';
import { useSduiBlurTransition } from './SduiBlurTransition';
import { parseSduiPollingConfig } from './pollingScheduler';
import {
  computeSduiCommitGraphRows,
  extractCommitBodyText,
  extractSduiGitGraphMeta,
  normalizeSduiCommitItems,
  orderSduiCommits,
  type SduiGitCommitItem,
  type SduiGitSortOrder,
} from './sduiGitGraphLayout';

export type { SduiGitCommitItem, SduiGitSortOrder } from './sduiGitGraphLayout';

// ==============================
// 私有常量、引用徽章与 SVG 几何辅助
// ==============================

const SPLIT_ROW_HEIGHT = 28;
const COMPACT_ROW_HEIGHT = ROW_HEIGHT;
const GRAPH_PADDING_X = 4;
const MAX_VISIBLE_REF_BADGES = 2;
const HOVER_PREVIEW_OPEN_DELAY_MS = 600;
const HOVER_PREVIEW_CLOSE_DELAY_MS = 180;

type RefBadgeKind = 'head' | 'unpushed' | 'local' | 'remote' | 'tag';

interface DisplayRefBadge {
  readonly label: string;
  readonly raw: string;
  readonly kind: RefBadgeKind;
}

function laneCenterX(lane: number): number {
  return clampLane(lane) * LANE_WIDTH + LANE_WIDTH / 2 + GRAPH_PADDING_X;
}

function laneColorVar(colorSlot: number): string {
  const safe =
    ((Math.trunc(colorSlot) % MAX_RENDERED_LANES) + MAX_RENDERED_LANES) % MAX_RENDERED_LANES;
  return `var(--git-lane-${safe})`;
}

function buildGraphSegmentPath(seg: GraphCurveSegment, rowHeight: number): string {
  const fromX = laneCenterX(seg.fromLane);
  const toX = laneCenterX(seg.toLane);
  const half = rowHeight / 2;

  switch (seg.kind) {
    case 'pass':
      return `M ${fromX} 0 L ${fromX} ${rowHeight}`;
    case 'incoming':
    case 'merge-in': {
      if (fromX === toX) return `M ${toX} 0 L ${toX} ${half}`;
      const c1y = Math.round(half * 0.55 * 10) / 10;
      const c2y = Math.round(half * 0.45 * 10) / 10;
      return `M ${fromX} 0 C ${fromX} ${c1y}, ${toX} ${c2y}, ${toX} ${half}`;
    }
    case 'outgoing':
    case 'fork-out': {
      if (fromX === toX) return `M ${fromX} ${half} L ${fromX} ${rowHeight}`;
      const c1y = Math.round((half + half * 0.55) * 10) / 10;
      const c2y = Math.round((half + half * 0.45) * 10) / 10;
      return `M ${fromX} ${half} C ${fromX} ${c1y}, ${toX} ${c2y}, ${toX} ${rowHeight}`;
    }
  }
}

function classifyRefLabel(raw: string): RefBadgeKind {
  const lower = raw.trim().toLowerCase();
  if (lower === 'head' || lower.startsWith('head ->')) return 'head';
  if (lower.startsWith('tag:') || lower.startsWith('refs/tags/')) return 'tag';
  if (
    lower.startsWith('origin/') ||
    lower.startsWith('upstream/') ||
    lower.startsWith('refs/remotes/')
  ) {
    return 'remote';
  }
  return 'local';
}

function cleanRefDisplayLabel(raw: string): string {
  return raw
    .trim()
    .replace(/^refs\/(heads|remotes|tags)\//, '')
    .replace(/^tag:\s*/i, '');
}

function getRefBadgeClass(kind: RefBadgeKind, isHeadBranch = false): string {
  if (kind === 'head' || isHeadBranch) {
    return 'border-emphasis/40 bg-emphasis/14 text-emphasis';
  }
  if (kind === 'tag' || kind === 'unpushed') {
    return 'border-[var(--verdor-amber)]/35 bg-[var(--verdor-amber)]/12 text-[var(--verdor-amber)]';
  }
  if (kind === 'remote') {
    return 'border-border bg-muted/60 text-muted-foreground';
  }
  return 'border-[var(--verdor-lapis)]/35 bg-[var(--verdor-lapis)]/12 text-[var(--verdor-lapis)]';
}

function getRefDotColor(kind: RefBadgeKind, isHeadBranch = false): string {
  if (kind === 'head' || isHeadBranch) return 'var(--verdor-lapis)';
  if (kind === 'tag' || kind === 'unpushed') return 'var(--verdor-amber)';
  if (kind === 'remote') return 'var(--muted-foreground)';
  return 'var(--emphasis)';
}

function buildDisplayRefBadges(
  commit: SduiGitCommitItem,
  unpushedLabel: string,
): DisplayRefBadge[] {
  const out: DisplayRefBadge[] = [];
  const seen = new Set<string>();
  for (const raw of commit.refs ?? []) {
    const label = cleanRefDisplayLabel(raw);
    if (!label || seen.has(label.toLowerCase())) continue;
    seen.add(label.toLowerCase());
    out.push({ label, raw, kind: classifyRefLabel(raw) });
  }
  if (commit.isHead && out.length === 0) {
    out.push({ label: 'HEAD', raw: 'HEAD', kind: 'head' });
  }
  if (commit.unpushed) {
    out.push({ label: unpushedLabel, raw: 'unpushed', kind: 'unpushed' });
  }
  return out;
}

async function copyTextSafe(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// ==============================
// 私有泳道 SVG、引用徽章与悬浮详情卡组件
// ==============================

interface SduiCommitLaneSvgProps {
  readonly layout: CommitGraphRowLayout;
  readonly width: number;
  readonly rowHeight: number;
  readonly isHead: boolean;
}

const SduiCommitLaneSvg = React.memo<SduiCommitLaneSvgProps>(function SduiCommitLaneSvg({
  layout,
  width,
  rowHeight,
  isHead,
}) {
  const dotX = laneCenterX(layout.lane);
  const dotY = rowHeight / 2;
  const dotColor = laneColorVar(layout.colorSlot);

  return (
    <svg
      data-slot="sdui-git-graph-svg"
      width={width}
      height={rowHeight}
      viewBox={`0 0 ${width} ${rowHeight}`}
      aria-hidden="true"
      className="block shrink-0"
    >
      {layout.segments.map((seg, idx) => (
        <path
          key={idx}
          d={buildGraphSegmentPath(seg, rowHeight)}
          fill="none"
          stroke={laneColorVar(seg.colorSlot)}
          strokeWidth={1.5}
          strokeLinecap="round"
        />
      ))}
      {layout.isTruncatedParent ? (
        <line
          x1={dotX}
          y1={dotY + 4}
          x2={dotX}
          y2={rowHeight}
          stroke={dotColor}
          strokeWidth={1.4}
          strokeDasharray="2 2.5"
          opacity={0.78}
        />
      ) : null}
      {isHead ? (
        <>
          <circle
            cx={dotX}
            cy={dotY}
            r={5.75}
            fill="none"
            stroke={dotColor}
            strokeOpacity={0.35}
            strokeWidth={1.75}
          />
          <circle
            cx={dotX}
            cy={dotY}
            r={3.2}
            fill={dotColor}
            stroke="var(--card)"
            strokeWidth={1.4}
          />
        </>
      ) : layout.isMerge ? (
        <>
          <circle
            cx={dotX}
            cy={dotY}
            r={3.9}
            fill="var(--card)"
            stroke={dotColor}
            strokeWidth={1.65}
          />
          <circle cx={dotX} cy={dotY} r={1.6} fill={dotColor} />
        </>
      ) : (
        <circle
          cx={dotX}
          cy={dotY}
          r={2.9}
          fill={dotColor}
          stroke="var(--card)"
          strokeWidth={1.2}
        />
      )}
    </svg>
  );
});

interface SduiCommitRefBadgesProps {
  readonly badges: readonly DisplayRefBadge[];
  readonly headRef?: string;
  readonly maxBadgeWidthClass?: string;
}

const SduiCommitRefBadges = React.memo<SduiCommitRefBadgesProps>(function SduiCommitRefBadges({
  badges,
  headRef,
  maxBadgeWidthClass = 'max-w-[120px]',
}) {
  const { t } = useAppTranslation('rightSide');
  const isOpenRef = React.useRef(false);
  const handleOpenChange = React.useCallback((open: boolean) => {
    if (isOpenRef.current !== open) {
      isOpenRef.current = open;
      useUiStore.getState().adjustPopoverOpenCount(open ? 1 : -1);
    }
  }, []);

  React.useEffect(() => {
    return () => {
      if (isOpenRef.current) {
        isOpenRef.current = false;
        useUiStore.getState().adjustPopoverOpenCount(-1);
      }
    };
  }, []);

  if (badges.length === 0) return null;

  const visible = badges.slice(0, MAX_VISIBLE_REF_BADGES);
  const overflow = badges.slice(MAX_VISIBLE_REF_BADGES);

  return (
    <span className="inline-flex shrink-0 items-center gap-1 select-none">
      {visible.map((badge) => {
        const isCurrentBranch = Boolean(headRef && badge.label === headRef);
        return (
          <span
            key={`${badge.kind}:${badge.raw}`}
            title={badge.raw}
            className={cn(
              'inline-flex shrink-0 items-center gap-0.5 rounded-sm border px-1 py-px text-[10px] font-medium leading-tight',
              maxBadgeWidthClass,
              getRefBadgeClass(badge.kind, isCurrentBranch),
            )}
          >
            {badge.kind === 'tag' ? (
              <Tag className="size-2.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            ) : null}
            <span className="truncate font-mono">{badge.label}</span>
          </span>
        );
      })}
      {overflow.length > 0 ? (
        <PreviewCard.Root onOpenChange={handleOpenChange}>
          <PreviewCard.Trigger
            render={
              <button
                type="button"
                onClick={(event) => event.stopPropagation()}
                onPointerDown={(event) => event.stopPropagation()}
                className="inline-flex shrink-0 cursor-pointer items-center rounded-sm border border-border bg-muted/70 px-1 py-px font-mono text-[10px] font-medium leading-tight text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
              />
            }
          >
            +{overflow.length}
          </PreviewCard.Trigger>
          <PreviewCard.Portal>
            <PreviewCard.Positioner
              side="top"
              sideOffset={6}
              collisionPadding={8}
              className="z-[var(--z-popover)] outline-none"
            >
              <PreviewCard.Popup className="popover-glass verdor-baseui-popup max-w-[260px] rounded-lg border border-border p-2 text-popover-foreground shadow-[var(--shadow-popover)] outline-none select-none">
                <div className="mb-1 text-[10.5px] font-medium text-muted-foreground">
                  {t('git.history.allRefs')}
                </div>
                <div className="flex flex-wrap gap-1">
                  {badges.map((badge) => {
                    const isCurrentBranch = Boolean(headRef && badge.label === headRef);
                    return (
                      <span
                        key={`${badge.kind}:${badge.raw}`}
                        title={badge.raw}
                        className={cn(
                          'inline-flex max-w-full items-center gap-1 rounded-sm border px-1.5 py-0.5 font-mono text-[10.5px] leading-tight',
                          getRefBadgeClass(badge.kind, isCurrentBranch),
                        )}
                      >
                        {badge.kind === 'tag' ? (
                          <Tag className="size-2.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                        ) : (
                          <GitBranch
                            className="size-2.5 shrink-0"
                            strokeWidth={1.75}
                            aria-hidden="true"
                          />
                        )}
                        <span className="truncate">{badge.label}</span>
                      </span>
                    );
                  })}
                </div>
              </PreviewCard.Popup>
            </PreviewCard.Positioner>
          </PreviewCard.Portal>
        </PreviewCard.Root>
      ) : null}
    </span>
  );
});

interface SduiCommitHoverCardProps {
  readonly commit: SduiGitCommitItem;
  readonly badges: readonly DisplayRefBadge[];
  readonly headRef?: string;
  readonly isMerge: boolean;
  readonly canDrill: boolean;
  readonly onClose: () => void;
  readonly onDrill: () => void;
  readonly onJumpToParent: (parentHash: string) => void;
  readonly onQuoteToChat: () => void;
  readonly onOpenExternal?: () => void;
}

const SduiCommitHoverCard: React.FC<SduiCommitHoverCardProps> = ({
  commit,
  badges,
  headRef,
  isMerge,
  canDrill,
  onClose,
  onDrill,
  onJumpToParent,
  onQuoteToChat,
  onOpenExternal,
}) => {
  const { t, locale } = useAppTranslation('rightSide');
  const [copiedHash, setCopiedHash] = React.useState(false);
  const copiedTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) clearTimeout(copiedTimerRef.current);
    };
  }, []);

  const bodyText = React.useMemo(
    () => extractCommitBodyText(commit.subject, commit.body),
    [commit.body, commit.subject],
  );
  const authorTime = React.useMemo(() => {
    if (!commit.authorTimeUnix || commit.authorTimeUnix <= 0) return '';
    return formatDateTimeIntl(commit.authorTimeUnix * 1000, {
      locale,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }, [commit.authorTimeUnix, locale]);

  const handleCopyFullHash = () => {
    void copyTextSafe(commit.hash).then((ok) => {
      if (!ok) return;
      setCopiedHash(true);
      useUiStore.getState().pushToast(t('git.history.copiedHashToast'));
      if (copiedTimerRef.current !== null) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => setCopiedHash(false), 1600);
    });
  };

  const handleCopyMessage = () => {
    const full = [commit.subject, bodyText].filter(Boolean).join('\n\n');
    if (!full) return;
    void copyTextSafe(full).then((ok) => {
      if (ok) useUiStore.getState().pushToast(t('git.history.copiedMessageToast'));
    });
  };

  return (
    <section
      role="dialog"
      aria-label={t('git.commitInfo.dialogAria', { hash: commit.shortHash })}
      data-slot="sdui-git-commit-info-card"
      data-commit-hash={commit.hash}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onClose();
        }
      }}
      className="group/hc flex max-h-[min(380px,64vh)] w-[min(368px,86vw)] flex-col overflow-hidden text-popover-foreground select-none"
    >
      <div className="min-h-0 flex-1 overflow-y-auto p-4 text-xs">
        <div className="flex min-h-4 items-center justify-between gap-2 leading-none">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1.5 font-mono text-[12px] font-semibold text-foreground select-text">
              <GitCommitHorizontal
                className="size-3.5 shrink-0 text-[var(--verdor-lapis)]"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              {commit.shortHash}
            </span>
            {isMerge ? (
              <span className="inline-flex h-[18px] shrink-0 items-center gap-1 rounded-sm bg-[var(--verdor-lapis)]/12 px-1.5 text-[10px] font-medium leading-none text-[var(--verdor-lapis)]">
                <GitMerge className="size-2.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span>{t('git.commitInfo.mergeBadge')}</span>
              </span>
            ) : null}
          </div>
          <button
            type="button"
            aria-label={t('git.commitInfo.closeAria')}
            title={t('git.commitInfo.closeAria')}
            onClick={onClose}
            className="-my-1 -mr-[7px] inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-foreground/[0.06] hover:text-foreground"
          >
            <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        <div className="mt-2.5 space-y-1.5">
          <h3 className="break-words text-[13.5px] font-semibold tracking-[-0.015em] leading-[1.38] text-foreground select-text">
            {commit.subject || t('git.history.noSubject')}
          </h3>
          {bodyText ? (
            <p className="whitespace-pre-wrap break-words text-[12px] leading-[1.56] text-muted-foreground select-text">
              {bodyText}
            </p>
          ) : null}
        </div>

        {commit.authorName || commit.authorEmail || authorTime ? (
          <div className="mt-3 text-[11.5px] leading-[1.4] text-muted-foreground break-words select-text">
            {t('git.commitInfo.authorLabel')}
            <span className="font-medium text-foreground/85">
              {commit.authorName || t('git.commitInfo.unknownPerson')}
            </span>
            {commit.authorEmail ? ` <${commit.authorEmail}>` : ''}
            {authorTime ? ` · ${authorTime}` : ''}
          </div>
        ) : null}

        <div className="mt-2.5 flex items-center gap-1.5">
          <div className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-md bg-foreground/[0.045] px-2 py-1 font-mono text-[10.5px] text-foreground/80">
            <span className="break-all select-text">{commit.hash}</span>
            <button
              type="button"
              aria-label={t('git.history.copyFullHash')}
              title={t('git.history.copyFullHash')}
              onClick={handleCopyFullHash}
              className="ml-0.5 inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground tx-fast hover:bg-foreground/[0.08] hover:text-foreground"
            >
              {copiedHash ? (
                <Check className="size-3 text-[var(--verdor-done)]" strokeWidth={2} aria-hidden="true" />
              ) : (
                <Copy className="size-3" strokeWidth={1.75} aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {badges.length > 0 ? (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {badges.map((badge) => {
              const isCurrentBranch = Boolean(headRef && badge.label === headRef);
              const dotColor = getRefDotColor(badge.kind, isCurrentBranch);
              return (
                <span
                  key={`${badge.kind}:${badge.raw}`}
                  title={badge.raw}
                  className="inline-flex h-5 max-w-full items-center gap-[5px] rounded-sm bg-foreground/[0.055] px-1.5 font-mono text-[10.5px] font-medium leading-none text-foreground/80"
                >
                  {badge.kind === 'tag' ? (
                    <Tag
                      className="size-2.5 shrink-0"
                      style={{ color: dotColor }}
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                  ) : (
                    <GitBranch
                      className="size-2.5 shrink-0"
                      style={{ color: dotColor }}
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                  )}
                  <span className="truncate">{badge.label}</span>
                </span>
              );
            })}
          </div>
        ) : null}

        {commit.parentHashes.length > 0 ? (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px] leading-none">
            <span className="text-[10.5px] text-muted-foreground/80">
              {t('git.commitInfo.parentsLabel')}
            </span>
            {commit.parentHashes.map((parentHash) => (
              <button
                key={parentHash}
                type="button"
                title={t('git.commitInfo.jumpToParentTitle', { hash: parentHash })}
                onClick={() => {
                  onClose();
                  onJumpToParent(parentHash);
                }}
                className="cursor-pointer rounded-sm bg-foreground/[0.055] px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums text-foreground/80 tx-fast hover:bg-[var(--verdor-lapis)]/12 hover:text-[var(--verdor-lapis)]"
              >
                {parentHash.slice(0, 7)}
              </button>
            ))}
          </div>
        ) : null}

        <div className="mt-3 flex min-h-4 flex-wrap items-center gap-1.5 leading-none">
          {canDrill ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onDrill();
              }}
              className="-my-[5px] -ml-1.5 inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium leading-none text-emphasis tx-fast hover:bg-foreground/[0.06]"
            >
              <FileDiff className="size-3" strokeWidth={1.75} aria-hidden="true" />
              <span>{t('git.history.viewCommitDiff')}</span>
            </button>
          ) : null}
          <button
            type="button"
            onClick={handleCopyMessage}
            className="-my-[5px] inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium leading-none text-muted-foreground tx-fast hover:bg-foreground/[0.06] hover:text-foreground"
          >
            <Copy className="size-3" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('git.history.copyMessage')}</span>
          </button>
          {onOpenExternal ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenExternal();
              }}
              className="-my-[5px] inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium leading-none text-muted-foreground tx-fast hover:bg-foreground/[0.06] hover:text-foreground"
            >
              <ExternalLink className="size-3" strokeWidth={1.75} aria-hidden="true" />
              <span>{t('sdui.checks.openInWeb')}</span>
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => {
              onClose();
              onQuoteToChat();
            }}
            className="-my-[5px] -mr-1.5 ml-auto inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium leading-none text-muted-foreground tx-fast group-hover/hc:text-foreground hover:bg-foreground/[0.06] hover:text-foreground"
          >
            <MessageSquarePlus className="size-3" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('git.history.quoteToChat')}</span>
          </button>
        </div>
      </div>
    </section>
  );
};

interface SduiGitGraphRowShellProps {
  readonly commit: SduiGitCommitItem;
  readonly badges: readonly DisplayRefBadge[];
  readonly headRef?: string;
  readonly layout: CommitGraphRowLayout;
  readonly mode: 'mirrored' | 'compact';
  readonly selected: boolean;
  readonly canDrill: boolean;
  readonly registerRowEl: (hash: string, el: HTMLDivElement | null) => void;
  readonly onHoverRow: (target: HTMLElement) => void;
  readonly onSelect: () => void;
  readonly onJumpToParent: (parentHash: string) => void;
  readonly onQuoteToChat: () => void;
  readonly onOpenExternal?: () => void;
  readonly children: React.ReactNode;
}

const SduiGitGraphRowShell: React.FC<SduiGitGraphRowShellProps> = ({
  commit,
  badges,
  headRef,
  layout,
  mode,
  selected,
  canDrill,
  registerRowEl,
  onHoverRow,
  onSelect,
  onJumpToParent,
  onQuoteToChat,
  onOpenExternal,
  children,
}) => {
  const { t } = useAppTranslation('rightSide');
  const rowRef = React.useRef<HTMLDivElement | null>(null);
  const anchorOffsetXRef = React.useRef<number | null>(null);
  const [hoverOpen, setHoverOpen] = React.useState(false);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const hoverCountRef = React.useRef(false);
  const menuCountRef = React.useRef(false);

  const recordPointerOffset = React.useCallback((clientX: number | undefined) => {
    const el = rowRef.current;
    if (!el || typeof clientX !== 'number' || !Number.isFinite(clientX)) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    anchorOffsetXRef.current = Math.max(12, Math.min(rect.width - 12, clientX - rect.left));
  }, []);

  const virtualAnchor = React.useMemo(
    () => ({
      getBoundingClientRect: () => {
        const el = rowRef.current;
        if (!el) return new DOMRect(0, 0, 0, 0);
        const rect = el.getBoundingClientRect();
        const offsetX = anchorOffsetXRef.current;
        if (mode === 'compact' || offsetX === null) return rect;
        const x = Math.max(rect.left + 12, Math.min(rect.right - 12, rect.left + offsetX));
        return new DOMRect(x, rect.top, 0, rect.height);
      },
    }),
    [mode],
  );

  const syncCount = React.useCallback((ref: React.MutableRefObject<boolean>, open: boolean) => {
    if (ref.current !== open) {
      ref.current = open;
      useUiStore.getState().adjustPopoverOpenCount(open ? 1 : -1);
    }
  }, []);

  const handleHoverOpenChange = React.useCallback(
    (open: boolean) => {
      const next = open && !menuOpen;
      setHoverOpen(next);
      syncCount(hoverCountRef, next);
    },
    [menuOpen, syncCount],
  );

  const handleMenuOpenChange = React.useCallback(
    (open: boolean) => {
      setMenuOpen(open);
      syncCount(menuCountRef, open);
      if (open) {
        setHoverOpen(false);
        syncCount(hoverCountRef, false);
      }
    },
    [syncCount],
  );

  React.useEffect(() => {
    return () => {
      syncCount(hoverCountRef, false);
      syncCount(menuCountRef, false);
    };
  }, [syncCount]);

  const floatingSide = mode === 'compact' ? 'left' : 'bottom';
  const floatingAlign = mode === 'compact' ? 'start' : 'center';

  return (
    <ContextMenu.Root onOpenChange={handleMenuOpenChange}>
      <PreviewCard.Root open={menuOpen ? false : hoverOpen} onOpenChange={handleHoverOpenChange}>
        <PreviewCard.Trigger
          delay={HOVER_PREVIEW_OPEN_DELAY_MS}
          closeDelay={HOVER_PREVIEW_CLOSE_DELAY_MS}
          render={
            <ContextMenu.Trigger
              render={
                <div
                  ref={(el) => {
                    rowRef.current = el;
                    registerRowEl(commit.hash, el);
                  }}
                  role="button"
                  tabIndex={0}
                  data-sdui-commit-row={commit.hash}
                  data-row-mode={mode}
                  data-lane={layout.lane}
                  data-is-head={commit.isHead ? 'true' : undefined}
                  data-is-merge={layout.isMerge ? 'true' : undefined}
                  data-truncated-parent={layout.isTruncatedParent ? 'true' : undefined}
                  data-selected={selected ? 'true' : undefined}
                  aria-pressed={selected}
                  onPointerEnter={(event) => {
                    onHoverRow(event.currentTarget);
                    if (!hoverOpen) recordPointerOffset(event.clientX);
                  }}
                  onPointerMove={(event) => {
                    if (!hoverOpen) recordPointerOffset(event.clientX);
                  }}
                  onContextMenu={(event) => recordPointerOffset(event.clientX)}
                  onClick={() => {
                    setHoverOpen(false);
                    syncCount(hoverCountRef, false);
                    onSelect();
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      setHoverOpen(false);
                      syncCount(hoverCountRef, false);
                      onSelect();
                    }
                  }}
                  className={cn(
                    'group relative z-[1] flex w-full cursor-pointer items-stretch text-left tx-fast select-none outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring',
                    mode === 'mirrored' ? 'h-7' : 'h-11',
                    selected && 'bg-emphasis/12 text-foreground',
                  )}
                />
              }
            />
          }
        >
          {children}
        </PreviewCard.Trigger>

        <PreviewCard.Portal>
          <PreviewCard.Positioner
            anchor={virtualAnchor}
            positionMethod="fixed"
            side={floatingSide}
            align={floatingAlign}
            sideOffset={6}
            collisionPadding={10}
            className="z-[var(--z-popover)] outline-none"
          >
            <PreviewCard.Popup
              data-slot="sdui-git-commit-hover-popup"
              className="popover-glass verdor-baseui-popup overflow-hidden rounded-xl border border-border shadow-[var(--shadow-popover)] outline-none select-none"
            >
              <SduiCommitHoverCard
                commit={commit}
                badges={badges}
                headRef={headRef}
                isMerge={layout.isMerge}
                canDrill={canDrill}
                onClose={() => handleHoverOpenChange(false)}
                onDrill={onSelect}
                onJumpToParent={onJumpToParent}
                onQuoteToChat={onQuoteToChat}
                onOpenExternal={onOpenExternal}
              />
            </PreviewCard.Popup>
          </PreviewCard.Positioner>
        </PreviewCard.Portal>
      </PreviewCard.Root>

      <ContextMenu.Portal>
        <ContextMenu.Positioner
          sideOffset={4}
          collisionPadding={10}
          className="z-[var(--z-popover)] outline-none"
        >
          <ContextMenu.Popup
            data-slot="sdui-git-history-context-menu"
            className="popover-glass verdor-baseui-popup min-w-[168px] rounded-lg border border-border p-1 text-[12px] text-popover-foreground shadow-[var(--shadow-menu)] outline-none select-none"
          >
            <ContextMenu.Item
              onClick={onSelect}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-foreground outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
            >
              <FileDiff
                className="size-3.5 text-muted-foreground"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <span>
                {canDrill ? t('git.history.viewCommitDiff') : t('git.history.selectThisCommit')}
              </span>
            </ContextMenu.Item>
            <ContextMenu.Item
              onClick={() => {
                void copyTextSafe(commit.hash).then((ok) => {
                  if (ok) useUiStore.getState().pushToast(t('git.history.copiedHashToast'));
                });
              }}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-foreground outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
            >
              <Copy
                className="size-3.5 text-muted-foreground"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <span>{t('git.history.copyFullHash')}</span>
            </ContextMenu.Item>
            <ContextMenu.Item
              onClick={() => {
                void copyTextSafe(commit.subject).then((ok) => {
                  if (ok) useUiStore.getState().pushToast(t('git.history.copiedMessageToast'));
                });
              }}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-foreground outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
            >
              <Copy
                className="size-3.5 text-muted-foreground"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <span>{t('git.history.copyMessage')}</span>
            </ContextMenu.Item>
            {onOpenExternal ? (
              <ContextMenu.Item
                onClick={onOpenExternal}
                className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-foreground outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
              >
                <ExternalLink
                  className="size-3.5 text-muted-foreground"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span>{t('sdui.checks.openInWeb')}</span>
              </ContextMenu.Item>
            ) : null}
            <ContextMenu.Separator className="my-1 h-px bg-border/80" />
            <ContextMenu.Item
              onClick={onQuoteToChat}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-foreground outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
            >
              <MessageSquarePlus
                className="size-3.5 text-emphasis"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <span>{t('git.history.quoteToChat')}</span>
            </ContextMenu.Item>
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
};

// ==============================
// 导出 Git 拓扑图原语组件
// ==============================

/**
 * {@link SduiGitGraphNode} 组件输入属性。
 */
export interface SduiGitGraphNodeProps extends Omit<SduiNodeProps, 'onAction'> {
  /** 动作派发回调（兼容同步与异步布尔返回）。 */
  readonly onAction: SduiActionHandler;
  /** 已解析的节点 `propsJson` 字典。 */
  readonly props: Record<string, unknown>;
}

/**
 * `[Renderer]` 渲染与原生 Git 历史对齐的镜像双栏 / 紧凑单列提交拓扑图原语。
 */
export const SduiGitGraphNode: React.FC<SduiGitGraphNodeProps> = ({
  node,
  props,
  state,
  onStateChange,
  onAction,
}) => {
  const { t, locale } = useAppTranslation(['rightSide', 'common']);
  const { mirroredSplitRightWidthPx, mirroredSplitRightHeader } = useSduiHostContext();
  const rightColumnWidthPx =
    typeof mirroredSplitRightWidthPx === 'number' && mirroredSplitRightWidthPx > 0
      ? mirroredSplitRightWidthPx
      : 280;
  const rightColumnStyle = React.useMemo<React.CSSProperties>(
    () => ({ width: `${rightColumnWidthPx}px` }),
    [rightColumnWidthPx],
  );
  const hoverPlate = useHoverPlate({ coalesce: true });
  const pollingConfig = React.useMemo(() => parseSduiPollingConfig(props.polling), [props.polling]);
  const {
    data: sliceData,
    loading,
    reload,
  } = useSduiDataSlice<unknown>(
    node.dataKey,
    props.dataParams as Record<string, unknown> | undefined,
    { polling: pollingConfig },
  );

  const rawCommits = React.useMemo(() => {
    const fromSlice = normalizeSduiCommitItems(sliceData);
    return fromSlice.length > 0 ? fromSlice : normalizeSduiCommitItems(props.commits);
  }, [props.commits, sliceData]);
  const graphMeta = React.useMemo(() => extractSduiGitGraphMeta(sliceData), [sliceData]);

  const mode: 'mirrored' | 'compact' = props.mode === 'mirrored' ? 'mirrored' : 'compact';
  const rowHeight = mode === 'mirrored' ? SPLIT_ROW_HEIGHT : COMPACT_ROW_HEIGHT;
  const openViewIdPrefix =
    typeof props.openViewIdPrefix === 'string' ? props.openViewIdPrefix.trim() : '';
  const drillActionId =
    typeof props.drillActionId === 'string' && props.drillActionId
      ? props.drillActionId
      : node.actionId || '';
  const canDrillCommit = Boolean(drillActionId || openViewIdPrefix);
  const stateKey = node.stateKey || 'selected_commit';
  const selectedHash = typeof state[stateKey] === 'string' ? String(state[stateKey]) : '';

  const [sortOrder, setSortOrder] = React.useState<SduiGitSortOrder>('topo');
  const [searchQuery, setSearchQuery] = React.useState('');
  const [refFilter, setRefFilter] = React.useState('');
  const [refMenuOpen, setRefMenuOpen] = React.useState(false);
  const refMenuOpenRef = React.useRef(false);
  const rowElsRef = React.useRef<Map<string, HTMLDivElement>>(new Map());

  const registerRowEl = React.useCallback((hash: string, el: HTMLDivElement | null) => {
    if (el) rowElsRef.current.set(hash, el);
    else rowElsRef.current.delete(hash);
  }, []);

  const handleRefMenuOpenChange = React.useCallback((open: boolean) => {
    setRefMenuOpen(open);
    if (refMenuOpenRef.current !== open) {
      refMenuOpenRef.current = open;
      useUiStore.getState().adjustPopoverOpenCount(open ? 1 : -1);
    }
  }, []);

  React.useEffect(() => {
    return () => {
      if (refMenuOpenRef.current) {
        refMenuOpenRef.current = false;
        useUiStore.getState().adjustPopoverOpenCount(-1);
      }
    };
  }, []);

  const availableRefs = React.useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    const pushRef = (raw: string | undefined) => {
      const cleaned = cleanRefDisplayLabel(raw ?? '');
      if (!cleaned || cleaned.toLowerCase() === 'head') return;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      out.push(cleaned);
    };
    pushRef(graphMeta.headRef);
    for (const c of rawCommits) {
      for (const r of c.refs ?? []) pushRef(r);
    }
    return out;
  }, [graphMeta.headRef, rawCommits]);

  const orderedCommits = React.useMemo(
    () => orderSduiCommits(rawCommits, sortOrder),
    [rawCommits, sortOrder],
  );

  const trimmedQuery = searchQuery.trim().toLowerCase();
  const visibleCommits = React.useMemo(() => {
    let list = orderedCommits;
    if (refFilter) {
      const needle = refFilter.toLowerCase();
      list = list.filter((c) => {
        if (graphMeta.headRef && graphMeta.headRef.toLowerCase() === needle) {
          return true;
        }
        return (c.refs ?? []).some((r) => cleanRefDisplayLabel(r).toLowerCase() === needle);
      });
    }
    if (!trimmedQuery) return list;
    return list.filter((c) => {
      if (c.subject.toLowerCase().includes(trimmedQuery)) return true;
      if (c.hash.toLowerCase().includes(trimmedQuery)) return true;
      if (c.shortHash.toLowerCase().includes(trimmedQuery)) return true;
      if (c.authorName.toLowerCase().includes(trimmedQuery)) return true;
      if (c.authorLogin?.toLowerCase().includes(trimmedQuery)) return true;
      if ((c.refs ?? []).some((r) => r.toLowerCase().includes(trimmedQuery))) return true;
      return false;
    });
  }, [graphMeta.headRef, orderedCommits, refFilter, trimmedQuery]);

  const isLinearMode = Boolean(trimmedQuery);
  const { layouts, svgWidth } = React.useMemo(
    () => computeSduiCommitGraphRows(visibleCommits, { linearMode: isLinearMode }),
    [isLinearMode, visibleCommits],
  );

  React.useEffect(() => {
    hoverPlate.hide();
  }, [hoverPlate.hide, visibleCommits.length, mode, sortOrder, trimmedQuery, refFilter]);

  const handleDrill = React.useCallback(
    (commit: SduiGitCommitItem) => {
      onStateChange(stateKey, commit.hash);
      if (openViewIdPrefix) {
        const commitRef = commit.shortHash || commit.hash;
        void onAction({
          actionId: drillActionId || 'drill_commit',
          actionKind: 'open_sheet',
          payloadJson: JSON.stringify({
            viewId: `${openViewIdPrefix}${commitRef}`,
            optimisticTitle: `${commitRef} ${commit.subject}`.trim(),
            ...(commit.authorName ? { optimisticSubtitle: commit.authorName } : {}),
            hash: commit.hash,
            shortHash: commit.shortHash,
          }),
        });
        return;
      }
      if (!node.clientOnly && drillActionId) {
        void onAction({
          actionId: drillActionId,
          actionKind: node.actionKind || 'call_plugin_action',
          payloadJson: JSON.stringify({
            hash: commit.hash,
            shortHash: commit.shortHash,
            [stateKey]: commit.hash,
          }),
        });
      }
    },
    [
      drillActionId,
      node.actionKind,
      node.clientOnly,
      onAction,
      onStateChange,
      openViewIdPrefix,
      stateKey,
    ],
  );

  const handleJumpToParent = React.useCallback(
    (parentHash: string) => {
      const target = visibleCommits.find((c) => c.hash === parentHash);
      if (target) {
        onStateChange(stateKey, target.hash);
        const el = rowElsRef.current.get(target.hash);
        el?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
        return;
      }
      if (openViewIdPrefix) {
        const short = parentHash.slice(0, 7);
        void onAction({
          actionId: drillActionId || 'drill_commit',
          actionKind: 'open_sheet',
          payloadJson: JSON.stringify({
            viewId: `${openViewIdPrefix}${short}`,
            optimisticTitle: short,
            hash: parentHash,
            shortHash: short,
          }),
        });
      }
    },
    [drillActionId, onAction, onStateChange, openViewIdPrefix, stateKey, visibleCommits],
  );

  const handleQuoteCommit = React.useCallback(
    (commit: SduiGitCommitItem) => {
      const snippet = `[commit ${commit.shortHash}] ${commit.subject}`.trim();
      void onAction({
        actionId: 'quote_commit',
        actionKind: 'compose_quote',
        payloadJson: JSON.stringify({ text: snippet }),
      });
      useUiStore.getState().pushToast(t('git.history.quotedToast'));
    },
    [onAction, t],
  );

  const handleOpenCommitUrl = React.useCallback(
    (url: string) => {
      void onAction({
        actionId: 'open_commit_url',
        actionKind: 'open_link',
        payloadJson: JSON.stringify({ url }),
      });
    },
    [onAction],
  );

  const unpushedLabel = t('git.history.unpushedBadge');
  const gitGraphPhase = rawCommits.length > 0 ? `ready:${mode}` : loading ? 'loading' : 'empty';
  const gitGraphTransitionKey = `${gitGraphPhase}::${refFilter}::${sortOrder}`;
  const gitGraphBlurRef = useSduiBlurTransition<HTMLDivElement>(gitGraphTransitionKey, {
    radiusPx: 2.4,
    yPx: 0,
    fromOpacity: 0.36,
    durationMs: 190,
  });

  const activeRefLabel =
    refFilter ||
    (availableRefs.length === 1 ? availableRefs[0]! : t('git.history.allBranches'));
  const hasUnifiedSplitHeader = mode === 'mirrored' && Boolean(mirroredSplitRightHeader);

  const toolbarContent = (
    <>
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {availableRefs.length > 0 ? (
            <Popover.Root open={refMenuOpen} onOpenChange={handleRefMenuOpenChange}>
              <Popover.Trigger
                render={
                  <button
                    type="button"
                    data-slot="sdui-git-graph-ref-filter"
                    aria-label={t('git.history.filterRefAria')}
                    title={activeRefLabel}
                    className={cn(
                      'inline-flex h-6 min-w-0 cursor-pointer items-center justify-between gap-1 rounded-md border border-border/80 bg-background px-1.5 text-[11px] text-foreground tx-fast hover:bg-accent',
                      mode === 'mirrored' ? 'max-w-[196px]' : 'max-w-[150px]',
                    )}
                  />
                }
              >
                <span className="flex min-w-0 items-center gap-1">
                  <GitBranch
                    className="size-3 shrink-0 text-muted-foreground"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <span className="truncate font-mono">{activeRefLabel}</span>
                </span>
                <ChevronDown
                  className="size-3 shrink-0 text-muted-foreground"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Positioner
                  align="start"
                  sideOffset={4}
                  collisionPadding={8}
                  className="z-[var(--z-popover)] outline-none"
                >
                  <Popover.Popup
                    role="listbox"
                    aria-label={t('git.history.selectRefAria')}
                    className="popover-glass verdor-baseui-popup max-h-[260px] w-[224px] overflow-y-auto rounded-xl border border-border p-1 text-[11.5px] text-popover-foreground shadow-[var(--shadow-popover)] outline-none select-none"
                  >
                    <button
                      type="button"
                      role="option"
                      aria-selected={!refFilter}
                      onClick={() => {
                        setRefFilter('');
                        handleRefMenuOpenChange(false);
                      }}
                      className={cn(
                        'flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left tx-fast hover:bg-accent',
                        !refFilter && 'bg-emphasis/10 font-medium text-emphasis',
                      )}
                    >
                      <span className="truncate">{t('git.history.allBranches')}</span>
                      {!refFilter ? <Check className="size-3 shrink-0" strokeWidth={2} /> : null}
                    </button>
                    {availableRefs.map((refName) => {
                      const selected = refFilter === refName;
                      return (
                        <button
                          key={refName}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          title={refName}
                          onClick={() => {
                            setRefFilter(refName);
                            handleRefMenuOpenChange(false);
                          }}
                          className={cn(
                            'flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1 text-left tx-fast hover:bg-accent',
                            selected && 'bg-emphasis/10 font-medium text-emphasis',
                          )}
                        >
                          <span className="flex min-w-0 items-center gap-1.5">
                            <GitBranch
                              className="size-3 shrink-0 text-muted-foreground"
                              strokeWidth={1.75}
                              aria-hidden="true"
                            />
                            <span className="truncate font-mono">{refName}</span>
                          </span>
                          {selected ? (
                            <Check className="size-3 shrink-0" strokeWidth={2} />
                          ) : null}
                        </button>
                      );
                    })}
                  </Popover.Popup>
                </Popover.Positioner>
              </Popover.Portal>
            </Popover.Root>
          ) : null}

          <div
            role="group"
            aria-label={t('git.history.sortOrderAria')}
            className="inline-flex h-6 shrink-0 items-center rounded-md bg-muted/65 p-0.5 text-[10.5px]"
          >
            <button
              type="button"
              data-slot="sdui-git-graph-sort-topo"
              aria-pressed={sortOrder === 'topo'}
              onClick={() => setSortOrder('topo')}
              className={cn(
                'h-5 cursor-pointer rounded-sm px-1.5 font-medium tx-fast',
                sortOrder === 'topo'
                  ? 'bg-card text-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {t('git.history.topoOrder')}
            </button>
            <button
              type="button"
              data-slot="sdui-git-graph-sort-date"
              aria-pressed={sortOrder === 'date'}
              onClick={() => setSortOrder('date')}
              className={cn(
                'h-5 cursor-pointer rounded-sm px-1.5 font-medium tx-fast',
                sortOrder === 'date'
                  ? 'bg-card text-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {t('git.history.dateOrder')}
            </button>
          </div>

          {node.dataKey ? (
            <button
              type="button"
              data-slot="sdui-git-graph-refresh-btn"
              disabled={loading}
              aria-label={t('git.history.refreshHistory')}
              title={t('git.history.refreshHistory')}
              onClick={reload}
              className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-accent hover:text-foreground disabled:opacity-40"
            >
              <RefreshCw
                className={cn('size-3.5', loading && 'animate-spin')}
                strokeWidth={1.75}
                aria-hidden="true"
              />
            </button>
          ) : null}
        </div>

        {rawCommits.length > 0 ? (
          <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground tabular-nums">
            {t('git.history.commitCount', { count: visibleCommits.length })}
          </span>
        ) : null}
      </div>

      <div className="relative flex min-w-0 items-center">
        <Search
          className="pointer-events-none absolute left-2 size-3 text-muted-foreground"
          strokeWidth={1.75}
          aria-hidden="true"
        />
        <input
          type="text"
          data-slot="sdui-git-graph-search-input"
          aria-label={t('git.history.searchAria')}
          placeholder={t('git.history.searchPlaceholder')}
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
          className="h-6 w-full rounded-md bg-muted/55 pl-6.5 pr-6 text-[11px] text-foreground placeholder:text-muted-foreground outline-none select-text tx-fast focus:bg-muted/80 focus:ring-1 focus:ring-ring/50"
        />
        {searchQuery ? (
          <button
            type="button"
            data-slot="sdui-git-graph-search-clear"
            aria-label={t('common:actions.clearSearch')}
            title={t('common:actions.clearSearch')}
            onClick={() => setSearchQuery('')}
            className="absolute right-1 flex size-4 cursor-pointer items-center justify-center rounded-sm text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
          >
            <X className="size-3" strokeWidth={1.75} aria-hidden="true" />
          </button>
        ) : null}
      </div>
    </>
  );

  return (
    <div
      data-sdui-node={node.id}
      data-sdui-kind="git_graph"
      data-graph-mode={mode}
      data-row-height={rowHeight}
      data-unified-split={hasUnifiedSplitHeader ? 'true' : undefined}
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background select-none"
    >
      {/* 顶栏控制带：镜像统一双栏态将左侧工具带与右侧 `:rail` 导航头置于同一 Flex 行与底线内，100% 持平 */}
      {hasUnifiedSplitHeader ? (
        <div
          data-slot="sdui-git-graph-split-header"
          className="flex shrink-0 items-stretch border-b border-border/60 bg-background"
        >
          <div
            data-slot="sdui-git-graph-toolbar"
            className="flex min-w-0 flex-1 flex-col justify-between gap-1.5 px-3 py-2"
          >
            {toolbarContent}
          </div>
          <div
            data-slot="sdui-git-graph-split-right-header"
            style={rightColumnStyle}
            className="flex shrink-0 flex-col justify-between border-l border-border bg-background text-[12px]"
          >
            {mirroredSplitRightHeader}
          </div>
        </div>
      ) : (
        <div
          data-slot="sdui-git-graph-toolbar"
          className={cn(
            'flex shrink-0 flex-col gap-1 border-b border-border bg-card',
            mode === 'mirrored' ? 'px-3 py-1' : 'px-2 py-1',
          )}
        >
          {toolbarContent}
        </div>
      )}

      <div
        ref={gitGraphBlurRef}
        data-slot="sdui-git-graph-body"
        className="flex min-h-0 flex-1 flex-col overflow-hidden"
      >
        {/* 镜像双栏共享列头行：严格对齐原生 Git 历史（时间 · 作者 · 右对齐提交信息/分支 ｜ 提交图 · 哈希） */}
        {mode === 'mirrored' ? (
          <div
            data-slot="sdui-git-graph-column-header"
            className="flex h-6 shrink-0 items-stretch border-b border-border/70 bg-muted/25 text-[10.5px] font-medium text-muted-foreground select-none"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2.5 px-3">
              <span className="w-[64px] shrink-0 truncate">{t('git.history.colTime')}</span>
              <span className="w-[100px] shrink-0 truncate">{t('git.history.colAuthor')}</span>
              <span className="min-w-0 flex-1 truncate text-right">
                {t('git.history.colSubjectRefs')}
              </span>
            </div>
            <div
              style={rightColumnStyle}
              className="flex shrink-0 items-center justify-between gap-2 border-l border-border/60 px-2"
            >
              <span className="min-w-0 flex-1 truncate">{t('git.history.colGraph')}</span>
              <span className="w-[64px] shrink-0 truncate text-right">{t('git.history.colHash')}</span>
            </div>
          </div>
        ) : null}

        {/* 提交列表主体与空态 */}
        {rawCommits.length === 0 ? (
          <div
            data-slot="sdui-git-graph-empty"
            className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-8 text-center text-xs text-muted-foreground"
          >
            <GitCommitHorizontal className="size-5 opacity-60" strokeWidth={1.75} aria-hidden="true" />
            <p>{loading ? t('git.history.loadingHistory') : t('git.history.noCommitsYet')}</p>
          </div>
        ) : visibleCommits.length === 0 ? (
          <div
            data-slot="sdui-git-graph-no-match"
            className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-8 text-center text-xs text-muted-foreground"
          >
            <GitCommitHorizontal className="size-5 opacity-60" strokeWidth={1.75} aria-hidden="true" />
            <p>{t('git.history.noMatchingCommits')}</p>
          </div>
        ) : (
          <div
            onMouseLeave={hoverPlate.hide}
            data-slot="sdui-git-graph-scroll"
            aria-label={t('git.history.listAria')}
            className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
          >
            <div ref={hoverPlate.containerRef} className="relative w-full">
              <div
                ref={hoverPlate.plateRef}
                data-slot="sdui-git-graph-hover-plate"
                aria-hidden="true"
                className="pointer-events-none absolute top-0 left-0 bg-accent/55 opacity-0 transition-[transform,height,width,opacity] duration-150 ease-out"
              />
              {visibleCommits.map((commit, idx) => {
                const layout = layouts[idx]!;
                const isSelected = selectedHash === commit.hash;
                const relativeTime =
                  commit.authorTimeUnix && commit.authorTimeUnix > 0
                    ? formatRelativeTimeIntl(commit.authorTimeUnix * 1000, {
                        locale,
                        style: 'short',
                      })
                    : '';
                const badges = buildDisplayRefBadges(commit, unpushedLabel);

                return (
                  <SduiGitGraphRowShell
                    key={commit.hash}
                    commit={commit}
                    badges={badges}
                    headRef={graphMeta.headRef}
                    layout={layout}
                    mode={mode}
                    selected={isSelected}
                    canDrill={canDrillCommit}
                    registerRowEl={registerRowEl}
                    onHoverRow={hoverPlate.moveTo}
                    onSelect={() => handleDrill(commit)}
                    onJumpToParent={handleJumpToParent}
                    onQuoteToChat={() => handleQuoteCommit(commit)}
                    onOpenExternal={commit.url ? () => handleOpenCommitUrl(commit.url!) : undefined}
                  >
                    {mode === 'mirrored' ? (
                      <>
                        {/* 左侧反向信息单元格：时间 · 作者 · 右对齐提交信息 + 贴中缝分支徽章 */}
                        <div
                          data-slot="sdui-git-graph-row-info"
                          className="flex min-w-0 flex-1 items-center gap-2.5 px-3"
                        >
                          <span className="w-[64px] shrink-0 truncate text-[11px] leading-tight tabular-nums text-muted-foreground">
                            {relativeTime || '—'}
                          </span>
                          <span
                            className="w-[100px] shrink-0 truncate text-[11px] leading-tight text-muted-foreground select-text"
                            title={commit.authorName}
                          >
                            {commit.authorName || '—'}
                          </span>
                          <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5 leading-tight">
                            <span
                              className={cn(
                                'min-w-0 truncate text-right text-[12px] leading-tight select-text',
                                isSelected || commit.isHead
                                  ? 'font-medium text-foreground'
                                  : 'text-foreground/92',
                              )}
                              title={commit.subject}
                            >
                              {commit.subject || t('git.history.noSubject')}
                            </span>
                            <SduiCommitRefBadges
                              badges={badges}
                              headRef={graphMeta.headRef}
                              maxBadgeWidthClass="max-w-[120px]"
                            />
                          </div>
                        </div>

                        {/* 右侧与 `:rail` 等宽的镜像泳道单元格：提交图 SVG + 等宽右对齐短哈希 */}
                        <div
                          data-slot="sdui-git-graph-row-graph"
                          style={rightColumnStyle}
                          className="flex shrink-0 items-center justify-between gap-2 border-l border-border/50 px-2"
                        >
                          <div className="min-w-0 flex-1 overflow-hidden">
                            <SduiCommitLaneSvg
                              layout={layout}
                              width={svgWidth}
                              rowHeight={SPLIT_ROW_HEIGHT}
                              isHead={Boolean(commit.isHead)}
                            />
                          </div>
                          {canDrillCommit ? (
                            <button
                              type="button"
                              data-sdui-commit-drill={commit.hash}
                              title={t('git.history.viewCommitDiff')}
                              onClick={(event) => {
                                event.stopPropagation();
                                handleDrill(commit);
                              }}
                              className="w-[64px] shrink-0 cursor-pointer text-right font-mono text-[11px] leading-tight tabular-nums text-foreground/80 tx-fast hover:text-emphasis select-text"
                            >
                              {commit.shortHash}
                            </button>
                          ) : (
                            <span className="w-[64px] shrink-0 text-right font-mono text-[11px] leading-tight tabular-nums text-foreground/80 select-text">
                              {commit.shortHash}
                            </span>
                          )}
                        </div>
                      </>
                    ) : (
                      <div className="flex min-w-0 flex-1 items-center gap-1.5 px-2">
                        <SduiCommitLaneSvg
                          layout={layout}
                          width={svgWidth}
                          rowHeight={COMPACT_ROW_HEIGHT}
                          isHead={Boolean(commit.isHead)}
                        />
                        <div className="min-w-0 flex-1 overflow-hidden">
                          <div className="flex min-w-0 items-center gap-1.5 leading-tight">
                            <SduiCommitRefBadges
                              badges={badges}
                              headRef={graphMeta.headRef}
                              maxBadgeWidthClass="max-w-[92px]"
                            />
                            <span
                              className={cn(
                                'min-w-0 flex-1 truncate text-[12px] leading-tight select-text',
                                isSelected || commit.isHead
                                  ? 'font-medium text-foreground'
                                  : 'text-foreground/92',
                              )}
                              title={commit.subject}
                            >
                              {commit.subject || t('git.history.noSubject')}
                            </span>
                          </div>
                          <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[10.5px] leading-tight text-muted-foreground">
                            {canDrillCommit ? (
                              <button
                                type="button"
                                data-sdui-commit-drill={commit.hash}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  handleDrill(commit);
                                }}
                                className="shrink-0 cursor-pointer font-mono tabular-nums text-foreground/75 tx-fast hover:text-emphasis select-text"
                              >
                                {commit.shortHash}
                              </button>
                            ) : (
                              <span className="shrink-0 font-mono tabular-nums text-foreground/75 select-text">
                                {commit.shortHash}
                              </span>
                            )}
                            {commit.authorName ? (
                              <>
                                <span aria-hidden="true" className="opacity-50">
                                  ·
                                </span>
                                <span className="min-w-0 truncate select-text">
                                  {commit.authorName}
                                </span>
                              </>
                            ) : null}
                            {relativeTime ? (
                              <>
                                <span aria-hidden="true" className="opacity-50">
                                  ·
                                </span>
                                <span className="shrink-0 tabular-nums">{relativeTime}</span>
                              </>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    )}
                  </SduiGitGraphRowShell>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

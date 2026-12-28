/**
 * `[Renderer]` 对话用户气泡内的结构化文档/代码审阅意见卡片（BUG 0176）。
 *
 * @remarks
 * 将「发给 Agent 的纯文本 Prompt」与「前端气泡视觉展示」彻底解耦：
 * - 按规范化工作区相对路径分组，每组仅展示一次文件头并接入 {@link LinkHoverCard} 悬浮预览与一键打开；
 * - 每条批注按「可点击定位徽章 → 弱化原文摘录 → 高对比批注正文」三层层级展示，点击徽章直接打开文件并定位段落/源码行；
 * - 超过 3 条时默认展示前 3 条并将余项收拢至 {@link VelvetCollapse}；
 * - 顶部保留「查看原文 / 卡片视图」切换（干净无行号等宽纯文本，零代码块工具栏）与「复制原文」。
 */

import * as React from 'react';
import {
  Check,
  ChevronDown,
  Code2,
  Copy,
  LayoutList,
  MessageSquareQuote,
} from 'lucide-react';
import { MountLabel } from '@/components/common/MountLabel';
import { FileTypeColorIcon } from '@/components/icons';
import { VelvetCollapse } from '@/components/ui/velvet-collapse';
import { LinkHoverCard, type ClassifiedLinkTarget } from '@/features/link-preview';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { formatProjectPathDisplay, useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import {
  formatReviewAnchorBadge,
  type ParsedReviewCommentItem,
  type ParsedReviewCommentsMessage,
  type ParsedReviewFileGroup,
} from './reviewCommentsMessage';

// ==============================
// 导出常量与组件属性契约
// ==============================

/** 默认首屏直接展示的审阅批注条目上限；超出部分折叠进 {@link VelvetCollapse}。 */
export const DEFAULT_VISIBLE_REVIEW_ITEMS = 3;

/** {@link ReviewCommentsCard} 组件属性。 */
export interface ReviewCommentsCardProps {
  /** 由 {@link parseReviewCommentsMessage} 解析出的结构化审阅消息载荷。 */
  readonly parsed: ParsedReviewCommentsMessage;
  /** 附加到审阅卡片容器的样式类名。 */
  readonly className?: string;
}

// ==============================
// 导出结构化审阅卡片组件
// ==============================

interface ReviewGroupSlice {
  readonly group: ParsedReviewFileGroup;
  readonly items: readonly ParsedReviewCommentItem[];
  /** 若该分组已在前半部分展示过文件头，则折叠展开区续接条目时不重复渲染文件头。 */
  readonly showHeader: boolean;
}

function splitReviewGroupsForCollapse(
  groups: readonly ParsedReviewFileGroup[],
  limit: number,
): {
  readonly visibleSlices: readonly ReviewGroupSlice[];
  readonly overflowSlices: readonly ReviewGroupSlice[];
  readonly hiddenCount: number;
} {
  const visibleSlices: ReviewGroupSlice[] = [];
  const overflowSlices: ReviewGroupSlice[] = [];
  let remaining = limit;
  let hiddenCount = 0;

  for (const group of groups) {
    if (remaining >= group.items.length) {
      visibleSlices.push({ group, items: group.items, showHeader: true });
      remaining -= group.items.length;
    } else if (remaining > 0) {
      visibleSlices.push({ group, items: group.items.slice(0, remaining), showHeader: true });
      const overflowItems = group.items.slice(remaining);
      overflowSlices.push({ group, items: overflowItems, showHeader: false });
      hiddenCount += overflowItems.length;
      remaining = 0;
    } else {
      overflowSlices.push({ group, items: group.items, showHeader: true });
      hiddenCount += group.items.length;
    }
  }

  return { visibleSlices, overflowSlices, hiddenCount };
}

function resolveReviewCardTitleKey(kind: ParsedReviewCommentsMessage['kind']): string {
  if (kind === 'document') return 'review.titleDocument';
  if (kind === 'code') return 'review.titleCode';
  return 'review.titleMixed';
}

function buildFileLinkRoute(href: string, displayPath: string): ClassifiedLinkTarget {
  return {
    kind: 'file',
    href,
    normalizedUrl: href,
    displayHost: displayPath,
    file: { filePath: href },
  };
}

/**
 * `[Renderer]` 用户消息气泡内的结构化审阅卡片组件。
 */
export const ReviewCommentsCard: React.FC<ReviewCommentsCardProps> = ({
  parsed,
  className,
}) => {
  const { t } = useAppTranslation('chat');
  const [showRaw, setShowRaw] = React.useState(false);
  const [expandedAll, setExpandedAll] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const copyTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const session = useSessionStore((s) => s.view.session);
  const projectsById = useProjectStore((s) => s.projectsById);

  React.useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const { visibleSlices, overflowSlices, hiddenCount } = React.useMemo(
    () => splitReviewGroupsForCollapse(parsed.groups, DEFAULT_VISIBLE_REVIEW_ITEMS),
    [parsed.groups],
  );

  const handleCopyRaw = React.useCallback(() => {
    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (clipboard && typeof clipboard.writeText === 'function') {
      void clipboard.writeText(parsed.rawText).catch(() => {});
    }
    setCopied(true);
    if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 1600);
  }, [parsed.rawText]);

  const handleOpenFile = React.useCallback((rawPath: string) => {
    useWorkspaceStore.getState().openRightSideForFile(rawPath, 0);
  }, []);

  const handleOpenAnchor = React.useCallback((item: ParsedReviewCommentItem) => {
    useWorkspaceStore.getState().openRightSideForReviewAnchor(
      {
        filePath: item.rawPath,
        anchorKind: item.anchorKind,
        startBlock: item.startBlock,
        endBlock: item.endBlock,
        startLine: item.startLine,
        endLine: item.endLine,
        quoteText: item.quoteText,
      },
      0,
    );
  }, []);

  const title = t(resolveReviewCardTitleKey(parsed.kind));
  const summaryMeta =
    parsed.groups.length > 1
      ? t('review.countWithFiles', { count: parsed.totalCount, files: parsed.groups.length })
      : t('review.countOnly', { count: parsed.totalCount });

  const renderSlice = (slice: ReviewGroupSlice, sliceKey: string) => {
    const formatted = formatProjectPathDisplay(slice.group.rawPath, session, projectsById);
    const displayPath = formatted.displayPath || slice.group.normalizedPath;
    const hoverHref = formatted.fullPath || slice.group.normalizedPath;
    const fileRoute = buildFileLinkRoute(hoverHref, displayPath);

    return (
      <div
        key={sliceKey}
        data-slot="review-comments-file-group"
        className={cn(slice.showHeader && 'border-t border-border/60 first:border-t-0')}
      >
        {slice.showHeader ? (
          <div
            data-slot="review-comments-file-header"
            className="flex min-w-0 items-center gap-1.5 bg-muted/35 px-3 py-1.5 select-none"
          >
            <LinkHoverCard
              href={hoverHref}
              route={fileRoute}
              linkText={displayPath}
              bareTrigger
              defaultSide="top"
              defaultAlign="start"
              triggerWrapperClassName="min-w-0 max-w-full"
              className="inline-flex max-w-full min-w-0 cursor-pointer items-center gap-1.5 rounded px-1 py-0.5 text-left font-mono text-[11.5px] font-medium text-foreground tx-fast hover:bg-accent/80 hover:text-emphasis"
              onLinkClick={(e) => {
                e.preventDefault();
                handleOpenFile(slice.group.rawPath);
              }}
              onOpenInRightSide={() => handleOpenFile(slice.group.rawPath)}
            >
              <span
                data-slot="review-comments-file-btn"
                className="inline-flex max-w-full min-w-0 items-center gap-1.5"
              >
                <FileTypeColorIcon filePath={displayPath} size={13} className="shrink-0" />
                {formatted.mountAlias ? (
                  <MountLabel alias={formatted.mountAlias} className="shrink-0" />
                ) : null}
                <span className="truncate">{displayPath}</span>
              </span>
            </LinkHoverCard>
          </div>
        ) : null}

        <ul className="divide-y divide-border/50 px-3">
          {slice.items.map((item, idx) => {
            const anchorLabel = formatReviewAnchorBadge(item);
            return (
              <li
                key={`${sliceKey}-${idx}`}
                data-slot="review-comments-item"
                className="space-y-1.5 py-2.5"
              >
                <div className="flex items-center gap-1.5 select-none">
                  <button
                    type="button"
                    data-slot="review-comments-anchor-btn"
                    aria-label={t('review.locateAnchorAria', { path: displayPath, anchor: anchorLabel })}
                    onClick={() => handleOpenAnchor(item)}
                    className="inline-flex cursor-pointer items-center rounded border border-[var(--verdor-lapis)]/30 bg-[var(--verdor-lapis)]/10 px-1.5 py-0.5 font-mono text-[11px] font-medium tabular text-[var(--verdor-lapis)] tx-fast hover:bg-[var(--verdor-lapis)]/18"
                  >
                    {anchorLabel}
                  </button>
                </div>

                {item.quoteText ? (
                  <p
                    data-slot="review-comments-quote"
                    className="line-clamp-3 rounded-md bg-muted/55 px-2.5 py-1.5 text-[11.5px] leading-relaxed text-muted-foreground select-text"
                  >
                    「{item.quoteText}」
                  </p>
                ) : null}

                <p
                  data-slot="review-comments-body"
                  className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-foreground select-text"
                >
                  {item.comment}
                </p>
              </li>
            );
          })}
        </ul>
      </div>
    );
  };

  return (
    <section
      data-slot="review-comments-card"
      data-review-kind={parsed.kind}
      data-view-mode={showRaw ? 'raw' : 'card'}
      aria-label={title}
      className={cn(
        'w-full min-w-[min(280px,100%)] overflow-hidden rounded-lg border border-border/75 bg-background/60 select-none',
        className,
      )}
    >
      {/* 顶部摘要栏：审阅标题、计数微标、视图切换与复制原文 */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border/65 bg-muted/25 px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <MessageSquareQuote
            className="size-3.5 shrink-0 text-[var(--verdor-lapis)]"
            strokeWidth={1.8}
            aria-hidden="true"
          />
          <span className="truncate text-[12.5px] font-semibold text-foreground">{title}</span>
          <span
            data-slot="review-comments-count"
            className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10.5px] tabular text-muted-foreground"
          >
            {summaryMeta}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            data-slot="review-comments-raw-toggle"
            aria-pressed={showRaw}
            onClick={() => setShowRaw((prev) => !prev)}
            className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
          >
            {showRaw ? (
              <LayoutList className="size-3" strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <Code2 className="size-3" strokeWidth={1.75} aria-hidden="true" />
            )}
            <span>{showRaw ? t('review.cardView') : t('review.viewRaw')}</span>
          </button>

          <button
            type="button"
            data-slot="review-comments-copy-btn"
            aria-label={copied ? t('review.copiedRawAria') : t('review.copyRawAria')}
            onClick={handleCopyRaw}
            className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
          >
            {copied ? (
              <Check className="size-3 text-emphasis" strokeWidth={2} aria-hidden="true" />
            ) : (
              <Copy className="size-3" strokeWidth={1.75} aria-hidden="true" />
            )}
            <span>{copied ? t('review.copied') : t('review.copyRaw')}</span>
          </button>
        </div>
      </header>

      {showRaw ? (
        <pre
          data-slot="review-comments-raw-text"
          className="max-h-80 overflow-auto whitespace-pre-wrap break-words px-3 py-2.5 font-mono text-[12px] leading-relaxed text-foreground/90 select-text"
        >
          {parsed.rawText}
        </pre>
      ) : (
        <div>
          <div>
            {visibleSlices.map((slice, idx) =>
              renderSlice(slice, `vis-${slice.group.normalizedPath}-${idx}`),
            )}
          </div>

          {hiddenCount > 0 ? (
            <>
              <VelvetCollapse
                open={expandedAll}
                lazyMount
                dataSlot="review-comments-collapse"
              >
                <div className="border-t border-border/50">
                  {overflowSlices.map((slice, idx) =>
                    renderSlice(slice, `ovf-${slice.group.normalizedPath}-${idx}`),
                  )}
                </div>
              </VelvetCollapse>

              <button
                type="button"
                data-slot="review-comments-expand-btn"
                aria-expanded={expandedAll}
                onClick={() => setExpandedAll((prev) => !prev)}
                className="flex w-full cursor-pointer items-center justify-center gap-1 border-t border-border/60 bg-muted/20 px-3 py-1.5 text-[11.5px] font-medium text-muted-foreground tx-fast hover:bg-accent/70 hover:text-foreground"
              >
                <ChevronDown
                  className={cn(
                    'size-3.5 transition-transform duration-150 ease-[var(--ease-standard)]',
                    expandedAll && 'rotate-180',
                  )}
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span>
                  {expandedAll
                    ? t('review.collapseMore')
                    : t('review.expandMore', { count: hiddenCount })}
                </span>
              </button>
            </>
          ) : null}
        </div>
      )}
    </section>
  );
};
ReviewCommentsCard.displayName = 'ReviewCommentsCard';

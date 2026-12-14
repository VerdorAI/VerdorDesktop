/**
 * `[Renderer]` 只读 Markdown 渲染回退态的轻量段落号轨道包装组件（`design/0055` / `plan/0056 W1C.2`）。
 *
 * @remarks
 * 当文件处于外部只读（`isExternal`）、超大截断（`truncated`）或连接旧版 Daemon（`UNIMPLEMENTED`）时，
 * 正文由既有只读 `<VerdorMarkdown profile="file-reader" />` 承接，本组件在左侧叠加顶级块段落号轨道与
 * 本地待发段落批注卡片，确保只读场景下依然可以顺手按段创建批注并发送给 AI 处理（零服务端写盘依赖）。
 */

import * as React from 'react';
import { MessageSquareQuote } from 'lucide-react';
import {
  VerdorMarkdown,
  type MarkdownDocumentMeta,
  type MarkdownReadingScale,
  type MarkdownTypographyPreset,
} from '@/components/markdown';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import type { PendingReviewComment } from '@/stores/workspace.store';
import { ParagraphGutter, type GutterRowPosition } from './ParagraphGutter';
import { ReviewDraftPopover, type ParagraphReviewDraftTarget } from './ReviewDraftPopover';
import {
  matchCommentsToBlocks,
  parseMarkdownToEditorDoc,
} from './serializer';

export interface ReadonlyParagraphGutterProps {
  readonly content: string;
  readonly filePath: string;
  readonly workspaceRoot?: string;
  readonly preset: MarkdownTypographyPreset;
  readonly scale: MarkdownReadingScale;
  readonly comments: readonly PendingReviewComment[];
  readonly onAddComment: (target: ParagraphReviewDraftTarget, comment: string) => void;
  readonly onRemoveComment: (id: string) => void;
  readonly onMetaChange?: (meta: MarkdownDocumentMeta) => void;
  readonly highlightBlock?: number | null;
}

export function ReadonlyParagraphGutter({
  content,
  filePath,
  workspaceRoot,
  preset,
  scale,
  comments,
  onAddComment,
  onRemoveComment,
  onMetaChange,
  highlightBlock = null,
}: ReadonlyParagraphGutterProps) {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const [positions, setPositions] = React.useState<GutterRowPosition[]>([]);
  const [hoveredBlock, setHoveredBlock] = React.useState<number | null>(null);
  const [anchorBlock, setAnchorBlock] = React.useState<number | null>(null);
  const [draftTarget, setDraftTarget] = React.useState<ParagraphReviewDraftTarget | null>(null);

  const parsed = React.useMemo(() => parseMarkdownToEditorDoc(content), [content]);
  const matched = React.useMemo(
    () => matchCommentsToBlocks(comments, parsed.topBlocks),
    [comments, parsed.topBlocks],
  );

  const commentCountByBlock = React.useMemo(() => {
    const map = new Map<number, number>();
    matched.byBlockIndex.forEach((list, idx) => map.set(idx, list.length));
    return map;
  }, [matched.byBlockIndex]);

  const measureRows = React.useCallback(() => {
    const host = containerRef.current;
    if (!host) return;
    const mdRoot = host.querySelector('.verdor-markdown');
    if (!mdRoot) return;
    const hostRect = host.getBoundingClientRect();
    const blockEls = Array.from(mdRoot.children).filter(
      (el) => (el as HTMLElement).dataset.slot !== 'markdown-frontmatter',
    ) as HTMLElement[];

    const next: GutterRowPosition[] = parsed.topBlocks.map((block, idx) => {
      const el = blockEls[idx];
      if (!el) return { blockIndex: block.blockIndex, top: idx * 28, height: 24 };
      const rect = el.getBoundingClientRect();
      return {
        blockIndex: block.blockIndex,
        top: Math.max(0, rect.top - hostRect.top),
        height: Math.max(24, rect.height),
      };
    });
    setPositions(next);
  }, [parsed.topBlocks]);

  React.useLayoutEffect(() => {
    const frame = window.requestAnimationFrame(measureRows);
    const host = containerRef.current;
    if (!host || typeof ResizeObserver === 'undefined') {
      return () => window.cancelAnimationFrame(frame);
    }
    const ro = new ResizeObserver(() => measureRows());
    ro.observe(host);
    return () => {
      window.cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, [content, measureRows]);

  const handleRequestComment = React.useCallback(
    (blockIndex: number, shiftKey: boolean) => {
      const startIdx = shiftKey && anchorBlock !== null ? Math.min(anchorBlock, blockIndex) : blockIndex;
      const endIdx = shiftKey && anchorBlock !== null ? Math.max(anchorBlock, blockIndex) : blockIndex;
      setAnchorBlock(blockIndex);
      const startMeta = parsed.topBlocks[startIdx - 1];
      const endMeta = parsed.topBlocks[endIdx - 1] ?? startMeta;
      setDraftTarget({
        startBlock: startIdx,
        endBlock: endIdx,
        approxStartLine: startMeta?.approxStartLine ?? 0,
        approxEndLine: endMeta?.approxEndLine ?? startMeta?.approxEndLine ?? 0,
        blockTextHash: endMeta?.textHash ?? '',
      });
    },
    [anchorBlock, parsed.topBlocks],
  );

  const draftAnchorTop = React.useMemo(() => {
    if (!draftTarget) return 0;
    const pos = positions.find((p) => p.blockIndex === draftTarget.startBlock);
    return pos ? Math.max(4, pos.top) : 8;
  }, [draftTarget, positions]);

  const handleFocusComment = React.useCallback((blockIndex: number) => {
    const el = containerRef.current?.querySelector(
      `[data-slot="readonly-inline-comment-card"][data-block-index="${blockIndex}"]`,
    ) as HTMLElement | null;
    el?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  }, []);

  React.useEffect(() => {
    if (!highlightBlock) return;
    handleFocusComment(highlightBlock);
  }, [highlightBlock, handleFocusComment]);

  const paragraphComments = React.useMemo(
    () => comments.filter((c) => c.anchorKind === 'paragraph'),
    [comments],
  );

  const baseDir = React.useMemo(() => {
    const normalized = filePath.replace(/\\/g, '/');
    const idx = normalized.lastIndexOf('/');
    return idx <= 0 ? '' : normalized.slice(0, idx);
  }, [filePath]);

  return (
    <div data-slot="readonly-markdown-with-gutter" className="relative flex flex-col">
      <div ref={containerRef} className="relative flex items-start">
        {draftTarget ? (
          <div
            data-slot="markdown-review-floating-anchor"
            style={{ top: `${draftAnchorTop}px` }}
            className="pointer-events-auto absolute right-2 z-[var(--z-popover)] w-full max-w-[380px]"
          >
            <ReviewDraftPopover
              filePath={filePath}
              target={draftTarget}
              onSubmit={(comment) => {
                onAddComment(draftTarget, comment);
                setDraftTarget(null);
              }}
              onClose={() => setDraftTarget(null)}
            />
          </div>
        ) : null}

        <ParagraphGutter
          blocks={parsed.topBlocks}
          positions={positions}
          commentCountByBlock={commentCountByBlock}
          hoveredBlock={hoveredBlock}
          selectedRange={draftTarget ? { startBlock: draftTarget.startBlock, endBlock: draftTarget.endBlock } : null}
          onHoverBlock={setHoveredBlock}
          onRequestComment={handleRequestComment}
          onFocusComment={handleFocusComment}
        />
        <div
          className="min-w-0 flex-1"
          data-md-preset-hint={preset}
          data-md-scale-hint={scale}
        >
          <VerdorMarkdown
            content={content}
            profile="file-reader"
            workspaceRoot={workspaceRoot}
            baseDir={baseDir}
            onDocumentMetaChange={onMetaChange}
          />
        </div>
      </div>

      {paragraphComments.length > 0 ? (
        <div data-slot="readonly-markdown-comments" className="mt-4 space-y-2 border-t border-border/70 pt-3">
          {paragraphComments.map((item) => {
            const start = item.startBlock ?? 1;
            const end = item.endBlock ?? start;
            const label = start === end ? `§${start}` : `§${start}–§${end}`;
            return (
              <div
                key={item.id}
                data-slot="readonly-inline-comment-card"
                data-block-index={end}
                className="flex items-start gap-2 rounded-lg border border-[var(--verdor-lapis)]/40 bg-card px-3 py-2 text-xs select-none"
              >
                <span
                  aria-hidden="true"
                  className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-md bg-[var(--verdor-lapis)]/12 text-[var(--verdor-lapis)]"
                >
                  <MessageSquareQuote className="size-3" strokeWidth={1.75} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold text-foreground">审阅批注</span>
                      <StatusMicroBadge tone="lapis" className="font-mono tabular">{label}</StatusMicroBadge>
                      <StatusMicroBadge tone="primary">待发送</StatusMicroBadge>
                    </div>
                    <button
                      type="button"
                      aria-label="删除批注"
                      onClick={() => onRemoveComment(item.id)}
                      className="rounded px-1.5 py-0.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-destructive/10 hover:text-destructive"
                    >
                      移除
                    </button>
                  </div>
                  {item.quoteText?.trim() ? (
                    <div className="mb-1 truncate text-[11px] text-muted-foreground">
                      「{item.quoteText.trim().replace(/\s+/g, ' ')}」
                    </div>
                  ) : null}
                  <p className="select-text whitespace-pre-wrap break-words text-[12px] leading-relaxed text-foreground/90">
                    {item.comment}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

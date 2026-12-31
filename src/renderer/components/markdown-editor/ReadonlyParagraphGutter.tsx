/**
 * `[Renderer]` 只读 Markdown 渲染回退态的审阅批注包装组件（`design/0055`）。
 *
 * @remarks
 * 当文件处于外部只读（`isExternal`）、超大截断（`truncated`）或连接旧版 Daemon（`UNIMPLEMENTED`）时，
 * 正文全宽交由既有只读 `<VerdorMarkdown profile="file-reader" />` 渲染（不占左侧段落号数字列），
 * 同时保留划选正文添加审阅批注与底部待发批注卡片（零服务端写盘依赖）。
 */

import * as React from 'react';
import { MessageSquarePlus, MessageSquareQuote } from 'lucide-react';
import {
  VerdorMarkdown,
  type MarkdownDocumentMeta,
  type MarkdownReadingScale,
} from '@/components/markdown';
import {
  InlineReviewCommentEditor,
  shouldEnterInlineEditOnBodyClick,
} from '@/components/ui/inline-review-comment-editor';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import type { PendingReviewComment } from '@/stores/workspace.store';
import { ReviewDraftPopover, type ParagraphReviewDraftTarget } from './ReviewDraftPopover';
import { parseMarkdownToEditorDoc } from './serializer';

// ==============================
// 导出属性契约与只读审阅包装组件
// ==============================

/** {@link ReadonlyParagraphGutter} 组件输入属性。 */
export interface ReadonlyParagraphGutterProps {
  /** 只读 Markdown 原文内容。 */
  readonly content: string;
  /** 目标文件相对工作区路径。 */
  readonly filePath: string;
  /** 可选工作区物理根目录（用于安全加载本地图片）。 */
  readonly workspaceRoot?: string;
  /** 阅读字号尺度。 */
  readonly scale: MarkdownReadingScale;
  /** 当前文件关联的待发审阅批注列表。 */
  readonly comments: readonly PendingReviewComment[];
  /** 提交划选或段落审阅批注的回调。 */
  readonly onAddComment: (target: ParagraphReviewDraftTarget, comment: string) => void;
  /** 原位更新既有审阅批注正文的回调。 */
  readonly onUpdateComment?: (id: string, comment: string) => void;
  /** 移除指定审阅批注的回调。 */
  readonly onRemoveComment: (id: string) => void;
  /** 同步文档大纲与 Frontmatter 元数据的回调。 */
  readonly onMetaChange?: (meta: MarkdownDocumentMeta) => void;
  /** 可选需要定位高亮的 1-based 段落序号。 */
  readonly highlightBlock?: number | null;
  /** 可选待定位段落的原文摘录（已发送批注无底部卡片时用于在只读正文中精准回退定位，BUG 0176）。 */
  readonly highlightQuoteText?: string | null;
  /** 是否禁用内联审阅批注（如 Welcome 主目录模式无关联会话时）。 */
  readonly disableReviewComments?: boolean;
}

// ==============================
// 私有划选浮标状态类型
// ==============================

interface ReadonlySelectionBadge {
  readonly top: number;
  readonly left: number;
  readonly startBlock: number;
  readonly endBlock: number;
  readonly selectedText: string;
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 外部只读、大文件截断或旧版 Daemon 降级态下的全宽 Markdown 渲染与划选批注容器（`design/0055`）。
 */
export function ReadonlyParagraphGutter({
  content,
  filePath,
  workspaceRoot,
  scale,
  comments,
  onAddComment,
  onUpdateComment,
  onRemoveComment,
  onMetaChange,
  highlightBlock = null,
  highlightQuoteText = null,
  disableReviewComments = false,
}: ReadonlyParagraphGutterProps) {
  const { t } = useAppTranslation('rightSide');
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const [draftTarget, setDraftTarget] = React.useState<ParagraphReviewDraftTarget | null>(null);
  const [draftAnchorTop, setDraftAnchorTop] = React.useState<number>(8);
  const [selectionBadge, setSelectionBadge] = React.useState<ReadonlySelectionBadge | null>(null);
  const [editingCommentId, setEditingCommentId] = React.useState<string | null>(null);

  const parsed = React.useMemo(() => parseMarkdownToEditorDoc(content), [content]);

  const handleFocusComment = React.useCallback(
    (blockIndex: number, quoteText?: string | null) => {
      const cardEl = containerRef.current?.querySelector(
        `[data-slot="readonly-inline-comment-card"][data-block-index="${blockIndex}"]`,
      ) as HTMLElement | null;
      if (cardEl) {
        cardEl.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
        return;
      }
      // 批注已发送清空后，只读回退态改按原文摘录或顶级块序号滚动正文对应区块（BUG 0176）。
      const markdownRoot = containerRef.current?.querySelector('.verdor-markdown') as HTMLElement | null;
      if (!markdownRoot) return;
      const candidates = Array.from(
        markdownRoot.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6, p, pre, blockquote, ul, ol, table, hr'),
      );
      if (candidates.length === 0) return;
      const needle = (quoteText ?? '').replace(/\s+/g, ' ').trim().slice(0, 64);
      const byQuote =
        needle.length >= 4
          ? candidates.find((node) => (node.textContent ?? '').replace(/\s+/g, ' ').includes(needle))
          : undefined;
      const target = byQuote ?? candidates[Math.max(0, Math.min(candidates.length - 1, blockIndex - 1))];
      target?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    },
    [],
  );

  React.useEffect(() => {
    if (!highlightBlock) return;
    handleFocusComment(highlightBlock, highlightQuoteText);
  }, [highlightBlock, highlightQuoteText, handleFocusComment]);

  const handleMouseUp = React.useCallback(() => {
    if (disableReviewComments || typeof window === 'undefined') return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) {
      setSelectionBadge(null);
      return;
    }
    const text = sel.toString().trim();
    const host = containerRef.current;
    if (!text || !host || sel.rangeCount === 0) {
      setSelectionBadge(null);
      return;
    }
    const range = sel.getRangeAt(0);
    if (!host.contains(range.commonAncestorContainer)) {
      setSelectionBadge(null);
      return;
    }
    const rect = range.getBoundingClientRect();
    const hostRect = host.getBoundingClientRect();
    setSelectionBadge({
      top: Math.max(4, rect.top - hostRect.top - 34),
      left: Math.max(8, Math.min(hostRect.width - 96, rect.left - hostRect.left)),
      startBlock: 1,
      endBlock: 1,
      selectedText: text.slice(0, 240),
    });
  }, [disableReviewComments]);

  const handleRequestSelectionComment = React.useCallback(() => {
    if (!selectionBadge) return;
    const startMeta = parsed.topBlocks[selectionBadge.startBlock - 1];
    const endMeta = parsed.topBlocks[selectionBadge.endBlock - 1] ?? startMeta;
    setDraftAnchorTop(Math.max(4, selectionBadge.top + 34));
    setDraftTarget({
      startBlock: selectionBadge.startBlock,
      endBlock: selectionBadge.endBlock,
      approxStartLine: startMeta?.approxStartLine ?? 0,
      approxEndLine: endMeta?.approxEndLine ?? startMeta?.approxEndLine ?? 0,
      blockTextHash: endMeta?.textHash ?? '',
      quoteText: selectionBadge.selectedText,
    });
    setSelectionBadge(null);
    window.getSelection()?.removeAllRanges();
  }, [parsed.topBlocks, selectionBadge]);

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
      <div ref={containerRef} onMouseUp={handleMouseUp} className="relative">
        {!disableReviewComments && selectionBadge ? (
          <div
            data-slot="markdown-selection-comment-pill"
            style={{ top: `${selectionBadge.top}px`, left: `${selectionBadge.left}px` }}
            className="popover-glass pointer-events-auto absolute z-[var(--z-popover)] rounded-lg border border-[var(--verdor-lapis)]/45 bg-popover px-1 py-0.5 shadow-[var(--shadow-popover)] select-none"
          >
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleRequestSelectionComment}
              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11.5px] font-medium text-[var(--verdor-lapis)] tx-fast cursor-pointer hover:bg-accent"
            >
              <MessageSquarePlus className="size-3.5" strokeWidth={1.75} />
              <span>{t('markdownEditor.comment')}</span>
            </button>
          </div>
        ) : null}

        {!disableReviewComments && draftTarget ? (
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

        <div
          className="min-w-0"
          data-md-scale-hint={scale}
        >
          <VerdorMarkdown
            content={content}
            profile="file-reader"
            workspaceRoot={workspaceRoot}
            baseDir={baseDir}
            scaleOverride={scale}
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
            const isEditing = editingCommentId === item.id;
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
                      <span className="font-semibold text-foreground">{t('markdownEditor.reviewComments')}</span>
                      <StatusMicroBadge tone="lapis" className="font-mono tabular">{label}</StatusMicroBadge>
                      <StatusMicroBadge tone="primary">{t('markdownEditor.pendingSend')}</StatusMicroBadge>
                    </div>
                    {!isEditing ? (
                      <div className="flex items-center gap-1">
                        {onUpdateComment ? (
                          <button
                            type="button"
                            data-slot="review-comment-edit-btn"
                            aria-label={t('markdownEditor.editCommentAria')}
                            onClick={() => setEditingCommentId(item.id)}
                            className="rounded px-1.5 py-0.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                          >
                            {t('markdownEditor.edit')}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          aria-label={t('markdownEditor.deleteCommentAria')}
                          onClick={() => onRemoveComment(item.id)}
                          className="rounded px-1.5 py-0.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-destructive/10 hover:text-destructive"
                        >
                          {t('markdownEditor.remove')}
                        </button>
                      </div>
                    ) : null}
                  </div>
                  {item.quoteText?.trim() ? (
                    <div className="mb-1 truncate text-[11px] text-muted-foreground">
                      「{item.quoteText.trim().replace(/\s+/g, ' ')}」
                    </div>
                  ) : null}
                  {isEditing && onUpdateComment ? (
                    <InlineReviewCommentEditor
                      initialValue={item.comment}
                      compact
                      onSave={(nextText) => {
                        onUpdateComment(item.id, nextText);
                        setEditingCommentId(null);
                      }}
                      onCancel={() => setEditingCommentId(null)}
                      onRemove={() => {
                        onRemoveComment(item.id);
                        setEditingCommentId(null);
                      }}
                    />
                  ) : (
                    <p
                      title={onUpdateComment ? t('markdownEditor.clickToEditComment') : undefined}
                      onClick={() => {
                        if (onUpdateComment && shouldEnterInlineEditOnBodyClick()) {
                          setEditingCommentId(item.id);
                        }
                      }}
                      className={cn(
                        'select-text whitespace-pre-wrap break-words text-[12px] leading-relaxed text-foreground/90',
                        onUpdateComment && 'cursor-text',
                      )}
                    >
                      {item.comment}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

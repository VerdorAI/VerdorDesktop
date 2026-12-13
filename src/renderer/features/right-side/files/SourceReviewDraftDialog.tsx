import * as React from 'react';
import { MessageSquareQuote, Quote, X } from 'lucide-react';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { cn } from '@/lib/utils';
import type { PendingReviewComment } from '@/stores/workspace.store';

// ==============================
// 导出属性契约
// ==============================

export interface SourceReviewDraftDialogProps {
  /** 文件相对或规范路径。 */
  filePath: string;
  /** 选中起始行号（1-based）。 */
  startLine: number;
  /** 选中结束行号（1-based）。 */
  endLine: number;
  /** 是否允许提交到待发审阅批注（外部只读文件可仅引用到对话）。 */
  canAddPendingReview?: boolean;
  /** 提交审阅评论回调。 */
  onSubmitComment: (comment: string) => void;
  /** 直接将选中代码片段引用到对话输入框。 */
  onQuoteToChat: () => void;
  /** 关闭对话框回调。 */
  onClose: () => void;
  /** 附加定位或布局类名。 */
  className?: string;
}

export interface SourceInlineCommentCardProps {
  comment: PendingReviewComment;
  onJump?: (comment: PendingReviewComment) => void;
  onRemove: (id: string) => void;
  className?: string;
}

// ==============================
// 导出源码行选评论对话框与行内批注卡片
// ==============================

function getBasename(path: string): string {
  const parts = path.split('/');
  return parts[parts.length - 1] || path;
}

/**
 * `[Renderer]` 文件源码视图行选评论对话框，与 `GitDiffSheet` 的 `ReviewDraft` 同源设计：
 * 支持填写审阅意见并「加入待发批注」，亦可一键「引用到对话」。
 */
export function SourceReviewDraftDialog({
  filePath,
  startLine,
  endLine,
  canAddPendingReview = true,
  onSubmitComment,
  onQuoteToChat,
  onClose,
  className,
}: SourceReviewDraftDialogProps) {
  const [text, setText] = React.useState('');
  const textareaId = React.useId();
  const start = Math.min(startLine, endLine);
  const end = Math.max(startLine, endLine);
  const lineLabel = start === end ? `L${start}` : `L${start}–L${end}`;

  const submit = () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    onSubmitComment(trimmed);
  };

  return (
    <form
      data-slot="source-review-draft"
      className={cn(
        'w-full max-w-[360px] rounded-xl border border-review/40 bg-card p-2.5 font-sans text-xs text-foreground shadow-md select-none',
        className,
      )}
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onSubmit={(event) => {
        event.preventDefault();
        if (canAddPendingReview) submit();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onClose();
        }
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && canAddPendingReview) {
          event.preventDefault();
          submit();
        }
      }}
    >
      <div className="mb-1.5 flex items-center justify-between gap-2 text-review">
        <label
          htmlFor={textareaId}
          className="truncate font-mono text-[length:var(--code-font-size)] font-medium"
        >
          {getBasename(filePath)} · {lineLabel}
        </label>
        <button
          type="button"
          aria-label="关闭评论"
          onClick={onClose}
          className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </div>

      {canAddPendingReview ? (
        <textarea
          id={textareaId}
          autoFocus
          rows={3}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="写下审阅意见…（⌘/Ctrl + Enter 加入待发批注）"
          className="w-full resize-none rounded-md border border-border bg-background p-2 text-xs text-foreground outline-none select-text focus:border-review"
        />
      ) : (
        <p className="rounded-md border border-border/70 bg-muted/40 px-2.5 py-2 text-[11.5px] text-muted-foreground">
          外部只读文件支持将所选代码直接引用到对话中讨论。
        </p>
      )}

      <div className="mt-2 flex items-center justify-between gap-2">
        <button
          type="button"
          data-slot="source-review-quote-btn"
          onClick={onQuoteToChat}
          className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-secondary px-2 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
        >
          <Quote className="size-3" />
          <span>引用到对话</span>
        </button>
        {canAddPendingReview ? (
          <button
            type="submit"
            data-slot="source-review-submit-btn"
            disabled={!text.trim()}
            className="h-7 rounded-md bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            加入待发批注
          </button>
        ) : null}
      </div>
    </form>
  );
}

/**
 * `[Renderer]` 源码视图行内/底部待发审阅批注卡片，与 `GitDiffSheet` 视觉同源。
 */
export function SourceInlineCommentCard({
  comment,
  onJump,
  onRemove,
  className,
}: SourceInlineCommentCardProps) {
  const lineLabel =
    comment.startLine === comment.endLine
      ? `L${comment.startLine}`
      : `L${comment.startLine}–L${comment.endLine}`;

  return (
    <div
      data-slot="source-inline-comment-slot"
      className={cn(
        'flex items-start gap-2.5 border-y border-border bg-muted/35 px-3 py-2 text-xs select-none',
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-md border border-[var(--verdor-lapis)]/35 bg-[var(--verdor-lapis)]/12 text-[var(--verdor-lapis)]"
      >
        <MessageSquareQuote className="size-3" strokeWidth={1.75} />
      </span>
      <div
        data-slot="source-inline-comment-card"
        className="min-w-0 flex-1 rounded-lg border border-[var(--verdor-lapis)]/40 bg-card px-3 py-2 shadow-xs"
      >
        <div className="mb-1 flex items-center justify-between gap-2">
          <button
            type="button"
            className="inline-flex min-w-0 items-center gap-1.5 text-left cursor-pointer"
            onClick={() => onJump?.(comment)}
          >
            <span className="text-[11.5px] font-semibold text-foreground">审阅批注</span>
            <StatusMicroBadge tone="lapis" className="font-mono tabular">
              {lineLabel}
            </StatusMicroBadge>
            <StatusMicroBadge tone="primary">待发送</StatusMicroBadge>
          </button>
          <button
            type="button"
            aria-label="删除批注"
            className="rounded px-1.5 py-0.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-destructive/10 hover:text-destructive"
            onClick={() => onRemove(comment.id)}
          >
            移除
          </button>
        </div>
        <p className="select-text whitespace-pre-wrap break-words text-[12px] leading-relaxed text-foreground/90">
          {comment.comment}
        </p>
      </div>
    </div>
  );
}

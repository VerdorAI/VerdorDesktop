/**
 * `[Renderer]` 文件源码视图行选审阅批注创建/编辑对话框与行内批注卡片组件。
 *
 * @remarks
 * 对应设计与规范见 `design/0010`、`design/0059`、`spec/0007`、`spec/0008` 与 `BUG 0177`；
 * 与 `GitDiffSheet` 审阅批注视觉与交互同源，支持新建待发批注、原位二次编辑及将选中代码直接引用至对话输入舱。
 */

import * as React from 'react';
import { MessageSquareQuote, Quote, X } from 'lucide-react';
import {
  InlineReviewCommentEditor,
  shouldEnterInlineEditOnBodyClick,
} from '@/components/ui/inline-review-comment-editor';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import type { PendingReviewComment } from '@/stores/workspace.store';

// ==============================
// 导出属性契约
// ==============================

/**
 * {@link SourceReviewDraftDialog} 组件属性。
 */
export interface SourceReviewDraftDialogProps {
  /** 文件相对或规范路径。 */
  filePath: string;
  /** 选中起始行号（1-based）。 */
  startLine: number;
  /** 选中结束行号（1-based）。 */
  endLine: number;
  /** 是否允许提交到待发审阅批注（外部只读文件可仅引用到对话）。 */
  canAddPendingReview?: boolean;
  /** 对话框模式：`'create'` 新建批注（默认）或 `'edit'` 原位二次编辑已有批注（BUG 0177）。 */
  mode?: 'create' | 'edit';
  /** 编辑模式下的初始批注正文。 */
  initialComment?: string;
  /** 提交审阅评论或保存修改回调。 */
  onSubmitComment: (comment: string) => void;
  /** 编辑模式下清空后快捷移除当前批注回调。 */
  onRemoveComment?: () => void;
  /** 直接将选中代码片段引用到对话输入框（新建模式展示）。 */
  onQuoteToChat?: () => void;
  /** 关闭对话框回调。 */
  onClose: () => void;
  /** 附加定位或布局类名。 */
  className?: string;
}

/**
 * {@link SourceInlineCommentCard} 组件属性。
 */
export interface SourceInlineCommentCardProps {
  /** 待展示的源码待发审阅批注条目。 */
  comment: PendingReviewComment;
  /** 点击批注标题定位跳转至对应源码行回调。 */
  onJump?: (comment: PendingReviewComment) => void;
  /** 保存原位编辑后的批注正文回调（省略时以只读形式展示）。 */
  onUpdate?: (id: string, comment: string) => void;
  /** 移除当前待发审阅批注回调。 */
  onRemove: (id: string) => void;
  /** 可选附加容器类名。 */
  className?: string;
}

// ==============================
// 私有路径辅助函数
// ==============================

function getBasename(path: string): string {
  const parts = path.split('/');
  return parts[parts.length - 1] || path;
}

// ==============================
// 导出源码行选评论对话框与行内批注卡片
// ==============================

/**
 * `[Renderer]` 文件源码视图行选评论对话框，与 `GitDiffSheet` 的 `ReviewDraft` 同源设计：
 * 支持新建批注与原位二次编辑（规避 CM6 重绘纯 DOM Widget 导致中文 IME 与焦点丢失），亦可一键「引用到对话」。
 */
export function SourceReviewDraftDialog({
  filePath,
  startLine,
  endLine,
  canAddPendingReview = true,
  mode = 'create',
  initialComment = '',
  onSubmitComment,
  onRemoveComment,
  onQuoteToChat,
  onClose,
  className,
}: SourceReviewDraftDialogProps) {
  const { t } = useAppTranslation(['rightSide', 'common']);
  const [text, setText] = React.useState(initialComment);
  const [emptyError, setEmptyError] = React.useState(false);
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const textareaId = React.useId();
  const isEditMode = mode === 'edit';
  const start = Math.min(startLine, endLine);
  const end = Math.max(startLine, endLine);
  const lineLabel = start === end ? `L${start}` : `L${start}–L${end}`;

  React.useEffect(() => {
    setText(initialComment);
    setEmptyError(false);
  }, [initialComment, mode, startLine, endLine]);

  React.useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.focus();
    const len = el.value.length;
    try {
      el.setSelectionRange(len, len);
    } catch {
      // 非交互测试环境安全忽略
    }
  }, [mode, startLine, endLine]);

  const submit = () => {
    const trimmed = text.trim();
    if (!trimmed) {
      if (isEditMode) {
        setEmptyError(true);
        textareaRef.current?.focus();
      }
      return;
    }
    setEmptyError(false);
    onSubmitComment(trimmed);
  };

  return (
    <form
      data-slot="source-review-draft"
      data-mode={mode}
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
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && canAddPendingReview) {
          event.preventDefault();
          event.stopPropagation();
          submit();
        }
      }}
    >
      <div className="mb-1.5 flex items-center justify-between gap-2 text-review">
        <label
          htmlFor={textareaId}
          className="truncate font-mono text-[length:var(--code-font-size)] font-medium"
        >
          {isEditMode ? t('files.reviewDraft.editPrefix') : ''}
          {getBasename(filePath)} · {lineLabel}
        </label>
        <button
          type="button"
          aria-label={t('files.reviewDraft.closeCommentAria')}
          onClick={onClose}
          className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </div>

      {canAddPendingReview ? (
        <>
          <textarea
            ref={textareaRef}
            id={textareaId}
            autoFocus
            rows={3}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              if (emptyError && event.target.value.trim()) {
                setEmptyError(false);
              }
            }}
            placeholder={
              isEditMode
                ? t('files.reviewDraft.editPlaceholder')
                : t('files.reviewDraft.createPlaceholder')
            }
            className={cn(
              'w-full resize-none rounded-md border bg-background p-2 text-xs text-foreground outline-none select-text',
              emptyError ? 'border-destructive focus:border-destructive' : 'border-border focus:border-review',
            )}
          />
          {emptyError ? (
            <div
              role="alert"
              data-slot="review-comment-empty-error"
              className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-destructive"
            >
              <span>{t('common:ui.reviewEditor.emptyError')}</span>
              {onRemoveComment ? (
                <button
                  type="button"
                  data-slot="review-comment-empty-remove-btn"
                  onClick={onRemoveComment}
                  className="rounded px-1.5 py-0.5 font-medium text-destructive tx-fast cursor-pointer hover:bg-destructive/10"
                >
                  {t('common:ui.reviewEditor.removeThis')}
                </button>
              ) : null}
            </div>
          ) : null}
        </>
      ) : (
        <p className="rounded-md border border-border/70 bg-muted/40 px-2.5 py-2 text-[11.5px] text-muted-foreground">
          {t('files.reviewDraft.externalReadOnlyNotice')}
        </p>
      )}

      <div className="mt-2 flex items-center justify-between gap-2">
        {!isEditMode && onQuoteToChat ? (
          <button
            type="button"
            data-slot="source-review-quote-btn"
            onClick={onQuoteToChat}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-secondary px-2 text-[11.5px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
          >
            <Quote className="size-3" />
            <span>{t('files.reviewDraft.quoteToChat')}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onClose}
            className="h-7 rounded-md px-2 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            {t('common:actions.cancel')}
          </button>
        )}
        {canAddPendingReview ? (
          <button
            type="submit"
            data-slot="source-review-submit-btn"
            disabled={!isEditMode && !text.trim()}
            className="h-7 rounded-md bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isEditMode ? t('files.reviewDraft.saveEdit') : t('files.reviewDraft.addPendingReview')}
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
  onUpdate,
  onRemove,
  className,
}: SourceInlineCommentCardProps) {
  const { t } = useAppTranslation(['rightSide', 'common']);
  const [editing, setEditing] = React.useState(false);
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
            <span className="text-[11.5px] font-semibold text-foreground">
              {t('files.reviewDraft.cardTitle')}
            </span>
            <StatusMicroBadge tone="lapis" className="font-mono tabular">
              {lineLabel}
            </StatusMicroBadge>
            <StatusMicroBadge tone="primary">{t('files.reviewDraft.pendingBadge')}</StatusMicroBadge>
          </button>
          {!editing ? (
            <div className="flex items-center gap-1">
              {onUpdate ? (
                <button
                  type="button"
                  data-slot="review-comment-edit-btn"
                  aria-label={t('files.reviewDraft.editAria')}
                  className="rounded px-1.5 py-0.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                  onClick={() => setEditing(true)}
                >
                  {t('common:actions.edit')}
                </button>
              ) : null}
              <button
                type="button"
                aria-label={t('files.reviewDraft.deleteAria')}
                className="rounded px-1.5 py-0.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-destructive/10 hover:text-destructive"
                onClick={() => onRemove(comment.id)}
              >
                {t('common:actions.remove')}
              </button>
            </div>
          ) : null}
        </div>
        {editing && onUpdate ? (
          <InlineReviewCommentEditor
            initialValue={comment.comment}
            compact
            onSave={(nextText) => {
              onUpdate(comment.id, nextText);
              setEditing(false);
            }}
            onCancel={() => setEditing(false)}
            onRemove={() => {
              onRemove(comment.id);
              setEditing(false);
            }}
          />
        ) : (
          <p
            title={onUpdate ? t('files.reviewDraft.clickToEditTitle') : undefined}
            onClick={() => {
              if (onUpdate && shouldEnterInlineEditOnBodyClick()) {
                setEditing(true);
              }
            }}
            className={cn(
              'select-text whitespace-pre-wrap break-words text-[12px] leading-relaxed text-foreground/90',
              onUpdate && 'cursor-text',
            )}
          >
            {comment.comment}
          </p>
        )}
      </div>
    </div>
  );
}

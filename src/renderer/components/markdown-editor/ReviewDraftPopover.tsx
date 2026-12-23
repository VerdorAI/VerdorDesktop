/**
 * `[Renderer]` Markdown 段落/划选审阅批注草稿浮层（对齐 `GitDiffSheet` `ReviewDraft`）。
 */

import * as React from 'react';
import { X } from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';

export interface ParagraphReviewDraftTarget {
  readonly startBlock: number;
  readonly endBlock: number;
  readonly approxStartLine: number;
  readonly approxEndLine: number;
  readonly blockTextHash: string;
  readonly quoteText?: string;
}

export interface ReviewDraftPopoverProps {
  readonly filePath: string;
  readonly target: ParagraphReviewDraftTarget;
  readonly onSubmit: (comment: string) => void;
  readonly onClose: () => void;
  readonly className?: string;
}

function basename(path: string): string {
  const parts = path.split('/');
  return parts[parts.length - 1] || path;
}

export function ReviewDraftPopover({
  filePath,
  target,
  onSubmit,
  onClose,
  className,
}: ReviewDraftPopoverProps) {
  const { t } = useAppTranslation('rightSide');
  const [text, setText] = React.useState('');
  const textareaId = React.useId();
  const start = Math.min(target.startBlock, target.endBlock);
  const end = Math.max(target.startBlock, target.endBlock);
  const blockLabel = start === end ? `§${start}` : `§${start}–§${end}`;

  const submit = () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    onSubmit(trimmed);
  };

  return (
    <form
      data-slot="markdown-review-draft"
      className={cn(
        'popover-glass w-full max-w-[380px] rounded-xl border border-[var(--verdor-lapis)]/40 bg-popover p-2.5 font-sans text-xs text-foreground shadow-[var(--shadow-popover)] select-none',
        className,
      )}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          submit();
        }
      }}
    >
      <div className="mb-1.5 flex items-center justify-between gap-2 text-[var(--verdor-lapis)]">
        <label
          htmlFor={textareaId}
          className="truncate font-mono text-[length:var(--code-font-size)] font-medium"
        >
          {basename(filePath)} · {blockLabel}
        </label>
        <button
          type="button"
          aria-label={t('markdownEditor.closeCommentAria')}
          onClick={onClose}
          className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </div>

      {target.quoteText?.trim() ? (
        <div className="mb-1.5 truncate rounded-md bg-muted/50 px-2 py-1 text-[11px] text-muted-foreground">
          「{target.quoteText.trim().replace(/\s+/g, ' ')}」
        </div>
      ) : null}

      <textarea
        id={textareaId}
        autoFocus
        rows={3}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={t('markdownEditor.reviewDraftPlaceholder')}
        className="w-full resize-none rounded-md border border-border bg-background p-2 text-xs text-foreground outline-none select-text focus:border-[var(--verdor-lapis)]"
      />

      <div className="mt-2 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="h-7 rounded-md px-2 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
        >
          {t('markdownEditor.cancel')}
        </button>
        <button
          type="submit"
          data-slot="markdown-review-submit-btn"
          disabled={!text.trim()}
          className="h-7 rounded-md bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {t('markdownEditor.addToPendingComments')}
        </button>
      </div>
    </form>
  );
}

/**
 * `[Renderer]` Markdown 段落/划选审阅批注草稿浮层（对齐 `GitDiffSheet` `ReviewDraft`）。
 */

import * as React from 'react';
import { X } from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';

// ==============================
// 导出批注目标与组件属性契约
// ==============================

/** 待创建审阅批注绑定的 Markdown 段落范围与防漂移指纹目标。 */
export interface ParagraphReviewDraftTarget {
  /** 1-based 起始顶级内容块序号。 */
  readonly startBlock: number;
  /** 1-based 结束顶级内容块序号。 */
  readonly endBlock: number;
  /** 估算源码起始行号（1-based）。 */
  readonly approxStartLine: number;
  /** 估算源码结束行号（1-based）。 */
  readonly approxEndLine: number;
  /** 目标块纯文本防漂移哈希（用于编辑期批注重定位）。 */
  readonly blockTextHash: string;
  /** 可选划选摘录原文。 */
  readonly quoteText?: string;
}

/** {@link ReviewDraftPopover} 组件输入属性。 */
export interface ReviewDraftPopoverProps {
  /** 当前批注所属文件路径。 */
  readonly filePath: string;
  /** 批注绑定的段落范围与指纹目标。 */
  readonly target: ParagraphReviewDraftTarget;
  /** 提交非空批注正文时的回调。 */
  readonly onSubmit: (comment: string) => void;
  /** 取消关闭草稿浮层的回调。 */
  readonly onClose: () => void;
  /** 附加到表单容器的样式类名。 */
  readonly className?: string;
}

// ==============================
// 私有路径辅助函数
// ==============================

function basename(path: string): string {
  const parts = path.split('/');
  return parts[parts.length - 1] || path;
}

// ==============================
// 导出批注草稿浮层组件
// ==============================

/**
 * `[Renderer]` Markdown 段落或划选审阅批注草稿输入浮层（`design/0055`）。
 */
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

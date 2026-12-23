/**
 * `[Renderer]` 共享审阅批注原位二次编辑原语（`BUG 0177`）。
 *
 * @remarks
 * 严守 `spec/0007`、`spec/0008`、`spec/0015` 与 `spec/0018`：
 * - 供 Markdown 可写画布、Markdown 只读态、Git Diff 行内批注卡、底部待发审阅坞与输入舱待发审阅芯片共用；
 * - 支持自动聚焦并将光标置尾、`Cmd/Ctrl + Enter` 快捷保存、`Esc` 阻止冒泡取消并回退原文本；
 * - 尝试保存空内容时展示温和校验提示并提供一键移除出口，绝不写入空批注也不静默丢失。
 */

import * as React from 'react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';

// ==============================
// 导出属性契约与选区点击守卫
// ==============================

/** {@link InlineReviewCommentEditor} 属性契约。 */
export interface InlineReviewCommentEditorProps {
  /** 进入编辑态前的原始批注文本。 */
  readonly initialValue: string;
  /** 保存非空修改文本回调。 */
  readonly onSave: (nextComment: string) => void;
  /** 取消编辑并回退原文本回调。 */
  readonly onCancel: () => void;
  /** 可选移除当前批注回调（空内容校验失败时提供一键移除出口）。 */
  readonly onRemove?: () => void;
  /** 是否使用紧凑密度（适用于审阅坞列表与输入舱展开芯片）。 */
  readonly compact?: boolean;
  /** 附加外层容器类名。 */
  readonly className?: string;
}

/**
 * 判断点击批注正文时是否应当进入原位编辑态：
 * 若用户刚刚完成了划词拖选复制（选区非折叠），返回 `false` 避免打断复制操作。
 */
export function shouldEnterInlineEditOnBodyClick(): boolean {
  if (typeof window === 'undefined' || typeof window.getSelection !== 'function') {
    return true;
  }
  const selection = window.getSelection();
  return !selection || selection.isCollapsed;
}

// ==============================
// 导出原位编辑表单组件
// ==============================

/**
 * `[Renderer]` 审阅批注原位二次编辑内联表单。
 */
export function InlineReviewCommentEditor({
  initialValue,
  onSave,
  onCancel,
  onRemove,
  compact = false,
  className,
}: InlineReviewCommentEditorProps) {
  const { t } = useAppTranslation('common');
  const [draft, setDraft] = React.useState(initialValue);
  const [emptyError, setEmptyError] = React.useState(false);
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);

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
  }, []);

  const handleSave = React.useCallback(() => {
    const trimmed = draft.trim();
    if (!trimmed) {
      setEmptyError(true);
      textareaRef.current?.focus();
      return;
    }
    setEmptyError(false);
    onSave(trimmed);
  }, [draft, onSave]);

  const handleKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
        return;
      }
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        event.stopPropagation();
        handleSave();
      }
    },
    [handleSave, onCancel],
  );

  return (
    <div
      data-slot="inline-review-comment-editor"
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      className={cn('flex flex-col gap-1.5 select-none', className)}
    >
      <textarea
        ref={textareaRef}
        data-slot="inline-review-comment-textarea"
        aria-label={t('ui.reviewEditor.ariaLabel')}
        rows={compact ? 2 : 3}
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value);
          if (emptyError && event.target.value.trim()) {
            setEmptyError(false);
          }
        }}
        onKeyDown={handleKeyDown}
        placeholder={t('ui.reviewEditor.placeholder')}
        className={cn(
          'w-full resize-y rounded-md border bg-background px-2 py-1.5 text-[12px] leading-relaxed text-foreground outline-none select-text',
          emptyError ? 'border-destructive focus:border-destructive' : 'border-border focus:border-review',
        )}
      />

      {emptyError ? (
        <div
          role="alert"
          data-slot="review-comment-empty-error"
          className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-destructive"
        >
          <span>{t('ui.reviewEditor.emptyError')}</span>
          {onRemove ? (
            <button
              type="button"
              data-slot="review-comment-empty-remove-btn"
              onClick={onRemove}
              className="rounded px-1.5 py-0.5 font-medium text-destructive tx-fast cursor-pointer hover:bg-destructive/10"
            >
              {t('ui.reviewEditor.removeThis')}
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="flex items-center justify-end gap-1.5">
        <button
          type="button"
          data-slot="inline-review-comment-cancel-btn"
          onClick={onCancel}
          className="h-6 rounded-md px-2 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
        >
          {t('actions.cancel')}
        </button>
        <button
          type="button"
          data-slot="inline-review-comment-save-btn"
          onClick={handleSave}
          className="h-6 rounded-md bg-primary px-2.5 text-[11px] font-medium text-primary-foreground tx-fast cursor-pointer hover:opacity-90"
        >
          {t('actions.save')}
        </button>
      </div>
    </div>
  );
}

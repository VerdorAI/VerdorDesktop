/**
 * `[Renderer]` Markdown 所见即所得编辑器选区悬浮格式化与批注胶囊（`design/0055 §2.2`）。
 *
 * @remarks
 * 仅在非代码块内存在非空文本选区时于选区上方 6px 浮现（`--z-popover`），
 * 提供：标题级别、加粗、斜体、行内代码、链接与「评论」，键盘输入或 `Escape` 立即隐退。
 */

import * as React from 'react';
import type { Editor } from '@tiptap/core';
import { Bold, Code, Heading2, Italic, Link2, MessageSquarePlus } from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';

/** 选区悬浮格式化工具栏的相对锚点坐标与选中文本快照。 */
export interface SelectionToolbarCoords {
  /** 相对编辑器容器顶部的定位坐标（像素）。 */
  readonly top: number;
  /** 相对编辑器容器左侧的定位坐标（像素）。 */
  readonly left: number;
  /** 当前选中的纯文本内容。 */
  readonly selectedText: string;
}

/** {@link SelectionBubbleToolbar} 组件输入属性。 */
export interface SelectionBubbleToolbarProps {
  /** 当前激活的 TipTap 编辑器实例。 */
  readonly editor: Editor;
  /** 当前选区定位坐标；为 `null` 时隐藏工具栏。 */
  readonly coords: SelectionToolbarCoords | null;
  /** 点击「评论」按钮对选中文本发起批注的回调。 */
  readonly onComment: (selectedText: string) => void;
  /** 按下 `Escape` 或完成操作后收起工具栏的回调。 */
  readonly onDismiss: () => void;
}

/**
 * `[Renderer]` Markdown 编辑器正文选区上方浮现的轻量格式化与评论胶囊工具栏（`design/0055 §2.2`）。
 */
export function SelectionBubbleToolbar({
  editor,
  coords,
  onComment,
  onDismiss,
}: SelectionBubbleToolbarProps) {
  const { t } = useAppTranslation('rightSide');
  const [linkMode, setLinkMode] = React.useState(false);
  const [linkUrl, setLinkUrl] = React.useState('');

  React.useEffect(() => {
    if (!coords) {
      setLinkMode(false);
      setLinkUrl('');
    }
  }, [coords]);

  if (!coords) return null;

  const applyLink = () => {
    const trimmed = linkUrl.trim();
    if (!trimmed) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
    } else {
      editor.chain().focus().extendMarkRange('link').setLink({ href: trimmed }).run();
    }
    setLinkMode(false);
    setLinkUrl('');
  };

  const btnCls = (active: boolean) =>
    cn(
      'inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium tx-fast cursor-pointer',
      active
        ? 'bg-emphasis/14 text-emphasis'
        : 'text-foreground/85 hover:bg-accent hover:text-foreground',
    );

  return (
    <div
      data-slot="markdown-selection-toolbar"
      role="toolbar"
      aria-label={t('markdownEditor.selectionToolbarAria')}
      style={{ top: Math.max(8, coords.top - 42), left: Math.max(8, coords.left) }}
      onMouseDown={(e) => {
        if (!linkMode) e.preventDefault();
      }}
      className="popover-glass absolute z-[var(--z-popover)] flex items-center gap-0.5 rounded-xl border border-border bg-popover px-1.5 py-1 shadow-[var(--shadow-popover)] select-none"
    >
      {linkMode ? (
        <form
          className="flex items-center gap-1.5 px-1"
          onSubmit={(e) => {
            e.preventDefault();
            applyLink();
          }}
        >
          <input
            type="url"
            autoFocus
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                setLinkMode(false);
              }
            }}
            placeholder={t('markdownEditor.linkUrlPlaceholder')}
            className="h-6 w-48 rounded border border-border bg-background px-2 text-xs text-foreground outline-none select-text focus:border-primary"
          />
          <button
            type="submit"
            className="h-6 rounded bg-primary px-2 text-[11px] font-medium text-primary-foreground cursor-pointer hover:opacity-90"
          >
            {t('markdownEditor.confirm')}
          </button>
        </form>
      ) : (
        <>
          <button
            type="button"
            title={t('markdownEditor.toggleHeadingTitle')}
            className={btnCls(editor.isActive('heading'))}
            onClick={() => {
              if (editor.isActive('heading', { level: 2 })) {
                editor.chain().focus().setHeading({ level: 3 }).run();
              } else if (editor.isActive('heading', { level: 3 })) {
                editor.chain().focus().setParagraph().run();
              } else {
                editor.chain().focus().setHeading({ level: 2 }).run();
              }
            }}
          >
            <Heading2 className="size-3.5" strokeWidth={1.75} />
            <span>{t('markdownEditor.heading')}</span>
          </button>

          <button
            type="button"
            title={t('markdownEditor.bold')}
            className={btnCls(editor.isActive('bold'))}
            onClick={() => editor.chain().focus().toggleBold().run()}
          >
            <Bold className="size-3.5" strokeWidth={1.75} />
            <span>{t('markdownEditor.bold')}</span>
          </button>

          <button
            type="button"
            title={t('markdownEditor.italic')}
            className={btnCls(editor.isActive('italic'))}
            onClick={() => editor.chain().focus().toggleItalic().run()}
          >
            <Italic className="size-3.5" strokeWidth={1.75} />
            <span>{t('markdownEditor.italic')}</span>
          </button>

          <button
            type="button"
            title={t('markdownEditor.inlineCode')}
            className={btnCls(editor.isActive('code'))}
            onClick={() => editor.chain().focus().toggleCode().run()}
          >
            <Code className="size-3.5" strokeWidth={1.75} />
            <span>{t('markdownEditor.inlineCode')}</span>
          </button>

          <button
            type="button"
            title={t('markdownEditor.link')}
            className={btnCls(editor.isActive('link'))}
            onClick={() => {
              const currentHref = String(editor.getAttributes('link')?.href ?? '');
              setLinkUrl(currentHref);
              setLinkMode(true);
            }}
          >
            <Link2 className="size-3.5" strokeWidth={1.75} />
            <span>{t('markdownEditor.link')}</span>
          </button>

          <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-border" />

          <button
            type="button"
            data-slot="markdown-selection-comment-btn"
            title={t('markdownEditor.commentSelectionTitle')}
            className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium text-[var(--verdor-lapis)] tx-fast cursor-pointer hover:bg-[var(--verdor-lapis)]/12"
            onClick={() => {
              onComment(coords.selectedText);
              onDismiss();
            }}
          >
            <MessageSquarePlus className="size-3.5" strokeWidth={1.75} />
            <span>{t('markdownEditor.comment')}</span>
          </button>
        </>
      )}
    </div>
  );
}

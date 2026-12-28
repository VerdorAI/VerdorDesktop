/**
 * `[Renderer]` KaTeX 块级与行内数学公式可编辑 React NodeView（`design/0055`）。
 *
 * @remarks
 * 静止态调用已锁定的 `katex.renderToString` 精排展示；点击后原位展开轻量 TeX 编辑浮层并实时预览，
 * 失焦或按 `Escape` 提交回归精排态。
 */

import * as React from 'react';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import katex from 'katex';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';

// ==============================
// 私有 KaTeX 渲染辅助
// ==============================

function renderKatexHtml(latex: string, displayMode: boolean, fallbackLabel: string): string {
  try {
    return katex.renderToString(latex || `\\text{${fallbackLabel}}`, {
      displayMode,
      throwOnError: false,
      strict: false,
    });
  } catch {
    return latex;
  }
}

// ==============================
// 导出块级与行内公式节点视图组件
// ==============================

/** `[Renderer]` 块级数学公式（`$$...$$`）的 TipTap 可编辑 React NodeView，点击展开 TeX 源码编辑与实时预览。 */
export function MathBlockView({ node, updateAttributes, selected }: NodeViewProps) {
  const { t } = useAppTranslation('rightSide');
  const latex = typeof node.attrs.latex === 'string' ? node.attrs.latex : '';
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(latex);

  React.useEffect(() => {
    setDraft(latex);
  }, [latex]);

  const fallbackLabel = t('markdownEditor.math.emptyFallback');
  const html = React.useMemo(
    () => renderKatexHtml(draft, true, fallbackLabel),
    [draft, fallbackLabel],
  );

  const commit = React.useCallback(() => {
    setEditing(false);
    if (draft !== latex) {
      updateAttributes({ latex: draft });
    }
  }, [draft, latex, updateAttributes]);

  return (
    <NodeViewWrapper
      data-slot="markdown-math-block"
      className={cn(
        'my-3 rounded-lg px-3 py-2.5 transition-colors',
        editing ? 'border border-border bg-muted/35' : 'bg-muted/20 hover:bg-muted/35',
        selected && !editing && 'ring-1 ring-emphasis/40',
      )}
    >
      {editing ? (
        <div className="space-y-2" contentEditable={false}>
          <textarea
            autoFocus
            rows={Math.max(2, Math.min(8, draft.split('\n').length + 1))}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
                e.preventDefault();
                e.stopPropagation();
                commit();
              }
            }}
            placeholder={t('markdownEditor.math.placeholder')}
            className="w-full resize-none rounded-md border border-border bg-background px-2.5 py-2 font-mono text-[length:var(--code-font-size)] text-foreground outline-none select-text focus:border-primary"
          />
          <div
            className="overflow-x-auto rounded-md bg-background/70 px-2 py-1.5 text-center"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        </div>
      ) : (
        <div
          role="button"
          tabIndex={0}
          contentEditable={false}
          onClick={() => setEditing(true)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setEditing(true);
            }
          }}
          title={t('markdownEditor.math.clickToEditBlock')}
          className="cursor-pointer overflow-x-auto text-center select-none"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      )}
    </NodeViewWrapper>
  );
}

/** `[Renderer]` 行内数学公式（`$...$`）的 TipTap 可编辑 React NodeView，支持点击就地编辑并失焦回退精排态。 */
export function InlineMathView({ node, updateAttributes, selected }: NodeViewProps) {
  const { t } = useAppTranslation('rightSide');
  const latex = typeof node.attrs.latex === 'string' ? node.attrs.latex : '';
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(latex);

  React.useEffect(() => {
    setDraft(latex);
  }, [latex]);

  const fallbackLabel = t('markdownEditor.math.emptyFallback');
  const html = React.useMemo(
    () => renderKatexHtml(draft, false, fallbackLabel),
    [draft, fallbackLabel],
  );

  const commit = React.useCallback(() => {
    setEditing(false);
    if (draft !== latex) {
      updateAttributes({ latex: draft });
    }
  }, [draft, latex, updateAttributes]);

  return (
    <NodeViewWrapper as="span" data-slot="markdown-inline-math" className="inline-block align-baseline">
      {editing ? (
        <input
          type="text"
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Escape' || e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              commit();
            }
          }}
          className="inline-block min-w-[64px] rounded border border-emphasis/50 bg-background px-1.5 py-0.5 font-mono text-[12px] text-foreground outline-none select-text"
        />
      ) : (
        <span
          role="button"
          tabIndex={0}
          contentEditable={false}
          onClick={() => setEditing(true)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setEditing(true);
            }
          }}
          title={t('markdownEditor.math.clickToEditInline')}
          className={cn(
            'cursor-pointer rounded px-0.5 hover:bg-muted/60',
            selected && 'bg-emphasis/15',
          )}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      )}
    </NodeViewWrapper>
  );
}

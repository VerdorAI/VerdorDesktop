/**
 * `[Renderer]` 围栏代码块与 Mermaid 图表可编辑 React NodeView（`design/0055`）。
 *
 * @remarks
 * - 普通代码块采用 `--font-code` 与 `useUiStore.codeWrap`，顶部轻量条提供语言切换与复制；
 * - `mermaid` 代码块默认渲染 `MermaidDiagram`（`pele/lazy`），点击「编辑图表」切入源码编辑并带 300ms 防抖实时预览。
 */

import * as React from 'react';
import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Check, Code2, Copy, Eye } from 'lucide-react';
import { MermaidDiagram } from '@/components/common/MermaidDiagram';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 私有常用语言预设列表
// ==============================

const COMMON_LANGUAGES = [
  '',
  'typescript',
  'tsx',
  'javascript',
  'go',
  'rust',
  'python',
  'bash',
  'json',
  'yaml',
  'sql',
  'markdown',
  'diff',
  'mermaid',
  'text',
] as const;

// ==============================
// 导出可编辑代码围栏节点视图组件
// ==============================

/** `[Renderer]` 围栏代码块与 Mermaid 图表（支持源码编辑与防抖实时预览切换）的 TipTap React NodeView。 */
export function CodeFenceView({ node, updateAttributes, editor, getPos }: NodeViewProps) {
  const { t } = useAppTranslation('rightSide');
  const language = typeof node.attrs.language === 'string' ? node.attrs.language : '';
  const isMermaid = language.trim().toLowerCase() === 'mermaid';
  const codeWrap = useUiStore((s) => s.codeWrap);
  const [editingMermaid, setEditingMermaid] = React.useState(false);
  const [mermaidDraft, setMermaidDraft] = React.useState(node.textContent);
  const [debouncedMermaid, setDebouncedMermaid] = React.useState(node.textContent);
  const [copied, setCopied] = React.useState(false);

  React.useEffect(() => {
    setMermaidDraft(node.textContent);
    setDebouncedMermaid(node.textContent);
  }, [node.textContent]);

  React.useEffect(() => {
    if (!editingMermaid) return;
    const timer = window.setTimeout(() => {
      setDebouncedMermaid(mermaidDraft);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [editingMermaid, mermaidDraft]);

  const commitMermaidText = React.useCallback(
    (nextText: string) => {
      const pos = typeof getPos === 'function' ? getPos() : undefined;
      if (typeof pos !== 'number' || nextText === node.textContent) return;
      const from = pos + 1;
      const to = pos + node.nodeSize - 1;
      const tr = editor.state.tr;
      if (nextText.length > 0) {
        tr.replaceWith(from, to, editor.state.schema.text(nextText));
      } else {
        tr.delete(from, to);
      }
      editor.view.dispatch(tr);
    },
    [editor, getPos, node.nodeSize, node.textContent],
  );

  const handleCopy = React.useCallback(async () => {
    try {
      await navigator.clipboard.writeText(node.textContent);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // 忽略剪贴板权限拒绝
    }
  }, [node.textContent]);

  return (
    <NodeViewWrapper
      data-slot="markdown-code-fence"
      data-language={language || 'plain'}
      className="my-3 overflow-hidden rounded-lg border border-border/80 bg-muted/25"
    >
      <div
        contentEditable={false}
        className="flex items-center justify-between gap-2 border-b border-border/65 bg-muted/40 px-2.5 py-1 text-[11.5px] text-muted-foreground select-none"
      >
        <div className="flex items-center gap-2">
          <select
            aria-label={t('markdownEditor.codeFence.languageAria')}
            value={language}
            onChange={(e) => updateAttributes({ language: e.target.value || null })}
            className="rounded bg-transparent px-1 py-0.5 font-mono text-[11px] text-foreground/85 outline-none cursor-pointer hover:bg-accent/70"
          >
            {!COMMON_LANGUAGES.includes(language as (typeof COMMON_LANGUAGES)[number]) && language ? (
              <option value={language}>{language}</option>
            ) : null}
            {COMMON_LANGUAGES.map((lang) => (
              <option key={lang || 'plain'} value={lang}>
                {lang || t('markdownEditor.codeFence.plainText')}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1">
          {isMermaid ? (
            <button
              type="button"
              onClick={() => {
                if (editingMermaid) {
                  commitMermaidText(mermaidDraft);
                  setEditingMermaid(false);
                } else {
                  setEditingMermaid(true);
                }
              }}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            >
              {editingMermaid ? <Eye className="size-3" /> : <Code2 className="size-3" />}
              <span>
                {editingMermaid
                  ? t('markdownEditor.codeFence.viewDiagram')
                  : t('markdownEditor.codeFence.editDiagram')}
              </span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => void handleCopy()}
            aria-label={t('markdownEditor.codeFence.copyCodeAria')}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            {copied ? <Check className="size-3 text-emphasis" /> : <Copy className="size-3" />}
            <span>
              {copied
                ? t('markdownEditor.codeFence.copied')
                : t('markdownEditor.codeFence.copy')}
            </span>
          </button>
        </div>
      </div>

      {isMermaid && !editingMermaid ? (
        <div contentEditable={false} className="bg-background/50 p-3">
          <MermaidDiagram code={node.textContent} />
        </div>
      ) : isMermaid && editingMermaid ? (
        <div contentEditable={false} className="space-y-2.5 p-2.5">
          <textarea
            autoFocus
            rows={Math.max(4, Math.min(16, mermaidDraft.split('\n').length + 1))}
            value={mermaidDraft}
            spellCheck={false}
            onChange={(e) => {
              setMermaidDraft(e.target.value);
              commitMermaidText(e.target.value);
            }}
            onBlur={() => {
              commitMermaidText(mermaidDraft);
            }}
            className="w-full resize-y rounded-md border border-border bg-background p-2 font-mono text-[length:var(--code-font-size)] leading-relaxed text-foreground outline-none select-text focus:border-primary"
          />
          {debouncedMermaid.trim() ? (
            <div className="rounded-md border border-border/60 bg-background/70 p-2">
              <MermaidDiagram code={debouncedMermaid} />
            </div>
          ) : null}
        </div>
      ) : (
        <pre
          className={cn(
            'm-0 overflow-x-auto bg-transparent px-3 py-2.5 font-mono text-[length:var(--code-font-size)] leading-[1.6] text-foreground select-text',
            codeWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre',
          )}
        >
          <NodeViewContent className="font-mono" />
        </pre>
      )}
    </NodeViewWrapper>
  );
}

/**
 * `[Renderer]` 不透明原始 HTML / MDX 保护块 React NodeView（`design/0055` 红线 #5）。
 *
 * @remarks
 * 对编辑器暂未内置富交互视图的原始 HTML 块、MDX `import`/`export` 或自定义 JSX 组件标签，
 * 原样保留并在序列化时字节级无损写回，绝不静默丢弃或执行任意脚本。
 */

import * as React from 'react';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { ChevronRight, Code2 } from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';

/** `[Renderer]` 原始 HTML / MDX 保护块的 TipTap 折叠展示与字节级无损编辑 React NodeView（`design/0055`）。 */
export function RawMdxBlockView({ node, updateAttributes }: NodeViewProps) {
  const { t } = useAppTranslation('rightSide');
  const raw = typeof node.attrs.raw === 'string' ? node.attrs.raw : '';
  const [expanded, setExpanded] = React.useState(false);
  const fallbackLabel = t('markdownEditor.rawMdx.fallbackLabel');
  const firstLine = React.useMemo(
    () => (raw.split('\n')[0] ?? '').trim().slice(0, 72) || fallbackLabel,
    [fallbackLabel, raw],
  );

  return (
    <NodeViewWrapper
      data-slot="markdown-raw-block"
      className="my-2.5 rounded-lg border border-border/75 bg-muted/25 text-xs select-none"
      contentEditable={false}
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-muted-foreground tx-fast cursor-pointer hover:bg-muted/50 hover:text-foreground"
      >
        <Code2 className="size-3.5 shrink-0 opacity-75" strokeWidth={1.75} />
        <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]">{firstLine}</span>
        <span className="shrink-0 text-[11px] opacity-75">
          {t('markdownEditor.rawMdx.preservedBadge')}
        </span>
        <ChevronRight
          className={cn('size-3 shrink-0 transition-transform duration-150 ease-out', expanded && 'rotate-90')}
          strokeWidth={1.75}
        />
      </button>
      {expanded ? (
        <div className="border-t border-border/60 p-2">
          <textarea
            rows={Math.max(2, Math.min(12, raw.split('\n').length))}
            value={raw}
            onChange={(e) => updateAttributes({ raw: e.target.value })}
            spellCheck={false}
            className="w-full resize-y rounded border border-border/70 bg-background p-2 font-mono text-[length:var(--code-font-size)] leading-relaxed text-foreground outline-none select-text focus:border-primary"
          />
        </div>
      ) : null}
    </NodeViewWrapper>
  );
}

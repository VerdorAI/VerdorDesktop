/**
 * `[Renderer]` 可编辑 YAML Frontmatter 顶部折叠微卡（`design/0055`）。
 *
 * @remarks
 * 渲染于正文顶级块序号 `1, 2, 3…` 之上（不计入段落编号），默认折叠展示关键摘要；
 * 展开后支持直接编辑原始 YAML 头并在失焦或点击确认后同步回文档草稿。
 * 若用户从未编辑过内容，严格保留原 `rawBlock` 字节级无损写回。
 */

import * as React from 'react';
import { ChevronRight } from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { parseFrontmatterEntries } from '@/components/markdown/frontmatter';
import type { ParsedEditorFrontmatter } from '../serializer';

// ==============================
// 导出属性契约与 Frontmatter 折叠编辑卡
// ==============================

/** {@link FrontmatterEditorCard} 组件输入属性。 */
export interface FrontmatterEditorCardProps {
  /** 已解析的文档头部 Frontmatter 对象。 */
  readonly frontmatter: ParsedEditorFrontmatter;
  /** 用户修改原始 Frontmatter 正文并提交后的更新回调。 */
  readonly onChange: (next: ParsedEditorFrontmatter) => void;
  /** 是否处于只读展示态。 */
  readonly readOnly?: boolean;
  /** 附加到外层卡片容器的样式类名。 */
  readonly className?: string;
}

// ==============================
// 私有摘要优先展示键顺序
// ==============================

const PRIORITY_KEYS = ['status', 'scope', 'date', 'title'] as const;

// ==============================
// 导出组件实现
// ==============================

/** `[Renderer]` Markdown 编辑器顶部 YAML/TOML Frontmatter 折叠摘要与原位编辑微卡（`design/0055`）。 */
export function FrontmatterEditorCard({
  frontmatter,
  onChange,
  readOnly = false,
  className,
}: FrontmatterEditorCardProps) {
  const { t } = useAppTranslation('rightSide');
  const [expanded, setExpanded] = React.useState(false);
  const [draftRaw, setDraftRaw] = React.useState(frontmatter.raw);

  React.useEffect(() => {
    setDraftRaw(frontmatter.raw);
  }, [frontmatter.raw]);

  const summaryEntries = React.useMemo(() => {
    const picked: typeof frontmatter.entries[number][] = [];
    const seen = new Set<string>();
    for (const key of PRIORITY_KEYS) {
      const hit = frontmatter.entries.find((e) => e.key.toLowerCase() === key);
      if (hit && !seen.has(hit.key)) {
        picked.push(hit);
        seen.add(hit.key);
      }
      if (picked.length >= 3) return picked;
    }
    for (const entry of frontmatter.entries) {
      if (seen.has(entry.key)) continue;
      picked.push(entry);
      seen.add(entry.key);
      if (picked.length >= 3) break;
    }
    return picked;
  }, [frontmatter.entries]);

  const commitYaml = React.useCallback(
    (nextRaw: string) => {
      if (nextRaw === frontmatter.raw) return;
      const format = frontmatter.format ?? 'yaml';
      const delimiter = format === 'toml' ? '+++' : '---';
      const parsed = parseFrontmatterEntries(nextRaw, format) ?? frontmatter.entries;
      onChange({
        rawBlock: `${delimiter}\n${nextRaw.trimEnd()}\n${delimiter}\n\n`,
        raw: nextRaw,
        entries: parsed,
        format,
        modified: true,
      });
    },
    [frontmatter.entries, frontmatter.format, frontmatter.raw, onChange],
  );

  if (frontmatter.entries.length === 0) return null;

  return (
    <div
      data-slot="markdown-frontmatter"
      data-expanded={expanded ? 'true' : 'false'}
      className={cn('mb-4 border-y border-border/80 py-1.5 text-foreground select-none', className)}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-muted-foreground">
          {summaryEntries.map((entry, idx) => {
            const val =
              typeof entry.value === 'string'
                ? entry.value.trim() || '—'
                : entry.value.slice(0, 2).join(', ') + (entry.value.length > 2 ? '…' : '');
            return (
              <React.Fragment key={entry.key}>
                {idx > 0 ? <span className="text-muted-foreground/45" aria-hidden="true">·</span> : null}
                <span className="inline-flex max-w-[200px] items-baseline gap-1 truncate">
                  <span className="shrink-0 text-muted-foreground/85">{entry.key}：</span>
                  <span className="truncate font-medium text-foreground/90">{val}</span>
                </span>
              </React.Fragment>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-muted/70 hover:text-foreground"
        >
          <span>
            {expanded
              ? t('markdownEditor.frontmatter.collapseProps')
              : t('markdownEditor.frontmatter.allProps')}
          </span>
          <span className="tabular text-[11px] text-muted-foreground/75">({frontmatter.entries.length})</span>
          <ChevronRight
            className={cn('size-3 transition-transform duration-150 ease-out', expanded && 'rotate-90')}
            strokeWidth={1.75}
            aria-hidden="true"
          />
        </button>
      </div>

      {expanded ? (
        <div data-slot="markdown-frontmatter-body" className="mt-2 border-t border-dashed border-border/75 pt-2">
          {readOnly ? (
            <pre className="overflow-x-auto font-mono text-[12px] text-foreground/90 select-text">{frontmatter.raw}</pre>
          ) : (
            <textarea
              aria-label={t('markdownEditor.frontmatter.editPropsAria')}
              rows={Math.max(2, Math.min(12, draftRaw.split('\n').length + 1))}
              value={draftRaw}
              spellCheck={false}
              onChange={(e) => {
                setDraftRaw(e.target.value);
                commitYaml(e.target.value);
              }}
              className="w-full resize-y rounded-md border border-border/75 bg-background/80 p-2 font-mono text-[length:var(--code-font-size)] leading-relaxed text-foreground outline-none select-text focus:border-primary"
            />
          )}
        </div>
      ) : null}
    </div>
  );
}

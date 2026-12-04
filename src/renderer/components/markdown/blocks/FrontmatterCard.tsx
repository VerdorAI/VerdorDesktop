/**
 * `[Renderer]` 文档顶部 YAML Frontmatter 折叠元数据微卡组件。
 */

import * as React from 'react';
import { ChevronDown, FileText } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { FrontmatterEntry, ParsedFrontmatter } from '../types';

// ==============================
// 导出 Props 类型定义
// ==============================

/**
 * `[Renderer]` {@link FrontmatterCard} 属性契约。
 */
export interface FrontmatterCardProps {
  /** 由预处理器解析出的文档顶部 YAML Frontmatter 元数据。 */
  readonly frontmatter: ParsedFrontmatter;
  /** 可选附加外层容器样式类名。 */
  readonly className?: string;
}

// ==============================
// 私有关键摘要挑选辅助
// ==============================

const PRIORITY_KEYS = ['status', 'scope', 'date', 'title'] as const;

function pickSummaryEntries(entries: readonly FrontmatterEntry[]): readonly FrontmatterEntry[] {
  const picked: FrontmatterEntry[] = [];
  const usedKeys = new Set<string>();

  for (const preferred of PRIORITY_KEYS) {
    const found = entries.find((item) => item.key.toLowerCase() === preferred);
    if (found && !usedKeys.has(found.key)) {
      picked.push(found);
      usedKeys.add(found.key);
    }
    if (picked.length >= 3) return picked;
  }

  for (const entry of entries) {
    if (usedKeys.has(entry.key)) continue;
    picked.push(entry);
    usedKeys.add(entry.key);
    if (picked.length >= 3) break;
  }

  return picked;
}

function formatEntrySummaryValue(value: FrontmatterEntry['value']): string {
  if (typeof value === 'string') {
    return value.trim() || '—';
  }
  return value.length > 0 ? value.slice(0, 2).join(', ') + (value.length > 2 ? '…' : '') : '—';
}

// ==============================
// 导出 Frontmatter 折叠微卡组件
// ==============================

/**
 * `[Renderer]` 默认折叠为单行关键标签摘要、点击展开完整键值表的 YAML Frontmatter 元数据卡片。
 */
export const FrontmatterCard = React.memo(function FrontmatterCard({
  frontmatter,
  className,
}: FrontmatterCardProps) {
  const [expanded, setExpanded] = React.useState(false);

  const summaryEntries = React.useMemo(
    () => pickSummaryEntries(frontmatter.entries),
    [frontmatter.entries],
  );

  if (frontmatter.entries.length === 0) {
    return null;
  }

  return (
    <div
      data-slot="markdown-frontmatter"
      data-expanded={expanded ? 'true' : 'false'}
      className={cn(
        'mb-4 overflow-hidden rounded-xl border border-border/80 bg-muted/35 text-foreground',
        className,
      )}
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-2.5 px-3 py-2 text-left text-[12px] tx-fast cursor-pointer hover:bg-muted/60"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
          <FileText
            className="size-3.5 shrink-0 text-muted-foreground"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <span className="shrink-0 font-medium text-foreground/85">文档信息</span>
          <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
            {summaryEntries.map((entry) => (
              <span
                key={entry.key}
                className="inline-flex max-w-[180px] items-center gap-1 truncate rounded-full border border-border/70 bg-card/80 px-2 py-0.5 text-[11px] text-muted-foreground"
              >
                <span className="shrink-0 font-mono text-muted-foreground/80">{entry.key}</span>
                <span className="truncate font-medium text-foreground/85">
                  {formatEntrySummaryValue(entry.value)}
                </span>
              </span>
            ))}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
          <span className="tabular">{frontmatter.entries.length} 项</span>
          <ChevronDown
            className={cn(
              'size-3.5 transition-transform duration-150 ease-out',
              expanded && 'rotate-180',
            )}
            strokeWidth={1.75}
            aria-hidden="true"
          />
        </div>
      </button>

      {expanded ? (
        <div
          data-slot="markdown-frontmatter-body"
          className="border-t border-border/70 bg-card/65 px-3 py-2.5"
        >
          <dl className="grid grid-cols-[minmax(88px,auto)_1fr] gap-x-4 gap-y-2 text-[12px]">
            {frontmatter.entries.map((entry) => (
              <React.Fragment key={entry.key}>
                <dt className="font-mono text-[11.5px] text-muted-foreground">{entry.key}</dt>
                <dd className="min-w-0 break-words text-foreground">
                  {typeof entry.value === 'string' ? (
                    <span>{entry.value.trim() || '—'}</span>
                  ) : entry.value.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {entry.value.map((item, idx) => (
                        <span
                          key={`${entry.key}-${idx}-${item}`}
                          className="inline-flex items-center rounded-full border border-border/75 bg-muted/50 px-2 py-0.5 text-[11px] text-foreground/90"
                        >
                          {item}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </dd>
              </React.Fragment>
            ))}
          </dl>
        </div>
      ) : null}
    </div>
  );
});

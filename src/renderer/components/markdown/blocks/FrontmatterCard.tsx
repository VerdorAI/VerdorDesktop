/**
 * `[Renderer]` 文档顶部 YAML Frontmatter 折叠元数据微卡组件。
 */

import * as React from 'react';
import { ChevronRight } from 'lucide-react';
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
 * `[Renderer]` 书卷题记式 YAML Frontmatter 元数据条：无外框仅上下发丝线收束，点击展开清透两列属性清单。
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
        'mb-4 border-y border-border/80 py-1.5 text-foreground select-none',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-muted-foreground">
          {summaryEntries.map((entry, idx) => (
            <React.Fragment key={entry.key}>
              {idx > 0 ? (
                <span className="text-muted-foreground/45" aria-hidden="true">
                  ·
                </span>
              ) : null}
              <span className="inline-flex max-w-[200px] items-baseline gap-1 truncate">
                <span className="shrink-0 text-muted-foreground/85">{entry.key}：</span>
                <span className="truncate font-medium text-foreground/90">
                  {formatEntrySummaryValue(entry.value)}
                </span>
              </span>
            </React.Fragment>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-muted/70 hover:text-foreground"
        >
          <span>{expanded ? '收起属性' : '全部属性'}</span>
          <span className="tabular text-[11px] text-muted-foreground/75">
            ({frontmatter.entries.length})
          </span>
          <ChevronRight
            className={cn(
              'size-3 transition-transform duration-150 ease-out',
              expanded && 'rotate-90',
            )}
            strokeWidth={1.75}
            aria-hidden="true"
          />
        </button>
      </div>

      {expanded ? (
        <div
          data-slot="markdown-frontmatter-body"
          className="mt-2 border-t border-dashed border-border/75 pt-2 select-text"
        >
          <dl className="flex flex-col gap-1.5 text-[12.5px]">
            {frontmatter.entries.map((entry) => (
              <div
                key={entry.key}
                className="grid grid-cols-[minmax(80px,auto)_minmax(0,1fr)] items-baseline gap-x-3.5"
              >
                <dt className="text-[11.5px] text-muted-foreground">{entry.key}</dt>
                <dd className="min-w-0 break-words text-foreground">
                  {typeof entry.value === 'string' ? (
                    <span>{entry.value.trim() || '—'}</span>
                  ) : entry.value.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {entry.value.map((item, idx) => (
                        <span
                          key={`${entry.key}-${idx}-${item}`}
                          className="inline-flex items-center rounded bg-muted/70 px-1.5 py-0.5 text-[11px] text-muted-foreground"
                        >
                          {item}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}
    </div>
  );
});

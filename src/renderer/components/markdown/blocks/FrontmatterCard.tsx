/**
 * `[Renderer]` 文档顶部 YAML / TOML Frontmatter 折叠元数据微卡组件（`design/0023`、`BUG 0171`）。
 */

import * as React from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { FrontmatterEntry, ParsedFrontmatter } from '../types';

// ==============================
// 导出 Props 类型定义
// ==============================

/** {@link FrontmatterCard} 布局密度形态。 */
export type FrontmatterCardVariant = 'default' | 'compact';

/**
 * `[Renderer]` {@link FrontmatterCard} 属性契约。
 */
export interface FrontmatterCardProps {
  /** 由预处理器解析出的文档顶部 YAML / TOML Frontmatter 元数据。 */
  readonly frontmatter: ParsedFrontmatter;
  /**
   * 卡片展示密度：
   * - `'default'`：文档精读 / 对话正文使用，展示最多 3 条关键摘要；
   * - `'compact'`：悬浮预览（`file-hover`）使用，单行不折行收拢为「元数据 · N 项」+ 最多 1–2 个短摘要，首屏留给正文。
   */
  readonly variant?: FrontmatterCardVariant;
  /** 是否处于只读惰性态（如右键菜单内置预览，仅展示静态微标签不渲染伪交互按钮）。 */
  readonly inert?: boolean;
  /** 可选附加外层容器样式类名。 */
  readonly className?: string;
}

// ==============================
// 私有关键摘要挑选与值展示辅助
// ==============================

const PRIORITY_KEYS = ['status', 'scope', 'date', 'title'] as const;

function isSimpleCompactSummaryEntry(entry: FrontmatterEntry): boolean {
  if (entry.rawValue !== undefined) return false;
  if (typeof entry.value === 'string') {
    const trimmed = entry.value.trim();
    return trimmed.length > 0 && trimmed.length <= 40 && !trimmed.includes('\n');
  }
  return entry.value.length > 0 && entry.value.every((item) => !item.includes('\n') && item.length <= 24);
}

function pickSummaryEntries(
  entries: readonly FrontmatterEntry[],
  limit: number,
  compact: boolean,
): readonly FrontmatterEntry[] {
  const candidates = compact ? entries.filter(isSimpleCompactSummaryEntry) : entries;
  const picked: FrontmatterEntry[] = [];
  const usedKeys = new Set<string>();

  for (const preferred of PRIORITY_KEYS) {
    const found = candidates.find((item) => item.key.toLowerCase() === preferred);
    if (found && !usedKeys.has(found.key)) {
      picked.push(found);
      usedKeys.add(found.key);
    }
    if (picked.length >= limit) return picked;
  }

  for (const entry of candidates) {
    if (usedKeys.has(entry.key)) continue;
    picked.push(entry);
    usedKeys.add(entry.key);
    if (picked.length >= limit) break;
  }

  return picked;
}

function formatEntrySummaryValue(value: FrontmatterEntry['value']): string {
  if (typeof value === 'string') {
    const singleLine = value.replace(/\s+/g, ' ').trim();
    return singleLine || '—';
  }
  return value.length > 0 ? value.slice(0, 2).join(', ') + (value.length > 2 ? '…' : '') : '—';
}

function renderEntryDetailValue(entry: FrontmatterEntry): React.ReactNode {
  if (entry.rawValue !== undefined) {
    return (
      <pre className="m-0 overflow-x-auto rounded-md bg-muted/45 px-2 py-1.5 font-mono text-[11px] leading-[1.5] whitespace-pre-wrap break-words text-foreground/90">
        {entry.rawValue}
      </pre>
    );
  }

  if (typeof entry.value === 'string') {
    const trimmed = entry.value.trim();
    if (!trimmed) return <span className="text-muted-foreground">—</span>;
    if (trimmed.includes('\n')) {
      return (
        <pre className="m-0 overflow-x-auto rounded-md bg-muted/45 px-2 py-1.5 font-mono text-[11px] leading-[1.5] whitespace-pre-wrap break-words text-foreground/90">
          {trimmed}
        </pre>
      );
    }
    return <span>{trimmed}</span>;
  }

  if (entry.value.length > 0) {
    return (
      <div className="flex flex-wrap gap-1.5">
        {entry.value.map((item, idx) => (
          <span
            key={`${entry.key}-${idx}-${item}`}
            className="inline-flex max-w-full items-center rounded bg-muted/70 px-1.5 py-0.5 text-[11px] text-muted-foreground break-words"
          >
            {item}
          </span>
        ))}
      </div>
    );
  }

  return <span className="text-muted-foreground">—</span>;
}

// ==============================
// 导出 Frontmatter 折叠微卡组件
// ==============================

/**
 * `[Renderer]` 书卷题记式 YAML / TOML Frontmatter 元数据条：
 * 常规态无外框仅上下发丝线收束，紧凑态（`file-hover`）收敛为单行零折行摘要条，
 * 展开后以保留缩进与换行的结构化视图或只读等宽块完整呈现复杂元数据。
 */
export const FrontmatterCard = React.memo(function FrontmatterCard({
  frontmatter,
  variant = 'default',
  inert = false,
  className,
}: FrontmatterCardProps) {
  const [expanded, setExpanded] = React.useState(false);
  const isCompact = variant === 'compact';
  const effectiveExpanded = !inert && expanded;

  const summaryEntries = React.useMemo(
    () => pickSummaryEntries(frontmatter.entries, isCompact ? 2 : 3, isCompact),
    [frontmatter.entries, isCompact],
  );

  if (frontmatter.entries.length === 0) {
    return null;
  }

  if (isCompact) {
    return (
      <div
        data-slot="markdown-frontmatter"
        data-variant="compact"
        data-expanded={effectiveExpanded ? 'true' : 'false'}
        className={cn(
          'mb-2.5 border-y border-border/75 py-1 text-foreground select-none',
          className,
        )}
      >
        <div className="flex min-w-0 items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden whitespace-nowrap text-[11px] text-muted-foreground">
            <span
              data-slot="markdown-frontmatter-count"
              className="inline-flex shrink-0 items-center rounded bg-muted/65 px-1.5 py-0.5 font-medium text-foreground/85 tabular"
            >
              元数据 · {frontmatter.entries.length} 项
            </span>
            {summaryEntries.map((entry) => (
              <React.Fragment key={entry.key}>
                <span className="shrink-0 text-muted-foreground/45" aria-hidden="true">
                  ·
                </span>
                <span className="inline-flex min-w-0 max-w-[140px] items-baseline gap-0.5 truncate">
                  <span className="shrink-0 text-muted-foreground/80">{entry.key}：</span>
                  <span className="truncate font-medium text-foreground/85">
                    {formatEntrySummaryValue(entry.value)}
                  </span>
                </span>
              </React.Fragment>
            ))}
          </div>

          {!inert ? (
            <button
              type="button"
              data-slot="markdown-frontmatter-toggle"
              onClick={(event) => {
                event.stopPropagation();
                setExpanded((prev) => !prev);
              }}
              aria-expanded={effectiveExpanded}
              className="inline-flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground tx-fast cursor-pointer hover:bg-muted/70 hover:text-foreground"
            >
              <span>{effectiveExpanded ? '收起' : '展开'}</span>
              <ChevronRight
                className={cn(
                  'size-3 transition-transform duration-150 ease-out',
                  effectiveExpanded && 'rotate-90',
                )}
                strokeWidth={1.75}
                aria-hidden="true"
              />
            </button>
          ) : null}
        </div>

        {effectiveExpanded ? (
          <div
            data-slot="markdown-frontmatter-body"
            className="mt-1.5 max-h-48 overflow-auto border-t border-dashed border-border/75 pt-1.5 select-text"
          >
            <dl className="flex flex-col gap-1.5 text-[11.5px]">
              {frontmatter.entries.map((entry, idx) => (
                <div
                  key={`${entry.key}-${idx}`}
                  className="grid grid-cols-[minmax(68px,auto)_minmax(0,1fr)] items-baseline gap-x-2.5"
                >
                  <dt className="text-[11px] text-muted-foreground">{entry.key}</dt>
                  <dd className="min-w-0 break-words text-foreground">
                    {renderEntryDetailValue(entry)}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div
      data-slot="markdown-frontmatter"
      data-variant="default"
      data-expanded={effectiveExpanded ? 'true' : 'false'}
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

        {!inert ? (
          <button
            type="button"
            data-slot="markdown-frontmatter-toggle"
            onClick={(event) => {
              event.stopPropagation();
              setExpanded((prev) => !prev);
            }}
            aria-expanded={effectiveExpanded}
            className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-muted/70 hover:text-foreground"
          >
            <span>{effectiveExpanded ? '收起属性' : '全部属性'}</span>
            <span className="tabular text-[11px] text-muted-foreground/75">
              ({frontmatter.entries.length})
            </span>
            <ChevronRight
              className={cn(
                'size-3 transition-transform duration-150 ease-out',
                effectiveExpanded && 'rotate-90',
              )}
              strokeWidth={1.75}
              aria-hidden="true"
            />
          </button>
        ) : (
          <span
            data-slot="markdown-frontmatter-count"
            className="shrink-0 tabular text-[11px] text-muted-foreground/75"
          >
            {frontmatter.entries.length} 项属性
          </span>
        )}
      </div>

      {effectiveExpanded ? (
        <div
          data-slot="markdown-frontmatter-body"
          className="mt-2 border-t border-dashed border-border/75 pt-2 select-text"
        >
          <dl className="flex flex-col gap-1.5 text-[12.5px]">
            {frontmatter.entries.map((entry, idx) => (
              <div
                key={`${entry.key}-${idx}`}
                className="grid grid-cols-[minmax(80px,auto)_minmax(0,1fr)] items-baseline gap-x-3.5"
              >
                <dt className="text-[11.5px] text-muted-foreground">{entry.key}</dt>
                <dd className="min-w-0 break-words text-foreground">
                  {renderEntryDetailValue(entry)}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}
    </div>
  );
});

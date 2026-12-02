import * as React from 'react';
import { Check, ChevronDown, ChevronUp, Copy } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface CodeBlockProps {
  code: string;
  language?: string;
  filename?: string;
  showLineNumbers?: boolean;
  /** Collapse automatically when line count exceeds this threshold (design/0006 §5.1: 80 lines). */
  collapseThreshold?: number;
  /** Number of preview lines shown while collapsed (default 24). */
  collapsedPreviewLines?: number;
  defaultExpanded?: boolean;
  startLine?: number;
  className?: string;
}

export function CodeBlock({
  code,
  language,
  filename,
  showLineNumbers = true,
  collapseThreshold = 80,
  collapsedPreviewLines = 24,
  defaultExpanded = false,
  startLine = 1,
  className,
}: CodeBlockProps) {
  const lines = React.useMemo(() => {
    const normalized = code.replace(/\r\n/g, '\n');
    const split = normalized.split('\n');
    if (split.length > 1 && split[split.length - 1] === '') {
      split.pop();
    }
    return split;
  }, [code]);

  const shouldOfferCollapse = lines.length > collapseThreshold;
  const [expanded, setExpanded] = React.useState(defaultExpanded);
  const [copied, setCopied] = React.useState(false);

  const visibleLines =
    shouldOfferCollapse && !expanded ? lines.slice(0, collapsedPreviewLines) : lines;
  const hiddenLineCount = lines.length - visibleLines.length;

  const handleCopy = React.useCallback(async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be restricted in headless / insecure contexts.
    }
  }, [code]);

  return (
    <div
      data-slot="code-block"
      className={cn(
        'overflow-hidden rounded-xl border border-border bg-card text-foreground',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/50 px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2 text-[12px]">
          {filename ? (
            <span className="truncate font-mono font-medium text-foreground">{filename}</span>
          ) : null}
          {language ? (
            <span className="shrink-0 font-mono text-[11.5px] text-muted-foreground">
              {language}
            </span>
          ) : null}
          <span className="shrink-0 font-mono text-[11px] text-muted-foreground/80 tabular">
            {lines.length} 行
          </span>
        </div>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          aria-label="复制代码"
        >
          {copied ? (
            <>
              <Check className="size-3.5 text-primary" strokeWidth={1.75} />
              <span className="text-primary">已复制</span>
            </>
          ) : (
            <>
              <Copy className="size-3.5" strokeWidth={1.75} />
              <span>复制</span>
            </>
          )}
        </button>
      </div>

      <div className="overflow-x-auto py-2 font-mono text-[12px] leading-[1.65]">
        <table className="w-full border-collapse">
          <tbody>
            {visibleLines.map((line, idx) => {
              const lineNumber = startLine + idx;
              return (
                <tr key={lineNumber} className="hover:bg-muted/40">
                  {showLineNumbers ? (
                    <td
                      aria-hidden="true"
                      className="w-[1%] min-w-[3.2ch] select-none px-3 text-right align-top text-[11.5px] text-muted-foreground/65 tabular"
                    >
                      {lineNumber}
                    </td>
                  ) : null}
                  <td className="px-3 align-top whitespace-pre text-foreground">
                    {line.length > 0 ? line : ' '}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {shouldOfferCollapse ? (
        <div className="border-t border-border bg-muted/35 px-3 py-1.5">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[12px] font-medium text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            {expanded ? (
              <>
                <ChevronUp className="size-3.5" strokeWidth={1.75} />
                <span>收起长代码块</span>
              </>
            ) : (
              <>
                <ChevronDown className="size-3.5" strokeWidth={1.75} />
                <span className="tabular">
                  展开剩余 {hiddenLineCount} 行（共 {lines.length} 行）
                </span>
              </>
            )}
          </button>
        </div>
      ) : null}
    </div>
  );
}

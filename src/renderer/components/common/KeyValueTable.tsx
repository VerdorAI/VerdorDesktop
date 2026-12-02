import * as React from 'react';
import { Check, Copy } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface KeyValueRow {
  key?: string;
  label: React.ReactNode;
  value: React.ReactNode;
  /** When provided, renders a compact copy button for this row. */
  copyValue?: string;
  /** Render the value in monospace tabular style (default true). */
  mono?: boolean;
  hint?: React.ReactNode;
}

export interface KeyValueTableProps {
  items: readonly KeyValueRow[];
  dense?: boolean;
  emptyText?: React.ReactNode;
  className?: string;
}

export function KeyValueTable({
  items,
  dense = false,
  emptyText = '暂无数据',
  className,
}: KeyValueTableProps) {
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);

  const handleCopy = React.useCallback(async (rowKey: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(rowKey);
      window.setTimeout(() => {
        setCopiedKey((current) => (current === rowKey ? null : current));
      }, 1600);
    } catch {
      // Ignore clipboard write failures in non-secure environments.
    }
  }, []);

  if (items.length === 0) {
    return (
      <div
        data-slot="key-value-table"
        className={cn(
          'rounded-xl border border-border bg-card px-4 py-6 text-center text-[13px] text-muted-foreground',
          className,
        )}
      >
        {emptyText}
      </div>
    );
  }

  return (
    <div
      data-slot="key-value-table"
      className={cn(
        'overflow-hidden rounded-xl border border-border bg-card divide-y divide-border',
        className,
      )}
    >
      {items.map((item, index) => {
        const rowKey = item.key ?? `${index}`;
        const isMono = item.mono ?? true;
        const isCopied = copiedKey === rowKey;

        return (
          <div
            key={rowKey}
            className={cn(
              'flex items-start justify-between gap-4',
              dense ? 'px-3 py-2' : 'px-4 py-2.5',
            )}
          >
            <div className="min-w-0 shrink-0">
              <div className="text-[12.5px] font-medium text-muted-foreground">{item.label}</div>
              {item.hint ? (
                <div className="mt-0.5 text-[11.5px] text-muted-foreground/75">{item.hint}</div>
              ) : null}
            </div>
            <div className="flex min-w-0 items-center justify-end gap-1.5 text-right">
              <div
                className={cn(
                  'min-w-0 break-all text-foreground',
                  isMono ? 'font-mono text-[12px] tabular' : 'text-[13px]',
                )}
              >
                {item.value}
              </div>
              {item.copyValue !== undefined ? (
                <button
                  type="button"
                  onClick={() => void handleCopy(rowKey, item.copyValue!)}
                  aria-label="复制该字段值"
                  title={isCopied ? '已复制' : '复制'}
                  className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                >
                  {isCopied ? (
                    <Check className="size-3.5 text-primary" strokeWidth={1.75} />
                  ) : (
                    <Copy className="size-3.5" strokeWidth={1.75} />
                  )}
                </button>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

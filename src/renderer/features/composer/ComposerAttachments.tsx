import { AtSign, FileCode2, X } from 'lucide-react';
import type { ComposerQuote } from '@/stores/workspace.store';

// ==============================
// 导出属性契约与引用芯片展示条
// ==============================

/**
 * {@link ComposerAttachments} 组件的输入属性。
 *
 * @internal
 */
export interface ComposerAttachmentsProps {
  /** 从右侧工作区视图回注至输入区的代码选区或文件引用列表。 */
  quotes: readonly ComposerQuote[];
  /** 点击芯片右侧移除按钮时触发的回调，传入对应引用 `id`。 */
  onRemoveQuote: (quoteId: string) => void;
}

/**
 * `[Renderer]` 展示挂载于输入区顶部的代码片段与文件引用芯片栏。
 *
 * @remarks
 * 当 `quotes` 为空时返回 `null` 以保持输入框紧凑；每个引用芯片按 `kind` 区分
 * 代码选区图标（`FileCode2`）与文件图标（`AtSign`），并通过独立移除按钮取消附着。
 *
 * @param props - 组件属性，参见 {@link ComposerAttachmentsProps}
 * @returns 引用芯片栏容器；无附着引用时返回 `null`
 * @internal
 */
export function ComposerAttachments({ quotes, onRemoveQuote }: ComposerAttachmentsProps) {
  if (quotes.length === 0) return null;

  return (
    <div
      data-slot="composer-quote-bar"
      className="flex flex-wrap items-center gap-1.5 border-b border-border/70 px-3 pt-2.5 pb-2"
    >
      {quotes.map((quote) => (
        <span
          key={quote.id}
          data-slot="composer-quote-chip"
          title={quote.filePath}
          className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border bg-secondary/75 px-2 py-0.5 font-mono text-[11.5px] text-foreground"
        >
          {quote.kind === 'code' ? (
            <FileCode2 className="size-3 shrink-0 text-primary" strokeWidth={1.75} />
          ) : (
            <AtSign className="size-3 shrink-0 text-primary" strokeWidth={1.75} />
          )}
          <span className="max-w-[220px] truncate">{quote.label}</span>
          <button
            type="button"
            onClick={() => onRemoveQuote(quote.id)}
            aria-label={`移除引用 ${quote.label}`}
            title="移除引用"
            className="flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            <X className="size-3" strokeWidth={1.75} />
          </button>
        </span>
      ))}
    </div>
  );
}

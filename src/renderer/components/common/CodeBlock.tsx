import * as React from 'react';
import type { LineAnnotation, SelectedLineRange, SupportedLanguages } from '@pierre/diffs';
import { canRenderPierre, PierreBoundary, PierreFile, usePierreOptions } from './pierreDiffConfig';
import { Check, ChevronDown, ChevronUp, Copy } from 'lucide-react';
import { cn } from '@/lib/utils';

// ==============================
// 导出 Props 类型定义
// ==============================

/**
 * `[Renderer]` {@link CodeBlock} 等宽代码块组件属性。
 */
export interface CodeBlockProps {
  /** 要展示的完整源码文本（内部会自动规范化 `\r\n` 并剔除末尾多余空行）。 */
  code: string;

  /** 可选语言标识（展示于顶部栏文件名右侧）。 */
  language?: string;

  /** 可选文件名或相对路径标题。 */
  filename?: string;

  /** 外层已有面包屑时隐藏标题，文件名仍用于识别语法。 */
  hideFilename?: boolean;

  /**
   * 是否在左侧渲染不可选中的行号列。
   *
   * @defaultValue true
   */
  showLineNumbers?: boolean;

  /**
   * 触发长代码块自动折叠的行数阈值（超过该行数时默认折起并显示展开按钮）。
   *
   * @defaultValue 80
   */
  collapseThreshold?: number;

  /**
   * 折叠状态下默认预览展示的起始行数。
   *
   * @defaultValue 24
   */
  collapsedPreviewLines?: number;

  /**
   * 超过折叠阈值时的初始展开状态（非受控初始值，仅在初次挂载时生效）。
   *
   * @defaultValue false
   */
  defaultExpanded?: boolean;

  /**
   * 行号起始编号，常用于代码片段摘录对齐原始文件行号。
   *
   * @defaultValue 1
   */
  startLine?: number;

  /** 覆盖外层卡片容器的额外样式类名。 */
  className?: string;
  onLineSelectionEnd?: (range: SelectedLineRange | null) => void;
  onQuoteLines?: (startLine: number, endLine: number, snippet: string) => void;
}

// ==============================
// 导出代码块组件
// ==============================

/**
 * `[Renderer]` 带文件名顶栏、行号列、一键复制与长文本折叠功能的等宽代码块组件。
 *
 * @remarks
 * - 当有效行数超过 `collapseThreshold`（默认 80 行）时自动截断为 `collapsedPreviewLines`（默认 24 行），
 *   并在底部提供展开/收起切换按钮；
 * - 复制功能调用 `navigator.clipboard.writeText`，在无权限或无头沙盒环境下失败时静默降级不抛异常。
 *
 * @defaultValue `showLineNumbers = true`、`collapseThreshold = 80`、`collapsedPreviewLines = 24`、`defaultExpanded = false`、`startLine = 1`
 *
 * @example
 * ```tsx
 * <CodeBlock
 *   filename="src/main/index.ts"
 *   language="ts"
 *   code={sourceCode}
 *   startLine={10}
 * />
 * ```
 */
export function CodeBlock({
  code,
  language,
  filename,
  hideFilename = false,
  showLineNumbers = true,
  collapseThreshold = 80,
  collapsedPreviewLines = 24,
  defaultExpanded = false,
  startLine = 1,
  className,
  onLineSelectionEnd,
  onQuoteLines,
}: CodeBlockProps) {
  const options = usePierreOptions(showLineNumbers);
  const [range, setRange] = React.useState<SelectedLineRange | null>(null);
  const onSelect = React.useCallback((next: SelectedLineRange | null) => {
    setRange(next);
    onLineSelectionEnd?.(next && { start: next.start + startLine - 1, end: next.end + startLine - 1 });
  }, [onLineSelectionEnd, startLine]);
  React.useEffect(() => setRange(null), [filename, code]);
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
      // 在无头测试环境或非安全上下文中剪贴板 API 可能受限，静默降级忽略异常。
    }
  }, [code]);

  const file = React.useMemo(() => ({
    name: filename ?? `代码.${language ?? 'txt'}`,
    contents: visibleLines.join('\n'), lang: language as SupportedLanguages | undefined,
  }), [filename, language, visibleLines]);
  const fileOptions = React.useMemo(() => ({
    ...options, enableLineSelection: Boolean(onLineSelectionEnd || onQuoteLines),
    onLineSelectionEnd: onSelect,
  }), [options, onLineSelectionEnd, onQuoteLines, onSelect]);
  const annotations: LineAnnotation<unknown>[] = range && onQuoteLines ? [{ lineNumber: Math.max(range.start, range.end), metadata: undefined }] : [];
  const fallback = (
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
  );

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
          {filename && !hideFilename ? (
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

      {canRenderPierre() && startLine === 1 ? (
        <PierreBoundary key={filename} fallback={fallback}>
          <React.Suspense fallback={fallback}>
            <PierreFile file={file} options={fileOptions}
              lineAnnotations={annotations}
              renderAnnotation={() => {
                if (!range || !onQuoteLines) return null;
                const start = Math.min(range.start, range.end);
                const end = Math.max(range.start, range.end);
                return <button type="button" className="m-1 rounded bg-accent px-2 py-1 font-sans text-xs text-primary"
                  onClick={() => {
                    onQuoteLines(start, end, lines.slice(start - 1, end).join('\n'));
                    onSelect(null);
                  }}>引用 L{start}–L{end} 到对话</button>;
              }} />
          </React.Suspense>
        </PierreBoundary>
      ) : fallback}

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

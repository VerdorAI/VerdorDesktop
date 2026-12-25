/**
 * `[Renderer]` 幽篁双模式自适应 Markdown 表格组件（`design/0023` 2026-12-10 定稿）。
 *
 * @remarks
 * - **短文本精简表（`compact`）**：直接以 `<thead>` 起头的清爽横表，零表头上方双层横幅；
 * - **长文本建筑账本分块表（`stacked`）**：开放式上下书脊框线、左缘 `01/02/03` 等宽序槽与重复对齐列标题、
 *   块内仅单根垂直中轴（字段间零横线）、大块间清晰粗横线分隔，彻底解决长文本表格横滚挤成一团的问题；
 * - 表框外右上角轻浮透明微控条提供 `精简表 / 长文分块` 一键切换、复制 Markdown、导出 CSV 与全屏预览。
 */

import * as React from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { Check, Copy, Download, Maximize2, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出类型定义与自动模式判定辅助
// ==============================

/** Markdown 表格两种展示形态：短文本精简表 vs 长文本建筑账本分块表。 */
export type MarkdownTableDisplayMode = 'compact' | 'stacked';

/**
 * `[Renderer]` {@link AdaptiveMarkdownTable} 属性契约。
 */
export interface AdaptiveMarkdownTableProps {
  /** Streamdown / react-markdown 传入的 `<table>` 子节点（`<thead>` / `<tbody>`）。 */
  readonly children?: React.ReactNode;
  /** 是否在表外右上角展示轻量切换与导出微控条（`chat-prose` / `file-reader` 开启）。 */
  readonly showControls?: boolean;
  /** 透传附加在 `<table>` 元素上的类名。 */
  readonly className?: string;
}

/** 触发长文本分块表格的单格视觉宽度阈值（CJK 记 2、ASCII 记 1；76 ≈ 38 汉字或 76 英文字符）。 */
export const STACKED_TABLE_CELL_CHAR_THRESHOLD = 76;
/** 触发长文本分块表格的平均行视觉宽度阈值（140 ≈ 70 汉字，且需多格含长文本）。 */
export const STACKED_TABLE_ROW_CHAR_THRESHOLD = 140;
/** 计入“较长单元格”的视觉宽度门槛（48 ≈ 24 汉字）。 */
const LONG_CELL_VISUAL_WIDTH_MIN = 48;

/** 计算字符串的视觉展示宽度（ASCII 记 1，全角/CJK 记 2），避免把短英文文件名误判为长文本。 */
export function measureTableVisualWidth(text: string): number {
  let width = 0;
  for (let i = 0; i < text.length; i += 1) {
    width += text.charCodeAt(i) <= 0x7f ? 1 : 2;
  }
  return width;
}

/**
 * 根据视觉宽度统计指标判定表格默认展示模式（短表/常规对照表保持精简横表，真正长段落说明表自动切长文分块）。
 */
export function resolveDefaultTableMode(
  maxCellWidth: number,
  avgRowWidth: number,
  colCount = 3,
  longCellCount = 0,
): MarkdownTableDisplayMode {
  if (maxCellWidth >= STACKED_TABLE_CELL_CHAR_THRESHOLD) {
    return 'stacked';
  }
  if (
    colCount >= 3 &&
    avgRowWidth >= STACKED_TABLE_ROW_CHAR_THRESHOLD &&
    longCellCount >= 2
  ) {
    return 'stacked';
  }
  if (colCount >= 6 && avgRowWidth >= 120) {
    return 'stacked';
  }
  return 'compact';
}

// ==============================
// 私有 React 子树解析与序列化辅助
// ==============================

interface AnalyzedTable {
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly defaultMode: MarkdownTableDisplayMode;
  readonly enhancedChildren: React.ReactNode;
}

function extractText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractText).join('');
  }
  if (React.isValidElement<{ readonly children?: React.ReactNode }>(node)) {
    return extractText(node.props.children);
  }
  return '';
}

function getElementTag(node: React.ReactNode): string | null {
  if (!React.isValidElement(node)) return null;
  if (typeof node.type === 'string') return node.type.toLowerCase();
  const props = node.props as {
    readonly 'data-streamdown'?: unknown;
    readonly node?: { readonly tagName?: unknown };
  };
  if (typeof props.node?.tagName === 'string') {
    return props.node.tagName.toLowerCase();
  }
  const sd = typeof props['data-streamdown'] === 'string' ? props['data-streamdown'] : '';
  if (sd === 'table-header') return 'thead';
  if (sd === 'table-body') return 'tbody';
  if (sd === 'table-row') return 'tr';
  if (sd === 'table-header-cell') return 'th';
  if (sd === 'table-cell') return 'td';
  return null;
}

function analyzeAndEnhanceTableChildren(children: React.ReactNode): AnalyzedTable {
  const headers: string[] = [];
  const rows: string[][] = [];
  let maxCellWidth = 0;
  let totalRowWidth = 0;
  let longCellCount = 0;

  // 第一遍：收集 <thead> 中的列标题文本
  React.Children.forEach(children, (section) => {
    if (getElementTag(section) !== 'thead') return;
    if (!React.isValidElement<{ readonly children?: React.ReactNode }>(section)) return;
    React.Children.forEach(section.props.children, (row) => {
      if (getElementTag(row) !== 'tr') return;
      if (!React.isValidElement<{ readonly children?: React.ReactNode }>(row)) return;
      if (headers.length > 0) return;
      React.Children.forEach(row.props.children, (cell) => {
        const tag = getElementTag(cell);
        if (tag === 'th' || tag === 'td') {
          headers.push(extractText(cell).trim());
        }
      });
    });
  });

  // 第二遍：遍历 <tbody>，按视觉宽度统计文本密度并为每个 <td> 注入 data-label 与 .verdor-table-cell-body 包裹
  const enhancedChildren = React.Children.map(children, (section) => {
    if (getElementTag(section) !== 'tbody') return section;
    if (!React.isValidElement<{ readonly children?: React.ReactNode }>(section)) return section;

    const enhancedRows = React.Children.map(section.props.children, (row) => {
      if (getElementTag(row) !== 'tr') return row;
      if (!React.isValidElement<{ readonly children?: React.ReactNode }>(row)) return row;

      const rowValues: string[] = [];
      let rowWidth = 0;
      let colIdx = 0;
      const enhancedCells = React.Children.map(row.props.children, (cell) => {
        const tag = getElementTag(cell);
        if (tag !== 'td' && tag !== 'th') return cell;
        if (!React.isValidElement<{ readonly children?: React.ReactNode }>(cell)) return cell;

        const label = headers[colIdx] ?? '';
        const text = extractText(cell).trim();
        const cellWidth = measureTableVisualWidth(text);
        rowValues.push(text);
        rowWidth += cellWidth;
        if (cellWidth > maxCellWidth) {
          maxCellWidth = cellWidth;
        }
        if (cellWidth >= LONG_CELL_VISUAL_WIDTH_MIN) {
          longCellCount += 1;
        }
        colIdx += 1;

        return React.cloneElement(
          cell as React.ReactElement<Record<string, unknown>>,
          { 'data-label': label },
          <span className="verdor-table-cell-body">{cell.props.children}</span>,
        );
      });

      totalRowWidth += rowWidth;
      rows.push(rowValues);

      return React.cloneElement(row, undefined, enhancedCells);
    });

    return React.cloneElement(section, undefined, enhancedRows);
  });

  const avgRowWidth = rows.length > 0 ? totalRowWidth / rows.length : 0;
  const defaultMode =
    headers.length > 0 && rows.length > 0
      ? resolveDefaultTableMode(maxCellWidth, avgRowWidth, headers.length, longCellCount)
      : 'compact';

  return {
    headers,
    rows,
    defaultMode,
    enhancedChildren,
  };
}

function serializeTableAsMarkdown(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): string {
  const escapePipe = (value: string) => value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  const lines: string[] = [];
  if (headers.length > 0) {
    lines.push(`| ${headers.map(escapePipe).join(' | ')} |`);
    lines.push(`| ${headers.map(() => '---').join(' | ')} |`);
  }
  for (const row of rows) {
    lines.push(`| ${row.map(escapePipe).join(' | ')} |`);
  }
  return lines.join('\n');
}

function serializeTableAsCsv(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): string {
  const escapeCell = (value: string) => `"${value.replace(/"/g, '""')}"`;
  const lines: string[] = [];
  if (headers.length > 0) {
    lines.push(headers.map(escapeCell).join(','));
  }
  for (const row of rows) {
    lines.push(row.map(escapeCell).join(','));
  }
  return lines.join('\n');
}

function triggerCsvDownload(csv: string): void {
  if (typeof URL.createObjectURL !== 'function' || typeof document === 'undefined') return;
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = 'verdor-table.csv';
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

// ==============================
// 导出双模式自适应表格组件
// ==============================

/**
 * `[Renderer]` 支持短文本「精简表」与长文本「建筑账本分块表」自适应双模式的统一 Markdown 表格组件。
 */
export const AdaptiveMarkdownTable = React.memo(function AdaptiveMarkdownTable({
  children,
  showControls = true,
  className,
}: AdaptiveMarkdownTableProps) {
  const analyzed = React.useMemo(() => analyzeAndEnhanceTableChildren(children), [children]);
  const [userMode, setUserMode] = React.useState<MarkdownTableDisplayMode | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [fullscreenOpen, setFullscreenOpen] = React.useState(false);

  const copiedTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const modalWasOpenRef = React.useRef(false);

  const effectiveMode = userMode ?? analyzed.defaultMode;
  const canToggleStacked = analyzed.headers.length > 0 && analyzed.rows.length > 0;

  const syncModalOcclusion = React.useCallback((nextOpen: boolean) => {
    if (modalWasOpenRef.current !== nextOpen) {
      modalWasOpenRef.current = nextOpen;
      useUiStore.getState().adjustModalOpenCount(nextOpen ? 1 : -1);
    }
  }, []);

  const handleFullscreenChange = React.useCallback(
    (nextOpen: boolean) => {
      setFullscreenOpen(nextOpen);
      syncModalOcclusion(nextOpen);
    },
    [syncModalOcclusion],
  );

  React.useEffect(() => {
    return () => {
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
      if (modalWasOpenRef.current) {
        modalWasOpenRef.current = false;
        useUiStore.getState().adjustModalOpenCount(-1);
      }
    };
  }, []);

  const handleCopy = React.useCallback(async () => {
    try {
      const md = serializeTableAsMarkdown(analyzed.headers, analyzed.rows);
      await navigator.clipboard.writeText(md);
      setCopied(true);
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      // 无头测试环境或剪贴板受限时静默降级
    }
  }, [analyzed.headers, analyzed.rows]);

  const handleExportCsv = React.useCallback(() => {
    const csv = serializeTableAsCsv(analyzed.headers, analyzed.rows);
    triggerCsvDownload(csv);
  }, [analyzed.headers, analyzed.rows]);

  const tableElement = (
    <table data-streamdown="table" className={cn('w-full border-collapse', className)}>
      {analyzed.enhancedChildren}
    </table>
  );

  return (
    <div
      data-slot="markdown-table"
      data-streamdown="table-wrapper"
      data-table-mode={effectiveMode}
      className="my-3.5 flex flex-col"
    >
      {showControls ? (
        <div className="flex items-center justify-end gap-1 pb-1.5 select-none">
          {canToggleStacked ? (
            <div className="mr-1.5 inline-flex items-center gap-1 text-[11px]">
              <button
                type="button"
                onClick={() => setUserMode('compact')}
                aria-pressed={effectiveMode === 'compact'}
                className={cn(
                  'rounded px-1 py-0.5 tx-fast cursor-pointer',
                  effectiveMode === 'compact'
                    ? 'font-medium text-emphasis'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                精简表
              </button>
              <span className="text-border" aria-hidden="true">/</span>
              <button
                type="button"
                onClick={() => setUserMode('stacked')}
                aria-pressed={effectiveMode === 'stacked'}
                className={cn(
                  'rounded px-1 py-0.5 tx-fast cursor-pointer',
                  effectiveMode === 'stacked'
                    ? 'font-medium text-emphasis'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                长文分块
              </button>
            </div>
          ) : null}

          <button
            type="button"
            onClick={() => void handleCopy()}
            title="复制表格"
            aria-label="复制表格"
            className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            {copied ? (
              <Check className="size-3.5 text-emphasis" strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <Copy className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            title="导出表格"
            aria-label="导出表格"
            className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            <Download className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => handleFullscreenChange(true)}
            title="全屏查看"
            aria-label="全屏查看"
            className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            <Maximize2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      ) : null}

      <div data-slot="markdown-table-card">{tableElement}</div>

      <Dialog.Root open={fullscreenOpen} onOpenChange={handleFullscreenChange}>
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-[var(--z-modal)] bg-background/85 transition-opacity duration-150 ease-out" />
          <Dialog.Popup
            data-slot="markdown-table-fullscreen-dialog"
            className="fixed inset-6 z-[var(--z-modal)] flex flex-col overflow-hidden rounded-2xl border border-border bg-card text-foreground shadow-lg outline-none"
          >
            <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5 select-none">
              <Dialog.Title className="text-[13px] font-medium text-foreground">
                表格全屏查看
              </Dialog.Title>
              <div className="flex items-center gap-1.5">
                {canToggleStacked ? (
                  <div className="mr-1 inline-flex items-center gap-1 text-[11.5px]">
                    <button
                      type="button"
                      onClick={() => setUserMode('compact')}
                      className={cn(
                        'rounded px-1.5 py-0.5 tx-fast cursor-pointer',
                        effectiveMode === 'compact'
                          ? 'font-medium text-emphasis'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      精简表
                    </button>
                    <span className="text-border" aria-hidden="true">/</span>
                    <button
                      type="button"
                      onClick={() => setUserMode('stacked')}
                      className={cn(
                        'rounded px-1.5 py-0.5 tx-fast cursor-pointer',
                        effectiveMode === 'stacked'
                          ? 'font-medium text-emphasis'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      长文分块
                    </button>
                  </div>
                ) : null}
                <Dialog.Close
                  className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                  aria-label="关闭全屏查看"
                >
                  <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
                </Dialog.Close>
              </div>
            </div>
            <div className="verdor-markdown min-h-0 flex-1 overflow-auto p-6">
              <div data-slot="markdown-table" data-table-mode={effectiveMode}>
                <div data-slot="markdown-table-card">{tableElement}</div>
              </div>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
});

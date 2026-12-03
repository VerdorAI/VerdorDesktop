import * as React from 'react';
import type { DiffLineAnnotation, MergeConflictActionPayload, SelectedLineRange } from '@pierre/diffs';
import { canRenderPierre, PierreBoundary, PierreConflict, PierrePatch, usePierreOptions } from './pierreDiffConfig';
import { Columns2, Rows2 } from 'lucide-react';
import { cn } from '@/lib/utils';

// ==============================
// 导出差异数据结构、解析函数与 Props
// ==============================

/**
 * `[Renderer]` 单行 Unified Diff 语义类型枚举。
 */
export type DiffLineKind = 'hunk' | 'add' | 'del' | 'context' | 'meta';

/**
 * `[Renderer]` 解析后的单条代码差异行结构。
 */
export interface DiffLine {
  /** 该行的差异类别。 */
  kind: DiffLineKind;

  /** 剥离首字符 `+` / `-` / ` ` 前缀后的纯行文本内容（`hunk` 与 `meta` 保留原文）。 */
  content: string;

  /** 变更前旧文件中的行号（仅 `'del'` 与 `'context'` 行且存在有效块头时提供）。 */
  oldLine?: number;

  /** 变更后新文件中的行号（仅 `'add'` 与 `'context'` 行且存在有效块头时提供）。 */
  newLine?: number;
}

/**
 * `[Renderer]` Unified Diff 字符串解析结果汇总。
 */
export interface ParsedDiffResult {
  /** 按原始顺序解析出的所有差异行集合（包含 `meta` 与 `hunk` 头部）。 */
  lines: DiffLine[];

  /** 累计新增行数量（`kind === 'add'`）。 */
  additions: number;

  /** 累计删除行数量（`kind === 'del'`）。 */
  deletions: number;
}

/**
 * `[Renderer]` {@link parseUnifiedDiff} 解析区块头正则（匹配 `@@ -old,+new @@`）。
 */
const HUNK_HEADER_RE = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/;

/**
 * `[Renderer]` 解析标准 Unified Diff 补丁文本为结构化差异行列表与增删统计。
 *
 * @remarks
 * 会自动统一 `\r\n` 换行符并跳过末尾孤立空行；识别 `diff --git`、`index`、`--- `、`+++ ` 为 `'meta'`，
 * 识别 `@@ ... @@` 块头为 `'hunk'` 并据此递推后续每行的新旧行号。
 *
 * @param patch - 原始 Unified Diff 字符串
 * @returns 结构化的行数组及总新增/删除行数统计
 */
export function parseUnifiedDiff(patch: string): ParsedDiffResult {
  const rawLines = patch.replace(/\r\n/g, '\n').split('\n');
  const lines: DiffLine[] = [];
  let additions = 0;
  let deletions = 0;
  let oldLine = 0;
  let newLine = 0;

  for (let i = 0; i < rawLines.length; i += 1) {
    const raw = rawLines[i];
    if (raw === '' && i === rawLines.length - 1) continue;

    if (
      raw.startsWith('diff --git ') ||
      raw.startsWith('index ') ||
      raw.startsWith('--- ') ||
      raw.startsWith('+++ ')
    ) {
      lines.push({ kind: 'meta', content: raw });
      continue;
    }

    const hunkMatch = HUNK_HEADER_RE.exec(raw);
    if (hunkMatch) {
      oldLine = Number.parseInt(hunkMatch[1], 10);
      newLine = Number.parseInt(hunkMatch[2], 10);
      lines.push({ kind: 'hunk', content: raw });
      continue;
    }

    if (raw.startsWith('+')) {
      additions += 1;
      lines.push({ kind: 'add', content: raw.slice(1), newLine: newLine || undefined });
      if (newLine > 0) newLine += 1;
    } else if (raw.startsWith('-')) {
      deletions += 1;
      lines.push({ kind: 'del', content: raw.slice(1), oldLine: oldLine || undefined });
      if (oldLine > 0) oldLine += 1;
    } else if (raw.startsWith(' ')) {
      lines.push({
        kind: 'context',
        content: raw.slice(1),
        oldLine: oldLine || undefined,
        newLine: newLine || undefined,
      });
      if (oldLine > 0) oldLine += 1;
      if (newLine > 0) newLine += 1;
    } else {
      lines.push({ kind: 'context', content: raw });
    }
  }

  return { lines, additions, deletions };
}

/**
 * `[Renderer]` {@link DiffViewer} 代码变更对比视图组件属性。
 */
export interface DiffViewerProps {
  /** 可选目标文件路径，显示于组件顶栏左侧；省略且需渲染顶栏时显示 `'变更差异'`。 */
  filePath?: string;

  /**
   * 原始 Unified Diff 补丁文本；当未传入 {@link DiffViewerProps.lines | lines} 时自动解析。
   *
   * @defaultValue ''
   */
  diff?: string;

  /** 预解析完成的差异行集合；提供时优先使用且不再解析 `diff`。 */
  lines?: readonly DiffLine[];

  /** 显式覆盖顶栏展示的新增行数统计；省略时基于当前差异行自动汇总。 */
  additions?: number;

  /** 显式覆盖顶栏展示的删除行数统计；省略时基于当前差异行自动汇总。 */
  deletions?: number;

  /**
   * 视图布局模式：`'unified'`（统一单栏）或 `'split'`（左右双栏对比）。
   * 作为初始视图模式的同时，当外部变更该属性时会同步重置内部切换态。
   *
   * @defaultValue 'unified'
   */
  mode?: 'unified' | 'split';

  /**
   * 是否在顶栏右侧展示单栏 / 双栏视图切换按钮组。
   *
   * @defaultValue false
   */
  showModeToggle?: boolean;

  /**
   * 是否显示新旧文件行号列。
   *
   * @defaultValue true
   */
  showLineNumbers?: boolean;

  /** 差异内容区最大滚动高度（数字像素值或 CSS 长度字符串）。 */
  maxHeight?: number | string;
  hideHeader?: boolean;
  conflictContent?: string;
  onMergeConflictAction?: (action: MergeConflictActionPayload) => void;
  onLineSelectionEnd?: (range: SelectedLineRange | null) => void;
  selectedLines?: SelectedLineRange | null;
  lineAnnotations?: DiffLineAnnotation<unknown>[];
  renderAnnotation?: (annotation: DiffLineAnnotation<unknown>) => React.ReactNode;
  annotationCSS?: string;

  /** 覆盖外层卡片容器的额外样式类名。 */
  className?: string;
}

// ==============================
// 私有双栏配对算法与样式映射
// ==============================

// 双栏对比模式下的单行配对结构。
interface SplitRow {
  left?: DiffLine;    // 左侧旧文件对应行（上下文或删除行）
  right?: DiffLine;   // 右侧新文件对应行（上下文或新增行）
  fullRow?: DiffLine; // 通栏占满的区块头（hunk）行
}

// 将线性差异行重组为双栏并排视图行序列，连续的删除块与新增块按索引一一配对。
function buildSplitRows(lines: readonly DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const current = lines[i];
    if (current.kind === 'hunk' || current.kind === 'meta') {
      rows.push({ fullRow: current });
      i += 1;
      continue;
    }
    if (current.kind === 'context') {
      rows.push({ left: current, right: current });
      i += 1;
      continue;
    }
    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (i < lines.length && lines[i].kind === 'del') {
      dels.push(lines[i]);
      i += 1;
    }
    while (i < lines.length && lines[i].kind === 'add') {
      adds.push(lines[i]);
      i += 1;
    }
    const maxLen = Math.max(dels.length, adds.length);
    for (let k = 0; k < maxLen; k += 1) {
      rows.push({ left: dels[k], right: adds[k] });
    }
  }
  return rows;
}

// 解析增删行对应的 CSS 主题变量背景与前景色。
const lineBgStyle = (kind?: DiffLineKind): React.CSSProperties | undefined => {
  if (kind === 'add') {
    return { backgroundColor: 'var(--diff-add-bg)', color: 'var(--diff-add-fg)' };
  }
  if (kind === 'del') {
    return { backgroundColor: 'var(--diff-del-bg)', color: 'var(--diff-del-fg)' };
  }
  return undefined;
};

// ==============================
// 导出代码差异查看器组件
// ==============================

/**
 * `[Renderer]` 支持统一单栏（Unified）与双栏对比（Split）的代码差异查看组件。
 *
 * @remarks
 * - 自动过滤 `'meta'` 元数据行仅保留 `hunk`、`add`、`del` 与 `context`；
 * - 组件在挂载时采用 `mode` 初始化视图状态，并允许用户通过内置切换按钮临时切换，
 *   但当外部 `mode` prop 发生改变时会同步重置回外部指定值；
 * - 无差异行时展示中文空状态提示文案 `'暂无可展示的代码差异'`。
 *
 * @defaultValue `diff = ''`、`mode = 'unified'`、`showModeToggle = false`、`showLineNumbers = true`
 *
 * @example
 * ```tsx
 * <DiffViewer
 *   filePath="src/renderer/app/App.tsx"
 *   diff={gitDiffPatch}
 *   showModeToggle
 *   maxHeight={420}
 * />
 * ```
 */
export function DiffViewer({
  filePath,
  diff = '',
  lines: providedLines,
  additions: providedAdditions,
  deletions: providedDeletions,
  mode: initialMode = 'unified',
  showModeToggle = false,
  showLineNumbers = true,
  maxHeight,
  hideHeader = false,
  conflictContent,
  onMergeConflictAction,
  onLineSelectionEnd,
  selectedLines,
  lineAnnotations,
  renderAnnotation,
  annotationCSS,
  className,
}: DiffViewerProps) {
  const pierreOptions = usePierreOptions(showLineNumbers, annotationCSS);
  const [mode, setMode] = React.useState<'unified' | 'split'>(initialMode);

  React.useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  const parsed = React.useMemo(() => {
    if (providedLines) {
      let adds = 0;
      let dels = 0;
      for (const l of providedLines) {
        if (l.kind === 'add') adds += 1;
        else if (l.kind === 'del') dels += 1;
      }
      return { lines: providedLines, additions: adds, deletions: dels };
    }
    return parseUnifiedDiff(diff);
  }, [diff, providedLines]);

  const additions = providedAdditions ?? parsed.additions;
  const deletions = providedDeletions ?? parsed.deletions;
  const visibleLines = React.useMemo(
    () => parsed.lines.filter((l) => l.kind !== 'meta'),
    [parsed.lines],
  );
  const splitRows = React.useMemo(
    () => (mode === 'split' ? buildSplitRows(visibleLines) : []),
    [mode, visibleLines],
  );

  const diffOptions = React.useMemo(() => ({
    ...pierreOptions, diffStyle: mode, enableLineSelection: Boolean(onLineSelectionEnd),
    onLineSelectionEnd, hunkSeparators: 'line-info' as const,
  }), [pierreOptions, mode, onLineSelectionEnd]);
  const annotationProps = { lineAnnotations, renderAnnotation, selectedLines };
  const canRender = !providedLines && canRenderPierre() && (Boolean(conflictContent) ||
    (visibleLines.some((line) => line.kind === 'hunk') && !/^@@@/m.test(diff)));
  // git --no-index 可能在补丁前添加提示行，Pierre 只接收单文件补丁。
  const patchStart = diff.indexOf('diff --git ');
  const patch = patchStart < 0 ? diff : diff.slice(patchStart);
  const highlighted = conflictContent ? (
    <PierreConflict
      file={{ name: filePath ?? 'conflict.txt', contents: conflictContent }}
      options={diffOptions}
      {...annotationProps}
      renderMergeConflictUtility={(action) => onMergeConflictAction && (
        <div className="flex flex-wrap gap-2 px-2 py-1 text-xs">
          {([['current', '采用当前变更'], ['incoming', '采用传入变更'], ['both', '保留双方变更']] as const)
            .map(([resolution, label]) => (
              <button className="rounded bg-accent px-2 py-1" key={resolution} type="button"
                onClick={() => onMergeConflictAction({ resolution, conflict: action.conflict })}>{label} · 批注</button>
            ))}
        </div>
      )}
    />
  ) : <PierrePatch patch={patch} options={diffOptions} {...annotationProps} />;

  return (
    <div
      data-slot="diff-viewer"
      className={cn(
        hideHeader ? 'min-w-0 text-foreground' : 'overflow-hidden rounded-xl border border-border bg-card text-foreground',
        className,
      )}
    >
      {!hideHeader && (filePath || showModeToggle || additions > 0 || deletions > 0) ? (
        <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/50 px-3 py-2 text-[12.5px]">
          <span className="truncate font-mono font-medium text-foreground">
            {filePath ?? '变更差异'}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-[12px] font-medium tabular">
              <span className="text-primary">+{additions}</span>
              <span className="text-destructive">-{deletions}</span>
            </span>
            {showModeToggle ? (
              <div className="inline-flex rounded-md bg-muted p-0.5">
                <button
                  type="button"
                  onClick={() => setMode('unified')}
                  aria-label="统一视图"
                  title="统一视图"
                  className={cn(
                    'flex size-6 items-center justify-center rounded tx-fast cursor-pointer',
                    mode === 'unified'
                      ? 'bg-card text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Rows2 className="size-3.5" strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  onClick={() => setMode('split')}
                  aria-label="双栏对比"
                  title="双栏对比"
                  className={cn(
                    'flex size-6 items-center justify-center rounded tx-fast cursor-pointer',
                    mode === 'split'
                      ? 'bg-card text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Columns2 className="size-3.5" strokeWidth={1.75} />
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      <div
        className="overflow-auto py-1.5 font-mono text-[12px] leading-[1.65]"
        style={maxHeight !== undefined ? { maxHeight } : undefined}
      >
        {canRender ? (
          <PierreBoundary key={patch + Boolean(conflictContent)} fallback={<pre className="px-3">{conflictContent ?? diff}</pre>}>
            <React.Suspense fallback={<pre className="px-3">{conflictContent ?? diff}</pre>}>{highlighted}</React.Suspense>
          </PierreBoundary>
        ) : visibleLines.length === 0 ? (
          <div className="px-3 py-4 text-center font-sans text-[12.5px] text-muted-foreground">
            暂无可展示的代码差异
          </div>
        ) : mode === 'unified' ? (
          <table className="w-full border-collapse">
            <tbody>
              {visibleLines.map((line, idx) => {
                if (line.kind === 'hunk') {
                  return (
                    <tr key={`h-${idx}`} className="bg-muted/35 text-muted-foreground">
                      <td
                        colSpan={showLineNumbers ? 3 : 2}
                        className="px-3 py-0.5 text-[11.5px] select-none"
                      >
                        {line.content}
                      </td>
                    </tr>
                  );
                }
                const prefix = line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' ';
                return (
                  <tr key={`u-${idx}`} style={lineBgStyle(line.kind)}>
                    {showLineNumbers ? (
                      <>
                        <td className="w-[1%] min-w-[3.2ch] select-none px-2 text-right text-[11px] opacity-60 tabular">
                          {line.oldLine ?? ''}
                        </td>
                        <td className="w-[1%] min-w-[3.2ch] select-none px-2 text-right text-[11px] opacity-60 tabular">
                          {line.newLine ?? ''}
                        </td>
                      </>
                    ) : null}
                    <td className="w-[1%] select-none pl-2 pr-1 text-center opacity-80">
                      {prefix}
                    </td>
                    <td className="pr-3 whitespace-pre">{line.content || ' '}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <table className="w-full table-fixed border-collapse">
            <tbody>
              {splitRows.map((row, idx) => {
                if (row.fullRow) {
                  return (
                    <tr key={`sh-${idx}`} className="bg-muted/35 text-muted-foreground">
                      <td colSpan={2} className="px-3 py-0.5 text-[11.5px] select-none">
                        {row.fullRow.content}
                      </td>
                    </tr>
                  );
                }
                return (
                  <tr key={`sr-${idx}`}>
                    <td
                      className="w-1/2 border-r border-border/60 align-top"
                      style={lineBgStyle(row.left?.kind)}
                    >
                      <div className="flex">
                        {showLineNumbers ? (
                          <span className="w-[4ch] shrink-0 select-none px-2 text-right text-[11px] opacity-60 tabular">
                            {row.left?.oldLine ?? ''}
                          </span>
                        ) : null}
                        <span className="w-4 shrink-0 select-none text-center opacity-80">
                          {row.left?.kind === 'del' ? '-' : ' '}
                        </span>
                        <span className="min-w-0 flex-1 overflow-x-auto pr-2 whitespace-pre">
                          {row.left?.content ?? ' '}
                        </span>
                      </div>
                    </td>
                    <td className="w-1/2 align-top" style={lineBgStyle(row.right?.kind)}>
                      <div className="flex">
                        {showLineNumbers ? (
                          <span className="w-[4ch] shrink-0 select-none px-2 text-right text-[11px] opacity-60 tabular">
                            {row.right?.newLine ?? ''}
                          </span>
                        ) : null}
                        <span className="w-4 shrink-0 select-none text-center opacity-80">
                          {row.right?.kind === 'add' ? '+' : ' '}
                        </span>
                        <span className="min-w-0 flex-1 overflow-x-auto pr-2 whitespace-pre">
                          {row.right?.content ?? ' '}
                        </span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

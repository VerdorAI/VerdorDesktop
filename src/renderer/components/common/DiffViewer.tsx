import * as React from 'react';
import { Columns2, Rows2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  computeInlineDiffRange,
  parseMergeConflictDocument,
  type DiffLineAnnotation,
  type MergeConflictActionPayload,
  type MergeConflictRegion,
  type SelectedLineRange,
} from './diffTypes';
import {
  canRenderPierre,
  PierreBoundary,
  PierreConflict,
  PierrePatch,
  usePierreOptions,
} from './pierreDiffConfig';
import {
  renderHighlightedLineSpans,
  useHighlightedCodeLines,
  type HighlightedCodeSpan,
} from './useHighlightedCodeLines';

// ==============================
// 导出差异数据结构、解析函数与 Props
// ==============================

export type {
  DiffLineAnnotation,
  LineAnnotation,
  MergeConflictActionPayload,
  MergeConflictRegion,
  MergeConflictResolution,
  SelectedLineRange,
} from './diffTypes';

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
    const raw = rawLines[i] ?? '';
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
      oldLine = Number.parseInt(hunkMatch[1]!, 10);
      newLine = Number.parseInt(hunkMatch[2]!, 10);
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
 * `[Renderer]` 将任意 Unified Diff 补丁归一化为 `@pierre/diffs` 可解析的单文件补丁文本。
 *
 * @remarks
 * - 若补丁包含 `diff --git `（例如 `git --no-index` 前带提示行），自动自首个 `diff --git ` 处截取；
 * - 若补丁仅含 `@@ ... @@` 块头而缺少 `--- ` / `+++ ` 文件头，则自动依据 `filePath` 补全标准头，
 *   确保 `@pierre/diffs` 可稳定解析并正确匹配语法高亮语言。
 */
export function normalizePatchForPierre(diff: string, filePath?: string): string {
  const normalized = diff.replace(/\r\n/g, '\n');
  const gitStart = normalized.indexOf('diff --git ');
  const sliced = gitStart >= 0 ? normalized.slice(gitStart) : normalized;
  if (/^--- /m.test(sliced) && /^\+\+\+ /m.test(sliced)) {
    return sliced;
  }
  if (!/^@@ /m.test(sliced)) {
    return sliced;
  }
  const safeName = (filePath?.trim() || 'diff.txt').replace(/^\/+/, '');
  return `diff --git a/${safeName} b/${safeName}\n--- a/${safeName}\n+++ b/${safeName}\n${sliced}`;
}

/**
 * `[Renderer]` {@link DiffViewer} 代码变更对比视图组件属性。
 */
export interface DiffViewerProps {
  /** 可选目标文件路径，显示于组件顶栏左侧并用于统一 Lezer 语言识别；省略且需渲染顶栏时显示 `'变更差异'`。 */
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

  /** 是否开启代码行自动换行。 @defaultValue `false` */
  wrapLines?: boolean;

  /** 差异内容区最大滚动高度（数字像素值或 CSS 长度字符串）。 */
  maxHeight?: number | string;
  hideHeader?: boolean;
  conflictContent?: string;
  onMergeConflictAction?: (action: MergeConflictActionPayload) => void;
  onLineSelectionEnd?: (range: SelectedLineRange | null) => void;
  selectedLines?: SelectedLineRange | null;
  lineAnnotations?: DiffLineAnnotation<unknown>[];
  renderAnnotation?: (annotation: DiffLineAnnotation<unknown>) => React.ReactNode;
  /** 传入 `@pierre/diffs` Shadow DOM 的附加样式（例如审阅批注行的左侧与背景高亮规则）。 */
  annotationCSS?: string;

  /** 覆盖外层卡片容器的额外样式类名。 */
  className?: string;
}

// ==============================
// 私有双栏配对、行内差异与批注索引辅助
// ==============================

interface IndexedDiffLine {
  readonly line: DiffLine;
  readonly visibleIndex: number;
}

interface SplitRow {
  readonly left?: IndexedDiffLine;
  readonly right?: IndexedDiffLine;
  readonly fullRow?: IndexedDiffLine;
}

function buildSplitRows(lines: readonly DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const current = lines[i]!;
    if (current.kind === 'hunk' || current.kind === 'meta') {
      rows.push({ fullRow: { line: current, visibleIndex: i } });
      i += 1;
      continue;
    }
    if (current.kind === 'context') {
      const entry = { line: current, visibleIndex: i };
      rows.push({ left: entry, right: entry });
      i += 1;
      continue;
    }
    const dels: IndexedDiffLine[] = [];
    const adds: IndexedDiffLine[] = [];
    while (i < lines.length && lines[i]!.kind === 'del') {
      dels.push({ line: lines[i]!, visibleIndex: i });
      i += 1;
    }
    while (i < lines.length && lines[i]!.kind === 'add') {
      adds.push({ line: lines[i]!, visibleIndex: i });
      i += 1;
    }
    const maxLen = Math.max(dels.length, adds.length);
    for (let k = 0; k < maxLen; k += 1) {
      rows.push({ left: dels[k], right: adds[k] });
    }
  }
  return rows;
}

interface InlineDiffEmphasis {
  readonly start: number;
  readonly end: number;
  readonly className: string;
}

function computeInlineEmphasisByVisibleIndex(
  lines: readonly DiffLine[],
): ReadonlyMap<number, InlineDiffEmphasis> {
  const map = new Map<number, InlineDiffEmphasis>();
  let i = 0;
  while (i < lines.length) {
    if (lines[i]!.kind !== 'del') {
      i += 1;
      continue;
    }
    const delIndices: number[] = [];
    while (i < lines.length && lines[i]!.kind === 'del') {
      delIndices.push(i);
      i += 1;
    }
    const addIndices: number[] = [];
    while (i < lines.length && lines[i]!.kind === 'add') {
      addIndices.push(i);
      i += 1;
    }
    const pairCount = Math.min(delIndices.length, addIndices.length);
    for (let k = 0; k < pairCount; k += 1) {
      const delIdx = delIndices[k]!;
      const addIdx = addIndices[k]!;
      const range = computeInlineDiffRange(lines[delIdx]!.content, lines[addIdx]!.content);
      if (!range) continue;
      if (range.oldEnd > range.oldStart) {
        map.set(delIdx, {
          start: range.oldStart,
          end: range.oldEnd,
          className: 'verdor-diff-inline-del',
        });
      }
      if (range.newEnd > range.newStart) {
        map.set(addIdx, {
          start: range.newStart,
          end: range.newEnd,
          className: 'verdor-diff-inline-add',
        });
      }
    }
  }
  return map;
}

const lineBgStyle = (kind?: DiffLineKind): React.CSSProperties | undefined => {
  if (kind === 'add') {
    return { backgroundColor: 'var(--diff-add-bg)' };
  }
  if (kind === 'del') {
    return { backgroundColor: 'var(--diff-del-bg)' };
  }
  return undefined;
};

function isLineInRange(
  lineNo: number | undefined,
  side: 'deletions' | 'additions',
  range: SelectedLineRange | null | undefined,
): boolean {
  if (!range || lineNo === undefined) return false;
  const rangeSide = range.side ?? 'additions';
  if (rangeSide !== side) return false;
  const lo = Math.min(range.start, range.end);
  const hi = Math.max(range.start, range.end);
  return lineNo >= lo && lineNo <= hi;
}

interface AnnotationMetaRange {
  readonly startLine?: number;
  readonly endLine?: number;
}

function buildAnnotatedLineSets(
  annotations: readonly DiffLineAnnotation<unknown>[] | undefined,
): {
  readonly additions: ReadonlySet<number>;
  readonly deletions: ReadonlySet<number>;
  readonly byKey: ReadonlyMap<string, readonly DiffLineAnnotation<unknown>[]>;
} {
  const additions = new Set<number>();
  const deletions = new Set<number>();
  const byKey = new Map<string, DiffLineAnnotation<unknown>[]>();
  if (!annotations?.length) {
    return { additions, deletions, byKey };
  }

  for (const ann of annotations) {
    const side = ann.side ?? 'additions';
    const key = `${side}:${ann.lineNumber}`;
    const list = byKey.get(key) ?? [];
    list.push(ann);
    byKey.set(key, list);

    const targetSet = side === 'deletions' ? deletions : additions;
    const meta = ann.metadata as AnnotationMetaRange | null | undefined;
    const start =
      typeof meta?.startLine === 'number' && Number.isInteger(meta.startLine)
        ? meta.startLine
        : ann.lineNumber;
    const end =
      typeof meta?.endLine === 'number' && Number.isInteger(meta.endLine)
        ? Math.min(meta.endLine, start + 3000)
        : ann.lineNumber;
    const lo = Math.min(start, end);
    const hi = Math.max(start, end);
    for (let ln = lo; ln <= hi; ln += 1) {
      targetSet.add(ln);
    }
  }
  return { additions, deletions, byKey };
}

// ==============================
// 导出代码差异与合并冲突查看器组件
// ==============================

/**
 * `[Renderer]` 支持统一单栏（Unified）、双栏对比（Split）与 Git 合并冲突解决的代码差异查看组件。
 *
 * @remarks
 * - **主渲染引擎（`@pierre/diffs`，BUG 0149 / `spec/0011`）**：在支持 Custom Elements 与 Shadow DOM 的浏览器运行时，
 *   自动通过 `pierreDiffConfig.tsx` 单点懒加载 `@pierre/diffs`（`PatchDiff` / `UnresolvedFile`），
 *   保留原库的多处词级行内差异强调（`word-alt`）、对齐分栏、折叠 hunk 展开与冲突解决交互，
 *   并以 Verdor 双主题语义色盘（`--syn-*`、`--primary`、`--destructive`、`--verdor-lapis`、`--review`）全量配对；
 * - **兜底与 SSR 降级**：当处于无 Shadow DOM 环境（如 SSR/Node 单测）、传入预解析 `lines`、
 *   遇到合并补丁（`@@@`）或异步分包尚在加载时，无缝降级至内置 Lezer 高亮表格视图，零闪烁零崩溃；
 * - 支持行号点击 / Shift+点击 / 拖拽多行选择，并在目标行正下方渲染行内审阅批注卡片。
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
  wrapLines = false,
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
  const pierreSurfaceVar = hideHeader ? 'var(--background)' : 'var(--card)';
  const pierreBaseOptions = usePierreOptions(showLineNumbers, annotationCSS, pierreSurfaceVar);
  const [mode, setMode] = React.useState<'unified' | 'split'>(initialMode);
  const dragAnchorRef = React.useRef<{ line: number; side: 'deletions' | 'additions' } | null>(
    null,
  );

  React.useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  React.useEffect(() => {
    if (!onLineSelectionEnd) return;
    const endDrag = () => {
      dragAnchorRef.current = null;
    };
    window.addEventListener('pointerup', endDrag);
    return () => window.removeEventListener('pointerup', endDrag);
  }, [onLineSelectionEnd]);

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
  const hasConflictContent = Boolean(conflictContent);
  const canUsePierre =
    !providedLines &&
    canRenderPierre() &&
    (hasConflictContent || (visibleLines.some((line) => line.kind === 'hunk') && !/^@@@/m.test(diff)));

  const splitRows = React.useMemo(
    () => (mode === 'split' ? buildSplitRows(visibleLines) : []),
    [mode, visibleLines],
  );
  const inlineEmphasisMap = React.useMemo(
    () => (canUsePierre ? new Map<number, InlineDiffEmphasis>() : computeInlineEmphasisByVisibleIndex(visibleLines)),
    [canUsePierre, visibleLines],
  );

  // 分别抽取旧侧（del + context）与新侧（add + context）纯代码行送入 Lezer 独立高亮（仅降级/SSR 时启用）
  const sideProjection = React.useMemo(() => {
    const oldLines: string[] = [];
    const newLines: string[] = [];
    const oldIdxByVisible = new Map<number, number>();
    const newIdxByVisible = new Map<number, number>();
    for (let i = 0; i < visibleLines.length; i += 1) {
      const line = visibleLines[i]!;
      if (line.kind === 'del' || line.kind === 'context') {
        oldIdxByVisible.set(i, oldLines.length);
        oldLines.push(line.content);
      }
      if (line.kind === 'add' || line.kind === 'context') {
        newIdxByVisible.set(i, newLines.length);
        newLines.push(line.content);
      }
    }
    return { oldLines, newLines, oldIdxByVisible, newIdxByVisible };
  }, [visibleLines]);

  const conflictDoc = React.useMemo(() => {
    if (!conflictContent) return null;
    const normalized = conflictContent.replace(/\r\n/g, '\n');
    const rawLines = normalized.split('\n');
    if (rawLines.length > 1 && rawLines[rawLines.length - 1] === '') {
      rawLines.pop();
    }
    return {
      rawLines,
      segments: parseMergeConflictDocument(conflictContent),
    };
  }, [conflictContent]);

  const conflictRegionsByIndex = React.useMemo(() => {
    const map = new Map<number, MergeConflictRegion>();
    if (!conflictDoc) return map;
    for (const seg of conflictDoc.segments) {
      if (seg.kind === 'conflict') {
        map.set(seg.region.index, seg.region);
      }
    }
    return map;
  }, [conflictDoc]);

  const oldHighlight = useHighlightedCodeLines({
    lines: sideProjection.oldLines,
    filePath,
    disabled: canUsePierre || hasConflictContent || sideProjection.oldLines.length === 0,
  });
  const newHighlight = useHighlightedCodeLines({
    lines: sideProjection.newLines,
    filePath,
    disabled: canUsePierre || hasConflictContent || sideProjection.newLines.length === 0,
  });
  const conflictHighlight = useHighlightedCodeLines({
    lines: conflictDoc?.rawLines ?? [],
    filePath,
    disabled: canUsePierre || !hasConflictContent,
  });

  const activeLangId = hasConflictContent
    ? conflictHighlight.languageId
    : newHighlight.languageId !== 'plaintext'
      ? newHighlight.languageId
      : oldHighlight.languageId;
  const activeFamily = hasConflictContent
    ? conflictHighlight.family
    : newHighlight.languageId !== 'plaintext'
      ? newHighlight.family
      : oldHighlight.family;

  const annotated = React.useMemo(
    () => buildAnnotatedLineSets(lineAnnotations),
    [lineAnnotations],
  );

  const normalizedPierreAnnotations = React.useMemo(
    () =>
      lineAnnotations?.map((ann) => ({
        lineNumber: ann.lineNumber,
        side: ann.side ?? ('additions' as const),
        metadata: ann.metadata,
      })),
    [lineAnnotations],
  );

  const pierreDiffOptions = React.useMemo(
    () => ({
      ...pierreBaseOptions,
      diffStyle: mode,
      overflow: wrapLines ? ('wrap' as const) : ('scroll' as const),
      lineDiffType: 'word-alt' as const,
      diffIndicators: 'bars' as const,
      hunkSeparators: 'line-info' as const,
      enableLineSelection: Boolean(onLineSelectionEnd),
      onLineSelectionEnd,
    }),
    [pierreBaseOptions, mode, wrapLines, onLineSelectionEnd],
  );

  const pierreConflictOptions = React.useMemo(
    () => ({
      ...pierreBaseOptions,
      overflow: wrapLines ? ('wrap' as const) : ('scroll' as const),
      lineDiffType: 'word-alt' as const,
      diffIndicators: 'bars' as const,
      hunkSeparators: 'line-info' as const,
      enableLineSelection: Boolean(onLineSelectionEnd),
      onLineSelectionEnd,
    }),
    [pierreBaseOptions, wrapLines, onLineSelectionEnd],
  );

  const normalizedPierrePatch = React.useMemo(
    () => (canUsePierre && !hasConflictContent ? normalizePatchForPierre(diff, filePath) : ''),
    [canUsePierre, hasConflictContent, diff, filePath],
  );

  const pierreRenderAnnotation = React.useMemo(
    () =>
      renderAnnotation
        ? (annotation: { lineNumber: number; side: 'deletions' | 'additions'; metadata: unknown }) =>
            renderAnnotation(annotation)
        : undefined,
    [renderAnnotation],
  );

  const selectionEnabled = Boolean(onLineSelectionEnd);

  const handleLineNumberPointerDown = React.useCallback(
    (
      lineNo: number | undefined,
      side: 'deletions' | 'additions',
      event: React.PointerEvent<HTMLElement>,
    ) => {
      if (!selectionEnabled || lineNo === undefined) return;
      event.preventDefault();
      if (event.shiftKey && selectedLines && (selectedLines.side ?? 'additions') === side) {
        onLineSelectionEnd?.({
          start: selectedLines.start,
          end: lineNo,
          side,
          endSide: side,
        });
        return;
      }
      dragAnchorRef.current = { line: lineNo, side };
      onLineSelectionEnd?.({ start: lineNo, end: lineNo, side, endSide: side });
    },
    [selectionEnabled, selectedLines, onLineSelectionEnd],
  );

  const handleLineNumberPointerEnter = React.useCallback(
    (lineNo: number | undefined, side: 'deletions' | 'additions') => {
      const anchor = dragAnchorRef.current;
      if (!selectionEnabled || !anchor || lineNo === undefined || anchor.side !== side) return;
      onLineSelectionEnd?.({ start: anchor.line, end: lineNo, side, endSide: side });
    },
    [selectionEnabled, onLineSelectionEnd],
  );

  const getSpansForVisibleLine = (
    visibleIndex: number,
    kind: DiffLineKind,
  ): readonly HighlightedCodeSpan[] | undefined => {
    if (kind === 'del') {
      const idx = sideProjection.oldIdxByVisible.get(visibleIndex);
      return idx !== undefined ? oldHighlight.highlightedLines?.[idx] : undefined;
    }
    const idx = sideProjection.newIdxByVisible.get(visibleIndex);
    return idx !== undefined ? newHighlight.highlightedLines?.[idx] : undefined;
  };

  const renderAnnotationRows = (
    lineNo: number | undefined,
    side: 'deletions' | 'additions',
    colSpan: number,
    rowKeyPrefix: string,
  ): React.ReactNode => {
    if (!renderAnnotation || lineNo === undefined) return null;
    const list = annotated.byKey.get(`${side}:${lineNo}`);
    if (!list || list.length === 0) return null;
    return list.map((ann, idx) => (
      <tr key={`${rowKeyPrefix}-ann-${side}-${lineNo}-${idx}`}>
        <td colSpan={colSpan} className="p-0 font-sans">
          {renderAnnotation(ann)}
        </td>
      </tr>
    ));
  };

  const wrapClass = wrapLines ? 'whitespace-pre-wrap break-words' : 'whitespace-pre';
  const unifiedColSpan = showLineNumbers ? 4 : 2;

  const pierreElement = canUsePierre
    ? conflictContent
      ? (
        <PierreConflict
          file={{ name: filePath ?? 'conflict.txt', contents: conflictContent }}
          options={pierreConflictOptions}
          lineAnnotations={normalizedPierreAnnotations}
          renderAnnotation={pierreRenderAnnotation}
          selectedLines={selectedLines}
          renderMergeConflictUtility={(action) =>
            onMergeConflictAction ? (
              <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 font-sans text-xs select-none">
                {(
                  [
                    ['current', '采用当前变更'],
                    ['incoming', '采用传入变更'],
                    ['both', '保留双方变更'],
                  ] as const
                ).map(([resolution, label]) => (
                  <button
                    key={resolution}
                    type="button"
                    data-slot={`diff-conflict-action-${resolution}`}
                    className="rounded-md border border-border/80 bg-card px-2 py-0.5 text-[11px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
                    onClick={() => {
                      const matchedRegion = conflictRegionsByIndex.get(action.conflict.conflictIndex);
                      const region: MergeConflictRegion = matchedRegion ?? {
                        index: action.conflict.conflictIndex,
                        startLineNumber: action.conflict.startLineNumber,
                        endLineNumber: action.conflict.endLineNumber,
                        currentLabel: 'HEAD',
                        incomingLabel: 'incoming',
                        currentLines: [],
                        incomingLines: [],
                        currentStartLine: action.conflict.startLineNumber + 1,
                        incomingStartLine: action.conflict.separatorLineNumber + 1,
                      };
                      onMergeConflictAction({ resolution, conflict: region });
                    }}
                  >
                    {label} · 批注
                  </button>
                ))}
              </div>
            ) : null
          }
        />
      )
      : (
        <PierrePatch
          patch={normalizedPierrePatch}
          options={pierreDiffOptions}
          lineAnnotations={normalizedPierreAnnotations}
          renderAnnotation={pierreRenderAnnotation}
          selectedLines={selectedLines}
        />
      )
    : null;

  const fallbackDiffBody = conflictDoc ? (
          <div data-slot="diff-conflict-view">
            <table className="w-full border-collapse">
              <tbody>
                {conflictDoc.segments.map((seg, segIdx) => {
                  if (seg.kind === 'normal') {
                    return seg.lines.map((lineText, idx) => {
                      const lineNo = seg.startLineNumber + idx;
                      const isSelected = isLineInRange(lineNo, 'additions', selectedLines);
                      const isAnnotated = annotated.additions.has(lineNo);
                      return (
                        <React.Fragment key={`cn-${segIdx}-${lineNo}`}>
                          <tr
                            data-slot="diff-code-line"
                            data-line={lineNo}
                            data-side="additions"
                            data-line-type="context"
                            data-selected-line={isSelected ? 'true' : undefined}
                            data-annotated={isAnnotated ? 'true' : undefined}
                          >
                            {showLineNumbers ? (
                              <td
                                data-line-number={lineNo}
                                data-column-number={lineNo}
                                data-line-side="additions"
                                onPointerDown={(ev) =>
                                  handleLineNumberPointerDown(lineNo, 'additions', ev)
                                }
                                onPointerEnter={() =>
                                  handleLineNumberPointerEnter(lineNo, 'additions')
                                }
                                className={cn(
                                  'w-[1%] min-w-[3.4ch] select-none px-2 text-right text-[11px] opacity-60 tabular',
                                  selectionEnabled && 'cursor-pointer hover:opacity-100',
                                )}
                              >
                                {lineNo}
                              </td>
                            ) : null}
                            <td className="w-[1%] select-none pl-2 pr-1 text-center opacity-70">
                              {' '}
                            </td>
                            <td
                              data-slot="diff-line-content"
                              className={cn('pr-3', wrapClass)}
                            >
                              {renderHighlightedLineSpans(
                                lineText,
                                conflictHighlight.highlightedLines?.[lineNo - 1],
                              )}
                            </td>
                          </tr>
                          {renderAnnotationRows(lineNo, 'additions', showLineNumbers ? 3 : 2, `cn-${segIdx}`)}
                        </React.Fragment>
                      );
                    });
                  }

                  const { region } = seg;
                  const conflictColSpan = showLineNumbers ? 3 : 2;
                  return (
                    <React.Fragment key={`cc-${region.index}`}>
                      <tr
                        data-slot="diff-conflict-header"
                        className="border-y border-border bg-muted/55 text-[11.5px] text-muted-foreground select-none"
                      >
                        <td colSpan={conflictColSpan} className="px-3 py-1.5 font-sans">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono text-[11px] text-foreground/85 tabular">
                              冲突 #{region.index + 1} · L{region.startLineNumber}–L
                              {region.endLineNumber}（{region.currentLabel} ↔ {region.incomingLabel}）
                            </span>
                            {onMergeConflictAction ? (
                              <div className="flex flex-wrap items-center gap-1.5">
                                {(
                                  [
                                    ['current', '采用当前变更'],
                                    ['incoming', '采用传入变更'],
                                    ['both', '保留双方变更'],
                                  ] as const
                                ).map(([resolution, label]) => (
                                  <button
                                    key={resolution}
                                    type="button"
                                    data-slot={`diff-conflict-action-${resolution}`}
                                    className="rounded-md border border-border/80 bg-card px-2 py-0.5 text-[11px] font-medium text-foreground tx-fast cursor-pointer hover:bg-accent"
                                    onClick={() =>
                                      onMergeConflictAction({ resolution, conflict: region })
                                    }
                                  >
                                    {label} · 批注
                                  </button>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        </td>
                      </tr>

                      {region.currentLines.map((lineText, idx) => {
                        const lineNo = region.currentStartLine + idx;
                        const isSelected = isLineInRange(lineNo, 'additions', selectedLines);
                        const isAnnotated = annotated.additions.has(lineNo);
                        return (
                          <React.Fragment key={`cc-cur-${region.index}-${lineNo}`}>
                            <tr
                              data-slot="diff-code-line"
                              data-line={lineNo}
                              data-side="additions"
                              data-line-type="change-addition"
                              data-selected-line={isSelected ? 'true' : undefined}
                              data-annotated={isAnnotated ? 'true' : undefined}
                              className="verdor-conflict-current-row"
                            >
                              {showLineNumbers ? (
                                <td
                                  data-line-number={lineNo}
                                  data-column-number={lineNo}
                                  data-line-side="additions"
                                  onPointerDown={(ev) =>
                                    handleLineNumberPointerDown(lineNo, 'additions', ev)
                                  }
                                  onPointerEnter={() =>
                                    handleLineNumberPointerEnter(lineNo, 'additions')
                                  }
                                  className={cn(
                                    'w-[1%] min-w-[3.4ch] select-none px-2 text-right text-[11px] opacity-65 tabular',
                                    selectionEnabled && 'cursor-pointer hover:opacity-100',
                                  )}
                                >
                                  {lineNo}
                                </td>
                              ) : null}
                              <td className="w-[1%] select-none pl-2 pr-1 text-center text-[var(--diff-add-fg)]">
                                +
                              </td>
                              <td
                                data-slot="diff-line-content"
                                className={cn('pr-3', wrapClass)}
                              >
                                {renderHighlightedLineSpans(
                                  lineText,
                                  conflictHighlight.highlightedLines?.[lineNo - 1],
                                )}
                              </td>
                            </tr>
                            {renderAnnotationRows(lineNo, 'additions', conflictColSpan, `cc-cur-${region.index}`)}
                          </React.Fragment>
                        );
                      })}

                      {region.incomingLines.map((lineText, idx) => {
                        const lineNo = region.incomingStartLine + idx;
                        const isSelected = isLineInRange(lineNo, 'additions', selectedLines);
                        const isAnnotated = annotated.additions.has(lineNo);
                        return (
                          <React.Fragment key={`cc-inc-${region.index}-${lineNo}`}>
                            <tr
                              data-slot="diff-code-line"
                              data-line={lineNo}
                              data-side="additions"
                              data-line-type="change-addition"
                              data-selected-line={isSelected ? 'true' : undefined}
                              data-annotated={isAnnotated ? 'true' : undefined}
                              className="verdor-conflict-incoming-row"
                            >
                              {showLineNumbers ? (
                                <td
                                  data-line-number={lineNo}
                                  data-column-number={lineNo}
                                  data-line-side="additions"
                                  onPointerDown={(ev) =>
                                    handleLineNumberPointerDown(lineNo, 'additions', ev)
                                  }
                                  onPointerEnter={() =>
                                    handleLineNumberPointerEnter(lineNo, 'additions')
                                  }
                                  className={cn(
                                    'w-[1%] min-w-[3.4ch] select-none px-2 text-right text-[11px] opacity-65 tabular',
                                    selectionEnabled && 'cursor-pointer hover:opacity-100',
                                  )}
                                >
                                  {lineNo}
                                </td>
                              ) : null}
                              <td className="w-[1%] select-none pl-2 pr-1 text-center text-[var(--verdor-lapis)]">
                                ↳
                              </td>
                              <td
                                data-slot="diff-line-content"
                                className={cn('pr-3', wrapClass)}
                              >
                                {renderHighlightedLineSpans(
                                  lineText,
                                  conflictHighlight.highlightedLines?.[lineNo - 1],
                                )}
                              </td>
                            </tr>
                            {renderAnnotationRows(lineNo, 'additions', conflictColSpan, `cc-inc-${region.index}`)}
                          </React.Fragment>
                        );
                      })}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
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
                    <tr
                      key={`h-${idx}`}
                      data-separator="true"
                      className="bg-muted/35 text-muted-foreground"
                    >
                      <td
                        colSpan={unifiedColSpan}
                        className="px-3 py-0.5 text-[11.5px] select-none"
                      >
                        {line.content}
                      </td>
                    </tr>
                  );
                }

                const prefix = line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' ';
                const side: 'deletions' | 'additions' =
                  line.kind === 'del' ? 'deletions' : 'additions';
                const targetLineNo = line.kind === 'del' ? line.oldLine : line.newLine ?? line.oldLine;
                const lineType =
                  line.kind === 'add'
                    ? 'change-addition'
                    : line.kind === 'del'
                      ? 'change-deletion'
                      : 'context';
                const isSelected =
                  isLineInRange(targetLineNo, side, selectedLines) ||
                  (line.kind === 'context' &&
                    isLineInRange(line.oldLine, 'deletions', selectedLines));
                const isAnnotated =
                  (targetLineNo !== undefined &&
                    (side === 'deletions'
                      ? annotated.deletions.has(targetLineNo)
                      : annotated.additions.has(targetLineNo))) ||
                  (line.kind === 'context' &&
                    line.oldLine !== undefined &&
                    annotated.deletions.has(line.oldLine));

                const spans = getSpansForVisibleLine(idx, line.kind);
                const inlineEmphasis = inlineEmphasisMap.get(idx) ?? null;

                return (
                  <React.Fragment key={`u-${idx}`}>
                    <tr
                      data-slot="diff-code-line"
                      data-line={targetLineNo}
                      data-alt-line={line.kind === 'context' ? line.oldLine : undefined}
                      data-side={side}
                      data-line-type={lineType}
                      data-selected-line={isSelected ? 'true' : undefined}
                      data-annotated={isAnnotated ? 'true' : undefined}
                      style={lineBgStyle(line.kind)}
                    >
                      {showLineNumbers ? (
                        <>
                          <td
                            data-line-number={line.oldLine}
                            data-column-number={line.oldLine}
                            data-line-side="deletions"
                            onPointerDown={(ev) =>
                              handleLineNumberPointerDown(
                                line.oldLine,
                                line.kind === 'del' ? 'deletions' : 'additions',
                                ev,
                              )
                            }
                            onPointerEnter={() =>
                              handleLineNumberPointerEnter(
                                line.oldLine,
                                line.kind === 'del' ? 'deletions' : 'additions',
                              )
                            }
                            className={cn(
                              'w-[1%] min-w-[3.2ch] select-none px-2 text-right text-[11px] opacity-60 tabular',
                              selectionEnabled && line.oldLine !== undefined && 'cursor-pointer hover:opacity-100',
                            )}
                          >
                            {line.oldLine ?? ''}
                          </td>
                          <td
                            data-line-number={line.newLine}
                            data-column-number={line.newLine}
                            data-line-side="additions"
                            onPointerDown={(ev) =>
                              handleLineNumberPointerDown(line.newLine, 'additions', ev)
                            }
                            onPointerEnter={() =>
                              handleLineNumberPointerEnter(line.newLine, 'additions')
                            }
                            className={cn(
                              'w-[1%] min-w-[3.2ch] select-none px-2 text-right text-[11px] opacity-60 tabular',
                              selectionEnabled && line.newLine !== undefined && 'cursor-pointer hover:opacity-100',
                            )}
                          >
                            {line.newLine ?? ''}
                          </td>
                        </>
                      ) : null}
                      <td
                        className={cn(
                          'w-[1%] select-none pl-2 pr-1 text-center',
                          line.kind === 'add'
                            ? 'text-[var(--diff-add-fg)]'
                            : line.kind === 'del'
                              ? 'text-[var(--diff-del-fg)]'
                              : 'opacity-70',
                        )}
                      >
                        {prefix}
                      </td>
                      <td
                        data-slot="diff-line-content"
                        className={cn('pr-3', wrapClass)}
                      >
                        {renderHighlightedLineSpans(line.content, spans, inlineEmphasis)}
                      </td>
                    </tr>
                    {renderAnnotationRows(targetLineNo, side, unifiedColSpan, `u-${idx}`)}
                    {line.kind === 'context'
                      ? renderAnnotationRows(line.oldLine, 'deletions', unifiedColSpan, `u-ctx-del-${idx}`)
                      : null}
                  </React.Fragment>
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
                    <tr
                      key={`sh-${idx}`}
                      data-separator="true"
                      className="bg-muted/35 text-muted-foreground"
                    >
                      <td colSpan={2} className="px-3 py-0.5 text-[11.5px] select-none">
                        {row.fullRow.line.content}
                      </td>
                    </tr>
                  );
                }

                const leftLine = row.left?.line;
                const rightLine = row.right?.line;
                const leftSelected = isLineInRange(leftLine?.oldLine, 'deletions', selectedLines);
                const rightSelected = isLineInRange(rightLine?.newLine, 'additions', selectedLines);
                const leftAnnotated =
                  leftLine?.oldLine !== undefined && annotated.deletions.has(leftLine.oldLine);
                const rightAnnotated =
                  rightLine?.newLine !== undefined && annotated.additions.has(rightLine.newLine);

                const leftSpans = row.left
                  ? getSpansForVisibleLine(
                      row.left.visibleIndex,
                      leftLine?.kind === 'del' ? 'del' : 'context',
                    )
                  : undefined;
                const rightSpans = row.right
                  ? getSpansForVisibleLine(
                      row.right.visibleIndex,
                      rightLine?.kind === 'add' ? 'add' : 'context',
                    )
                  : undefined;

                const leftEmphasis = row.left
                  ? (inlineEmphasisMap.get(row.left.visibleIndex) ?? null)
                  : null;
                const rightEmphasis = row.right
                  ? (inlineEmphasisMap.get(row.right.visibleIndex) ?? null)
                  : null;

                return (
                  <React.Fragment key={`sr-${idx}`}>
                    <tr>
                      <td
                        data-slot={leftLine ? 'diff-code-line' : undefined}
                        data-line={leftLine?.oldLine}
                        data-side={leftLine ? 'deletions' : undefined}
                        data-line-type={
                          leftLine?.kind === 'del'
                            ? 'change-deletion'
                            : leftLine
                              ? 'context'
                              : undefined
                        }
                        data-selected-line={leftSelected ? 'true' : undefined}
                        data-annotated={leftAnnotated ? 'true' : undefined}
                        className="w-1/2 border-r border-border/60 align-top"
                        style={lineBgStyle(leftLine?.kind)}
                      >
                        <div className="flex">
                          {showLineNumbers ? (
                            <span
                              data-line-number={leftLine?.oldLine}
                              data-column-number={leftLine?.oldLine}
                              data-line-side="deletions"
                              onPointerDown={(ev) =>
                                handleLineNumberPointerDown(leftLine?.oldLine, 'deletions', ev)
                              }
                              onPointerEnter={() =>
                                handleLineNumberPointerEnter(leftLine?.oldLine, 'deletions')
                              }
                              className={cn(
                                'w-[4ch] shrink-0 select-none px-2 text-right text-[11px] opacity-60 tabular',
                                selectionEnabled &&
                                  leftLine?.oldLine !== undefined &&
                                  'cursor-pointer hover:opacity-100',
                              )}
                            >
                              {leftLine?.oldLine ?? ''}
                            </span>
                          ) : null}
                          <span
                            className={cn(
                              'w-4 shrink-0 select-none text-center',
                              leftLine?.kind === 'del' ? 'text-[var(--diff-del-fg)]' : 'opacity-70',
                            )}
                          >
                            {leftLine?.kind === 'del' ? '-' : ' '}
                          </span>
                          <span
                            data-slot={leftLine ? 'diff-line-content' : undefined}
                            className={cn('min-w-0 flex-1 overflow-x-auto pr-2', wrapClass)}
                          >
                            {leftLine
                              ? renderHighlightedLineSpans(
                                  leftLine.content,
                                  leftSpans,
                                  leftEmphasis,
                                )
                              : ' '}
                          </span>
                        </div>
                      </td>
                      <td
                        data-slot={rightLine ? 'diff-code-line' : undefined}
                        data-line={rightLine?.newLine}
                        data-side={rightLine ? 'additions' : undefined}
                        data-line-type={
                          rightLine?.kind === 'add'
                            ? 'change-addition'
                            : rightLine
                              ? 'context'
                              : undefined
                        }
                        data-selected-line={rightSelected ? 'true' : undefined}
                        data-annotated={rightAnnotated ? 'true' : undefined}
                        className="w-1/2 align-top"
                        style={lineBgStyle(rightLine?.kind)}
                      >
                        <div className="flex">
                          {showLineNumbers ? (
                            <span
                              data-line-number={rightLine?.newLine}
                              data-column-number={rightLine?.newLine}
                              data-line-side="additions"
                              onPointerDown={(ev) =>
                                handleLineNumberPointerDown(rightLine?.newLine, 'additions', ev)
                              }
                              onPointerEnter={() =>
                                handleLineNumberPointerEnter(rightLine?.newLine, 'additions')
                              }
                              className={cn(
                                'w-[4ch] shrink-0 select-none px-2 text-right text-[11px] opacity-60 tabular',
                                selectionEnabled &&
                                  rightLine?.newLine !== undefined &&
                                  'cursor-pointer hover:opacity-100',
                              )}
                            >
                              {rightLine?.newLine ?? ''}
                            </span>
                          ) : null}
                          <span
                            className={cn(
                              'w-4 shrink-0 select-none text-center',
                              rightLine?.kind === 'add' ? 'text-[var(--diff-add-fg)]' : 'opacity-70',
                            )}
                          >
                            {rightLine?.kind === 'add' ? '+' : ' '}
                          </span>
                          <span
                            data-slot={rightLine ? 'diff-line-content' : undefined}
                            className={cn('min-w-0 flex-1 overflow-x-auto pr-2', wrapClass)}
                          >
                            {rightLine
                              ? renderHighlightedLineSpans(
                                  rightLine.content,
                                  rightSpans,
                                  rightEmphasis,
                                )
                              : ' '}
                          </span>
                        </div>
                      </td>
                    </tr>
                    {renderAnnotationRows(leftLine?.oldLine, 'deletions', 2, `s-del-${idx}`)}
                    {renderAnnotationRows(rightLine?.newLine, 'additions', 2, `s-add-${idx}`)}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        );

  return (
    <div
      data-slot="diff-viewer"
      data-diff-engine={canUsePierre ? 'pierre' : 'fallback'}
      data-lang={activeLangId}
      data-lang-family={activeFamily}
      className={cn(
        hideHeader
          ? 'min-w-0 text-foreground'
          : 'overflow-hidden rounded-lg border border-border bg-card text-foreground',
        className,
      )}
    >
      {!hideHeader && (filePath || showModeToggle || additions > 0 || deletions > 0) ? (
        <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/50 px-3 py-2 text-[12.5px] select-none">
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
        data-lang={activeLangId}
        data-lang-family={activeFamily}
        className={cn(
          'verdor-code-editor verdor-code-editor--static overflow-auto verdor-code-surface',
          wrapLines && '[&_tr[data-slot=diff-code-line]>td]:align-top',
          !canUsePierre && 'py-1.5',
        )}
        style={maxHeight !== undefined ? { maxHeight } : undefined}
      >
        {canUsePierre && pierreElement ? (
          <PierreBoundary
            key={`${normalizedPierrePatch}:${Boolean(conflictContent)}`}
            fallback={fallbackDiffBody}
          >
            <React.Suspense fallback={fallbackDiffBody}>{pierreElement}</React.Suspense>
          </PierreBoundary>
        ) : (
          fallbackDiffBody
        )}
      </div>
    </div>
  );
}

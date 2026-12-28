/**
 * `[Renderer]` 统一代码差异与合并冲突对比器（按需懒加载 `@pierre/diffs` + 降级双模表，对应 `design/0009`、`design/0059`）。
 */

import * as React from 'react';
import { Columns2, Rows2 } from 'lucide-react';
import { resolveLanguageMetadataForSource } from '@/components/code-editor/languages/detect';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useDeferredMount } from '@/lib/asyncRender';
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

const HUNK_HEADER_RE = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/;

/** 单个合法 Diff Hunk 连续行号区间（闭区间 `[start, end]`）。 */
export interface DiffValidLineRange {
  readonly start: number;
  readonly end: number;
}

/** Unified Diff 补丁中 `deletions`（旧文件）与 `additions`（新文件）两侧合法行号区间汇总。 */
export interface ValidDiffLineRanges {
  readonly deletions: readonly DiffValidLineRange[];
  readonly additions: readonly DiffValidLineRange[];
  readonly firstValidLine: { readonly line: number; readonly side: 'additions' | 'deletions' } | null;
}

/**
 * `[Renderer]` 轻量解析 Unified Diff 中所有 `@@ -a,b +c,d @@` Hunk 的合法旧/新行号区间。
 *
 * @remarks
 * 用于在向 `@pierre/diffs` 透传 `selectedLines` 前执行 Hunk 边界防崩守卫，避免 Hunk 外行号触发
 * `InteractionManager.renderSelection` 同步抛错；当补丁在 Hunk 中途被截断时按实际正文行数钳位。
 */
export function extractValidDiffLineRanges(diff: string): ValidDiffLineRanges {
  if (!diff) {
    return { deletions: [], additions: [], firstValidLine: null };
  }
  const deletions: DiffValidLineRange[] = [];
  const additions: DiffValidLineRange[] = [];
  const rawLines = diff.replace(/\r\n/g, '\n').split('\n');

  let activeHunk: {
    oldStart: number;
    oldCount: number;
    newStart: number;
    newCount: number;
    seenOld: number;
    seenNew: number;
  } | null = null;

  const flushHunk = () => {
    if (!activeHunk) return;
    const hasBody = activeHunk.seenOld > 0 || activeHunk.seenNew > 0;
    const effOld = hasBody ? Math.min(activeHunk.oldCount, activeHunk.seenOld) : activeHunk.oldCount;
    const effNew = hasBody ? Math.min(activeHunk.newCount, activeHunk.seenNew) : activeHunk.newCount;
    if (activeHunk.oldStart > 0 && effOld > 0) {
      deletions.push({ start: activeHunk.oldStart, end: activeHunk.oldStart + effOld - 1 });
    }
    if (activeHunk.newStart > 0 && effNew > 0) {
      additions.push({ start: activeHunk.newStart, end: activeHunk.newStart + effNew - 1 });
    }
    activeHunk = null;
  };

  for (let i = 0; i < rawLines.length; i += 1) {
    const raw = rawLines[i] ?? '';
    if (raw === '' && i === rawLines.length - 1) continue;

    if (raw.startsWith('diff --git ')) {
      flushHunk();
      continue;
    }

    const match = HUNK_HEADER_RE.exec(raw);
    if (match) {
      flushHunk();
      activeHunk = {
        oldStart: Number.parseInt(match[1]!, 10),
        oldCount: match[2] !== undefined ? Number.parseInt(match[2], 10) : 1,
        newStart: Number.parseInt(match[3]!, 10),
        newCount: match[4] !== undefined ? Number.parseInt(match[4], 10) : 1,
        seenOld: 0,
        seenNew: 0,
      };
      continue;
    }

    if (!activeHunk) continue;
    if (raw.startsWith(' ')) {
      activeHunk.seenOld += 1;
      activeHunk.seenNew += 1;
    } else if (raw.startsWith('-')) {
      activeHunk.seenOld += 1;
    } else if (raw.startsWith('+')) {
      activeHunk.seenNew += 1;
    }
  }
  flushHunk();

  const firstValidLine =
    additions.length > 0
      ? { line: additions[0]!.start, side: 'additions' as const }
      : deletions.length > 0
        ? { line: deletions[0]!.start, side: 'deletions' as const }
        : null;

  return { deletions, additions, firstValidLine };
}

function isLineInValidRanges(line: number, ranges: readonly DiffValidLineRange[]): boolean {
  if (!Number.isInteger(line) || line < 1) return false;
  return ranges.some((range) => line >= range.start && line <= range.end);
}

/**
 * 校验透传给 `@pierre/diffs` `<PierrePatch>` 的 `selectedLines` 是否均落在当前补丁合法 Hunk 行范围内；
 * 越界时安全降级返回 `null`，彻底杜绝 `InteractionManager.renderSelection` 同步抛错崩溃。
 */
export function sanitizeDiffSelectedLines(
  range: SelectedLineRange | null | undefined,
  validRanges: ValidDiffLineRanges,
): SelectedLineRange | null | undefined {
  if (range == null) return range;
  const { start, end, side, endSide } = range;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < 1) {
    return null;
  }

  if (side === undefined && endSide === undefined) {
    if (
      isLineInValidRanges(start, validRanges.additions) &&
      isLineInValidRanges(end, validRanges.additions)
    ) {
      return range;
    }
    if (
      isLineInValidRanges(start, validRanges.deletions) &&
      isLineInValidRanges(end, validRanges.deletions)
    ) {
      return { ...range, side: 'deletions', endSide: 'deletions' };
    }
    return null;
  }

  const startSide = side ?? endSide ?? 'additions';
  const resolvedEndSide = endSide ?? startSide;
  const startOk = isLineInValidRanges(
    start,
    startSide === 'deletions' ? validRanges.deletions : validRanges.additions,
  );
  const endOk = isLineInValidRanges(
    end,
    resolvedEndSide === 'deletions' ? validRanges.deletions : validRanges.additions,
  );
  return startOk && endOk ? range : null;
}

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
      newLine = Number.parseInt(hunkMatch[3]!, 10);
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

/** 超过该字节数的大 Diff 在浏览器端让出首帧绘制，随后经 `rAF + startTransition` 异步挂载，防阻塞路由/文件切换。 */
const LARGE_DIFF_DEFER_BYTES = 8 * 1024;
const QUICK_HUNK_RE = /^@@\s+-\d+/m;

function hasUnifiedDiffHunk(diff: string): boolean {
  return diff.length > 0 && QUICK_HUNK_RE.test(diff);
}

function countUnifiedDiffStatsQuick(diff: string): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  let start = 0;
  const len = diff.length;
  while (start < len) {
    const end = diff.indexOf('\n', start);
    const lineEnd = end === -1 ? len : end;
    if (lineEnd > start) {
      const ch = diff.charCodeAt(start);
      if (ch === 43 /* '+' */) {
        if (
          !(
            lineEnd - start >= 4 &&
            diff.charCodeAt(start + 1) === 43 &&
            diff.charCodeAt(start + 2) === 43 &&
            diff.charCodeAt(start + 3) === 32
          )
        ) {
          additions += 1;
        }
      } else if (ch === 45 /* '-' */) {
        if (
          !(
            lineEnd - start >= 4 &&
            diff.charCodeAt(start + 1) === 45 &&
            diff.charCodeAt(start + 2) === 45 &&
            diff.charCodeAt(start + 3) === 32
          )
        ) {
          deletions += 1;
        }
      }
    }
    if (end === -1) break;
    start = end + 1;
  }
  return { additions, deletions };
}

function DiffViewerLoadingPlaceholder() {
  const { t } = useAppTranslation('common');
  return (
    <div
      data-slot="diff-viewer-async-loading"
      role="status"
      aria-live="polite"
      className="flex min-h-20 flex-col gap-2 px-3 py-3 text-xs text-muted-foreground select-none"
    >
      <span>{t('diff.preparingView')}</span>
      <div className="space-y-1.5">
        <div className="h-2.5 w-3/4 rounded bg-muted/55" />
        <div className="h-2.5 w-11/12 rounded bg-muted/45" />
        <div className="h-2.5 w-2/3 rounded bg-muted/50" />
      </div>
    </div>
  );
}

interface FallbackDiffTableProps {
  readonly filePath?: string;
  readonly diff: string;
  readonly providedLines?: readonly DiffLine[];
  readonly mode: 'unified' | 'split';
  readonly showLineNumbers: boolean;
  readonly wrapLines: boolean;
  readonly conflictContent?: string;
  readonly onMergeConflictAction?: (action: MergeConflictActionPayload) => void;
  readonly onLineSelectionEnd?: (range: SelectedLineRange | null) => void;
  readonly selectedLines?: SelectedLineRange | null;
  readonly lineAnnotations?: DiffLineAnnotation<unknown>[];
  readonly renderAnnotation?: (annotation: DiffLineAnnotation<unknown>) => React.ReactNode;
}

/**
 * 仅在降级路径（无 Shadow DOM、SSR 单测、传入预解析 `lines`、`@@@` 合并补丁或 `@pierre/diffs` 异常回退）
 * 才实际挂载并执行 `parseUnifiedDiff` / `buildSplitRows` / Lezer 行级高亮，
 * 避免主力 `@pierre/diffs` 路径白白同步构造上万行无用降级表格元素。
 */
const FallbackDiffTable = React.memo(function FallbackDiffTable({
  filePath,
  diff,
  providedLines,
  mode,
  showLineNumbers,
  wrapLines,
  conflictContent,
  onMergeConflictAction,
  onLineSelectionEnd,
  selectedLines,
  lineAnnotations,
  renderAnnotation,
}: FallbackDiffTableProps) {
  const { t } = useAppTranslation('common');
  const dragSessionRef = React.useRef<{
    anchorLine: number;
    currentLine: number;
    side: 'deletions' | 'additions';
    moved: boolean;
    wasSameSingleLine: boolean;
  } | null>(null);
  const [fallbackDragRange, setFallbackDragRange] = React.useState<SelectedLineRange | null>(null);

  React.useEffect(() => {
    if (!onLineSelectionEnd) return;
    const handlePointerUp = () => {
      const session = dragSessionRef.current;
      if (!session) return;
      dragSessionRef.current = null;
      setFallbackDragRange(null);
      if (session.wasSameSingleLine && !session.moved) {
        onLineSelectionEnd(null);
        return;
      }
      onLineSelectionEnd({
        start: session.anchorLine,
        end: session.currentLine,
        side: session.side,
        endSide: session.side,
      });
    };
    const handleCancel = () => {
      if (!dragSessionRef.current) return;
      dragSessionRef.current = null;
      setFallbackDragRange(null);
    };
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handleCancel);
    window.addEventListener('blur', handleCancel);
    return () => {
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handleCancel);
      window.removeEventListener('blur', handleCancel);
    };
  }, [onLineSelectionEnd]);

  const activeSelectedLines = fallbackDragRange ?? selectedLines;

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

  const visibleLines = React.useMemo(
    () => parsed.lines.filter((l) => l.kind !== 'meta'),
    [parsed.lines],
  );
  const hasConflictContent = Boolean(conflictContent);

  const splitRows = React.useMemo(
    () => (mode === 'split' ? buildSplitRows(visibleLines) : []),
    [mode, visibleLines],
  );
  const inlineEmphasisMap = React.useMemo(
    () => computeInlineEmphasisByVisibleIndex(visibleLines),
    [visibleLines],
  );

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

  const oldHighlight = useHighlightedCodeLines({
    lines: sideProjection.oldLines,
    filePath,
    disabled: hasConflictContent || sideProjection.oldLines.length === 0,
  });
  const newHighlight = useHighlightedCodeLines({
    lines: sideProjection.newLines,
    filePath,
    disabled: hasConflictContent || sideProjection.newLines.length === 0,
  });
  const conflictHighlight = useHighlightedCodeLines({
    lines: conflictDoc?.rawLines ?? [],
    filePath,
    disabled: !hasConflictContent,
  });

  const annotated = React.useMemo(
    () => buildAnnotatedLineSets(lineAnnotations),
    [lineAnnotations],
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
      const anchorLine =
        event.shiftKey && selectedLines && (selectedLines.side ?? 'additions') === side
          ? selectedLines.start
          : lineNo;
      const wasSameSingleLine =
        !event.shiftKey &&
        selectedLines != null &&
        selectedLines.start === lineNo &&
        selectedLines.end === lineNo &&
        (selectedLines.side ?? 'additions') === side;
      dragSessionRef.current = {
        anchorLine,
        currentLine: lineNo,
        side,
        moved: event.shiftKey,
        wasSameSingleLine,
      };
      setFallbackDragRange({ start: anchorLine, end: lineNo, side, endSide: side });
    },
    [selectionEnabled, selectedLines],
  );

  const handleLineNumberPointerEnter = React.useCallback(
    (lineNo: number | undefined, side: 'deletions' | 'additions') => {
      const session = dragSessionRef.current;
      if (!selectionEnabled || !session || lineNo === undefined || session.side !== side) return;
      if (lineNo !== session.currentLine) {
        session.currentLine = lineNo;
        session.moved = true;
        setFallbackDragRange({
          start: session.anchorLine,
          end: lineNo,
          side,
          endSide: side,
        });
      }
    },
    [selectionEnabled],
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

  return conflictDoc ? (
          <div data-slot="diff-conflict-view">
            <table className="w-full border-collapse">
              <tbody>
                {conflictDoc.segments.map((seg, segIdx) => {
                  if (seg.kind === 'normal') {
                    return seg.lines.map((lineText, idx) => {
                      const lineNo = seg.startLineNumber + idx;
                      const isSelected = isLineInRange(lineNo, 'additions', activeSelectedLines);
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
                              {t('diff.conflictHeader', {
                                index: region.index + 1,
                                start: region.startLineNumber,
                                end: region.endLineNumber,
                                current: region.currentLabel,
                                incoming: region.incomingLabel,
                              })}
                            </span>
                            {onMergeConflictAction ? (
                              <div className="flex flex-wrap items-center gap-1.5">
                                {(
                                  [
                                    ['current', t('diff.acceptCurrent')],
                                    ['incoming', t('diff.acceptIncoming')],
                                    ['both', t('diff.acceptBoth')],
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
                                    {t('diff.annotateAction', { label })}
                                  </button>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        </td>
                      </tr>

                      {region.currentLines.map((lineText, idx) => {
                        const lineNo = region.currentStartLine + idx;
                        const isSelected = isLineInRange(lineNo, 'additions', activeSelectedLines);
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
                        const isSelected = isLineInRange(lineNo, 'additions', activeSelectedLines);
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
            {t('diff.emptyDiff')}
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
                  isLineInRange(targetLineNo, side, activeSelectedLines) ||
                  (line.kind === 'context' &&
                    isLineInRange(line.oldLine, 'deletions', activeSelectedLines));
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
                              handleLineNumberPointerDown(line.oldLine, 'deletions', ev)
                            }
                            onPointerEnter={() =>
                              handleLineNumberPointerEnter(line.oldLine, 'deletions')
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
                const leftSelected = isLineInRange(leftLine?.oldLine, 'deletions', activeSelectedLines);
                const rightSelected = isLineInRange(rightLine?.newLine, 'additions', activeSelectedLines);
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
});

/**
 * `[Renderer]` 支持统一单栏（Unified）、双栏对比（Split）与 Git 合并冲突解决的代码差异查看组件。
 *
 * @remarks
 * - **主渲染引擎（`@pierre/diffs`，BUG 0149 / `spec/0011`）**：在支持 Custom Elements 与 Shadow DOM 的浏览器运行时，
 *   自动通过 `pierreDiffConfig.tsx` 单点懒加载 `@pierre/diffs`（`PatchDiff` / `UnresolvedFile`），
 *   保留原库的多处词级行内差异强调（`word-alt`）、对齐分栏、折叠 hunk 展开与冲突解决交互，
 *   并以 Verdor 双主题语义色盘（`--syn-*`、`--primary`、`--destructive`、`--verdor-lapis`、`--review`）全量配对；
 * - **零冗余降级开销与大补丁异步挂载**：主力 `@pierre/diffs` 路径完全跳过 `parseUnifiedDiff` 与降级表格构建，
 *   仅在降级模式或错误边界触发时按需挂载 {@link FallbackDiffTable}；大体积补丁（`> 8 KiB`）自动让出首帧经
 *   `rAF + startTransition` 异步渲染，杜绝切入多 Diff 会话时主线程卡死；
 * - 支持行号点击 / Shift+点击 / 拖拽多行选择，并在目标行正下方渲染行内审阅批注卡片。
 */
export const DiffViewer = React.memo(function DiffViewer({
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
  const { t } = useAppTranslation('common');
  const pierreSurfaceVar = hideHeader ? 'var(--background)' : 'var(--card)';
  const pierreBaseOptions = usePierreOptions(showLineNumbers, annotationCSS, pierreSurfaceVar);
  const [mode, setMode] = React.useState<'unified' | 'split'>(initialMode);

  React.useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  const hasConflictContent = Boolean(conflictContent);
  const canUsePierre =
    !providedLines &&
    canRenderPierre() &&
    (hasConflictContent || (hasUnifiedDiffHunk(diff) && !/^@@@/m.test(diff)));

  const headerStats = React.useMemo(() => {
    if (hideHeader || (providedAdditions !== undefined && providedDeletions !== undefined)) {
      return { additions: providedAdditions ?? 0, deletions: providedDeletions ?? 0 };
    }
    if (providedLines) {
      let adds = 0;
      let dels = 0;
      for (const l of providedLines) {
        if (l.kind === 'add') adds += 1;
        else if (l.kind === 'del') dels += 1;
      }
      return {
        additions: providedAdditions ?? adds,
        deletions: providedDeletions ?? dels,
      };
    }
    const quick = countUnifiedDiffStatsQuick(diff);
    return {
      additions: providedAdditions ?? quick.additions,
      deletions: providedDeletions ?? quick.deletions,
    };
  }, [diff, hideHeader, providedAdditions, providedDeletions, providedLines]);

  const additions = headerStats.additions;
  const deletions = headerStats.deletions;

  const langMeta = React.useMemo(
    () => resolveLanguageMetadataForSource(filePath),
    [filePath],
  );
  const activeLangId = langMeta.id;
  const activeFamily = langMeta.family;

  // BUG 0175：大补丁首帧让帧键仅绑定文件身份（filePath）与冲突模式切换，而非 diff 正文哈希；
  // 同一文件就地更新差异内容时绝不重新卸载 <PierrePatch> 闪出骨架并导致滚动容器塌缩归零。
  const diffMountIdentityKey = `${filePath ?? ''}::${hasConflictContent ? 'conflict' : 'diff'}`;
  const isLargePayload =
    (conflictContent ? conflictContent.length : diff.length) > LARGE_DIFF_DEFER_BYTES;
  const diffMountReady = useDeferredMount(diffMountIdentityKey, { immediate: !isLargePayload });

  const conflictRegionsByIndex = React.useMemo(() => {
    const map = new Map<number, MergeConflictRegion>();
    if (!canUsePierre || !conflictContent) return map;
    for (const seg of parseMergeConflictDocument(conflictContent)) {
      if (seg.kind === 'conflict') {
        map.set(seg.region.index, seg.region);
      }
    }
    return map;
  }, [canUsePierre, conflictContent]);

  const normalizedPierreAnnotations = React.useMemo(
    () =>
      canUsePierre
        ? lineAnnotations?.map((ann) => ({
            lineNumber: ann.lineNumber,
            side: ann.side ?? ('additions' as const),
            metadata: ann.metadata,
          }))
        : undefined,
    [canUsePierre, lineAnnotations],
  );

  const selectionEnabled = Boolean(onLineSelectionEnd);
  const isControlledSelection = selectedLines !== undefined;
  const onLineSelectionEndRef = React.useRef(onLineSelectionEnd);
  onLineSelectionEndRef.current = onLineSelectionEnd;

  // 当调用方传入受控 selectedLines（含 null）时，@pierre/diffs 会进入 controlledSelection 模式，
  // 拖拽过程中仅派发 onLineSelectionStart / onLineSelectionChange 而不会自行重绘高亮。
  // 在此处用本地拖拽态实时回灌 selectedLines，并保持回调引用恒定以规避 areOptionsEqual 误触 forceRender 重绘卡顿。
  const [liveDragRange, setLiveDragRange] = React.useState<SelectedLineRange | null | undefined>(
    undefined,
  );
  const activePointerIdRef = React.useRef<number>(1);
  const pointerDownInsideRef = React.useRef(false);

  React.useEffect(() => {
    setLiveDragRange(undefined);
  }, [conflictContent, diff, diffMountIdentityKey, selectionEnabled, isControlledSelection]);

  React.useEffect(() => {
    if (!selectionEnabled && liveDragRange === undefined) return;
    const resetLocalDrag = () => {
      pointerDownInsideRef.current = false;
      setLiveDragRange(undefined);
    };
    const handleWindowBlur = () => {
      const hadActiveDrag = liveDragRange !== undefined || pointerDownInsideRef.current;
      pointerDownInsideRef.current = false;
      setLiveDragRange(undefined);
      if (hadActiveDrag && typeof document !== 'undefined') {
        const cancelEvent =
          typeof PointerEvent === 'function'
            ? new PointerEvent('pointercancel', {
                bubbles: true,
                pointerId: activePointerIdRef.current,
              })
            : new Event('pointercancel', { bubbles: true });
        document.dispatchEvent(cancelEvent);
      }
    };
    window.addEventListener('pointerup', resetLocalDrag);
    window.addEventListener('pointercancel', resetLocalDrag);
    window.addEventListener('blur', handleWindowBlur);
    return () => {
      window.removeEventListener('pointerup', resetLocalDrag);
      window.removeEventListener('pointercancel', resetLocalDrag);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, [liveDragRange, selectionEnabled]);

  const handlePierreSelectionStart = React.useCallback((range: SelectedLineRange | null) => {
    setLiveDragRange(range);
  }, []);

  const handlePierreSelectionChange = React.useCallback((range: SelectedLineRange | null) => {
    setLiveDragRange(range);
  }, []);

  const handlePierreSelectionEnd = React.useCallback((range: SelectedLineRange | null) => {
    pointerDownInsideRef.current = false;
    setLiveDragRange(undefined);
    onLineSelectionEndRef.current?.(range);
  }, []);

  const effectiveSelectedLines =
    isControlledSelection && liveDragRange !== undefined ? liveDragRange : selectedLines;

  const validDiffLineRanges = React.useMemo(
    () => (canUsePierre && !hasConflictContent ? extractValidDiffLineRanges(diff) : null),
    [canUsePierre, diff, hasConflictContent],
  );

  const conflictTotalLines = React.useMemo(() => {
    if (!canUsePierre || !conflictContent) return 0;
    const normalized = conflictContent.replace(/\r\n/g, '\n');
    const parts = normalized.split('\n');
    if (parts.length > 1 && parts[parts.length - 1] === '') {
      parts.pop();
    }
    return parts.length;
  }, [canUsePierre, conflictContent]);

  const safePierrePatchSelectedLines = React.useMemo(() => {
    if (!validDiffLineRanges) return effectiveSelectedLines;
    return sanitizeDiffSelectedLines(effectiveSelectedLines, validDiffLineRanges);
  }, [effectiveSelectedLines, validDiffLineRanges]);

  const safePierreConflictSelectedLines = React.useMemo(() => {
    if (effectiveSelectedLines == null) return effectiveSelectedLines;
    if (conflictTotalLines <= 0) return null;
    const { start, end } = effectiveSelectedLines;
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 1 ||
      end < 1 ||
      start > conflictTotalLines ||
      end > conflictTotalLines
    ) {
      return null;
    }
    return effectiveSelectedLines;
  }, [conflictTotalLines, effectiveSelectedLines]);

  const pierreDiffOptions = React.useMemo(
    () => ({
      ...pierreBaseOptions,
      diffStyle: mode,
      overflow: wrapLines ? ('wrap' as const) : ('scroll' as const),
      lineDiffType: 'word-alt' as const,
      diffIndicators: 'bars' as const,
      hunkSeparators: 'line-info' as const,
      enableLineSelection: selectionEnabled,
      onLineSelectionStart:
        selectionEnabled && isControlledSelection ? handlePierreSelectionStart : undefined,
      onLineSelectionChange:
        selectionEnabled && isControlledSelection ? handlePierreSelectionChange : undefined,
      onLineSelectionEnd: selectionEnabled ? handlePierreSelectionEnd : undefined,
    }),
    [
      pierreBaseOptions,
      mode,
      wrapLines,
      selectionEnabled,
      isControlledSelection,
      handlePierreSelectionStart,
      handlePierreSelectionChange,
      handlePierreSelectionEnd,
    ],
  );

  const pierreConflictOptions = React.useMemo(
    () => ({
      ...pierreBaseOptions,
      overflow: wrapLines ? ('wrap' as const) : ('scroll' as const),
      lineDiffType: 'word-alt' as const,
      diffIndicators: 'bars' as const,
      hunkSeparators: 'line-info' as const,
      enableLineSelection: selectionEnabled,
      onLineSelectionStart:
        selectionEnabled && isControlledSelection ? handlePierreSelectionStart : undefined,
      onLineSelectionChange:
        selectionEnabled && isControlledSelection ? handlePierreSelectionChange : undefined,
      onLineSelectionEnd: selectionEnabled ? handlePierreSelectionEnd : undefined,
    }),
    [
      pierreBaseOptions,
      wrapLines,
      selectionEnabled,
      isControlledSelection,
      handlePierreSelectionStart,
      handlePierreSelectionChange,
      handlePierreSelectionEnd,
    ],
  );

  const normalizedPierrePatch = React.useMemo(
    () =>
      canUsePierre && !hasConflictContent && diffMountReady
        ? normalizePatchForPierre(diff, filePath)
        : '',
    [canUsePierre, diff, diffMountReady, filePath, hasConflictContent],
  );

  const pierreRenderAnnotation = React.useMemo(
    () =>
      renderAnnotation
        ? (annotation: { lineNumber: number; side: 'deletions' | 'additions'; metadata: unknown }) =>
            renderAnnotation(annotation)
        : undefined,
    [renderAnnotation],
  );

  const fallbackElement = (
    <FallbackDiffTable
      filePath={filePath}
      diff={diff}
      providedLines={providedLines}
      mode={mode}
      showLineNumbers={showLineNumbers}
      wrapLines={wrapLines}
      conflictContent={conflictContent}
      onMergeConflictAction={onMergeConflictAction}
      onLineSelectionEnd={onLineSelectionEnd}
      selectedLines={selectedLines}
      lineAnnotations={lineAnnotations}
      renderAnnotation={renderAnnotation}
    />
  );

  const pierreElement =
    canUsePierre && diffMountReady
      ? conflictContent
        ? (
          <PierreConflict
            file={{ name: filePath ?? 'conflict.txt', contents: conflictContent }}
            options={pierreConflictOptions}
            lineAnnotations={normalizedPierreAnnotations}
            renderAnnotation={pierreRenderAnnotation}
            selectedLines={safePierreConflictSelectedLines}
            renderMergeConflictUtility={(action) =>
              onMergeConflictAction ? (
                <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 font-sans text-xs select-none">
                  {(
                    [
                      ['current', t('diff.acceptCurrent')],
                      ['incoming', t('diff.acceptIncoming')],
                      ['both', t('diff.acceptBoth')],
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
                      {t('diff.annotateAction', { label })}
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
            selectedLines={safePierrePatchSelectedLines}
          />
        )
      : null;

  return (
    <div
      data-slot="diff-viewer"
      data-diff-engine={canUsePierre ? 'pierre' : 'fallback'}
      data-lang={activeLangId}
      data-lang-family={activeFamily}
      onPointerDownCapture={(ev) => {
        if (selectionEnabled) {
          activePointerIdRef.current = ev.pointerId;
          pointerDownInsideRef.current = true;
        }
      }}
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
            {filePath ?? t('diff.defaultTitle')}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-[12px] font-medium tabular">
              <span className="text-[var(--diff-add-fg)]">+{additions}</span>
              <span className="text-destructive">-{deletions}</span>
            </span>
            {showModeToggle ? (
              <SegmentedControl
                role="group"
                size="xs"
                ariaLabel={t('diff.viewModeGroup')}
                value={mode}
                onChange={setMode}
                className="rounded-md bg-muted"
                itemClassName="size-6 min-h-0 rounded-sm p-0"
                options={[
                  {
                    value: 'unified',
                    ariaLabel: t('diff.unifiedView'),
                    title: t('diff.unifiedView'),
                    label: <Rows2 className="size-3.5" strokeWidth={1.75} />,
                  },
                  {
                    value: 'split',
                    ariaLabel: t('diff.splitView'),
                    title: t('diff.splitView'),
                    label: <Columns2 className="size-3.5" strokeWidth={1.75} />,
                  },
                ]}
              />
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
        {!diffMountReady ? (
          <DiffViewerLoadingPlaceholder />
        ) : canUsePierre && pierreElement ? (
          <PierreBoundary
            key={diffMountIdentityKey}
            fallback={fallbackElement}
          >
            <React.Suspense fallback={<DiffViewerLoadingPlaceholder />}>{pierreElement}</React.Suspense>
          </PierreBoundary>
        ) : (
          fallbackElement
        )}
      </div>
    </div>
  );
});

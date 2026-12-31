/**
 * `[Renderer]` 统一代码差异与合并冲突预览组件（纯 CodeMirror 6 + Lezer 单引擎，对应 `design/0009`、`design/0059`、`design/0103`）。
 *
 * @remarks
 * - **主渲染引擎（CodeMirror 6 + Lezer，`components/code-editor/diff/`）**：浏览器运行时对全部标准 Unified / Split 补丁
 *   通过 `React.lazy()` 委托给 {@link RibbonDiffEditor}（`unifiedPatch` 投影 + 多区间词级高亮 + SVG 连接带 + Portal 批注）；
 * - **轻量静态视图**：仅在合并冲突预览（`conflictContent`）、预解析 `lines`、`@@@` 合并补丁或无 DOM 的 SSR 场景使用
 *   Lezer 语法高亮静态视图，全链路零 `@pierre/diffs` / Shadow DOM 依赖；
 * - **大补丁异步挂载**：超过 `8 KiB` 的补丁在浏览器首帧让出主线程展示轻占位，下一帧经 `rAF + startTransition` 挂载正文。
 */

import * as React from 'react';
import { Columns2, Rows2 } from 'lucide-react';
import { resolveLanguageMetadataForSource } from '@/components/code-editor/languages/detect';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { useDeferredMount } from '@/lib/asyncRender';
import { cn } from '@/lib/utils';
import {
  parseMergeConflictDocument,
  type DiffLineAnnotation,
  type MergeConflictActionPayload,
  type SelectedLineRange,
} from './diffTypes';
import {
  renderHighlightedLineSpans,
  useHighlightedCodeLines,
  type HighlightedCodeSpan,
} from './useHighlightedCodeLines';

const LazyRibbonDiffEditor = React.lazy(() =>
  import('@/components/code-editor/diff').then((m) => ({ default: m.RibbonDiffEditor })),
);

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

/** `[Renderer]` 单行 Unified Diff 语义类型枚举。 */
export type DiffLineKind = 'hunk' | 'add' | 'del' | 'context' | 'meta';

/** `[Renderer]` 解析后的单条代码差异行结构。 */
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

/** `[Renderer]` Unified Diff 字符串解析结果汇总。 */
export interface ParsedDiffResult {
  /** 按原始顺序解析出的所有差异行集合（包含 `meta` 与 `hunk` 头部）。 */
  lines: DiffLine[];
  /** 累计新增行数量（`kind === 'add'`）。 */
  additions: number;
  /** 累计删除行数量（`kind === 'del'`）。 */
  deletions: number;
}

const HUNK_HEADER_RE = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/;
const LARGE_DIFF_DEFER_BYTES = 8 * 1024;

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
 * 校验透传给差异渲染器的 `selectedLines` 是否落在当前补丁合法 Hunk 行范围内；越界时安全降级返回 `null`。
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

/** `[Renderer]` {@link DiffViewer} 代码变更对比视图组件属性。 */
export interface DiffViewerProps {
  /** 可选目标文件路径，显示于组件顶栏左侧并用于统一 Lezer 语言识别；省略且需渲染顶栏时显示 `'变更差异'`。 */
  filePath?: string;
  /** 原始 Unified Diff 补丁文本；当未传入 {@link DiffViewerProps.lines | lines} 时自动解析。 @defaultValue '' */
  diff?: string;
  /** 预解析完成的差异行集合；提供时优先使用且不再解析 `diff`。 */
  lines?: readonly DiffLine[];
  /** 显式覆盖顶栏展示的新增行数统计；省略时基于当前差异行自动汇总。 */
  additions?: number;
  /** 显式覆盖顶栏展示的删除行数统计；省略时基于当前差异行自动汇总。 */
  deletions?: number;
  /** 视图布局模式：`'unified'`（统一单栏）或 `'split'`（左右双栏对比）。 @defaultValue 'unified' */
  mode?: 'unified' | 'split';
  /** 是否在顶栏右侧展示单栏 / 双栏视图切换按钮组。 @defaultValue false */
  showModeToggle?: boolean;
  /** 是否显示新旧文件行号列。 @defaultValue true */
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
  /** 已加入待发批注的持续朱批高亮行区间列表（由 CM6 原生装饰与行号槽渲染）。 */
  annotatedRanges?: readonly SelectedLineRange[];
  lineAnnotations?: DiffLineAnnotation<unknown>[];
  renderAnnotation?: (annotation: DiffLineAnnotation<unknown>) => React.ReactNode;
  /** 覆盖外层卡片容器的额外样式类名。 */
  className?: string;
}

// ==============================
// 私有辅助：补丁统计、多文件拆分与静态兜底视图
// ==============================

function hasUnifiedDiffHunk(diff: string): boolean {
  return Boolean(diff) && /^@@\s+-\d+/m.test(diff);
}

function countUnifiedDiffStatsQuick(diff: string): { additions: number; deletions: number } {
  if (!diff) return { additions: 0, deletions: 0 };
  let additions = 0;
  let deletions = 0;
  let inHunk = false;
  for (const raw of diff.replace(/\r\n?/g, '\n').split('\n')) {
    if (raw.startsWith('@@ ')) {
      inHunk = true;
      continue;
    }
    if (raw.startsWith('diff --git ') || raw.startsWith('--- ') || raw.startsWith('+++ ')) {
      inHunk = false;
      continue;
    }
    if (!inHunk) continue;
    if (raw.startsWith('+')) additions += 1;
    else if (raw.startsWith('-')) deletions += 1;
  }
  return { additions, deletions };
}

interface PatchFileSegment {
  readonly filePath: string;
  readonly patch: string;
}

/** 将可能包含多段 `diff --git` 的联合补丁拆分为单文件补丁数组，确保每个文件独立走连接带/语言高亮。 */
function splitMultiFilePatch(diff: string, fallbackPath?: string): PatchFileSegment[] {
  const normalized = diff.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const indices: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i]!.startsWith('diff --git ')) {
      indices.push(i);
    }
  }
  if (indices.length <= 1) {
    return [{ filePath: fallbackPath || 'diff.txt', patch: normalized }];
  }
  const segments: PatchFileSegment[] = [];
  for (let s = 0; s < indices.length; s += 1) {
    const start = indices[s]!;
    const end = s + 1 < indices.length ? indices[s + 1]! : lines.length;
    const chunk = lines.slice(start, end).join('\n');
    const header = lines[start]!;
    const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(header);
    const segPath = match?.[2] ?? fallbackPath ?? `file-${s + 1}.txt`;
    if (hasUnifiedDiffHunk(chunk)) {
      segments.push({ filePath: segPath, patch: chunk });
    }
  }
  return segments.length > 0
    ? segments
    : [{ filePath: fallbackPath || 'diff.txt', patch: normalized }];
}

function isLineInRange(
  lineNo: number | undefined,
  side: 'deletions' | 'additions',
  range: SelectedLineRange | null | undefined,
): boolean {
  if (lineNo === undefined || !range) return false;
  const targetSide = range.side ?? 'additions';
  if (targetSide !== side) return false;
  const lo = Math.min(range.start, range.end);
  const hi = Math.max(range.start, range.end);
  return lineNo >= lo && lineNo <= hi;
}

function buildAnnotatedIndex(annotations: readonly DiffLineAnnotation<unknown>[] | undefined) {
  const additions = new Set<number>();
  const deletions = new Set<number>();
  const byKey = new Map<string, DiffLineAnnotation<unknown>[]>();
  if (!annotations) return { additions, deletions, byKey };
  for (const ann of annotations) {
    const side = ann.side === 'deletions' ? 'deletions' : 'additions';
    if (side === 'deletions') deletions.add(ann.lineNumber);
    else additions.add(ann.lineNumber);
    const key = `${side}:${ann.lineNumber}`;
    const bucket = byKey.get(key);
    if (bucket) bucket.push(ann);
    else byKey.set(key, [ann]);
  }
  return { additions, deletions, byKey };
}

function DiffViewerLoadingPlaceholder() {
  return (
    <div
      data-slot="diff-viewer-async-loading"
      className="space-y-1.5 px-3 py-2.5 select-none"
      aria-busy="true"
    >
      <div className="h-3 w-1/3 rounded bg-muted/70" />
      <div className="h-3 w-4/5 rounded bg-muted/50" />
      <div className="h-3 w-2/3 rounded bg-muted/40" />
    </div>
  );
}

/** 轻量合并冲突块预览视图（仅在列表态查看未解决冲突原文时使用，提供一键生成审阅建议按钮）。 */
const StaticConflictView = React.memo(function StaticConflictView({
  filePath,
  conflictContent,
  showLineNumbers,
  wrapLines,
  onMergeConflictAction,
  selectedLines,
  lineAnnotations,
  renderAnnotation,
}: {
  readonly filePath?: string;
  readonly conflictContent: string;
  readonly showLineNumbers: boolean;
  readonly wrapLines: boolean;
  readonly onMergeConflictAction?: (action: MergeConflictActionPayload) => void;
  readonly selectedLines?: SelectedLineRange | null;
  readonly lineAnnotations?: readonly DiffLineAnnotation<unknown>[];
  readonly renderAnnotation?: (annotation: DiffLineAnnotation<unknown>) => React.ReactNode;
}) {
  const { t } = useAppTranslation('common');
  const conflictDoc = React.useMemo(() => {
    const normalized = conflictContent.replace(/\r\n/g, '\n');
    const rawLines = normalized.split('\n');
    if (rawLines.length > 1 && rawLines[rawLines.length - 1] === '') rawLines.pop();
    return { rawLines, segments: parseMergeConflictDocument(conflictContent) };
  }, [conflictContent]);
  const highlight = useHighlightedCodeLines({ lines: conflictDoc.rawLines, filePath });
  const annotated = React.useMemo(() => buildAnnotatedIndex(lineAnnotations), [lineAnnotations]);
  const wrapClass = wrapLines ? 'whitespace-pre-wrap break-words' : 'whitespace-pre';
  const colSpan = showLineNumbers ? 3 : 2;

  const renderAnns = (lineNo: number, prefix: string) => {
    if (!renderAnnotation) return null;
    const list = annotated.byKey.get(`additions:${lineNo}`);
    if (!list?.length) return null;
    return list.map((ann, idx) => (
      <tr key={`${prefix}-ann-${lineNo}-${idx}`}>
        <td colSpan={colSpan} className="p-0 font-sans">
          {renderAnnotation(ann)}
        </td>
      </tr>
    ));
  };

  return (
    <div data-slot="diff-conflict-view">
      <table className="w-full border-collapse">
        <tbody>
          {conflictDoc.segments.map((seg, segIdx) => {
            if (seg.kind === 'normal') {
              return seg.lines.map((lineText, idx) => {
                const lineNo = seg.startLineNumber + idx;
                return (
                  <React.Fragment key={`cn-${segIdx}-${lineNo}`}>
                    <tr
                      data-slot="diff-code-line"
                      data-line={lineNo}
                      data-side="additions"
                      data-line-type="context"
                      data-selected-line={isLineInRange(lineNo, 'additions', selectedLines) ? 'true' : undefined}
                      data-annotated={annotated.additions.has(lineNo) ? 'true' : undefined}
                    >
                      {showLineNumbers ? (
                        <td
                          data-line-number={lineNo}
                          data-column-number={lineNo}
                          className="w-[1%] min-w-[3.4ch] select-none px-2 text-right text-[11px] opacity-60 tabular"
                        >
                          {lineNo}
                        </td>
                      ) : null}
                      <td className="w-[1%] select-none pl-2 pr-1 text-center opacity-70">{' '}</td>
                      <td data-slot="diff-line-content" className={cn('pr-3', wrapClass)}>
                        {renderHighlightedLineSpans(lineText, highlight.highlightedLines?.[lineNo - 1])}
                      </td>
                    </tr>
                    {renderAnns(lineNo, `cn-${segIdx}`)}
                  </React.Fragment>
                );
              });
            }

            const { region } = seg;
            return (
              <React.Fragment key={`cc-${region.index}`}>
                <tr
                  data-slot="diff-conflict-header"
                  className="border-y border-border bg-muted/55 text-[11.5px] text-muted-foreground select-none"
                >
                  <td colSpan={colSpan} className="px-3 py-1.5 font-sans">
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
                              onClick={() => onMergeConflictAction({ resolution, conflict: region })}
                            >
                              {t('diff.annotateAction', { label })}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </td>
                </tr>
                {[
                  { kind: 'cur', lines: region.currentLines, start: region.currentStartLine, cls: 'verdor-conflict-current-row', sign: '+', signCls: 'text-[var(--diff-add-fg)]' },
                  { kind: 'inc', lines: region.incomingLines, start: region.incomingStartLine, cls: 'verdor-conflict-incoming-row', sign: '+', signCls: 'text-[var(--diff-ours-fg)]' },
                ].map((group) =>
                  group.lines.map((lineText, idx) => {
                    const lineNo = group.start + idx;
                    return (
                      <React.Fragment key={`cc-${group.kind}-${region.index}-${lineNo}`}>
                        <tr
                          data-slot="diff-code-line"
                          data-line={lineNo}
                          data-side="additions"
                          data-line-type="change-addition"
                          className={group.cls}
                        >
                          {showLineNumbers ? (
                            <td
                              data-line-number={lineNo}
                              data-column-number={lineNo}
                              className="w-[1%] min-w-[3.4ch] select-none px-2 text-right text-[11px] opacity-65 tabular"
                            >
                              {lineNo}
                            </td>
                          ) : null}
                          <td className={cn('w-[1%] select-none pl-2 pr-1 text-center', group.signCls)}>
                            {group.sign}
                          </td>
                          <td data-slot="diff-line-content" className={cn('pr-3', wrapClass)}>
                            {renderHighlightedLineSpans(lineText, highlight.highlightedLines?.[lineNo - 1])}
                          </td>
                        </tr>
                        {renderAnns(lineNo, `cc-${group.kind}-${region.index}`)}
                      </React.Fragment>
                    );
                  }),
                )}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
});

/** 轻量无 DOM / SSR / 预解析行静态兜底渲染（供无浏览器环境单测、预解析 `lines` 与 `@@@` 合并补丁使用）。 */
const StaticPatchFallback = React.memo(function StaticPatchFallback({
  filePath,
  diff,
  providedLines,
  showLineNumbers,
  wrapLines,
  selectedLines,
  lineAnnotations,
  renderAnnotation,
}: {
  readonly filePath?: string;
  readonly diff: string;
  readonly providedLines?: readonly DiffLine[];
  readonly showLineNumbers: boolean;
  readonly wrapLines: boolean;
  readonly selectedLines?: SelectedLineRange | null;
  readonly lineAnnotations?: readonly DiffLineAnnotation<unknown>[];
  readonly renderAnnotation?: (annotation: DiffLineAnnotation<unknown>) => React.ReactNode;
}) {
  const lines = React.useMemo(() => {
    const all = providedLines ?? parseUnifiedDiff(diff).lines;
    return all.filter((l) => l.kind !== 'meta');
  }, [diff, providedLines]);

  const codeTexts = React.useMemo(() => lines.map((l) => l.content), [lines]);
  const highlight = useHighlightedCodeLines({
    lines: codeTexts,
    filePath,
    disabled: lines.length === 0,
  });
  const annotated = React.useMemo(() => buildAnnotatedIndex(lineAnnotations), [lineAnnotations]);
  const wrapClass = wrapLines ? 'whitespace-pre-wrap break-words' : 'whitespace-pre';
  const colSpan = showLineNumbers ? 4 : 2;

  return (
    <table className="w-full border-collapse">
      <tbody>
        {lines.map((line, index) => {
          if (line.kind === 'hunk') {
            return (
              <tr key={`h-${index}`} className="bg-muted/45 text-[11px] text-muted-foreground select-none">
                <td colSpan={colSpan} className="px-3 py-1 font-mono">
                  {line.content}
                </td>
              </tr>
            );
          }
          const side: 'deletions' | 'additions' = line.kind === 'del' ? 'deletions' : 'additions';
          const primaryLine = line.kind === 'del' ? line.oldLine : (line.newLine ?? line.oldLine);
          const spans: readonly HighlightedCodeSpan[] | undefined = highlight.highlightedLines?.[index];
          const anns = primaryLine !== undefined ? annotated.byKey.get(`${side}:${primaryLine}`) : undefined;
          const rowTone =
            line.kind === 'add'
              ? 'bg-[var(--diff-add-bg)]'
              : line.kind === 'del'
                ? 'bg-[var(--diff-del-bg)]'
                : undefined;
          const sign = line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' ';
          const signTone =
            line.kind === 'add'
              ? 'text-[var(--diff-add-fg)]'
              : line.kind === 'del'
                ? 'text-[var(--diff-del-fg)]'
                : 'opacity-45';
          const lineType =
            line.kind === 'add'
              ? 'change-addition'
              : line.kind === 'del'
                ? 'change-deletion'
                : 'context';

          return (
            <React.Fragment key={`l-${index}`}>
              <tr
                data-slot="diff-code-line"
                data-line={primaryLine}
                data-alt-line={line.kind === 'context' ? line.oldLine : undefined}
                data-side={side}
                data-line-type={lineType}
                data-selected-line={isLineInRange(primaryLine, side, selectedLines) ? 'true' : undefined}
                data-annotated={
                  primaryLine !== undefined &&
                  (side === 'deletions' ? annotated.deletions.has(primaryLine) : annotated.additions.has(primaryLine))
                    ? 'true'
                    : undefined
                }
                className={rowTone}
              >
                {showLineNumbers ? (
                  <>
                    <td
                      data-column-number={line.oldLine}
                      className="w-[1%] min-w-[3.4ch] select-none px-2 text-right text-[11px] opacity-55 tabular"
                    >
                      {line.oldLine ?? ''}
                    </td>
                    <td
                      data-column-number={line.newLine}
                      className="w-[1%] min-w-[3.4ch] select-none px-2 text-right text-[11px] opacity-55 tabular"
                    >
                      {line.newLine ?? ''}
                    </td>
                  </>
                ) : null}
                <td className={cn('w-[1%] select-none pl-1.5 pr-1 text-center', signTone)}>{sign}</td>
                <td data-slot="diff-line-content" className={cn('pr-3', wrapClass)}>
                  {renderHighlightedLineSpans(line.content, spans)}
                </td>
              </tr>
              {renderAnnotation && anns?.length
                ? anns.map((ann, annIdx) => (
                    <tr key={`l-${index}-ann-${annIdx}`}>
                      <td colSpan={colSpan} className="p-0 font-sans">
                        {renderAnnotation(ann)}
                      </td>
                    </tr>
                  ))
                : null}
            </React.Fragment>
          );
        })}
      </tbody>
    </table>
  );
});

// ==============================
// 导出统一代码差异查看组件
// ==============================

/**
 * `[Renderer]` 统一代码差异与合并冲突查看组件（纯 CodeMirror 6 + Lezer 单引擎）。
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
  annotatedRanges,
  lineAnnotations,
  renderAnnotation,
  className,
}: DiffViewerProps) {
  const { t } = useAppTranslation('common');
  const [mode, setMode] = React.useState<'unified' | 'split'>(initialMode);

  React.useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  const hasBrowserDom = typeof window !== 'undefined' && typeof document !== 'undefined';
  const hasConflictContent = Boolean(conflictContent);
  const canUseCm6Ribbon =
    hasBrowserDom &&
    !providedLines &&
    !hasConflictContent &&
    hasUnifiedDiffHunk(diff) &&
    !/^@@@/m.test(diff);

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
      return { additions: providedAdditions ?? adds, deletions: providedDeletions ?? dels };
    }
    const quick = countUnifiedDiffStatsQuick(diff);
    return {
      additions: providedAdditions ?? quick.additions,
      deletions: providedDeletions ?? quick.deletions,
    };
  }, [diff, hideHeader, providedAdditions, providedDeletions, providedLines]);

  const langMeta = React.useMemo(() => resolveLanguageMetadataForSource(filePath), [filePath]);
  const diffMountIdentityKey = `${filePath ?? ''}::${hasConflictContent ? 'conflict' : 'diff'}`;
  const isLargePayload =
    (conflictContent ? conflictContent.length : diff.length) > LARGE_DIFF_DEFER_BYTES;
  const diffMountReady = useDeferredMount(diffMountIdentityKey, { immediate: !isLargePayload });

  const validDiffLineRanges = React.useMemo(
    () => (canUseCm6Ribbon ? extractValidDiffLineRanges(diff) : null),
    [canUseCm6Ribbon, diff],
  );
  const safeSelectedLines = React.useMemo(
    () => (validDiffLineRanges ? sanitizeDiffSelectedLines(selectedLines, validDiffLineRanges) : selectedLines),
    [selectedLines, validDiffLineRanges],
  );
  const patchSegments = React.useMemo(
    () => (canUseCm6Ribbon ? splitMultiFilePatch(diff, filePath) : []),
    [canUseCm6Ribbon, diff, filePath],
  );

  return (
    <div
      data-slot="diff-viewer"
      data-diff-engine={canUseCm6Ribbon ? 'cm6' : 'static'}
      data-lang={langMeta.id}
      data-lang-family={langMeta.family}
      className={cn(
        hideHeader
          ? 'min-w-0 text-foreground'
          : 'overflow-hidden rounded-lg border border-border bg-card text-foreground',
        className,
      )}
    >
      {!hideHeader && (filePath || showModeToggle || headerStats.additions > 0 || headerStats.deletions > 0) ? (
        <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/50 px-3 py-2 text-[12.5px] select-none">
          <span className="truncate font-mono font-medium text-foreground">
            {filePath ?? t('diff.defaultTitle')}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-[12px] font-medium tabular">
              <span className="text-[var(--diff-add-fg)]">+{headerStats.additions}</span>
              <span className="text-destructive">-{headerStats.deletions}</span>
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
        data-lang={langMeta.id}
        data-lang-family={langMeta.family}
        className={cn(
          // CM6 嵌入连续流且未设 maxHeight 时严禁加 overflow-auto，否则会截断 RibbonDiffEditor 的 findVerticalScrollParent 导致外层双栏同步滚动失效
          canUseCm6Ribbon
            ? cn('min-w-0', maxHeight !== undefined && 'overflow-auto')
            : 'verdor-code-editor verdor-code-editor--static overflow-auto verdor-code-surface py-1.5',
          wrapLines && !canUseCm6Ribbon && '[&_tr[data-slot=diff-code-line]>td]:align-top',
        )}
        style={maxHeight !== undefined ? { maxHeight } : undefined}
      >
        {!diffMountReady ? (
          <DiffViewerLoadingPlaceholder />
        ) : hasConflictContent && conflictContent ? (
          <StaticConflictView
            filePath={filePath}
            conflictContent={conflictContent}
            showLineNumbers={showLineNumbers}
            wrapLines={wrapLines}
            onMergeConflictAction={onMergeConflictAction}
            selectedLines={selectedLines}
            lineAnnotations={lineAnnotations}
            renderAnnotation={renderAnnotation}
          />
        ) : canUseCm6Ribbon ? (
          <React.Suspense fallback={<DiffViewerLoadingPlaceholder />}>
            {patchSegments.length > 1 ? (
              <div className="divide-y divide-border">
                {patchSegments.map((seg, idx) => (
                  <div key={`${seg.filePath}-${idx}`}>
                    <div className="border-b border-border/60 bg-muted/35 px-3 py-1 font-mono text-[11px] font-medium text-muted-foreground select-none">
                      {seg.filePath}
                    </div>
                    <LazyRibbonDiffEditor
                      filePath={seg.filePath}
                      unifiedPatch={seg.patch}
                      layoutMode={mode === 'split' ? 'ribbon' : 'unified'}
                      editableSide="none"
                      embeddedInFlow
                      mirrorGutter
                      collapseUnchanged={false}
                      showLineNumbers={showLineNumbers}
                      wrapLines={wrapLines}
                      showOverviewRuler={false}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <LazyRibbonDiffEditor
                filePath={patchSegments[0]?.filePath ?? filePath ?? 'diff.txt'}
                unifiedPatch={patchSegments[0]?.patch ?? diff}
                layoutMode={mode === 'split' ? 'ribbon' : 'unified'}
                editableSide="none"
                embeddedInFlow
                mirrorGutter
                collapseUnchanged={false}
                showLineNumbers={showLineNumbers}
                wrapLines={wrapLines}
                showOverviewRuler={false}
                selectedLines={safeSelectedLines ?? null}
                annotatedRanges={annotatedRanges}
                lineAnnotations={lineAnnotations}
                renderAnnotation={renderAnnotation}
                onLineSelectionEnd={onLineSelectionEnd}
              />
            )}
          </React.Suspense>
        ) : (
          <StaticPatchFallback
            filePath={filePath}
            diff={diff}
            providedLines={providedLines}
            showLineNumbers={showLineNumbers}
            wrapLines={wrapLines}
            selectedLines={selectedLines}
            lineAnnotations={lineAnnotations}
            renderAnnotation={renderAnnotation}
          />
        )}
      </div>
    </div>
  );
});

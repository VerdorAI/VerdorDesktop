/**
 * `[Renderer]` 编辑工具调用变更集解析、聚焦 Diff Hunk 切分与 Markdown 渲染态变更块编排模块。
 *
 * @remarks
 * 承接 `design/0015`（文件与代码变更 HoverCard 差异聚焦）与 `design/0023`（Markdown 文档变更块级呈现）。
 */

import type { ToolCallTimelineItem } from '@/entities/timeline/index';
import {
  parseMarkdownToBlocks,
  type MarkdownBlockSlice,
} from '@/components/markdown-editor/blockModel';

// ==============================
// 导出编辑变更模型与 Diff Hunk / Markdown 块契约
// ==============================

/** 单段结构化文本替换描述（适配 `edit_file` / `replace_file_content` / `multi_replace` 等工具入参）。 */
export interface EditTextReplacement {
  /** 替换前原文（新增文件或纯插入时为空字符串）。 */
  readonly oldText: string;
  /** 替换后新文本（纯删除时为空字符串）。 */
  readonly newText: string;
  /** 可选 1-based 起始行提示（如工具入参中的 `StartLine`）。 */
  readonly startLineHint?: number;
}

/** 从编辑类工具调用中提取出的统一变更集。 */
export interface ToolEditChangeSet {
  /** 变更来源形态。 */
  readonly kind: 'unified_patch' | 'replacements' | 'full_write';
  /** 原始 Unified Diff 补丁文本（`kind === 'unified_patch'` 时提供）。 */
  readonly rawPatch?: string;
  /** 有序的文本替换/写入片段列表。 */
  readonly replacements: readonly EditTextReplacement[];
}

/** 单个可独立渲染与跳转定位的 Unified Diff 变更块（Hunk）。 */
export interface FocusedDiffHunk {
  /** 0-based 顺序索引。 */
  readonly index: number;
  /** 带 `---` / `+++` 文件头与单个 `@@ ... @@` 块的独立 Unified Diff 补丁。 */
  readonly patchText: string;
  /** 旧文件起始行（1-based，纯新增时可为 0）。 */
  readonly oldStart: number;
  /** 旧文件覆盖行数。 */
  readonly oldLines: number;
  /** 新文件起始行（1-based，纯删除时可为 0）。 */
  readonly newStart: number;
  /** 新文件覆盖行数。 */
  readonly newLines: number;
  /** 本块实际新增/修改覆盖的新文件起始行（1-based，不含前后未变上下文行）。 */
  readonly changeStartLine: number;
  /** 本块实际新增/修改覆盖的新文件结束行（1-based，不含前后未变上下文行）。 */
  readonly changeEndLine: number;
  /** 本块新增行数。 */
  readonly added: number;
  /** 本块删除行数。 */
  readonly removed: number;
  /** 用于 UI 定位角标的简短行号标签（例如 `L42–L48`）。 */
  readonly label: string;
  /** 纯删除或含删改场景下的被删内容精简预览（用于 Markdown 渲染态删除锚点）。 */
  readonly removedPreview?: string;
}

/** Markdown 渲染态 Diff 块的变更类型。 */
export type MarkdownDiffBlockStatus = 'unchanged' | 'added' | 'modified' | 'deleted';

/** Markdown 渲染态 Diff 视图中的单个渲染条目（块、删除锚点或折叠省略提示）。 */
export type MarkdownDiffRenderItem =
  | {
      readonly kind: 'block';
      readonly key: string;
      readonly status: 'unchanged' | 'added' | 'modified';
      readonly stopIndex?: number;
      readonly block: MarkdownBlockSlice;
      readonly startLine: number;
      readonly endLine: number;
      readonly added?: number;
      readonly removed?: number;
    }
  | {
      readonly kind: 'deleted';
      readonly key: string;
      readonly status: 'deleted';
      readonly stopIndex: number;
      readonly markdown: string;
      readonly startLine: number;
      readonly endLine: number;
      readonly removed: number;
    }
  | {
      readonly kind: 'omitted';
      readonly key: string;
      readonly omittedCount: number;
    };

/** Markdown 渲染态 Diff 的有序变更停靠点（供 `1 / N` 与 `上一处 / 下一处` 跳转使用）。 */
export interface MarkdownDiffStop {
  readonly index: number;
  readonly itemKey: string;
  readonly label: string;
  readonly status: Exclude<MarkdownDiffBlockStatus, 'unchanged'>;
}

/** Markdown 渲染态 Diff 块的完整编排结果。 */
export interface MarkdownDiffBlockPlan {
  readonly items: readonly MarkdownDiffRenderItem[];
  readonly stops: readonly MarkdownDiffStop[];
  readonly totalBlocks: number;
}

// ==============================
// 内部常量与文本/Diff 辅助函数
// ==============================

const DEFAULT_CONTEXT_LINES = 3;
const MAX_LCS_MATRIX_CELLS = 160_000;
const MAX_FULL_WRITE_PREVIEW_LINES = 240;
const HUNK_HEADER_RE = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@(.*)$/;

function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function splitLinesPreserve(text: string): string[] {
  if (!text) return [];
  const normalized = normalizeLineEndings(text);
  const lines = normalized.split('\n');
  // 末尾单独的换行符不视为多出一条空行内容，避免合成 Diff 出现幽灵空行。
  if (lines.length > 1 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

function pickFirstString(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === 'string') return val;
  }
  return undefined;
}

function pickFirstPositiveInt(
  record: Record<string, unknown>,
  keys: readonly string[],
): number | undefined {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === 'number' && Number.isFinite(val) && val >= 1) {
      return Math.floor(val);
    }
    if (typeof val === 'string' && /^\d+$/.test(val.trim())) {
      const parsed = Number.parseInt(val.trim(), 10);
      if (Number.isFinite(parsed) && parsed >= 1) return parsed;
    }
  }
  return undefined;
}

function looksLikeUnifiedPatch(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  return (
    /^diff --git /m.test(trimmed) ||
    (/^---\s+/m.test(trimmed) && /^\+\+\+\s+/m.test(trimmed) && /^@@\s+/m.test(trimmed)) ||
    /^@@\s+-\d+(?:,\d+)?\s+\+\d+(?:,\d+)?\s+@@/m.test(trimmed)
  );
}

function normalizePatchHeaderPath(filePath: string): string {
  const cleaned = filePath.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  return cleaned || 'file';
}

function formatHunkLabel(startLine: number, endLine: number, isPureDelete: boolean): string {
  const safeStart = Math.max(1, startLine);
  const safeEnd = Math.max(safeStart, endLine);
  if (isPureDelete) {
    return `L${safeStart} 删除`;
  }
  return safeEnd > safeStart ? `L${safeStart}–L${safeEnd}` : `L${safeStart}`;
}

function summarizeRemovedLines(lines: readonly string[]): string | undefined {
  const nonEmpty = lines.map((line) => line.trimEnd()).filter((line) => line.trim().length > 0);
  if (nonEmpty.length === 0) return undefined;
  const preview = nonEmpty.slice(0, 6).join('\n');
  return nonEmpty.length > 6 ? `${preview}\n…（共删除 ${nonEmpty.length} 行）` : preview;
}

type DiffOp = { readonly type: 'equal' | 'delete' | 'insert'; readonly line: string };

/**
 * 计算两段文本行配列的行级编辑操作序列（小规模走精确 LCS，超大规模自动降级防止阻塞主线程）。
 */
function computeLineDiffOps(oldLines: readonly string[], newLines: readonly string[]): DiffOp[] {
  const m = oldLines.length;
  const n = newLines.length;
  if (m === 0 && n === 0) return [];
  if (m === 0) return newLines.map((line) => ({ type: 'insert', line }));
  if (n === 0) return oldLines.map((line) => ({ type: 'delete', line }));

  // 剥离共同前后缀以大幅缩小 DP 矩阵尺寸
  let prefix = 0;
  while (prefix < m && prefix < n && oldLines[prefix] === newLines[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < m - prefix &&
    suffix < n - prefix &&
    oldLines[m - 1 - suffix] === newLines[n - 1 - suffix]
  ) {
    suffix += 1;
  }

  const midOld = oldLines.slice(prefix, m - suffix);
  const midNew = newLines.slice(prefix, n - suffix);
  const ops: DiffOp[] = [];

  for (let i = 0; i < prefix; i += 1) {
    ops.push({ type: 'equal', line: oldLines[i]! });
  }

  if (midOld.length === 0) {
    for (const line of midNew) ops.push({ type: 'insert', line });
  } else if (midNew.length === 0) {
    for (const line of midOld) ops.push({ type: 'delete', line });
  } else if (midOld.length * midNew.length > MAX_LCS_MATRIX_CELLS) {
    for (const line of midOld) ops.push({ type: 'delete', line });
    for (const line of midNew) ops.push({ type: 'insert', line });
  } else {
    const rows = midOld.length;
    const cols = midNew.length;
    const dp = new Uint32Array((rows + 1) * (cols + 1));
    const stride = cols + 1;
    for (let i = rows - 1; i >= 0; i -= 1) {
      const a = midOld[i]!;
      const rowOff = i * stride;
      const nextRowOff = (i + 1) * stride;
      for (let j = cols - 1; j >= 0; j -= 1) {
        if (a === midNew[j]) {
          dp[rowOff + j] = dp[nextRowOff + j + 1]! + 1;
        } else {
          const down = dp[nextRowOff + j]!;
          const right = dp[rowOff + j + 1]!;
          dp[rowOff + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < rows && j < cols) {
      if (midOld[i] === midNew[j]) {
        ops.push({ type: 'equal', line: midOld[i]! });
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * stride + j]! >= dp[i * stride + j + 1]!) {
        ops.push({ type: 'delete', line: midOld[i]! });
        i += 1;
      } else {
        ops.push({ type: 'insert', line: midNew[j]! });
        j += 1;
      }
    }
    while (i < rows) {
      ops.push({ type: 'delete', line: midOld[i]! });
      i += 1;
    }
    while (j < cols) {
      ops.push({ type: 'insert', line: midNew[j]! });
      j += 1;
    }
  }

  for (let i = m - suffix; i < m; i += 1) {
    ops.push({ type: 'equal', line: oldLines[i]! });
  }
  return ops;
}

/**
 * 在当前文件行数组中查找一段连续子行，优先靠近 `startLineHint` 并避开已命中过的起始位置。
 */
function findMatchingLineIndex(
  fileLines: readonly string[],
  needleLines: readonly string[],
  startLineHint: number | undefined,
  usedStarts: ReadonlySet<number>,
): number {
  if (needleLines.length === 0 || fileLines.length < needleLines.length) return -1;

  const matches: number[] = [];
  const first = needleLines[0]!;
  const maxStart = fileLines.length - needleLines.length;
  for (let i = 0; i <= maxStart; i += 1) {
    if (fileLines[i] !== first) continue;
    let allMatch = true;
    for (let k = 1; k < needleLines.length; k += 1) {
      if (fileLines[i + k] !== needleLines[k]) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) {
      matches.push(i);
    }
  }

  if (matches.length === 0) return -1;
  const available = matches.filter((idx) => !usedStarts.has(idx));
  const pool = available.length > 0 ? available : matches;

  if (startLineHint !== undefined && startLineHint >= 1) {
    const hintZero = startLineHint - 1;
    let best = pool[0]!;
    let bestDist = Math.abs(best - hintZero);
    for (let i = 1; i < pool.length; i += 1) {
      const dist = Math.abs(pool[i]! - hintZero);
      if (dist < bestDist) {
        best = pool[i]!;
        bestDist = dist;
      }
    }
    return best;
  }

  return pool[0]!;
}

/**
 * 将一段编辑操作序列按上下文间距切分为一个或多个标准 Unified Diff Hunk。
 */
function buildHunksFromOps(params: {
  readonly filePath: string;
  readonly ops: readonly DiffOp[];
  readonly baseOldLine: number;
  readonly baseNewLine: number;
  readonly leadingContext?: readonly string[];
  readonly trailingContext?: readonly string[];
  readonly startIndex: number;
}): FocusedDiffHunk[] {
  const {
    filePath,
    ops,
    baseOldLine,
    baseNewLine,
    leadingContext = [],
    trailingContext = [],
    startIndex,
  } = params;

  const fullOps: DiffOp[] = [
    ...leadingContext.map((line): DiffOp => ({ type: 'equal', line })),
    ...ops,
    ...trailingContext.map((line): DiffOp => ({ type: 'equal', line })),
  ];

  // 记录每条 op 对应的旧行号与新行号
  let curOld = Math.max(1, baseOldLine - leadingContext.length);
  let curNew = Math.max(1, baseNewLine - leadingContext.length);
  const annotated = fullOps.map((op) => {
    const entry = { ...op, oldLine: curOld, newLine: curNew };
    if (op.type === 'equal') {
      curOld += 1;
      curNew += 1;
    } else if (op.type === 'delete') {
      curOld += 1;
    } else {
      curNew += 1;
    }
    return entry;
  });

  // 找出所有非 equal 的变更区段，并将间距 <= 2 * DEFAULT_CONTEXT_LINES 的区段合并为一个 hunk
  const changeRanges: Array<{ start: number; end: number }> = [];
  for (let i = 0; i < annotated.length; i += 1) {
    if (annotated[i]!.type === 'equal') continue;
    const prev = changeRanges[changeRanges.length - 1];
    if (prev && i - prev.end <= DEFAULT_CONTEXT_LINES * 2 + 1) {
      prev.end = i;
    } else {
      changeRanges.push({ start: i, end: i });
    }
  }

  if (changeRanges.length === 0) return [];

  const headerPath = normalizePatchHeaderPath(filePath);
  const out: FocusedDiffHunk[] = [];

  for (let r = 0; r < changeRanges.length; r += 1) {
    const range = changeRanges[r]!;
    const sliceStart = Math.max(0, range.start - DEFAULT_CONTEXT_LINES);
    const sliceEnd = Math.min(annotated.length - 1, range.end + DEFAULT_CONTEXT_LINES);
    const slice = annotated.slice(sliceStart, sliceEnd + 1);

    let oldCount = 0;
    let newCount = 0;
    let added = 0;
    let removed = 0;
    let changeStartLine = Number.POSITIVE_INFINITY;
    let changeEndLine = 0;
    const removedTexts: string[] = [];
    const bodyLines: string[] = [];

    for (const item of slice) {
      if (item.type === 'equal') {
        oldCount += 1;
        newCount += 1;
        bodyLines.push(` ${item.line}`);
      } else if (item.type === 'delete') {
        oldCount += 1;
        removed += 1;
        removedTexts.push(item.line);
        bodyLines.push(`-${item.line}`);
        if (item.newLine < changeStartLine) changeStartLine = item.newLine;
        if (item.newLine > changeEndLine) changeEndLine = item.newLine;
      } else {
        newCount += 1;
        added += 1;
        bodyLines.push(`+${item.line}`);
        if (item.newLine < changeStartLine) changeStartLine = item.newLine;
        if (item.newLine > changeEndLine) changeEndLine = item.newLine;
      }
    }

    const firstItem = slice[0]!;
    const oldStart = oldCount === 0 ? 0 : firstItem.oldLine;
    const newStart = newCount === 0 ? 0 : firstItem.newLine;
    const safeChangeStart = Number.isFinite(changeStartLine) ? Math.max(1, changeStartLine) : Math.max(1, newStart);
    const safeChangeEnd = Math.max(safeChangeStart, changeEndLine);

    const hunkHeader = `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`;
    const patchText = [
      `--- a/${headerPath}`,
      `+++ b/${headerPath}`,
      hunkHeader,
      ...bodyLines,
    ].join('\n');

    out.push({
      index: startIndex + out.length,
      patchText,
      oldStart,
      oldLines: oldCount,
      newStart,
      newLines: newCount,
      changeStartLine: safeChangeStart,
      changeEndLine: safeChangeEnd,
      added,
      removed,
      label: formatHunkLabel(safeChangeStart, safeChangeEnd, added === 0 && removed > 0),
      removedPreview: summarizeRemovedLines(removedTexts),
    });
  }

  return out;
}

// ==============================
// 导出工具变更提取与 Hunk 构建纯函数
// ==============================

/**
 * 从编辑类工具调用的 `output` / `inputJson` 中提取结构化变更集（Unified Diff、单/多处替换或整文件覆写）。
 */
export function extractEditChangeSetFromToolCall(
  tool: ToolCallTimelineItem,
): ToolEditChangeSet | undefined {
  const candidates: string[] = [];
  if (tool.output?.trim()) {
    candidates.push(tool.output);
  }

  let parsedInput: Record<string, unknown> | null = null;
  if (tool.inputJson?.trim()) {
    try {
      const parsed = JSON.parse(tool.inputJson);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        parsedInput = parsed as Record<string, unknown>;
      }
    } catch {
      // 忽略流式尚未闭合的 JSON
    }
  }

  if (parsedInput) {
    for (const key of ['patch', 'diff', 'unified_diff', 'unifiedDiff']) {
      const val = parsedInput[key];
      if (typeof val === 'string' && val.trim()) {
        candidates.push(val);
      }
    }
  }

  for (const candidate of candidates) {
    if (looksLikeUnifiedPatch(candidate)) {
      return {
        kind: 'unified_patch',
        rawPatch: candidate.trim(),
        replacements: [],
      };
    }
  }

  if (!parsedInput) return undefined;

  const arrayKeys = ['Edits', 'edits', 'ReplacementChunks', 'replacement_chunks', 'changes'];
  for (const key of arrayKeys) {
    const rawList = parsedInput[key];
    if (!Array.isArray(rawList) || rawList.length === 0) continue;
    const replacements: EditTextReplacement[] = [];
    for (const entry of rawList) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const obj = entry as Record<string, unknown>;
      const oldText = pickFirstString(obj, [
        'Target',
        'target',
        'TargetContent',
        'targetContent',
        'old_string',
        'oldString',
        'old_text',
        'oldText',
        'search',
      ]);
      const newText = pickFirstString(obj, [
        'Replacement',
        'replacement',
        'ReplacementContent',
        'replacementContent',
        'new_string',
        'newString',
        'new_text',
        'newText',
        'replace',
      ]);
      if (oldText === undefined && newText === undefined) continue;
      const resolvedOld = oldText ?? '';
      const resolvedNew = newText ?? '';
      if (resolvedOld === resolvedNew) continue;
      replacements.push({
        oldText: resolvedOld,
        newText: resolvedNew,
        startLineHint: pickFirstPositiveInt(obj, ['StartLine', 'startLine', 'start_line', 'line']),
      });
    }
    if (replacements.length > 0) {
      return { kind: 'replacements', replacements };
    }
  }

  const singleOld = pickFirstString(parsedInput, [
    'Target',
    'target',
    'TargetContent',
    'targetContent',
    'old_string',
    'oldString',
    'old_text',
    'oldText',
    'OldString',
  ]);
  const singleNew = pickFirstString(parsedInput, [
    'Replacement',
    'replacement',
    'ReplacementContent',
    'replacementContent',
    'new_string',
    'newString',
    'new_text',
    'newText',
    'NewString',
  ]);
  if ((singleOld !== undefined || singleNew !== undefined) && (singleOld ?? '') !== (singleNew ?? '')) {
    return {
      kind: 'replacements',
      replacements: [
        {
          oldText: singleOld ?? '',
          newText: singleNew ?? '',
          startLineHint: pickFirstPositiveInt(parsedInput, [
            'StartLine',
            'startLine',
            'start_line',
            'line',
          ]),
        },
      ],
    };
  }

  const fullContent = pickFirstString(parsedInput, [
    'Content',
    'content',
    'CodeContent',
    'codeContent',
    'file_content',
    'fileContent',
  ]);
  if (fullContent !== undefined && fullContent.length > 0) {
    return {
      kind: 'full_write',
      replacements: [{ oldText: '', newText: fullContent, startLineHint: 1 }],
    };
  }

  return undefined;
}

/**
 * 将原始 Unified Diff 补丁拆分为按出现顺序排列的独立 {@link FocusedDiffHunk} 数组。
 */
export function splitUnifiedDiffIntoHunks(
  rawPatch: string,
  fallbackFilePath: string,
): FocusedDiffHunk[] {
  const normalized = normalizeLineEndings(rawPatch).trim();
  if (!normalized) return [];

  const diffStart = normalized.indexOf('diff --git ');
  const content = diffStart >= 0 ? normalized.slice(diffStart) : normalized;
  const lines = content.split('\n');

  const fallbackHeaderPath = normalizePatchHeaderPath(fallbackFilePath);
  let headerMinus = `--- a/${fallbackHeaderPath}`;
  let headerPlus = `+++ b/${fallbackHeaderPath}`;

  const hunks: FocusedDiffHunk[] = [];
  let currentHeader: {
    oldStart: number;
    oldLines: number;
    newStart: number;
    newLines: number;
    rawHeader: string;
  } | null = null;
  let currentBody: string[] = [];

  const flushCurrent = () => {
    if (!currentHeader) return;
    let curNew = currentHeader.newStart;
    let added = 0;
    let removed = 0;
    let changeStartLine = Number.POSITIVE_INFINITY;
    let changeEndLine = 0;
    const removedTexts: string[] = [];

    for (const line of currentBody) {
      if (line.startsWith('+') && !line.startsWith('+++')) {
        added += 1;
        if (curNew < changeStartLine) changeStartLine = curNew;
        if (curNew > changeEndLine) changeEndLine = curNew;
        curNew += 1;
      } else if (line.startsWith('-') && !line.startsWith('---')) {
        removed += 1;
        removedTexts.push(line.slice(1));
        if (curNew < changeStartLine) changeStartLine = curNew;
        if (curNew > changeEndLine) changeEndLine = curNew;
      } else if (line.startsWith(' ') || line === '') {
        curNew += 1;
      }
    }

    const safeChangeStart = Number.isFinite(changeStartLine)
      ? Math.max(1, changeStartLine)
      : Math.max(1, currentHeader.newStart);
    const safeChangeEnd = Math.max(safeChangeStart, changeEndLine);

    hunks.push({
      index: hunks.length,
      patchText: [headerMinus, headerPlus, currentHeader.rawHeader, ...currentBody].join('\n'),
      oldStart: currentHeader.oldStart,
      oldLines: currentHeader.oldLines,
      newStart: currentHeader.newStart,
      newLines: currentHeader.newLines,
      changeStartLine: safeChangeStart,
      changeEndLine: safeChangeEnd,
      added,
      removed,
      label: formatHunkLabel(safeChangeStart, safeChangeEnd, added === 0 && removed > 0),
      removedPreview: summarizeRemovedLines(removedTexts),
    });

    currentHeader = null;
    currentBody = [];
  };

  for (const line of lines) {
    if (line.startsWith('--- ')) {
      flushCurrent();
      headerMinus = line;
      continue;
    }
    if (line.startsWith('+++ ')) {
      headerPlus = line;
      continue;
    }
    if (
      line.startsWith('diff --git ') ||
      line.startsWith('index ') ||
      line.startsWith('new file mode ') ||
      line.startsWith('deleted file mode ')
    ) {
      flushCurrent();
      continue;
    }
    const match = line.match(HUNK_HEADER_RE);
    if (match) {
      flushCurrent();
      const oldStart = Number.parseInt(match[1]!, 10);
      const oldLines = match[2] !== undefined ? Number.parseInt(match[2], 10) : 1;
      const newStart = Number.parseInt(match[3]!, 10);
      const newLines = match[4] !== undefined ? Number.parseInt(match[4], 10) : 1;
      currentHeader = {
        oldStart,
        oldLines,
        newStart,
        newLines,
        rawHeader: line,
      };
      continue;
    }
    if (currentHeader) {
      currentBody.push(line);
    }
  }
  flushCurrent();

  return hunks;
}

/**
 * 结合原始 `patch`、结构化 `editChangeSet` 与可选的当前磁盘全文，构建聚焦变更的有序 {@link FocusedDiffHunk} 列表。
 */
export function buildFocusedDiffHunks(params: {
  readonly filePath: string;
  readonly patch?: string;
  readonly editChangeSet?: ToolEditChangeSet;
  readonly currentFileContent?: string;
}): FocusedDiffHunk[] {
  const { filePath, patch, editChangeSet, currentFileContent } = params;

  const rawPatch =
    patch && patch.trim().length > 0
      ? patch
      : editChangeSet?.kind === 'unified_patch'
        ? editChangeSet.rawPatch
        : undefined;

  if (rawPatch) {
    const parsed = splitUnifiedDiffIntoHunks(rawPatch, filePath);
    if (parsed.length > 0) return parsed;
  }

  if (!editChangeSet || editChangeSet.replacements.length === 0) {
    return [];
  }

  if (editChangeSet.kind === 'full_write') {
    const writeText = editChangeSet.replacements[0]?.newText ?? '';
    const allLines = splitLinesPreserve(writeText);
    if (allLines.length === 0) return [];
    const clipped = allLines.slice(0, MAX_FULL_WRITE_PREVIEW_LINES);
    const headerPath = normalizePatchHeaderPath(filePath);
    const patchText = [
      '--- /dev/null',
      `+++ b/${headerPath}`,
      `@@ -0,0 +1,${clipped.length} @@`,
      ...clipped.map((line) => `+${line}`),
    ].join('\n');
    return [
      {
        index: 0,
        patchText,
        oldStart: 0,
        oldLines: 0,
        newStart: 1,
        newLines: clipped.length,
        changeStartLine: 1,
        changeEndLine: clipped.length,
        added: allLines.length,
        removed: 0,
        label: formatHunkLabel(1, allLines.length, false),
      },
    ];
  }

  const fileLines = currentFileContent ? splitLinesPreserve(currentFileContent) : null;
  const usedStarts = new Set<number>();
  const allHunks: FocusedDiffHunk[] = [];

  for (const rep of editChangeSet.replacements) {
    const oldLines = splitLinesPreserve(rep.oldText);
    const newLines = splitLinesPreserve(rep.newText);
    const ops = computeLineDiffOps(oldLines, newLines);
    if (ops.length === 0) continue;

    let baseLine = rep.startLineHint ?? 1;
    let leadingContext: string[] = [];
    let trailingContext: string[] = [];

    if (fileLines && newLines.length > 0) {
      const foundIdx = findMatchingLineIndex(fileLines, newLines, rep.startLineHint, usedStarts);
      if (foundIdx >= 0) {
        usedStarts.add(foundIdx);
        baseLine = foundIdx + 1;
        const leadStart = Math.max(0, foundIdx - DEFAULT_CONTEXT_LINES);
        leadingContext = fileLines.slice(leadStart, foundIdx);
        const trailStart = foundIdx + newLines.length;
        trailingContext = fileLines.slice(
          trailStart,
          Math.min(fileLines.length, trailStart + DEFAULT_CONTEXT_LINES),
        );
      }
    } else if (fileLines && newLines.length === 0 && rep.startLineHint !== undefined) {
      const anchorIdx = Math.max(0, Math.min(fileLines.length, rep.startLineHint - 1));
      baseLine = anchorIdx + 1;
      leadingContext = fileLines.slice(Math.max(0, anchorIdx - DEFAULT_CONTEXT_LINES), anchorIdx);
      trailingContext = fileLines.slice(
        anchorIdx,
        Math.min(fileLines.length, anchorIdx + DEFAULT_CONTEXT_LINES),
      );
    }

    const built = buildHunksFromOps({
      filePath,
      ops,
      baseOldLine: baseLine,
      baseNewLine: baseLine,
      leadingContext,
      trailingContext,
      startIndex: allHunks.length,
    });
    allHunks.push(...built);
  }

  // 当磁盘全文可用时，按新文件起始行重新稳定排序并重编索引，保证「下一处」严格顺着文件从上往下跳
  if (fileLines && allHunks.length > 1) {
    allHunks.sort((a, b) => a.changeStartLine - b.changeStartLine || a.index - b.index);
    return allHunks.map((hunk, idx) => ({ ...hunk, index: idx }));
  }

  return allHunks;
}

// ==============================
// 导出 Markdown 渲染态 Diff Block 识别与定位引擎
// ==============================

/**
 * 将编辑变更映射到 Markdown 顶层渲染块，生成带语义变更高亮与多处跳转停靠点的渲染编排方案。
 *
 * @remarks
 * - 复用 `components/markdown-editor/blockModel.ts` 的 {@link parseMarkdownToBlocks} 进行结构化切块；
 * - 仅使用每个 hunk 剔除前后上下文后的真实改动行区间 `[changeStartLine, changeEndLine]` 匹配块，避免把相邻未改动段落误标为变更；
 * - 纯删除变更会在原相邻位置插入轻量 `deleted` 锚点块，既保留排版上下文又不遗漏删改；
 * - 对超长 Markdown 自动仅保留变更块及其前后各 1 个上下文块，中间折叠为省略提示条。
 */
export function computeMarkdownDiffBlocks(params: {
  readonly markdownContent: string;
  readonly hunks: readonly FocusedDiffHunk[];
  readonly editChangeSet?: ToolEditChangeSet;
}): MarkdownDiffBlockPlan {
  const { markdownContent, hunks, editChangeSet } = params;
  const parsed = parseMarkdownToBlocks(markdownContent);
  const blocks = parsed.blocks;

  if (blocks.length === 0) {
    // 整篇被删空或仅存在纯删除 hunk
    const items: MarkdownDiffRenderItem[] = [];
    const stops: MarkdownDiffStop[] = [];
    for (const hunk of hunks) {
      if (hunk.removed > 0) {
        const key = `md-del-${hunk.index}`;
        const stopIndex = stops.length;
        items.push({
          kind: 'deleted',
          key,
          status: 'deleted',
          stopIndex,
          markdown: hunk.removedPreview ?? `已删除 ${hunk.removed} 行内容`,
          startLine: hunk.changeStartLine,
          endLine: hunk.changeEndLine,
          removed: hunk.removed,
        });
        stops.push({
          index: stopIndex,
          itemKey: key,
          label: `已删除 · ${hunk.label}`,
          status: 'deleted',
        });
      }
    }
    return { items, stops, totalBlocks: 0 };
  }

  type BlockMark = {
    status: 'added' | 'modified';
    hunkGroup: number;
    added: number;
    removed: number;
  };
  const blockMarks = new Map<number, BlockMark>();
  const deleteAnchorsBeforeBlock = new Map<number, FocusedDiffHunk[]>();

  const pushDeleteAnchor = (beforeIdx: number, hunk: FocusedDiffHunk) => {
    const list = deleteAnchorsBeforeBlock.get(beforeIdx) ?? [];
    list.push(hunk);
    deleteAnchorsBeforeBlock.set(beforeIdx, list);
  };

  for (let hIdx = 0; hIdx < hunks.length; hIdx += 1) {
    const hunk = hunks[hIdx]!;
    const isPureDelete = hunk.added === 0 && hunk.removed > 0;
    if (isPureDelete) {
      let insertBefore = blocks.length;
      for (let b = 0; b < blocks.length; b += 1) {
        if (blocks[b]!.approxStartLine >= hunk.changeStartLine) {
          insertBefore = b;
          break;
        }
      }
      pushDeleteAnchor(insertBefore, hunk);
      continue;
    }

    const hitIndices: number[] = [];
    for (let b = 0; b < blocks.length; b += 1) {
      const slice = blocks[b]!;
      const overlaps =
        slice.approxEndLine >= hunk.changeStartLine &&
        slice.approxStartLine <= hunk.changeEndLine;
      if (overlaps) {
        hitIndices.push(b);
      }
    }

    for (const bIdx of hitIndices) {
      const slice = blocks[bIdx]!;
      const isPureAddBlock =
        hunk.removed === 0 &&
        hunk.added > 0 &&
        slice.approxStartLine >= hunk.changeStartLine &&
        slice.approxEndLine <= hunk.changeEndLine;
      const existing = blockMarks.get(bIdx);
      blockMarks.set(bIdx, {
        status: existing?.status === 'modified' ? 'modified' : isPureAddBlock ? 'added' : 'modified',
        hunkGroup: existing?.hunkGroup ?? hIdx,
        added: (existing?.added ?? 0) + hunk.added,
        removed: (existing?.removed ?? 0) + hunk.removed,
      });
    }
  }

  // 兜底：若因行号偏移未能通过行区间命中任何块，则尝试按结构化替换的 newText 匹配块源码
  if (blockMarks.size === 0 && deleteAnchorsBeforeBlock.size === 0 && editChangeSet) {
    editChangeSet.replacements.forEach((rep, rIdx) => {
      const needle = rep.newText.trim();
      if (!needle) return;
      const needleLines = needle
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      for (let b = 0; b < blocks.length; b += 1) {
        const raw = blocks[b]!.raw;
        const matched =
          raw.includes(needle) ||
          (needleLines.length > 0 && needleLines.some((line) => line.length >= 6 && raw.includes(line)));
        if (matched && !blockMarks.has(b)) {
          blockMarks.set(b, {
            status: rep.oldText.trim() === '' ? 'added' : 'modified',
            hunkGroup: rIdx,
            added: splitLinesPreserve(rep.newText).length,
            removed: splitLinesPreserve(rep.oldText).length,
          });
        }
      }
    });
  }

  // 计算需要展示的块集合（变更块 + 每个变更块前后各 1 个上下文块；短文档全量保留）
  const hasAnyMark = blockMarks.size > 0 || deleteAnchorsBeforeBlock.size > 0;
  const includedBlocks = new Set<number>();
  if (!hasAnyMark || blocks.length <= 16) {
    for (let b = 0; b < blocks.length; b += 1) includedBlocks.add(b);
  } else {
    for (const bIdx of blockMarks.keys()) {
      if (bIdx - 1 >= 0) includedBlocks.add(bIdx - 1);
      includedBlocks.add(bIdx);
      if (bIdx + 1 < blocks.length) includedBlocks.add(bIdx + 1);
    }
    for (const beforeIdx of deleteAnchorsBeforeBlock.keys()) {
      if (beforeIdx - 1 >= 0 && beforeIdx - 1 < blocks.length) includedBlocks.add(beforeIdx - 1);
      if (beforeIdx >= 0 && beforeIdx < blocks.length) includedBlocks.add(beforeIdx);
    }
  }

  const items: MarkdownDiffRenderItem[] = [];
  const stops: MarkdownDiffStop[] = [];
  const groupToStopIndex = new Map<number, number>();
  let omittedRun = 0;

  const flushOmitted = (anchorIdx: number) => {
    if (omittedRun <= 0) return;
    items.push({
      kind: 'omitted',
      key: `md-omitted-${anchorIdx}`,
      omittedCount: omittedRun,
    });
    omittedRun = 0;
  };

  for (let b = 0; b <= blocks.length; b += 1) {
    const delHunks = deleteAnchorsBeforeBlock.get(b);
    if (delHunks && delHunks.length > 0) {
      flushOmitted(b);
      for (const hunk of delHunks) {
        const key = `md-del-${b}-${hunk.index}`;
        const stopIndex = stops.length;
        items.push({
          kind: 'deleted',
          key,
          status: 'deleted',
          stopIndex,
          markdown: hunk.removedPreview ?? `已删除 ${hunk.removed} 行内容`,
          startLine: hunk.changeStartLine,
          endLine: hunk.changeEndLine,
          removed: hunk.removed,
        });
        stops.push({
          index: stopIndex,
          itemKey: key,
          label: `已删除 · ${hunk.label}`,
          status: 'deleted',
        });
      }
    }

    if (b === blocks.length) break;

    if (!includedBlocks.has(b)) {
      omittedRun += 1;
      continue;
    }

    flushOmitted(b);
    const slice = blocks[b]!;
    const mark = blockMarks.get(b);
    const key = `md-blk-${slice.blockIndex}-${slice.textHash}`;

    if (!mark) {
      items.push({
        kind: 'block',
        key,
        status: 'unchanged',
        block: slice,
        startLine: slice.approxStartLine,
        endLine: slice.approxEndLine,
      });
      continue;
    }

    let stopIndex = groupToStopIndex.get(mark.hunkGroup);
    if (stopIndex === undefined) {
      stopIndex = stops.length;
      groupToStopIndex.set(mark.hunkGroup, stopIndex);
      const lineLabel =
        slice.approxEndLine > slice.approxStartLine
          ? `L${slice.approxStartLine}–L${slice.approxEndLine}`
          : `L${slice.approxStartLine}`;
      stops.push({
        index: stopIndex,
        itemKey: key,
        label: `${mark.status === 'added' ? '新增' : '修改'} · ${lineLabel}`,
        status: mark.status,
      });
    }

    items.push({
      kind: 'block',
      key,
      status: mark.status,
      stopIndex,
      block: slice,
      startLine: slice.approxStartLine,
      endLine: slice.approxEndLine,
      added: mark.added,
      removed: mark.removed,
    });
  }

  return {
    items,
    stops,
    totalBlocks: blocks.length,
  };
}

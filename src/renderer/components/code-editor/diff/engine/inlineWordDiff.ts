/**
 * `[Renderer]` 跨行连续多区间词级差分引擎（终结 `BUG 0149`，`design/0103`）。
 *
 * @remarks
 * - 将整段 Hunk 两侧各自拼接（保留换行符参与词级比对），支持单行多处离散修改与跨行拆行/合行匹配；
 * - 按四类词元切分（Unicode 词 / 换行 / 水平空白 / 单标点），先忽略水平空白宽度完成主词对齐，
 *   再二次回标对齐位置上宽度或写法不同的空白，防止多行缩进变动把旧字段错配到新增行；
 * - 输出前剥离非空变更区首尾空白，仅纯空白变更保留并标记 `whitespaceOnly: true`；
 * - 单侧超过 200 行或单行超过 4,000 字符自动熔断返回 `null`，杜绝压缩文件主线程卡顿。
 */

import type { DiffHunk, HunkInlineMarks, InlineCharSpan } from '../types';
import { diffStringSequences } from './myersDiff';

// ==============================
// 导出熔断阈值与词级差分 API
// ==============================

/** 单段 Hunk 任一侧超过该行数时跳过词级比对，仅展示行底色。 */
export const INLINE_DIFF_MAX_LINES = 200;
/** 单行超过该字符数时跳过词级比对，避免压缩文件卡顿。 */
export const INLINE_DIFF_MAX_LINE_CHARS = 4_000;
/** 词级 Myers 内部编辑距离与步数上限。 */
const INLINE_MAX_EDITS = 600;
const INLINE_MAX_WORK = 2_000_000;

/**
 * 计算单个 Modified Hunk 的两侧逐行多区间词级变更标记。
 * 纯新增、纯删除或超过熔断上限时返回 `null`。
 */
export function computeHunkInlineMarks(
  oldLines: readonly string[],
  newLines: readonly string[],
  hunk: DiffHunk,
): HunkInlineMarks | null {
  const oldLen = hunk.old.end - hunk.old.start;
  const newLen = hunk.new.end - hunk.new.start;
  if (oldLen === 0 || newLen === 0 || oldLen > INLINE_DIFF_MAX_LINES || newLen > INLINE_DIFF_MAX_LINES) {
    return null;
  }

  for (let i = hunk.old.start; i < hunk.old.end; i += 1) {
    if ((oldLines[i]?.length ?? 0) > INLINE_DIFF_MAX_LINE_CHARS) return null;
  }
  for (let j = hunk.new.start; j < hunk.new.end; j += 1) {
    if ((newLines[j]?.length ?? 0) > INLINE_DIFF_MAX_LINE_CHARS) return null;
  }

  const joinedOld = joinHunkLines(oldLines, hunk.old.start, hunk.old.end);
  const joinedNew = joinHunkLines(newLines, hunk.new.start, hunk.new.end);

  const { leftSpans, rightSpans } = computeInlineWordChanges(joinedOld.text, joinedNew.text);

  return {
    old: projectSpansToLines(leftSpans, joinedOld.starts, oldLines, hunk.old.start, oldLen),
    new: projectSpansToLines(rightSpans, joinedNew.starts, newLines, hunk.new.start, newLen),
    continuousOld: detectContinuousLines(leftSpans, joinedOld.starts, oldLines, hunk.old.start, oldLen),
    continuousNew: detectContinuousLines(rightSpans, joinedNew.starts, newLines, hunk.new.start, newLen),
  };
}

/**
 * 判断 `spans` 是否覆盖了该行全部非空白字符（用于单栏模式下整行全改时抑制冗余词级强调）。
 */
export function marksCoverLine(line: string, spans: readonly InlineCharSpan[]): boolean {
  let first = -1;
  let last = -1;
  for (let i = 0; i < line.length; i += 1) {
    if (!isHorizontalSpace(line.charCodeAt(i))) {
      if (first === -1) first = i;
      last = i;
    }
  }
  if (first === -1 || last === -1 || spans.length === 0) return false;

  let spanIdx = 0;
  for (let i = first; i <= last; i += 1) {
    if (isHorizontalSpace(line.charCodeAt(i))) continue;
    while (spanIdx < spans.length && spans[spanIdx]!.end <= i) {
      spanIdx += 1;
    }
    const cur = spans[spanIdx];
    if (!cur || i < cur.start || i >= cur.end) {
      return false;
    }
  }
  return true;
}

// ==============================
// 私有实现：四类分词、两阶段对齐与按行投影
// ==============================

interface WordToken {
  readonly text: string;
  readonly key: string;
  readonly start: number;
  readonly end: number;
  readonly isBreak: boolean;
}

const WORD_CHAR_RE = /[\p{L}\p{N}_]/u;

function isHorizontalSpace(code: number): boolean {
  return code === 32 /* ' ' */ || code === 9 /* '\t' */ || code === 0x3000;
}

function tokenizeForInlineDiff(text: string): WordToken[] {
  const tokens: WordToken[] = [];
  let i = 0;
  const len = text.length;

  while (i < len) {
    const ch = text[i]!;
    const code = text.charCodeAt(i);

    if (code === 10 /* '\n' */) {
      let end = i + 1;
      while (end < len && text.charCodeAt(end) === 10) end += 1;
      const slice = text.slice(i, end);
      tokens.push({ text: slice, key: slice, start: i, end, isBreak: true });
      i = end;
      continue;
    }

    if (isHorizontalSpace(code)) {
      let end = i + 1;
      while (end < len && isHorizontalSpace(text.charCodeAt(end))) end += 1;
      const slice = text.slice(i, end);
      // 阶段 1 归一化所有水平空白宽度，防止多行缩进变更导致词元错配
      tokens.push({ text: slice, key: ' ', start: i, end, isBreak: false });
      i = end;
      continue;
    }

    // 处理可能包含代理对的 Unicode 码点
    const cp = text.codePointAt(i)!;
    const step = cp > 0xffff ? 2 : 1;
    const sym = text.slice(i, i + step);

    if (WORD_CHAR_RE.test(sym)) {
      let end = i + step;
      while (end < len) {
        const nextCp = text.codePointAt(end)!;
        const nextStep = nextCp > 0xffff ? 2 : 1;
        const nextSym = text.slice(end, end + nextStep);
        if (!WORD_CHAR_RE.test(nextSym)) break;
        end += nextStep;
      }
      const slice = text.slice(i, end);
      tokens.push({ text: slice, key: slice, start: i, end, isBreak: false });
      i = end;
      continue;
    }

    tokens.push({ text: sym, key: sym, start: i, end: i + step, isBreak: false });
    i += step;
  }

  return tokens;
}

function computeInlineWordChanges(
  oldText: string,
  newText: string,
): { readonly leftSpans: InlineCharSpan[]; readonly rightSpans: InlineCharSpan[] } {
  const aTokens = tokenizeForInlineDiff(oldText);
  const bTokens = tokenizeForInlineDiff(newText);

  const aKeys = aTokens.map((t) => t.key);
  const bKeys = bTokens.map((t) => t.key);

  const hunks = diffStringSequences(aKeys, bKeys, INLINE_MAX_EDITS, { remaining: INLINE_MAX_WORK });

  const leftSpans: InlineCharSpan[] = [];
  const rightSpans: InlineCharSpan[] = [];

  const pushMerged = (out: InlineCharSpan[], tokens: readonly WordToken[], startIdx: number, endIdx: number) => {
    if (startIdx >= endIdx) return;
    const from = tokens[startIdx]!.start;
    const to = tokens[endIdx - 1]!.end;
    if (from >= to) return;
    const prev = out[out.length - 1];
    if (prev && prev.end === from) {
      out[out.length - 1] = { start: prev.start, end: to };
    } else {
      out.push({ start: from, end: to });
    }
  };

  // 阶段 2：在未变词元同步前进时，回标对应位置字面不同的水平空白
  let ai = 0;
  let bi = 0;
  const sentinel = {
    old: { start: aTokens.length, end: aTokens.length },
    new: { start: bTokens.length, end: bTokens.length },
  };

  for (const hunk of [...hunks, sentinel]) {
    while (ai < hunk.old.start && bi < hunk.new.start) {
      if (aTokens[ai]!.text !== bTokens[bi]!.text && !aTokens[ai]!.isBreak) {
        pushMerged(leftSpans, aTokens, ai, ai + 1);
        pushMerged(rightSpans, bTokens, bi, bi + 1);
      }
      ai += 1;
      bi += 1;
    }
    pushMerged(leftSpans, aTokens, hunk.old.start, hunk.old.end);
    pushMerged(rightSpans, bTokens, hunk.new.start, hunk.new.end);
    ai = hunk.old.end;
    bi = hunk.new.end;
  }

  return { leftSpans, rightSpans };
}

function joinHunkLines(
  lines: readonly string[],
  start: number,
  end: number,
): { readonly text: string; readonly starts: number[] } {
  const parts: string[] = [];
  const starts: number[] = [];
  let offset = 0;
  for (let i = start; i < end; i += 1) {
    starts.push(offset);
    const line = lines[i] ?? '';
    parts.push(line);
    offset += line.length + 1; // +1 对应连接用的 '\n'
  }
  return { text: parts.join('\n'), starts };
}

function trimSpanToVisible(line: string, start: number, end: number): InlineCharSpan | null {
  const clampedEnd = Math.min(end, line.length);
  if (start >= clampedEnd) return null;

  let first = -1;
  let last = -1;
  for (let i = start; i < clampedEnd; i += 1) {
    if (!isHorizontalSpace(line.charCodeAt(i))) {
      if (first === -1) first = i;
      last = i;
    }
  }
  if (first !== -1 && last !== -1) {
    return { start: first, end: last + 1, whitespaceOnly: false };
  }
  return { start, end: clampedEnd, whitespaceOnly: true };
}

function projectSpansToLines(
  spans: readonly InlineCharSpan[],
  starts: readonly number[],
  lines: readonly string[],
  baseLine: number,
  count: number,
): InlineCharSpan[][] {
  const perLine: InlineCharSpan[][] = Array.from({ length: count }, () => []);
  for (let i = 0; i < count; i += 1) {
    const lineStart = starts[i]!;
    const lineText = lines[baseLine + i] ?? '';
    const lineEnd = lineStart + lineText.length;

    for (const span of spans) {
      if (span.end <= lineStart) continue;
      if (span.start >= lineEnd) break;
      const localStart = Math.max(span.start, lineStart) - lineStart;
      const localEnd = Math.min(span.end, lineEnd) - lineStart;
      const trimmed = trimSpanToVisible(lineText, localStart, localEnd);
      if (trimmed) {
        perLine[i]!.push(trimmed);
      }
    }
  }
  return perLine;
}

function detectContinuousLines(
  spans: readonly InlineCharSpan[],
  starts: readonly number[],
  lines: readonly string[],
  baseLine: number,
  count: number,
): boolean[] {
  const flags = new Array<boolean>(count).fill(false);
  if (count <= 2) return flags;

  const findLineIndex = (offset: number): number => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };

  for (const span of spans) {
    if (span.end <= span.start) continue;
    const first = findLineIndex(span.start);
    const last = findLineIndex(span.end - 1);
    if (last <= first + 1) continue;

    const firstLine = lines[baseLine + first] ?? '';
    const lastLine = lines[baseLine + last] ?? '';
    const prefixHasCode = firstLine.slice(0, span.start - starts[first]!).trim().length > 0;
    const suffixHasCode = lastLine.slice(span.end - starts[last]!).trim().length > 0;

    if (prefixHasCode && suffixHasCode) {
      for (let i = first + 1; i < last; i += 1) {
        flags[i] = true;
      }
    }
  }

  return flags;
}

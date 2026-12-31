/**
 * `[Renderer]` 统一滚动坐标分段点表（`knots`）、上下文折叠投影与视口中线同步滚动引擎（`design/0103`）。
 *
 * @remarks
 * - 显式分离 0-based 源行号（`sourceLine`）与折叠后 0-based 视觉行号（`displayRow`），提供 O(log N) 双向查询；
 * - 同一张 `knots` 映射表同时支撑三种布局：`ribbon`（无空行中线同步）、`aligned`（留空对齐）与 `unified`（单栏）；
 * - `posOfTop` 对 0 行平坦段采用 `currentPos` 偏移保留策略，根治单侧删除几十行时的 40 行瞬移跳变。
 */

import type {
  DiffComputedModel,
  DiffDisplayRow,
  DiffHunk,
  DiffLayoutMode,
  DiffSideIndex,
  HunkInlineMarks,
  KnotPoint,
  LineRange,
  OpenFoldMarker,
} from '../types';
import { computeHunkInlineMarks } from './inlineWordDiff';
import {
  computeLineHunks,
  detectDominantEol,
  splitLinesNormalized,
  type LineDiffOptions,
} from './myersDiff';

// ==============================
// 导出常量与完整模型构建入口
// ==============================

/** 每段改动前后各自保留的未改动上下文行数。 */
export const DEFAULT_FOLD_CONTEXT = 4;

/** 构建双栏/单栏完整差异计算模型的选项。 */
export interface BuildDiffModelOptions extends LineDiffOptions {
  readonly layoutMode?: DiffLayoutMode;
  readonly collapseUnchanged?: boolean;
  readonly contextLines?: number;
  readonly expandedGaps?: ReadonlySet<number>;
  /** 右侧钉住保持展开的 0-based 源行区间（例如点击 `»` 还原或跨折叠查找命中后防止立刻被折叠）。 */
  readonly pinnedRightRanges?: readonly LineRange[];
  readonly oldMissing?: boolean;
  readonly newMissing?: boolean;
}

/**
 * 从两份完整文本一步构造完整的 {@link DiffComputedModel}。
 */
export function buildDiffComputedModel(
  oldText: string,
  newText: string,
  options: BuildDiffModelOptions = {},
): DiffComputedModel {
  const oldEol = detectDominantEol(oldText);
  const newEol = detectDominantEol(newText);
  const oldLines = splitLinesNormalized(oldText, options.oldMissing);
  const newLines = splitLinesNormalized(newText, options.newMissing);
  const hunks = computeLineHunks(oldLines, newLines, options);
  const inline: (HunkInlineMarks | null)[] = hunks.map((hunk) =>
    computeHunkInlineMarks(oldLines, newLines, hunk),
  );

  return layoutDiffModel({
    oldLines,
    newLines,
    oldEol,
    newEol,
    hunks,
    inline,
    layoutMode: options.layoutMode ?? 'ribbon',
    collapseUnchanged: options.collapseUnchanged ?? true,
    contextLines: options.contextLines ?? DEFAULT_FOLD_CONTEXT,
    expandedGaps: options.expandedGaps,
    pinnedRightRanges: options.pinnedRightRanges,
  });
}

/**
 * 在已有 `hunks` 与 `inline` 基础上，仅重排折叠状态与 `knots`（切换布局/展开折叠时零重算 Myers）。
 */
export function layoutDiffModel(input: {
  readonly oldLines: readonly string[];
  readonly newLines: readonly string[];
  readonly oldEol: '\r\n' | '\n';
  readonly newEol: '\r\n' | '\n';
  readonly hunks: readonly DiffHunk[];
  readonly inline: readonly (HunkInlineMarks | null)[];
  readonly layoutMode: DiffLayoutMode;
  readonly collapseUnchanged: boolean;
  readonly contextLines?: number;
  readonly expandedGaps?: ReadonlySet<number>;
  readonly pinnedRightRanges?: readonly LineRange[];
  readonly virtualLineNumbers?: readonly [readonly number[], readonly number[]];
  readonly isPatchProjected?: boolean;
}): DiffComputedModel {
  const ctx = input.contextLines ?? DEFAULT_FOLD_CONTEXT;
  const expandedGaps = input.expandedGaps ?? EMPTY_SET;
  const pinnedRight = input.pinnedRightRanges ?? EMPTY_RANGES;

  const leftRows: DiffDisplayRow[] = [];
  const rightRows: DiffDisplayRow[] = [];
  const leftHunkRows: LineRange[] = [];
  const rightHunkRows: LineRange[] = [];
  const openFolds: OpenFoldMarker[] = [];

  const oldTotal = input.oldLines.length;
  const newTotal = input.newLines.length;
  let a = 0;
  let b = 0;

  const pushUnchanged = (startOffset: number, endOffset: number) => {
    for (let offset = startOffset; offset < endOffset; offset += 1) {
      const oldLine = a + offset;
      const newLine = b + offset;
      leftRows.push({
        kind: 'line',
        line: oldLine,
        hunk: null,
        displayLineNumber: input.virtualLineNumbers?.[0][oldLine],
      });
      rightRows.push({
        kind: 'line',
        line: newLine,
        hunk: null,
        displayLineNumber: input.virtualLineNumbers?.[1][newLine],
      });
    }
  };

  for (let gap = 0; gap <= input.hunks.length; gap += 1) {
    const hunk = input.hunks[gap];
    const aEnd = hunk ? hunk.old.start : oldTotal;
    const bEnd = hunk ? hunk.new.start : newTotal;
    const gapLen = Math.max(0, Math.min(aEnd - a, bEnd - b));

    const first = gap === 0;
    const last = gap === input.hunks.length;
    const head = first ? 0 : ctx;
    const tail = last ? 0 : ctx;
    const collapsible =
      input.collapseUnchanged && input.hunks.length > 0 && gapLen > head + tail + 1;

    if (collapsible && !expandedGaps.has(gap)) {
      const shown: LineRange[] = [];
      if (head > 0) shown.push({ start: 0, end: Math.min(head, gapLen) });
      if (tail > 0) shown.push({ start: Math.max(0, gapLen - tail), end: gapLen });

      for (const pin of pinnedRight) {
        if (pin.end > b && pin.start < bEnd) {
          const from = Math.max(0, pin.start - b - ctx);
          const to = Math.min(gapLen, Math.max(pin.end, pin.start + 1) - b + ctx);
          if (to > from) shown.push({ start: from, end: to });
        }
      }

      shown.sort((x, y) => x.start - y.start);
      let cursor = 0;
      for (const range of shown) {
        const start = Math.max(range.start, cursor);
        // 仅差 1 行时直接显示，避免用 1 行提示条折叠 1 行代码
        if (start > cursor + 1) {
          leftRows.push({ kind: 'fold', gap, lines: { start: a + cursor, end: a + start } });
          rightRows.push({ kind: 'fold', gap, lines: { start: b + cursor, end: b + start } });
        } else if (start > cursor) {
          pushUnchanged(cursor, start);
        }
        const end = Math.max(range.end, start);
        pushUnchanged(start, end);
        cursor = Math.max(cursor, end);
      }

      if (cursor < gapLen) {
        if (gapLen - cursor > 1) {
          leftRows.push({ kind: 'fold', gap, lines: { start: a + cursor, end: a + gapLen } });
          rightRows.push({ kind: 'fold', gap, lines: { start: b + cursor, end: b + gapLen } });
        } else {
          pushUnchanged(cursor, gapLen);
        }
      }
    } else if (collapsible && expandedGaps.has(gap)) {
      pushUnchanged(0, head);
      openFolds.push({ gap, leftRow: leftRows.length, rightRow: rightRows.length });
      pushUnchanged(head, gapLen);
    } else {
      pushUnchanged(0, gapLen);
    }

    if (!hunk) break;

    const lStart = leftRows.length;
    for (let line = hunk.old.start; line < hunk.old.end; line += 1) {
      leftRows.push({
        kind: 'line',
        line,
        hunk: gap,
        displayLineNumber: input.virtualLineNumbers?.[0][line],
      });
    }
    leftHunkRows.push({ start: lStart, end: leftRows.length });

    const rStart = rightRows.length;
    for (let line = hunk.new.start; line < hunk.new.end; line += 1) {
      rightRows.push({
        kind: 'line',
        line,
        hunk: gap,
        displayLineNumber: input.virtualLineNumbers?.[1][line],
      });
    }
    rightHunkRows.push({ start: rStart, end: rightRows.length });

    a = hunk.old.end;
    b = hunk.new.end;
  }

  const foldPairs = buildFoldPairs(leftRows, rightRows);
  const { knots, totalScrollRows } = buildKnots(
    leftRows.length,
    rightRows.length,
    leftHunkRows,
    rightHunkRows,
    input.layoutMode,
  );

  return {
    layoutMode: input.layoutMode,
    oldLines: input.oldLines,
    newLines: input.newLines,
    oldEol: input.oldEol,
    newEol: input.newEol,
    hunks: input.hunks,
    inline: input.inline,
    rows: [leftRows, rightRows],
    hunkRows: [leftHunkRows, rightHunkRows],
    foldPairs,
    openFolds,
    knots,
    totalScrollRows,
    virtualLineNumbers: input.virtualLineNumbers,
    isPatchProjected: input.isPatchProjected,
  };
}

// ==============================
// 导出源行 <-> 显示行双向投影查询
// ==============================

/**
 * 将 0-based 源行号映射到 0-based 视觉显示行号（若该源行位于已折叠区间，返回对应折叠行索引）。
 */
export function sourceLineToDisplayRow(
  rows: readonly DiffDisplayRow[],
  sourceLine: number,
): number {
  if (rows.length === 0) return 0;
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const row = rows[mid]!;
    const endLine = row.kind === 'line' ? row.line + 1 : row.lines.end;
    if (endLine <= sourceLine) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return Math.min(lo, rows.length);
}

/**
 * 将 0-based 视觉显示行号反查为 0-based 源行号（折叠行返回折叠区间起始源行号）。
 */
export function displayRowToSourceLine(
  rows: readonly DiffDisplayRow[],
  displayRow: number,
): number {
  if (rows.length === 0) return 0;
  const clamped = Math.max(0, Math.min(Math.floor(displayRow), rows.length - 1));
  const row = rows[clamped]!;
  return row.kind === 'line' ? row.line : row.lines.start;
}

/**
 * 找出包含指定 0-based 源行号的折叠间隙 `gap`；若该行未被折叠则返回 `null`。
 */
export function findFoldGapContainingSourceLine(
  rows: readonly DiffDisplayRow[],
  sourceLine: number,
): number | null {
  const rowIdx = sourceLineToDisplayRow(rows, sourceLine);
  const row = rows[rowIdx];
  if (row && row.kind === 'fold' && sourceLine >= row.lines.start && sourceLine < row.lines.end) {
    return row.gap;
  }
  return null;
}

// ==============================
// 导出分段线性正逆映射与视口中线同步滚动函数
// ==============================

/**
 * 将统一滚动位置 `pos` 映射为指定侧的 0-based 浮点显示行号。
 */
export function rowAt(
  knots: readonly KnotPoint[],
  side: DiffSideIndex,
  pos: number,
  layoutMode: DiffLayoutMode,
): number {
  const p = Math.max(0, pos);
  if (layoutMode === 'unified') {
    return unifiedRowAt(knots, side, p);
  }
  if (layoutMode === 'aligned') {
    return alignedRowAt(knots, side, p);
  }

  // ribbon 模式：在相邻分段点之间线性插值
  const i = lowerBoundByPos(knots, p);
  const prev = i > 0 ? knots[i - 1]! : ZERO_KNOT;
  const prevRow = side === 0 ? prev.left : prev.right;
  const next = knots[i];
  if (!next) {
    return prevRow + (p - prev.pos);
  }
  const nextRow = side === 0 ? next.left : next.right;
  const span = next.pos - prev.pos;
  const t = span > 0 ? (p - prev.pos) / span : 1;
  return prevRow + (nextRow - prevRow) * t;
}

/**
 * `rowAt` 的逆运算：将指定侧 0-based 显示行号映射回统一滚动位置 `pos`。
 * 若 `row` 落在该侧 0 行平坦段且传入 `preferredPos` 正处于该平坦段内，则保留 `preferredPos` 防跳变。
 */
export function posOf(
  knots: readonly KnotPoint[],
  side: DiffSideIndex,
  row: number,
  layoutMode: DiffLayoutMode,
  preferredPos?: number,
): number {
  const r = Math.max(0, row);
  if (layoutMode === 'unified') {
    return unifiedPosOf(knots, side, r);
  }
  if (layoutMode === 'aligned') {
    return alignedPosOf(knots, side, r);
  }

  const i = lowerBoundBySideRow(knots, side, r);
  const prev = i > 0 ? knots[i - 1]! : ZERO_KNOT;
  const prevRow = side === 0 ? prev.left : prev.right;
  const next = knots[i];
  if (!next) {
    return prev.pos + (r - prevRow);
  }
  const nextRow = side === 0 ? next.left : next.right;

  // 若 r 精确命中节点值，向后扫描同值平坦跨度（0 行段），保留区间内的 preferredPos 防跳变
  if (nextRow === r) {
    let flatEnd = i;
    while (
      flatEnd + 1 < knots.length &&
      (side === 0 ? knots[flatEnd + 1]!.left : knots[flatEnd + 1]!.right) === r
    ) {
      flatEnd += 1;
    }
    const startPos = next.pos;
    const endPos = knots[flatEnd]!.pos;
    if (preferredPos !== undefined && preferredPos >= startPos && preferredPos <= endPos) {
      return preferredPos;
    }
    return startPos;
  }

  // 若命中 0 行平坦段（prevRow === nextRow === r），在 preferredPos 合法范围内保原偏移不瞬移
  if (nextRow <= prevRow) {
    if (preferredPos !== undefined && preferredPos >= prev.pos && preferredPos <= next.pos) {
      return preferredPos;
    }
    return prev.pos;
  }

  const ratio = (r - prevRow) / (nextRow - prevRow);
  return prev.pos + ratio * (next.pos - prev.pos);
}

/**
 * 计算统一滚动位置 `pos`、可见行数 `visibleRows` 时，指定侧顶部应显示的 0-based 浮点行号。
 *
 * @remarks
 * - `ribbon` 模式：滚过半屏后锁齐视口正中线 `visibleRows / 2`；距文首不足半屏时平滑上移至顶边；
 * - `aligned` / `unified` 模式：两侧共享滚动轴，不启用中线偏移。
 */
export function sideScroll(
  knots: readonly KnotPoint[],
  side: DiffSideIndex,
  sideRowCount: number,
  pos: number,
  visibleRows: number,
  layoutMode: DiffLayoutMode,
): number {
  const p = Math.max(0, pos);
  if (layoutMode !== 'ribbon') {
    return clamp(rowAt(knots, side, p, layoutMode), 0, sideRowCount);
  }
  const half = Math.max(0, visibleRows / 2);
  const anchor = Math.min(p, half);
  const centerRow = rowAt(knots, side, p + anchor, 'ribbon');
  return clamp(centerRow - anchor, 0, sideRowCount);
}

/**
 * `sideScroll` 的精确反算：已知指定侧当前顶行 `topRow`，反推统一滚动位置 `pos`。
 *
 * @remarks
 * - 若当前 `currentPos` 本身已满足 `|sideScroll(currentPos) - topRow| < 1e-4`（包含落在 0 行平坦段的情形），
 *   立即原样返回 `currentPos`，彻底根治单侧删除长段时的跳变；
 * - 距文首不足半屏区间采用 32 步二分求解，确保对任意可达 `topRow` 满足 `|sideScroll(posOfTop(topRow)) - topRow| < 1e-4`。
 */
export function posOfTop(
  knots: readonly KnotPoint[],
  side: DiffSideIndex,
  sideRowCount: number,
  topRow: number,
  visibleRows: number,
  totalScrollRows: number,
  layoutMode: DiffLayoutMode,
  currentPos?: number,
): number {
  const clampedTop = clamp(topRow, 0, sideRowCount);
  if (layoutMode !== 'ribbon') {
    return posOf(knots, side, clampedTop, layoutMode, currentPos);
  }

  // 0 行平坦段或已对齐时直接保留当前权威位置，防 40 行跳变
  if (currentPos !== undefined) {
    const predicted = sideScroll(knots, side, sideRowCount, currentPos, visibleRows, 'ribbon');
    if (Math.abs(predicted - clampedTop) <= 1e-4) {
      return currentPos;
    }
  }

  const half = Math.max(0, visibleRows / 2);
  const preferredAnchorPos = currentPos !== undefined ? currentPos + Math.min(currentPos, half) : undefined;
  const directPos = posOf(knots, side, clampedTop + half, 'ribbon', preferredAnchorPos) - half;
  if (directPos >= half) {
    return clamp(directPos, 0, totalScrollRows);
  }

  // 文首不足半屏区间采用 32 步二分求解
  let lo = 0;
  let hi = Math.min(half, totalScrollRows);
  for (let step = 0; step < 32; step += 1) {
    const mid = (lo + hi) * 0.5;
    if (sideScroll(knots, side, sideRowCount, mid, visibleRows, 'ribbon') < clampedTop) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return hi;
}

/**
 * 返回第 `hunkIndex` 段改动在统一滚动坐标中的起始与结束位置（供 Overview Ruler 标尺绘制）。
 */
export function hunkScrollSpan(
  model: DiffComputedModel,
  hunkIndex: number,
): { readonly left: LineRange; readonly right: LineRange; readonly startPos: number; readonly endPos: number } {
  const lRange = model.hunkRows[0][hunkIndex] ?? { start: 0, end: 0 };
  const rRange = model.hunkRows[1][hunkIndex] ?? { start: 0, end: 0 };
  const startKnot = model.knots[hunkIndex * 2];
  const endKnot = model.knots[hunkIndex * 2 + 1];
  const startPos = startKnot ? startKnot.pos : 0;
  const endPos = endKnot ? endKnot.pos : startPos;
  const lLen = lRange.end - lRange.start;
  const rLen = rRange.end - rRange.start;

  if (model.layoutMode === 'unified') {
    return {
      left: { start: startPos, end: startPos + lLen },
      right: { start: startPos + lLen, end: startPos + lLen + rLen },
      startPos,
      endPos,
    };
  }
  return {
    left: { start: startPos, end: startPos + lLen },
    right: { start: startPos, end: startPos + rLen },
    startPos,
    endPos,
  };
}

// ==============================
// 私有实现：Knots 构造与辅助二分
// ==============================

const EMPTY_SET: ReadonlySet<number> = new Set();
const EMPTY_RANGES: readonly LineRange[] = [];
const ZERO_KNOT: KnotPoint = { pos: 0, left: 0, right: 0 };

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function buildFoldPairs(
  leftRows: readonly DiffDisplayRow[],
  rightRows: readonly DiffDisplayRow[],
): Array<readonly [number, number]> {
  const leftFolds: number[] = [];
  const rightFolds: number[] = [];
  for (let i = 0; i < leftRows.length; i += 1) {
    if (leftRows[i]!.kind === 'fold') leftFolds.push(i);
  }
  for (let j = 0; j < rightRows.length; j += 1) {
    if (rightRows[j]!.kind === 'fold') rightFolds.push(j);
  }
  const len = Math.min(leftFolds.length, rightFolds.length);
  const pairs: Array<readonly [number, number]> = [];
  for (let k = 0; k < len; k += 1) {
    pairs.push([leftFolds[k]!, rightFolds[k]!]);
  }
  return pairs;
}

function buildKnots(
  leftTotal: number,
  rightTotal: number,
  leftHunkRows: readonly LineRange[],
  rightHunkRows: readonly LineRange[],
  layoutMode: DiffLayoutMode,
): { readonly knots: KnotPoint[]; readonly totalScrollRows: number } {
  const knots: KnotPoint[] = [];
  let pos = 0;
  let prevLeft = 0;
  let prevRight = 0;

  for (let h = 0; h < leftHunkRows.length; h += 1) {
    const l = leftHunkRows[h]!;
    const r = rightHunkRows[h]!;
    const gapLen = Math.max(l.start - prevLeft, r.start - prevRight);
    pos += gapLen;
    knots.push({ pos, left: l.start, right: r.start });

    const lLen = l.end - l.start;
    const rLen = r.end - r.start;
    pos += layoutMode === 'unified' ? lLen + rLen : Math.max(lLen, rLen);
    knots.push({ pos, left: l.end, right: r.end });

    prevLeft = l.end;
    prevRight = r.end;
  }

  const tailGap = Math.max(leftTotal - prevLeft, rightTotal - prevRight);
  const totalScrollRows = pos + tailGap;
  return { knots, totalScrollRows };
}

function lowerBoundByPos(knots: readonly KnotPoint[], targetPos: number): number {
  let lo = 0;
  let hi = knots.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (knots[mid]!.pos < targetPos) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function upperBoundByPos(knots: readonly KnotPoint[], targetPos: number): number {
  let lo = 0;
  let hi = knots.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (knots[mid]!.pos <= targetPos) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function lowerBoundBySideRow(
  knots: readonly KnotPoint[],
  side: DiffSideIndex,
  targetRow: number,
): number {
  let lo = 0;
  let hi = knots.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const v = side === 0 ? knots[mid]!.left : knots[mid]!.right;
    if (v < targetRow) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function upperBoundBySideRow(
  knots: readonly KnotPoint[],
  side: DiffSideIndex,
  targetRow: number,
): number {
  let lo = 0;
  let hi = knots.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const v = side === 0 ? knots[mid]!.left : knots[mid]!.right;
    if (v <= targetRow) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function unifiedRowAt(knots: readonly KnotPoint[], side: DiffSideIndex, pos: number): number {
  const i = upperBoundByPos(knots, pos);
  if (i % 2 === 1 && i < knots.length) {
    const from = knots[i - 1]!;
    const to = knots[i]!;
    const oldLen = to.left - from.left;
    const offset = pos - from.pos;
    return side === 0
      ? from.left + Math.min(offset, oldLen)
      : from.right + Math.max(0, offset - oldLen);
  }
  const prev = i > 0 ? knots[i - 1]! : ZERO_KNOT;
  const prevRow = side === 0 ? prev.left : prev.right;
  return prevRow + (pos - prev.pos);
}

function unifiedPosOf(knots: readonly KnotPoint[], side: DiffSideIndex, row: number): number {
  const i = upperBoundBySideRow(knots, side, row);
  if (i % 2 === 1 && i < knots.length) {
    const from = knots[i - 1]!;
    const to = knots[i]!;
    const before = side === 1 ? to.left - from.left : 0;
    const fromRow = side === 0 ? from.left : from.right;
    return from.pos + before + (row - fromRow);
  }
  const prev = i > 0 ? knots[i - 1]! : ZERO_KNOT;
  const prevRow = side === 0 ? prev.left : prev.right;
  return prev.pos + (row - prevRow);
}

function alignedRowAt(knots: readonly KnotPoint[], side: DiffSideIndex, pos: number): number {
  const i = upperBoundByPos(knots, pos);
  const prev = i > 0 ? knots[i - 1]! : ZERO_KNOT;
  const prevRow = side === 0 ? prev.left : prev.right;
  const candidate = prevRow + (pos - prev.pos);
  const next = knots[i];
  if (!next) return candidate;
  const nextRow = side === 0 ? next.left : next.right;
  return Math.min(candidate, nextRow);
}

function alignedPosOf(knots: readonly KnotPoint[], side: DiffSideIndex, row: number): number {
  const i = upperBoundBySideRow(knots, side, row);
  const prev = i > 0 ? knots[i - 1]! : ZERO_KNOT;
  const prevRow = side === 0 ? prev.left : prev.right;
  return prev.pos + (row - prevRow);
}

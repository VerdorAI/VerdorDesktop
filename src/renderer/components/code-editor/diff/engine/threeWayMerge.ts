/**
 * `[Renderer]` 零依赖纯 TS 三向合并（`diff3`）与三栏统一滚动映射引擎（`design/0103`）。
 *
 * @remarks
 * - 基于 `base` 分别与 `ours`、`theirs` 运行 {@link computeLineHunks}，聚类相交/相邻变更区间：
 *   - 仅一侧改动 → 自动采用该侧（`auto-ours` / `auto-theirs`）；
 *   - 两侧改写内容完全相同（假冲突）→ 自动合并（`auto-ours`）；
 *   - 两侧同区改异（真冲突）→ 标记为未解决 `conflict` 槽位，中栏初始保留 `base` 原文（零 `<<<<<<<` 脏标记，
 *     `AA` 无祖先时为 0 行插入线），供用户通过左 `»` / 右 `«` / 「两者都要」/ 手动编辑解决；
 * - 构造三栏统一分段表 `knots3`（以中栏 `result` 为主轴同步 `[ours, result, theirs]`），彻底消除双独立映射抢占中栏滚动冲突。
 */

import type {
  DiffHunk,
  KnotPoint3,
  LineRange,
  Merge3Model,
  MergeSlot,
} from '../types';
import {
  computeLineHunks,
  detectDominantEol,
  splitLinesNormalized,
  type LineDiffOptions,
} from './myersDiff';

// ==============================
// 导出三向合并与三栏同步滚动 API
// ==============================

/** 三栏合并输入选项。 */
export interface ThreeWayMergeOptions extends LineDiffOptions {
  readonly baseMissing?: boolean;
  readonly oursMissing?: boolean;
  readonly theirsMissing?: boolean;
}

/** 三栏索引（0 = Ours 左栏，1 = Result 中栏，2 = Theirs 右栏）。 */
export type MergePaneIndex = 0 | 1 | 2;

/**
 * 执行标准三向合并并产出完整 {@link Merge3Model} 与统一 `knots3` 映射表。
 */
export function computeThreeWayMerge(
  baseText: string,
  oursText: string,
  theirsText: string,
  options: ThreeWayMergeOptions = {},
): Merge3Model {
  const resultEol = detectDominantEol(oursText || theirsText || baseText);
  const baseLines = splitLinesNormalized(baseText, options.baseMissing);
  const oursLines = splitLinesNormalized(oursText, options.oursMissing);
  const theirsLines = splitLinesNormalized(theirsText, options.theirsMissing);

  const oursHunks = computeLineHunks(baseLines, oursLines, options);
  const theirsHunks = computeLineHunks(baseLines, theirsLines, options);

  const clusters = clusterBaseHunks(oursHunks, theirsHunks);
  const slots: MergeSlot[] = [];
  const resultLines: string[] = [];

  let baseCursor = 0;
  let oursCursor = 0;
  let theirsCursor = 0;
  let slotId = 0;
  let conflictCount = 0;

  const pushEqualGap = (nextBase: number) => {
    const gapLen = Math.max(0, nextBase - baseCursor);
    if (gapLen === 0) return;
    const resStart = resultLines.length;
    for (let i = 0; i < gapLen; i += 1) {
      resultLines.push(baseLines[baseCursor + i]!);
    }
    slots.push({
      id: slotId++,
      kind: 'equal',
      base: { start: baseCursor, end: baseCursor + gapLen },
      ours: { start: oursCursor, end: oursCursor + gapLen },
      theirs: { start: theirsCursor, end: theirsCursor + gapLen },
      result: { start: resStart, end: resultLines.length },
      resolved: true,
    });
    baseCursor += gapLen;
    oursCursor += gapLen;
    theirsCursor += gapLen;
  };

  for (const cluster of clusters) {
    pushEqualGap(cluster.baseStart);

    const baseRange: LineRange = { start: cluster.baseStart, end: cluster.baseEnd };
    const oursRange = projectSideRange(
      oursHunks,
      cluster.oursIndices,
      baseRange,
      oursCursor,
      oursLines.length,
    );
    const theirsRange = projectSideRange(
      theirsHunks,
      cluster.theirsIndices,
      baseRange,
      theirsCursor,
      theirsLines.length,
    );

    const hasOurs = cluster.oursIndices.length > 0;
    const hasTheirs = cluster.theirsIndices.length > 0;
    const resStart = resultLines.length;

    if (hasOurs && !hasTheirs) {
      for (let i = oursRange.start; i < oursRange.end; i += 1) {
        resultLines.push(oursLines[i]!);
      }
      slots.push({
        id: slotId++,
        kind: 'auto-ours',
        base: baseRange,
        ours: oursRange,
        theirs: theirsRange,
        result: { start: resStart, end: resultLines.length },
        resolved: true,
        resolution: 'ours',
      });
    } else if (!hasOurs && hasTheirs) {
      for (let i = theirsRange.start; i < theirsRange.end; i += 1) {
        resultLines.push(theirsLines[i]!);
      }
      slots.push({
        id: slotId++,
        kind: 'auto-theirs',
        base: baseRange,
        ours: oursRange,
        theirs: theirsRange,
        result: { start: resStart, end: resultLines.length },
        resolved: true,
        resolution: 'theirs',
      });
    } else if (slicesEqual(oursLines, oursRange, theirsLines, theirsRange)) {
      // 假冲突：两侧对同一块作出了完全一致的修改，直接自动收敛
      for (let i = oursRange.start; i < oursRange.end; i += 1) {
        resultLines.push(oursLines[i]!);
      }
      slots.push({
        id: slotId++,
        kind: 'auto-ours',
        base: baseRange,
        ours: oursRange,
        theirs: theirsRange,
        result: { start: resStart, end: resultLines.length },
        resolved: true,
        resolution: 'ours',
      });
    } else {
      // 真冲突：中栏初始保留共同祖先 base 原文（AA 冲突无 base 时为 0 行插入槽），绝不塞入 <<<<<<< 标记
      for (let i = baseRange.start; i < baseRange.end; i += 1) {
        resultLines.push(baseLines[i]!);
      }
      conflictCount += 1;
      slots.push({
        id: slotId++,
        kind: 'conflict',
        base: baseRange,
        ours: oursRange,
        theirs: theirsRange,
        result: { start: resStart, end: resultLines.length },
        resolved: false,
      });
    }

    baseCursor = baseRange.end;
    oursCursor = oursRange.end;
    theirsCursor = theirsRange.end;
  }

  pushEqualGap(baseLines.length);

  const { knots3, totalScrollRows } = buildKnots3(slots);
  const initialResult = resultLines.join('\n');

  return {
    baseLines,
    oursLines,
    theirsLines,
    resultLines,
    resultEol,
    initialResult,
    slots,
    conflictCount,
    knots3,
    totalScrollRows,
  };
}

/**
 * 依据更新后的三栏槽位实时重建统一分段表 `knots3`（中栏编辑或采纳块后调用）。
 */
export function buildKnots3(
  slots: readonly Pick<MergeSlot, 'ours' | 'result' | 'theirs'>[],
): { readonly knots3: KnotPoint3[]; readonly totalScrollRows: number } {
  const knots3: KnotPoint3[] = [];
  let pos = 0;

  for (const slot of slots) {
    knots3.push({
      pos,
      ours: slot.ours.start,
      result: slot.result.start,
      theirs: slot.theirs.start,
    });
    const span = Math.max(
      slot.ours.end - slot.ours.start,
      slot.result.end - slot.result.start,
      slot.theirs.end - slot.theirs.start,
    );
    pos += span;
    knots3.push({
      pos,
      ours: slot.ours.end,
      result: slot.result.end,
      theirs: slot.theirs.end,
    });
  }

  return { knots3, totalScrollRows: pos };
}

/**
 * 三栏统一滚动位置 `pos` → 指定栏（0=Ours / 1=Result / 2=Theirs）的 0-based 浮点行号。
 */
export function rowAt3(
  knots3: readonly KnotPoint3[],
  pane: MergePaneIndex,
  pos: number,
): number {
  const p = Math.max(0, pos);
  if (knots3.length === 0) return p;

  let lo = 0;
  let hi = knots3.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (knots3[mid]!.pos < p) lo = mid + 1;
    else hi = mid;
  }

  const prev = lo > 0 ? knots3[lo - 1]! : ZERO_KNOT3;
  const prevRow = pickPane(prev, pane);
  const next = knots3[lo];
  if (!next) return prevRow + (p - prev.pos);
  const nextRow = pickPane(next, pane);
  const span = next.pos - prev.pos;
  const t = span > 0 ? (p - prev.pos) / span : 1;
  return prevRow + (nextRow - prevRow) * t;
}

/**
 * 指定栏的 0-based 浮点行号 → 三栏统一滚动位置 `pos`（支持 0 行平坦段偏移保留）。
 */
export function posOf3(
  knots3: readonly KnotPoint3[],
  pane: MergePaneIndex,
  row: number,
  preferredPos?: number,
): number {
  const r = Math.max(0, row);
  if (knots3.length === 0) return r;

  let lo = 0;
  let hi = knots3.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (pickPane(knots3[mid]!, pane) < r) lo = mid + 1;
    else hi = mid;
  }

  const prev = lo > 0 ? knots3[lo - 1]! : ZERO_KNOT3;
  const prevRow = pickPane(prev, pane);
  const next = knots3[lo];
  if (!next) return prev.pos + (r - prevRow);
  const nextRow = pickPane(next, pane);

  // 若 r 精确命中节点值，向后扫描同值平坦跨度（0 行段），保留区间内的 preferredPos 防跳变
  if (nextRow === r) {
    let flatEnd = lo;
    while (flatEnd + 1 < knots3.length && pickPane(knots3[flatEnd + 1]!, pane) === r) {
      flatEnd += 1;
    }
    const startPos = next.pos;
    const endPos = knots3[flatEnd]!.pos;
    if (preferredPos !== undefined && preferredPos >= startPos && preferredPos <= endPos) {
      return preferredPos;
    }
    return startPos;
  }

  if (nextRow <= prevRow) {
    if (preferredPos !== undefined && preferredPos >= prev.pos && preferredPos <= next.pos) {
      return preferredPos;
    }
    return prev.pos;
  }
  return prev.pos + ((r - prevRow) / (nextRow - prevRow)) * (next.pos - prev.pos);
}

/**
 * 计算三栏模式下的单栏中线同步顶部滚动行号。
 */
export function sideScroll3(
  knots3: readonly KnotPoint3[],
  pane: MergePaneIndex,
  paneRowCount: number,
  pos: number,
  visibleRows: number,
): number {
  const p = Math.max(0, pos);
  const half = Math.max(0, visibleRows / 2);
  const anchor = Math.min(p, half);
  const centerRow = rowAt3(knots3, pane, p + anchor);
  return Math.max(0, Math.min(paneRowCount, centerRow - anchor));
}

// ==============================
// 私有实现：Base 区间聚类与区间投影
// ==============================

const ZERO_KNOT3: KnotPoint3 = { pos: 0, ours: 0, result: 0, theirs: 0 };

function pickPane(k: KnotPoint3, pane: MergePaneIndex): number {
  return pane === 0 ? k.ours : pane === 1 ? k.result : k.theirs;
}

interface HunkCluster {
  baseStart: number;
  baseEnd: number;
  oursIndices: number[];
  theirsIndices: number[];
}

function clusterBaseHunks(
  oursHunks: readonly DiffHunk[],
  theirsHunks: readonly DiffHunk[],
): HunkCluster[] {
  const events: Array<{
    readonly side: 'ours' | 'theirs';
    readonly idx: number;
    readonly start: number;
    readonly end: number;
  }> = [];

  for (let i = 0; i < oursHunks.length; i += 1) {
    const h = oursHunks[i]!;
    events.push({ side: 'ours', idx: i, start: h.old.start, end: h.old.end });
  }
  for (let j = 0; j < theirsHunks.length; j += 1) {
    const h = theirsHunks[j]!;
    events.push({ side: 'theirs', idx: j, start: h.old.start, end: h.old.end });
  }

  events.sort((a, b) => a.start - b.start || a.end - b.end);

  const clusters: HunkCluster[] = [];
  for (const ev of events) {
    const last = clusters[clusters.length - 1];
    // 仅当两段在 base 上真正重叠（ev.start < last.baseEnd），或同一点发生纯插入碰撞时才聚类；
    // 相邻但不重叠的替换（如 [0, 1) 与 [1, 2)）互不冲突，各自独立自动合并。
    const evIsPureInsert = ev.start === ev.end;
    const lastIsPureInsert = last ? last.baseStart === last.baseEnd : false;
    const overlaps =
      last !== undefined &&
      (ev.start < last.baseEnd || (ev.start === last.baseEnd && (evIsPureInsert || lastIsPureInsert)));

    if (overlaps && last) {
      last.baseEnd = Math.max(last.baseEnd, ev.end);
      if (ev.side === 'ours') last.oursIndices.push(ev.idx);
      else last.theirsIndices.push(ev.idx);
    } else {
      clusters.push({
        baseStart: ev.start,
        baseEnd: ev.end,
        oursIndices: ev.side === 'ours' ? [ev.idx] : [],
        theirsIndices: ev.side === 'theirs' ? [ev.idx] : [],
      });
    }
  }
  return clusters;
}

function projectSideRange(
  sideHunks: readonly DiffHunk[],
  indices: readonly number[],
  baseRange: LineRange,
  currentCursor: number,
  sideLineCount: number,
): LineRange {
  if (indices.length === 0) {
    const len = baseRange.end - baseRange.start;
    return {
      start: currentCursor,
      end: Math.min(sideLineCount, currentCursor + len),
    };
  }
  const first = sideHunks[indices[0]!]!;
  const last = sideHunks[indices[indices.length - 1]!]!;
  const leadingEqual = first.old.start - baseRange.start;
  const trailingEqual = baseRange.end - last.old.end;
  const start = Math.max(0, first.new.start - leadingEqual);
  const end = Math.min(sideLineCount, last.new.end + trailingEqual);
  return { start, end: Math.max(start, end) };
}

function slicesEqual(
  a: readonly string[],
  ra: LineRange,
  b: readonly string[],
  rb: LineRange,
): boolean {
  const lenA = ra.end - ra.start;
  const lenB = rb.end - rb.start;
  if (lenA !== lenB) return false;
  for (let i = 0; i < lenA; i += 1) {
    if (a[ra.start + i] !== b[rb.start + i]) return false;
  }
  return true;
}

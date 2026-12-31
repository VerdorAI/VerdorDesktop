/**
 * `[Renderer]` 零依赖纯 TS 行级差分引擎（Myers + 唯一行锚点分治 + 缩进启发式，`design/0103`）。
 *
 * @remarks
 * - 统一以 `\r?\n` 切分，完全免疫 CRLF / LF 跨平台行尾假阳性；
 * - 内置硬预算熔断（`maxEdits` / `maxWork`），超预算自动退化为唯一行 LIS（Patience 风格）分治切段；
 * - 对纯新增/纯删除 Hunk 执行缩进启发式滑动，使增删边界优先落在空行或更浅缩进处，大幅提升代码可读性；
 * - 净室独立实现，零 DOM / Node / 第三方依赖，可直接运行于主线程或 ESM Web Worker。
 */

import type { DiffHunk, DiffHunkKind, LineEnding, LineRange } from '../types';

// ==============================
// 导出常量与行尾 / 切分工具
// ==============================

/** 单次 Myers 允许的最大编辑距离（增删总行数）。 */
export const DEFAULT_MAX_EDITS = 1000;
/** 单次 Myers / 锚点分治累计步数上限（Worker 态）。 */
export const DEFAULT_MAX_WORK = 20_000_000;
/** 无 Worker 降级在主线程同步计算时的收紧步数上限，确保 `< 30ms` 收敛。 */
export const MAIN_THREAD_FALLBACK_MAX_WORK = 4_000_000;

/** 差分算法执行选项。 */
export interface LineDiffOptions {
  /** 是否启用纯增删块的缩进启发式滑动。 @defaultValue `true` */
  readonly indentHeuristic?: boolean;
  /** 单次 Myers 最大编辑距离预算。 @defaultValue `1000` */
  readonly maxEdits?: number;
  /** 累计工作量步数预算。 @defaultValue `20_000_000` */
  readonly maxWork?: number;
}

/**
 * 探测文本的主导换行符（优先保留原文件 CRLF，避免 CM6 内部 `\n` 静默篡改 Windows 文件行尾）。
 */
export function detectDominantEol(text: string): LineEnding {
  let crlf = 0;
  let lf = 0;
  const limit = Math.min(text.length, 65_536);
  for (let i = 0; i < limit; i += 1) {
    if (text.charCodeAt(i) === 10 /* '\n' */) {
      if (i > 0 && text.charCodeAt(i - 1) === 13 /* '\r' */) {
        crlf += 1;
      } else {
        lf += 1;
      }
    }
  }
  return crlf > lf ? '\r\n' : '\n';
}

/**
 * 按指定换行符规范化输出文本，确保保存落盘时完整还原原文件行尾。
 */
export function applyLineEnding(text: string, eol: LineEnding): string {
  const normalized = text.replace(/\r\n?/g, '\n');
  return eol === '\r\n' ? normalized.replace(/\n/g, '\r\n') : normalized;
}

/**
 * 将文本切分为行数组（剥离 `\r\n` / `\r` / `\n`），行索引 `0..N-1` 与 CM6 1-based 行号 `i + 1` 一一对应。
 *
 * @remarks
 * 当 `missing` 为 `true`（文件在该版本不存在）或空字符串且要求空侧时返回空数组 `[]`。
 */
export function splitLinesNormalized(text: string, missing = false): string[] {
  if (missing || text.length === 0) {
    return [];
  }
  const lf = text.replace(/\r\n?/g, '\n');
  // 若以单个换行符结尾，剥离最后一个尾随空串以与常规行计数语义一致（仅当文本非纯空时）
  const parts = lf.split('\n');
  if (parts.length > 1 && parts[parts.length - 1] === '') {
    parts.pop();
  }
  return parts;
}

// ==============================
// 导出通用整数序列 Myers 差分与行级 Hunk API
// ==============================

/** 原始左闭右开行区间对 `[oldRange, newRange]`。 */
export interface RawHunk {
  readonly old: LineRange;
  readonly new: LineRange;
}

interface WorkBudget {
  remaining: number;
}

/**
 * 对两段字符串行数组计算有序差异块（Hunks）。
 */
export function computeLineHunks(
  oldLines: readonly string[],
  newLines: readonly string[],
  options: LineDiffOptions = {},
): DiffHunk[] {
  const indentHeuristic = options.indentHeuristic ?? true;
  const maxEdits = options.maxEdits ?? DEFAULT_MAX_EDITS;
  const budget: WorkBudget = { remaining: options.maxWork ?? DEFAULT_MAX_WORK };

  let raw = diffStringSequences(oldLines, newLines, maxEdits, budget);
  if (indentHeuristic && raw.length > 0) {
    raw = applyIndentHeuristic(oldLines, newLines, raw);
  }

  return raw.map((item, index) => ({
    index,
    kind: classifyHunkKind(item.old, item.new),
    old: item.old,
    new: item.new,
  }));
}

/**
 * 对任意两段离散字符串序列（行序列或词元序列）执行带预算熔断的 Myers + 唯一元素锚点分治。
 */
export function diffStringSequences(
  a: readonly string[],
  b: readonly string[],
  maxEdits = DEFAULT_MAX_EDITS,
  budget: WorkBudget = { remaining: DEFAULT_MAX_WORK },
): RawHunk[] {
  const n = a.length;
  const m = b.length;

  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < n - prefix &&
    suffix < m - prefix &&
    a[n - 1 - suffix] === b[m - 1 - suffix]
  ) {
    suffix += 1;
  }

  const aMidLen = n - prefix - suffix;
  const bMidLen = m - prefix - suffix;
  if (aMidLen === 0 && bMidLen === 0) {
    return [];
  }
  if (aMidLen === 0 || bMidLen === 0) {
    return [
      {
        old: { start: prefix, end: prefix + aMidLen },
        new: { start: prefix, end: prefix + bMidLen },
      },
    ];
  }

  const { ia, ib } = internSubSlices(a, prefix, aMidLen, b, prefix, bMidLen);
  const midHunks =
    myersIntDiff(ia, 0, aMidLen, ib, 0, bMidLen, maxEdits, budget) ??
    anchoredIntDiff(ia, 0, aMidLen, ib, 0, bMidLen, maxEdits, budget);

  return midHunks.map((h) => ({
    old: { start: h.old.start + prefix, end: h.old.end + prefix },
    new: { start: h.new.start + prefix, end: h.new.end + prefix },
  }));
}

// ==============================
// 私有实现：Intern、Myers、唯一行锚点与缩进启发式
// ==============================

function classifyHunkKind(oldRange: LineRange, newRange: LineRange): DiffHunkKind {
  if (oldRange.start === oldRange.end) return 'added';
  if (newRange.start === newRange.end) return 'deleted';
  return 'modified';
}

function internSubSlices(
  a: readonly string[],
  aOffset: number,
  aLen: number,
  b: readonly string[],
  bOffset: number,
  bLen: number,
): { readonly ia: Int32Array; readonly ib: Int32Array } {
  const dict = new Map<string, number>();
  let nextId = 1;
  const ia = new Int32Array(aLen);
  const ib = new Int32Array(bLen);

  for (let i = 0; i < aLen; i += 1) {
    const val = a[aOffset + i]!;
    let id = dict.get(val);
    if (id === undefined) {
      id = nextId;
      nextId += 1;
      dict.set(val, id);
    }
    ia[i] = id;
  }

  for (let j = 0; j < bLen; j += 1) {
    const val = b[bOffset + j]!;
    let id = dict.get(val);
    if (id === undefined) {
      id = nextId;
      nextId += 1;
      dict.set(val, id);
    }
    ib[j] = id;
  }

  return { ia, ib };
}

/**
 * 标准前向 Myers O((N+M)D) 差分，超出 `maxEdits` 或 `budget` 时返回 `null` 触发锚点降级。
 */
function myersIntDiff(
  a: Int32Array,
  aStart: number,
  aEnd: number,
  b: Int32Array,
  bStart: number,
  bEnd: number,
  maxEdits: number,
  budget: WorkBudget,
): RawHunk[] | null {
  const n = aEnd - aStart;
  const m = bEnd - bStart;
  if (n === 0 && m === 0) return [];
  if (n === 0 || m === 0) {
    return [{ old: { start: aStart, end: aEnd }, new: { start: bStart, end: bEnd } }];
  }

  const maxD = Math.min(n + m, maxEdits);
  const offset = maxD;
  const vSize = 2 * maxD + 1;
  const v = new Int32Array(vSize);
  const trace: Int32Array[] = [];

  for (let d = 0; d <= maxD; d += 1) {
    const snapshot = new Int32Array(2 * d + 1);
    for (let k = -d; k <= d; k += 2) {
      budget.remaining -= 1;
      if (budget.remaining <= 0) {
        return null;
      }

      let x: number;
      if (k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!)) {
        x = v[offset + k + 1]!;
      } else {
        x = v[offset + k - 1]! + 1;
      }
      let y = x - k;
      while (x < n && y < m && a[aStart + x] === b[bStart + y]) {
        x += 1;
        y += 1;
        budget.remaining -= 1;
        if (budget.remaining <= 0) {
          return null;
        }
      }
      v[offset + k] = x;
      snapshot[k + d] = x;

      if (x >= n && y >= m) {
        trace.push(snapshot);
        return backtrackMyers(trace, aStart, bStart, n, m);
      }
    }
    trace.push(snapshot);
  }

  return null;
}

function backtrackMyers(
  trace: readonly Int32Array[],
  aStart: number,
  bStart: number,
  n: number,
  m: number,
): RawHunk[] {
  const edits: Array<{ readonly oldIdx: number; readonly newIdx: number; readonly kind: 'del' | 'add' }> = [];
  let x = n;
  let y = m;

  for (let d = trace.length - 1; d > 0; d -= 1) {
    const prev = trace[d - 1]!;
    const k = x - y;
    const prevD = d - 1;
    let prevK: number;
    if (k === -d || (k !== d && prev[k - 1 + prevD]! < prev[k + 1 + prevD]!)) {
      prevK = k + 1;
    } else {
      prevK = k - 1;
    }
    const prevX = prev[prevK + prevD]!;
    const prevY = prevX - prevK;

    while (x > prevX && y > prevY) {
      x -= 1;
      y -= 1;
    }

    if (x === prevX) {
      edits.push({ oldIdx: aStart + x, newIdx: bStart + prevY, kind: 'add' });
    } else {
      edits.push({ oldIdx: aStart + prevX, newIdx: bStart + y, kind: 'del' });
    }
    x = prevX;
    y = prevY;
  }

  edits.reverse();
  return mergeEditsToHunks(edits);
}

function mergeEditsToHunks(
  edits: readonly { readonly oldIdx: number; readonly newIdx: number; readonly kind: 'del' | 'add' }[],
): RawHunk[] {
  if (edits.length === 0) return [];
  const hunks: RawHunk[] = [];
  let curOldStart = edits[0]!.oldIdx;
  let curOldEnd = edits[0]!.kind === 'del' ? edits[0]!.oldIdx + 1 : edits[0]!.oldIdx;
  let curNewStart = edits[0]!.newIdx;
  let curNewEnd = edits[0]!.kind === 'add' ? edits[0]!.newIdx + 1 : edits[0]!.newIdx;

  for (let i = 1; i < edits.length; i += 1) {
    const e = edits[i]!;
    const eOldStart = e.oldIdx;
    const eOldEnd = e.kind === 'del' ? e.oldIdx + 1 : e.oldIdx;
    const eNewStart = e.newIdx;
    const eNewEnd = e.kind === 'add' ? e.newIdx + 1 : e.newIdx;

    if (eOldStart <= curOldEnd && eNewStart <= curNewEnd) {
      curOldEnd = Math.max(curOldEnd, eOldEnd);
      curNewEnd = Math.max(curNewEnd, eNewEnd);
    } else {
      hunks.push({
        old: { start: curOldStart, end: curOldEnd },
        new: { start: curNewStart, end: curNewEnd },
      });
      curOldStart = eOldStart;
      curOldEnd = eOldEnd;
      curNewStart = eNewStart;
      curNewEnd = eNewEnd;
    }
  }

  hunks.push({
    old: { start: curOldStart, end: curOldEnd },
    new: { start: curNewStart, end: curNewEnd },
  });
  return hunks;
}

/**
 * 超预算降级：寻找双方各仅出现一次的唯一元素并通过 LIS 锚点切分递归求解。
 */
function anchoredIntDiff(
  a: Int32Array,
  aStart: number,
  aEnd: number,
  b: Int32Array,
  bStart: number,
  bEnd: number,
  maxEdits: number,
  budget: WorkBudget,
): RawHunk[] {
  if (budget.remaining <= 0 || aEnd - aStart <= 0 || bEnd - bStart <= 0) {
    return aStart === aEnd && bStart === bEnd
      ? []
      : [{ old: { start: aStart, end: aEnd }, new: { start: bStart, end: bEnd } }];
  }

  const countA = new Map<number, number>();
  const posA = new Map<number, number>();
  for (let i = aStart; i < aEnd; i += 1) {
    const id = a[i]!;
    countA.set(id, (countA.get(id) ?? 0) + 1);
    posA.set(id, i);
  }

  const countB = new Map<number, number>();
  const posB = new Map<number, number>();
  for (let j = bStart; j < bEnd; j += 1) {
    const id = b[j]!;
    countB.set(id, (countB.get(id) ?? 0) + 1);
    posB.set(id, j);
  }

  const pairs: Array<{ readonly ai: number; readonly bj: number }> = [];
  for (let i = aStart; i < aEnd; i += 1) {
    const id = a[i]!;
    if (countA.get(id) === 1 && countB.get(id) === 1) {
      pairs.push({ ai: posA.get(id)!, bj: posB.get(id)! });
    }
  }

  const anchors = longestIncreasingAnchors(pairs);
  if (anchors.length === 0) {
    return [{ old: { start: aStart, end: aEnd }, new: { start: bStart, end: bEnd } }];
  }

  const result: RawHunk[] = [];
  let curA = aStart;
  let curB = bStart;

  for (const anchor of anchors) {
    appendGapDiff(result, a, curA, anchor.ai, b, curB, anchor.bj, maxEdits, budget);
    curA = anchor.ai + 1;
    curB = anchor.bj + 1;
  }
  appendGapDiff(result, a, curA, aEnd, b, curB, bEnd, maxEdits, budget);
  return result;
}

function appendGapDiff(
  out: RawHunk[],
  a: Int32Array,
  aStart: number,
  aEnd: number,
  b: Int32Array,
  bStart: number,
  bEnd: number,
  maxEdits: number,
  budget: WorkBudget,
): void {
  // 剥离局部公共前后缀再尝试小段 Myers
  let sA = aStart;
  let sB = bStart;
  while (sA < aEnd && sB < bEnd && a[sA] === b[sB]) {
    sA += 1;
    sB += 1;
  }
  let eA = aEnd;
  let eB = bEnd;
  while (eA > sA && eB > sB && a[eA - 1] === b[eB - 1]) {
    eA -= 1;
    eB -= 1;
  }
  if (sA === eA && sB === eB) return;

  const sub =
    myersIntDiff(a, sA, eA, b, sB, eB, maxEdits, budget) ??
    [{ old: { start: sA, end: eA }, new: { start: sB, end: eB } }];
  for (const h of sub) {
    out.push(h);
  }
}

function longestIncreasingAnchors(
  pairs: readonly { readonly ai: number; readonly bj: number }[],
): Array<{ readonly ai: number; readonly bj: number }> {
  const n = pairs.length;
  if (n === 0) return [];
  const tails: number[] = [];
  const prev = new Int32Array(n).fill(-1);

  for (let i = 0; i < n; i += 1) {
    const val = pairs[i]!.bj;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[tails[mid]!]!.bj < val) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    if (lo > 0) prev[i] = tails[lo - 1]!;
    tails[lo] = i;
  }

  const lis: Array<{ readonly ai: number; readonly bj: number }> = [];
  let idx = tails[tails.length - 1]!;
  while (idx !== -1) {
    lis.push(pairs[idx]!);
    idx = prev[idx]!;
  }
  lis.reverse();
  return lis;
}

/**
 * 缩进启发式滑动：对纯新增/纯删除 Hunk 在合法等价位移区间内优选落在空行或浅缩进边界的位置。
 */
function applyIndentHeuristic(
  oldLines: readonly string[],
  newLines: readonly string[],
  hunks: readonly RawHunk[],
): RawHunk[] {
  const out: RawHunk[] = hunks.map((h) => ({
    old: { start: h.old.start, end: h.old.end },
    new: { start: h.new.start, end: h.new.end },
  }));

  for (let idx = 0; idx < out.length; idx += 1) {
    const cur = out[idx]!;
    const isPureAdd = cur.old.start === cur.old.end && cur.new.end > cur.new.start;
    const isPureDel = cur.new.start === cur.new.end && cur.old.end > cur.old.start;
    if (!isPureAdd && !isPureDel) continue;

    const lines = isPureAdd ? newLines : oldLines;
    const range = isPureAdd ? cur.new : cur.old;
    const otherPos = isPureAdd ? cur.old.start : cur.new.start;

    const prevLimit =
      idx > 0 ? (isPureAdd ? out[idx - 1]!.new.end : out[idx - 1]!.old.end) : 0;
    const nextLimit =
      idx + 1 < out.length
        ? isPureAdd
          ? out[idx + 1]!.new.start
          : out[idx + 1]!.old.start
        : lines.length;

    // 向上滑到最早合法位置
    let earliest = range.start;
    const len = range.end - range.start;
    while (earliest > prevLimit && lines[earliest - 1] === lines[earliest + len - 1]) {
      earliest -= 1;
    }

    // 向下滑到最晚合法位置
    let latest = range.start;
    while (latest + len < nextLimit && lines[latest] === lines[latest + len]) {
      latest += 1;
    }

    if (earliest === latest) continue;

    // 限制候选窗口大小，防止超长重复行块 O(N) 过高
    const scanStart = Math.max(earliest, latest - 100);
    let bestStart = latest;
    let bestScore = Number.POSITIVE_INFINITY;

    for (let s = scanStart; s <= latest; s += 1) {
      const score = scoreSplitPosition(lines, s, s + len);
      if (score <= bestScore) {
        bestScore = score;
        bestStart = s;
      }
    }

    const delta = bestStart - range.start;
    if (delta !== 0) {
      out[idx] = isPureAdd
        ? {
            old: { start: otherPos + delta, end: otherPos + delta },
            new: { start: bestStart, end: bestStart + len },
          }
        : {
            old: { start: bestStart, end: bestStart + len },
            new: { start: otherPos + delta, end: otherPos + delta },
          };
    }
  }

  return out;
}

function measureIndent(line: string): number {
  let indent = 0;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line.charCodeAt(i);
    if (ch === 32 /* ' ' */) indent += 1;
    else if (ch === 9 /* '\t' */) indent += 4;
    else return indent;
  }
  return -1; // 空行 / 纯空白行
}

/** 分值越低代表切分越符合代码缩进块结构（优先在空行后或浅缩进开始处切分）。 */
function scoreSplitPosition(lines: readonly string[], start: number, end: number): number {
  const before = start > 0 ? measureIndent(lines[start - 1]!) : -1;
  const first = measureIndent(lines[start]!);
  const last = measureIndent(lines[end - 1]!);
  const after = end < lines.length ? measureIndent(lines[end]!) : -1;

  let score = 0;
  // 块前是空行非常理想，块尾是空行同样清晰
  if (before === -1) score -= 12;
  if (after === -1) score -= 8;
  // 第一行是非空行优于以空行开头
  if (first === -1 && last !== -1) score += 10;
  // 偏好边界位于缩进更浅的行
  const effectiveIndent = first >= 0 ? first : 0;
  const afterIndent = after >= 0 ? after : 0;
  score += Math.min(effectiveIndent, afterIndent);
  // 若块首行与块前一行缩进一致且块尾刚好收束块结构，额外加分
  if (before >= 0 && first >= 0 && first <= before) score -= 4;
  return score;
}

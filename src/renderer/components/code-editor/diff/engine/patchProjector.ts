/**
 * `[Renderer]` 仅 Unified Diff 补丁到双侧虚拟文档与连接带模型投影器（`design/0103`）。
 *
 * @remarks
 * 当上游仅有标准 Unified Diff（例如旧版 Daemon 降级、GitHub PR 补丁或快照摘要）而无双侧完整原文时，
 * 将补丁内的各 Hunk 投影为虚拟双侧行序列、原文件 1-based 行号表及不可展开折叠分隔条，
 * 复接统一多区间词级高亮与 SVG 连接带渲染管线。
 */

import type {
  DiffComputedModel,
  DiffDisplayRow,
  DiffHunk,
  DiffLayoutMode,
  HunkInlineMarks,
  LineRange,
} from '../types';
import { computeHunkInlineMarks } from './inlineWordDiff';
import { layoutDiffModel } from './knotMap';

// ==============================
// 导出补丁投影 API
// ==============================

const HUNK_HEADER_RE = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/;

/**
 * 将标准 Unified Diff 字符串投影为 {@link DiffComputedModel}。
 */
export function projectUnifiedPatchToModel(
  patch: string,
  layoutMode: DiffLayoutMode = 'ribbon',
): DiffComputedModel {
  const rawLines = patch.replace(/\r\n?/g, '\n').split('\n');
  const oldLines: string[] = [];
  const newLines: string[] = [];
  const oldDisplayNumbers: number[] = [];
  const newDisplayNumbers: number[] = [];
  const hunks: DiffHunk[] = [];
  const gapMeta: Array<{
    readonly afterOldIdx: number;
    readonly afterNewIdx: number;
    readonly omittedOld: LineRange;
    readonly omittedNew: LineRange;
  }> = [];

  let inHunk = false;
  let curOldNo = 0;
  let curNewNo = 0;
  let prevHunkOldEndNo = 1;
  let prevHunkNewEndNo = 1;
  let pendingDelStart = -1;
  let pendingAddStart = -1;

  const flushChangeBlock = () => {
    if (pendingDelStart === -1 && pendingAddStart === -1) return;
    const oldStart = pendingDelStart === -1 ? oldLines.length : pendingDelStart;
    const oldEnd = oldLines.length;
    const newStart = pendingAddStart === -1 ? newLines.length : pendingAddStart;
    const newEnd = newLines.length;
    const kind =
      oldStart === oldEnd ? 'added' : newStart === newEnd ? 'deleted' : 'modified';
    hunks.push({
      index: hunks.length,
      kind,
      old: { start: oldStart, end: oldEnd },
      new: { start: newStart, end: newEnd },
    });
    pendingDelStart = -1;
    pendingAddStart = -1;
  };

  for (let i = 0; i < rawLines.length; i += 1) {
    const raw = rawLines[i] ?? '';
    if (raw === '' && i === rawLines.length - 1) continue;

    if (
      raw.startsWith('diff --git ') ||
      raw.startsWith('index ') ||
      raw.startsWith('--- ') ||
      raw.startsWith('+++ ')
    ) {
      flushChangeBlock();
      inHunk = false;
      continue;
    }

    const match = HUNK_HEADER_RE.exec(raw);
    if (match) {
      flushChangeBlock();
      const nextOldStart = Number.parseInt(match[1]!, 10);
      const nextNewStart = Number.parseInt(match[3]!, 10);

      if (nextOldStart > prevHunkOldEndNo || nextNewStart > prevHunkNewEndNo) {
        gapMeta.push({
          afterOldIdx: oldLines.length,
          afterNewIdx: newLines.length,
          omittedOld: {
            start: Math.max(0, prevHunkOldEndNo - 1),
            end: Math.max(0, nextOldStart - 1),
          },
          omittedNew: {
            start: Math.max(0, prevHunkNewEndNo - 1),
            end: Math.max(0, nextNewStart - 1),
          },
        });
      }

      curOldNo = nextOldStart;
      curNewNo = nextNewStart;
      inHunk = true;
      continue;
    }

    if (!inHunk) continue;
    if (raw.startsWith('\\')) continue; // "\ No newline at end of file"

    if (raw.startsWith('-')) {
      if (pendingDelStart === -1) pendingDelStart = oldLines.length;
      oldLines.push(raw.slice(1));
      oldDisplayNumbers.push(curOldNo);
      curOldNo += 1;
      prevHunkOldEndNo = curOldNo;
    } else if (raw.startsWith('+')) {
      if (pendingAddStart === -1) pendingAddStart = newLines.length;
      newLines.push(raw.slice(1));
      newDisplayNumbers.push(curNewNo);
      curNewNo += 1;
      prevHunkNewEndNo = curNewNo;
    } else {
      flushChangeBlock();
      const content = raw.startsWith(' ') ? raw.slice(1) : raw;
      oldLines.push(content);
      newLines.push(content);
      oldDisplayNumbers.push(curOldNo);
      newDisplayNumbers.push(curNewNo);
      curOldNo += 1;
      curNewNo += 1;
      prevHunkOldEndNo = curOldNo;
      prevHunkNewEndNo = curNewNo;
    }
  }
  flushChangeBlock();

  const inline: (HunkInlineMarks | null)[] = hunks.map((h) =>
    computeHunkInlineMarks(oldLines, newLines, h),
  );

  // 基础布局不二次折叠补丁内既有上下文，再按 gapMeta 插入不可展开省略提示条
  const baseModel = layoutDiffModel({
    oldLines,
    newLines,
    oldEol: '\n',
    newEol: '\n',
    hunks,
    inline,
    layoutMode,
    collapseUnchanged: false,
    virtualLineNumbers: [oldDisplayNumbers, newDisplayNumbers],
    isPatchProjected: true,
  });

  if (gapMeta.length === 0) {
    return baseModel;
  }

  // 插入不可展开省略提示行并重算 hunkRows 与 knots
  const leftRows: DiffDisplayRow[] = [];
  const rightRows: DiffDisplayRow[] = [];
  const gapByOld = new Map<number, (typeof gapMeta)[number]>();
  for (const g of gapMeta) {
    gapByOld.set(g.afterOldIdx, g);
  }

  let lIdx = 0;
  let rIdx = 0;
  const oldRowMap = new Int32Array(oldLines.length + 1);
  const newRowMap = new Int32Array(newLines.length + 1);

  for (let i = 0; i <= oldLines.length; i += 1) {
    const gap = gapByOld.get(i);
    if (gap) {
      while (rIdx < gap.afterNewIdx) {
        newRowMap[rIdx] = rightRows.length;
        rightRows.push(baseModel.rows[1][rIdx]!);
        rIdx += 1;
      }
      leftRows.push({
        kind: 'fold',
        gap: gapMeta.indexOf(gap),
        lines: gap.omittedOld,
        unexpandable: true,
      });
      rightRows.push({
        kind: 'fold',
        gap: gapMeta.indexOf(gap),
        lines: gap.omittedNew,
        unexpandable: true,
      });
    }
    if (i < oldLines.length) {
      oldRowMap[i] = leftRows.length;
      leftRows.push(baseModel.rows[0][lIdx]!);
      lIdx += 1;
    }
  }
  oldRowMap[oldLines.length] = leftRows.length;

  while (rIdx < newLines.length) {
    newRowMap[rIdx] = rightRows.length;
    rightRows.push(baseModel.rows[1][rIdx]!);
    rIdx += 1;
  }
  newRowMap[newLines.length] = rightRows.length;

  const leftHunkRows = hunks.map((h) => ({
    start: oldRowMap[h.old.start]!,
    end: oldRowMap[h.old.end]!,
  }));
  const rightHunkRows = hunks.map((h) => ({
    start: newRowMap[h.new.start]!,
    end: newRowMap[h.new.end]!,
  }));

  const foldPairs: Array<readonly [number, number]> = [];
  const lf: number[] = [];
  const rf: number[] = [];
  leftRows.forEach((row, idx) => {
    if (row.kind === 'fold') lf.push(idx);
  });
  rightRows.forEach((row, idx) => {
    if (row.kind === 'fold') rf.push(idx);
  });
  for (let k = 0; k < Math.min(lf.length, rf.length); k += 1) {
    foldPairs.push([lf[k]!, rf[k]!]);
  }

  // 重建 knots
  let pos = 0;
  let prevL = 0;
  let prevR = 0;
  const knots = [];
  for (let h = 0; h < hunks.length; h += 1) {
    const l = leftHunkRows[h]!;
    const r = rightHunkRows[h]!;
    pos += Math.max(l.start - prevL, r.start - prevR);
    knots.push({ pos, left: l.start, right: r.start });
    const lLen = l.end - l.start;
    const rLen = r.end - r.start;
    pos += layoutMode === 'unified' ? lLen + rLen : Math.max(lLen, rLen);
    knots.push({ pos, left: l.end, right: r.end });
    prevL = l.end;
    prevR = r.end;
  }
  const totalScrollRows = pos + Math.max(leftRows.length - prevL, rightRows.length - prevR);

  return {
    ...baseModel,
    rows: [leftRows, rightRows],
    hunkRows: [leftHunkRows, rightHunkRows],
    foldPairs,
    knots,
    totalScrollRows,
  };
}

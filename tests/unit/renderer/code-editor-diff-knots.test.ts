/**
 * `[Test]` Wave 1 分段线性同步滚动（`knots`）、上下文折叠与 `pinned` 保护单元测试（`design/0103`、`plan/0108`）。
 */

import { describe, expect, it } from 'vitest';
import {
  buildDiffComputedModel,
  displayRowToSourceLine,
  findFoldGapContainingSourceLine,
  hunkScrollSpan,
  posOfTop,
  rowAt,
  sideScroll,
  sourceLineToDisplayRow,
} from '@/components/code-editor/diff/engine/knotMap';

describe('knotMap · 折叠投影、0 行平坦段保偏移与视口中线同步滚动', () => {
  it('长未改动区默认按 CONTEXT=4 折叠，pinned 区间自动保持展开防止还原后骤折', () => {
    const oldLines = Array.from({ length: 80 }, (_, i) => `line_${i}`);
    const newLines = [...oldLines];
    newLines[5] = 'line_5_changed';
    newLines[70] = 'line_70_changed';

    const collapsedModel = buildDiffComputedModel(oldLines.join('\n'), newLines.join('\n'), {
      collapseUnchanged: true,
    });
    expect(collapsedModel.foldPairs.length).toBeGreaterThanOrEqual(1);
    // 位于中间被折叠的源行 35 必须可查出所在 fold gap
    const gap = findFoldGapContainingSourceLine(collapsedModel.rows[1], 35);
    expect(gap).not.toBeNull();

    // 钉住源行 35..38 后，源行 35 不再处于折叠状态
    const pinnedModel = buildDiffComputedModel(oldLines.join('\n'), newLines.join('\n'), {
      collapseUnchanged: true,
      pinnedRightRanges: [{ start: 35, end: 38 }],
    });
    expect(findFoldGapContainingSourceLine(pinnedModel.rows[1], 35)).toBeNull();

    // 双向行号投影一致
    const dispRow = sourceLineToDisplayRow(pinnedModel.rows[1], 35);
    expect(displayRowToSourceLine(pinnedModel.rows[1], dispRow)).toBe(35);
  });

  it('T3: 左侧删除 40 行 / 右侧 0 行平坦段不发生跳变，且任意可达 y 满足 sideScroll(posOfTop(y)) 误差 < 1e-4', () => {
    const head = Array.from({ length: 20 }, (_, i) => `head_${i}`);
    const deletedBlock = Array.from({ length: 40 }, (_, i) => `deleted_${i}`);
    const tail = Array.from({ length: 30 }, (_, i) => `tail_${i}`);

    const oldText = [...head, ...deletedBlock, ...tail].join('\n');
    const newText = [...head, ...tail].join('\n');

    const model = buildDiffComputedModel(oldText, newText, {
      layoutMode: 'ribbon',
      collapseUnchanged: false,
    });
    expect(model.hunks).toHaveLength(1);
    expect(model.hunks[0]!.kind).toBe('deleted');
    expect(model.totalScrollRows).toBe(90);

    const visibleRows = 20;
    const leftCount = model.rows[0].length;
    const rightCount = model.rows[1].length;

    // 1. 穿越 40 行删除段期间，右侧中线停在插入点（20），左侧持续推进不跳越
    expect(rowAt(model.knots, 0, 35, 'ribbon')).toBeCloseTo(35, 6);
    expect(rowAt(model.knots, 1, 35, 'ribbon')).toBeCloseTo(20, 6);

    // 2. 右侧处于 0 行平坦段（pos ∈ [10, 50] 使 pos + 10 ∈ [20, 60]）：
    //    反算传入 currentPos = 30 时，必须原样保持 30 而不向前跳变回段首
    const rightTopAt30 = sideScroll(model.knots, 1, rightCount, 30, visibleRows, 'ribbon');
    const recoveredWithCurrent = posOfTop(
      model.knots,
      1,
      rightCount,
      rightTopAt30,
      visibleRows,
      model.totalScrollRows,
      'ribbon',
      30,
    );
    expect(recoveredWithCurrent).toBeCloseTo(30, 6);

    // 3. 对左侧与右侧任意可达顶行 y，校验 |sideScroll(side, posOfTop(side, y)) - y| < 1e-4
    for (let pos = 0; pos <= model.totalScrollRows - visibleRows; pos += 1.7) {
      const ly = sideScroll(model.knots, 0, leftCount, pos, visibleRows, 'ribbon');
      const lp = posOfTop(model.knots, 0, leftCount, ly, visibleRows, model.totalScrollRows, 'ribbon');
      const ly2 = sideScroll(model.knots, 0, leftCount, lp, visibleRows, 'ribbon');
      expect(Math.abs(ly2 - ly)).toBeLessThan(1e-4);

      const ry = sideScroll(model.knots, 1, rightCount, pos, visibleRows, 'ribbon');
      const rp = posOfTop(model.knots, 1, rightCount, ry, visibleRows, model.totalScrollRows, 'ribbon');
      const ry2 = sideScroll(model.knots, 1, rightCount, rp, visibleRows, 'ribbon');
      expect(Math.abs(ry2 - ry)).toBeLessThan(1e-4);
    }
  });

  it('aligned 与 unified 模式复用同一套 knots 构造且 Overview Ruler 标尺区间正确', () => {
    const oldText = ['a', 'old1', 'old2', 'old3', 'z'].join('\n');
    const newText = ['a', 'new1', 'z'].join('\n');

    const aligned = buildDiffComputedModel(oldText, newText, {
      layoutMode: 'aligned',
      collapseUnchanged: false,
    });
    expect(aligned.totalScrollRows).toBe(5);
    const alignedSpan = hunkScrollSpan(aligned, 0);
    expect(alignedSpan.left).toEqual({ start: 1, end: 4 });
    expect(alignedSpan.right).toEqual({ start: 1, end: 2 });

    const unified = buildDiffComputedModel(oldText, newText, {
      layoutMode: 'unified',
      collapseUnchanged: false,
    });
    expect(unified.totalScrollRows).toBe(6);
    const unifiedSpan = hunkScrollSpan(unified, 0);
    expect(unifiedSpan.left).toEqual({ start: 1, end: 4 });
    expect(unifiedSpan.right).toEqual({ start: 4, end: 5 });
  });
});

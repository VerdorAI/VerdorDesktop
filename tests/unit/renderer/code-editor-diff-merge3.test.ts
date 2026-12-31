/**
 * `[Test]` Wave 1 三向合并（`diff3`）与三栏统一滚动映射单元测试（`design/0103`、`plan/0108`）。
 */

import { describe, expect, it } from 'vitest';
import {
  computeThreeWayMerge,
  posOf3,
  rowAt3,
  sideScroll3,
} from '@/components/code-editor/diff/engine/threeWayMerge';

describe('threeWayMerge · diff3 自动合并、真假冲突识别与三栏统一滚动', () => {
  it('T7: 仅单侧改动自动合并，双方同区改相同内容识别为假冲突，同区改异标为真冲突且零 <<<<<<< 标记', () => {
    const base = [
      'line 1',
      'ctx a',
      'line 2',
      'ctx b',
      'line 3',
      'ctx c',
      'line 5',
      'line 6',
    ].join('\n');
    const ours = [
      'line 1 (ours only)',
      'ctx a',
      'line 2',
      'ctx b',
      'line 3 (both same)',
      'ctx c',
      'line 5 (ours conflict)',
      'line 6',
    ].join('\n');
    const theirs = [
      'line 1',
      'ctx a',
      'line 2 (theirs only)',
      'ctx b',
      'line 3 (both same)',
      'ctx c',
      'line 5 (theirs conflict)',
      'line 6',
    ].join('\n');

    const model = computeThreeWayMerge(base, ours, theirs);
    expect(model.conflictCount).toBe(1);
    expect(model.initialResult).not.toContain('<<<<<<<');

    const conflicts = model.slots.filter((s) => s.kind === 'conflict');
    expect(conflicts).toHaveLength(1);
    // 冲突槽位在中栏初始保留 base 原文
    expect(model.resultLines.slice(conflicts[0]!.result.start, conflicts[0]!.result.end)).toEqual([
      'line 5',
    ]);
    // 单侧改动与假冲突已自动合入初始结果
    expect(model.resultLines).toContain('line 1 (ours only)');
    expect(model.resultLines).toContain('line 2 (theirs only)');
    expect(model.resultLines).toContain('line 3 (both same)');
  });

  it('T7: 正确处理 AA（双方新增无 base）与 UD（一方修改一方删除）缺阶段冲突', () => {
    const aa = computeThreeWayMerge('', 'ours line A\nours line B', 'theirs line X', {
      baseMissing: true,
    });
    expect(aa.conflictCount).toBe(1);
    expect(aa.resultLines).toEqual([]);
    expect(aa.slots[0]!.ours).toEqual({ start: 0, end: 2 });
    expect(aa.slots[0]!.theirs).toEqual({ start: 0, end: 1 });

    const ud = computeThreeWayMerge('keep\nchange me', 'keep\nchanged by ours', '', {
      theirsMissing: true,
    });
    expect(ud.conflictCount).toBe(1);
    expect(ud.theirsLines).toEqual([]);
  });

  it('三栏统一 knots3 同步滚动与 0 行平坦段保偏移精度达标', () => {
    const base = ['a', 'b', 'c'].join('\n');
    const ours = ['a', 'o1', 'o2', 'o3', 'o4', 'o5', 'c'].join('\n');
    const theirs = ['a', 'c'].join('\n');

    const model = computeThreeWayMerge(base, ours, theirs);
    expect(model.totalScrollRows).toBe(7); // 1 + max(5, 1, 0) + 1
    expect(rowAt3(model.knots3, 0, 3)).toBeCloseTo(3, 6);
    expect(rowAt3(model.knots3, 2, 3)).toBeCloseTo(1, 6);

    // Theirs 在该段为 0 行平坦段，传入 preferredPos = 3 保持原位不跳变
    expect(posOf3(model.knots3, 2, 1, 3)).toBeCloseTo(3, 6);
    expect(sideScroll3(model.knots3, 1, model.resultLines.length, 2, 4)).toBeGreaterThanOrEqual(0);
  });
});

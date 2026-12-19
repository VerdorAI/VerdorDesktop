/**
 * `[Tests]` Git 提交历史纯 TS 泳道布局算法（`commitGraphLayout.ts`）单元测试（`design/0070`）。
 */

import { describe, expect, it } from 'vitest';
import {
  LANE_WIDTH,
  MAX_RENDERED_LANES,
  ROW_HEIGHT,
  appendCommitsToGraphLayout,
  clampLane,
  createInitialGraphCursor,
  type CommitGraphInput,
} from '@/features/right-side/git/commitGraphLayout';

function commit(hash: string, ...parentHashes: string[]): CommitGraphInput {
  return { hash, parentHashes };
}

describe('commitGraphLayout', () => {
  it('暴露约定的泳道布局常量与 clampLane 边界钳制', () => {
    expect(LANE_WIDTH).toBe(12);
    expect(ROW_HEIGHT).toBe(44);
    expect(MAX_RENDERED_LANES).toBe(8);

    expect(clampLane(-3)).toBe(0);
    expect(clampLane(0)).toBe(0);
    expect(clampLane(7)).toBe(7);
    expect(clampLane(8)).toBe(7);
    expect(clampLane(19)).toBe(7);
    expect(clampLane(Number.NaN)).toBe(0);
  });

  it('线性提交始终停留在第 0 列并正确标记根提交', () => {
    const commits = [
      commit('c3', 'c2'),
      commit('c2', 'c1'),
      commit('c1'),
    ];
    const result = appendCommitsToGraphLayout(createInitialGraphCursor(), commits);

    expect(result.cursor.activeLanes).toEqual([]);
    expect(result.layouts.map((row) => ({
      hash: row.hash,
      lane: row.lane,
      colorSlot: row.colorSlot,
      maxLane: row.maxLane,
      isMerge: row.isMerge,
      isRoot: row.isRoot,
      isTruncatedParent: row.isTruncatedParent,
    }))).toEqual([
      { hash: 'c3', lane: 0, colorSlot: 0, maxLane: 0, isMerge: false, isRoot: false, isTruncatedParent: false },
      { hash: 'c2', lane: 0, colorSlot: 0, maxLane: 0, isMerge: false, isRoot: false, isTruncatedParent: false },
      { hash: 'c1', lane: 0, colorSlot: 0, maxLane: 0, isMerge: false, isRoot: true, isTruncatedParent: false },
    ]);
    expect(result.layouts[0]!.segments).toEqual([
      { fromLane: 0, toLane: 0, colorSlot: 0, kind: 'outgoing' },
    ]);
    expect(result.layouts[1]!.segments).toEqual([
      { fromLane: 0, toLane: 0, colorSlot: 0, kind: 'incoming' },
      { fromLane: 0, toLane: 0, colorSlot: 0, kind: 'outgoing' },
    ]);
    expect(result.layouts[2]!.segments).toEqual([
      { fromLane: 0, toLane: 0, colorSlot: 0, kind: 'incoming' },
    ]);
  });

  it('分叉与合并提交正确分配次父泳道并回收尾部空槽', () => {
    const commits = [
      commit('m1', 'a1', 'b1'),
      commit('b1', 'base'),
      commit('a1', 'base'),
      commit('base'),
    ];
    const { layouts, cursor } = appendCommitsToGraphLayout(createInitialGraphCursor(), commits);

    expect(cursor.activeLanes).toEqual([]);
    expect(layouts[0]!.isMerge).toBe(true);
    expect(layouts[0]!.lane).toBe(0);
    expect(layouts[0]!.segments).toEqual([
      { fromLane: 0, toLane: 0, colorSlot: 0, kind: 'outgoing' },
      { fromLane: 0, toLane: 1, colorSlot: 1, kind: 'fork-out' },
    ]);

    // b1 在第 1 列向下合并到仍等待 base 的状态（此时 base 首次挂入第 1 列）；a1 在第 0 列遇到既有 base 槽后弯折汇入并释放第 0 列
    expect(layouts[1]!.lane).toBe(1);
    expect(layouts[1]!.colorSlot).toBe(1);
    expect(layouts[2]!.lane).toBe(0);
    expect(layouts[2]!.segments).toContainEqual({
      fromLane: 0,
      toLane: 1,
      colorSlot: 0,
      kind: 'outgoing',
    });
    expect(layouts[3]!.isRoot).toBe(true);
    expect(layouts[3]!.lane).toBe(1);
  });

  it('多分支尖端指向同一父提交时复用既有槽位不重复占列，多槽同时等待同一哈希时取最小列为 commitLane 并释放其余 merge-in 槽', () => {
    const tips = [
      commit('h1', 'target'),
      commit('h2', 'target'),
      commit('h3', 'target'),
      commit('target'),
    ];
    const tipsResult = appendCommitsToGraphLayout(createInitialGraphCursor(), tips);
    expect(tipsResult.cursor.activeLanes).toEqual([]);
    expect(tipsResult.layouts[0]!.lane).toBe(0);
    expect(tipsResult.layouts[1]!.lane).toBe(1);
    expect(tipsResult.layouts[1]!.segments).toContainEqual({
      fromLane: 1,
      toLane: 0,
      colorSlot: 1,
      kind: 'outgoing',
    });
    // h2 释放第 1 列后，h3 直接复用第 1 列并再次折入第 0 列，避免无效扩宽
    expect(tipsResult.layouts[2]!.lane).toBe(1);
    expect(tipsResult.layouts[2]!.segments).toContainEqual({
      fromLane: 1,
      toLane: 0,
      colorSlot: 2,
      kind: 'outgoing',
    });
    expect(tipsResult.layouts[3]!.lane).toBe(0);
    expect(tipsResult.layouts[3]!.isRoot).toBe(true);

    // 显式注入含多个重复等待槽的游标，验证 incomingLanes 最小列选择、merge-in 汇入与槽位释放
    const multiWaitCursor = {
      activeLanes: ['target', 'other', 'target', 'target'],
      laneColors: [0, 1, 2, 3],
      nextColorSlot: 4,
    };
    const merged = appendCommitsToGraphLayout(multiWaitCursor, [commit('target')], {
      hasMore: true,
    });
    expect(merged.layouts[0]!.lane).toBe(0);
    expect(merged.layouts[0]!.colorSlot).toBe(0);
    expect(merged.layouts[0]!.isRoot).toBe(true);
    expect(merged.layouts[0]!.segments).toEqual([
      { fromLane: 1, toLane: 1, colorSlot: 1, kind: 'pass' },
      { fromLane: 0, toLane: 0, colorSlot: 0, kind: 'incoming' },
      { fromLane: 2, toLane: 0, colorSlot: 2, kind: 'merge-in' },
      { fromLane: 3, toLane: 0, colorSlot: 3, kind: 'merge-in' },
    ]);
    expect(merged.cursor.activeLanes).toEqual([null, 'other']);
  });

  it('重复父哈希按顺序去重，不会产生重复曲线或误标为合并提交', () => {
    const commits = [
      commit('c2', 'c1', 'c1'),
      commit('c1'),
    ];
    const { layouts } = appendCommitsToGraphLayout(createInitialGraphCursor(), commits);

    expect(layouts[0]!.isMerge).toBe(false);
    expect(layouts[0]!.segments).toEqual([
      { fromLane: 0, toLane: 0, colorSlot: 0, kind: 'outgoing' },
    ]);
  });

  it('Octopus Merge（3 父提交）为全部次父分配独立泳道并正确收敛', () => {
    const commits = [
      commit('octo', 'p1', 'p2', 'p3'),
      commit('p3', 'base'),
      commit('p2', 'base'),
      commit('p1', 'base'),
      commit('base'),
    ];
    const { layouts, cursor } = appendCommitsToGraphLayout(createInitialGraphCursor(), commits);

    expect(cursor.activeLanes).toEqual([]);
    expect(layouts[0]!.isMerge).toBe(true);
    expect(layouts[0]!.maxLane).toBe(2);
    expect(layouts[0]!.segments).toEqual([
      { fromLane: 0, toLane: 0, colorSlot: 0, kind: 'outgoing' },
      { fromLane: 0, toLane: 1, colorSlot: 1, kind: 'fork-out' },
      { fromLane: 0, toLane: 2, colorSlot: 2, kind: 'fork-out' },
    ]);
    expect(layouts[4]!.isRoot).toBe(true);
    expect(layouts[4]!.maxLane).toBe(2);
  });

  it('首父合并进既有槽位释放 commitLane 后，次父复用该槽位必须强制重绑新 colorSlot', () => {
    const commits = [
      commit('tipA', 'shared'),
      commit('tipB', 'shared', 'side'),
      commit('shared'),
      commit('side'),
    ];
    const { layouts } = appendCommitsToGraphLayout(createInitialGraphCursor(), commits);

    // tipA: lane 0, color 0 -> waits for shared on lane 0 (color 0)
    // tipB: lane 1, color 1 -> p0=shared joins existing lane 0 (releases lane 1), p1=side reuses lane 1 with NEW color 2!
    expect(layouts[0]!.lane).toBe(0);
    expect(layouts[0]!.colorSlot).toBe(0);
    expect(layouts[1]!.lane).toBe(1);
    expect(layouts[1]!.colorSlot).toBe(1);
    expect(layouts[1]!.segments).toContainEqual({
      fromLane: 1,
      toLane: 0,
      colorSlot: 1,
      kind: 'outgoing',
    });
    expect(layouts[1]!.segments).toContainEqual({
      fromLane: 1,
      toLane: 1,
      colorSlot: 2,
      kind: 'fork-out',
    });
    expect(layouts[3]!.lane).toBe(1);
    expect(layouts[3]!.colorSlot).toBe(2);
  });

  it('超出 8 列时将渲染列号钳制至第 7 列且逻辑 activeLanes 仍可回收尾部空槽', () => {
    const tips = Array.from({ length: 10 }, (_, idx) => commit(`tip${idx}`, `p${idx}`));
    const tails = Array.from({ length: 10 }, (_, idx) => commit(`p${idx}`));
    const { layouts, cursor } = appendCommitsToGraphLayout(createInitialGraphCursor(), [
      ...tips,
      ...tails,
    ]);

    expect(cursor.activeLanes).toEqual([]);
    expect(layouts[8]!.lane).toBe(7);
    expect(layouts[9]!.lane).toBe(7);
    expect(layouts[9]!.maxLane).toBe(7);
    for (const row of layouts) {
      expect(row.lane).toBeLessThan(MAX_RENDERED_LANES);
      expect(row.maxLane).toBeLessThan(MAX_RENDERED_LANES);
      for (const seg of row.segments) {
        expect(seg.fromLane).toBeLessThan(MAX_RENDERED_LANES);
        expect(seg.toLane).toBeLessThan(MAX_RENDERED_LANES);
      }
    }
    // 第 7 列上的 pass 穿行线去重后仅保留一条
    const overflowPasses = layouts[9]!.segments.filter(
      (seg) => seg.kind === 'pass' && seg.fromLane === 7 && seg.toLane === 7,
    );
    expect(overflowPasses.length).toBeLessThanOrEqual(1);
  });

  it('搜索 linearMode 强制单列无跨行 activeLanes 泄漏，同时保留 isMerge 与 isRoot 标记', () => {
    const commits = [
      commit('m1', 'a1', 'b1'),
      commit('c1', 'missing-parent'),
      commit('r1'),
    ];
    const { layouts, cursor } = appendCommitsToGraphLayout(createInitialGraphCursor(), commits, {
      linearMode: true,
      hasMore: false,
    });

    expect(cursor).toEqual(createInitialGraphCursor());
    expect(layouts).toEqual([
      { hash: 'm1', lane: 0, colorSlot: 0, maxLane: 0, isMerge: true, isRoot: false, isTruncatedParent: false, segments: [] },
      { hash: 'c1', lane: 0, colorSlot: 0, maxLane: 0, isMerge: false, isRoot: false, isTruncatedParent: false, segments: [] },
      { hash: 'r1', lane: 0, colorSlot: 0, maxLane: 0, isMerge: false, isRoot: true, isTruncatedParent: false, segments: [] },
    ]);
  });

  it('浅克隆或末页缺失父哈希仅在 hasMore === false 时标记 isTruncatedParent', () => {
    const commits = [
      commit('c2', 'c1'),
      commit('c1', 'shallow-missing'),
    ];

    const withMore = appendCommitsToGraphLayout(createInitialGraphCursor(), commits, {
      hasMore: true,
    });
    expect(withMore.layouts.every((row) => row.isTruncatedParent === false)).toBe(true);

    const finalPage = appendCommitsToGraphLayout(createInitialGraphCursor(), commits, {
      hasMore: false,
    });
    expect(finalPage.layouts[0]!.isTruncatedParent).toBe(false);
    expect(finalPage.layouts[1]!.isTruncatedParent).toBe(true);
  });

  it('单次全量计算与按页增量续接（前页 hasMore: true、末页 hasMore: false）输出逐行严格相等', () => {
    const fullHistory: CommitGraphInput[] = [
      commit('c10', 'c9', 'f2'),
      commit('f2', 'f1'),
      commit('c9', 'c8', 'g1'),
      commit('g1', 'c7'),
      commit('f1', 'c7'),
      commit('c8', 'c7'),
      commit('c7', 'c6', 'h1'),
      commit('h1', 'c5'),
      commit('c6', 'c5'),
      commit('c5', 'shallow-parent'),
    ];

    const singlePass = appendCommitsToGraphLayout(createInitialGraphCursor(), fullHistory, {
      hasMore: false,
    });

    const page1 = appendCommitsToGraphLayout(createInitialGraphCursor(), fullHistory.slice(0, 3), {
      hasMore: true,
    });
    const page2 = appendCommitsToGraphLayout(page1.cursor, fullHistory.slice(3, 6), {
      hasMore: true,
    });
    const page3 = appendCommitsToGraphLayout(page2.cursor, fullHistory.slice(6), {
      hasMore: false,
    });

    const incrementalLayouts = [...page1.layouts, ...page2.layouts, ...page3.layouts];
    expect(incrementalLayouts).toEqual(singlePass.layouts);
    expect(page3.cursor).toEqual(singlePass.cursor);
    expect(incrementalLayouts.at(-1)!.isTruncatedParent).toBe(true);
    expect(incrementalLayouts.slice(0, -1).every((row) => !row.isTruncatedParent)).toBe(true);
  });

  it('增量续接不修改调用方传入的 prevState', () => {
    const prev = createInitialGraphCursor();
    const first = appendCommitsToGraphLayout(prev, [commit('c1', 'c0')], { hasMore: true });
    expect(prev.activeLanes).toEqual([]);
    expect(prev.laneColors).toEqual([]);
    expect(prev.nextColorSlot).toBe(0);

    const snapshotActive = [...first.cursor.activeLanes];
    const snapshotColors = [...first.cursor.laneColors];
    appendCommitsToGraphLayout(first.cursor, [commit('c0')], { hasMore: false });
    expect(first.cursor.activeLanes).toEqual(snapshotActive);
    expect(first.cursor.laneColors).toEqual(snapshotColors);
  });
});

// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  buildFolderDrawerAnimPlan,
  classifyRowForDrawerAnim,
  computeRevealScrollDurationMs,
  computeTreeRevealScrollTop,
  computeVisibleTreeSnapshot,
  mergeUserExpandedUpdate,
} from '@/components/ui/file-tree';
import { useWorkspaceStore } from '@/stores/workspace.store';

describe('FileTree staged smooth reveal helpers', () => {
  it('computes scroll target aligned to upper-third for folders and center for files with bounds clamping', () => {
    // 总高 100 * 24 = 2400，视口 400，maxScroll = 2000
    expect(
      computeTreeRevealScrollTop({
        index: 40,
        rowHeight: 24,
        totalCount: 100,
        viewportHeight: 400,
        align: 'upper-third',
      }),
    ).toBe(Math.round(40 * 24 - 400 * 0.3 + 24 * 0.3));

    expect(
      computeTreeRevealScrollTop({
        index: 40,
        rowHeight: 24,
        totalCount: 100,
        viewportHeight: 400,
        align: 'center',
      }),
    ).toBe(Math.round(40 * 24 - 400 * 0.5 + 24 * 0.5));

    // 靠近顶部时钳制为 0，靠近底部时钳制为 maxScroll
    expect(
      computeTreeRevealScrollTop({
        index: 0,
        rowHeight: 24,
        totalCount: 100,
        viewportHeight: 400,
        align: 'center',
      }),
    ).toBe(0);

    expect(
      computeTreeRevealScrollTop({
        index: 99,
        rowHeight: 24,
        totalCount: 100,
        viewportHeight: 400,
        align: 'center',
      }),
    ).toBe(2000);
  });

  it('adapts scroll duration to distance and remaining steps within motion budget', () => {
    expect(computeRevealScrollDurationMs(0, 1)).toBe(0);
    expect(computeRevealScrollDurationMs(1.5, 2)).toBe(0);

    const shortSingle = computeRevealScrollDurationMs(80, 1);
    const farSingle = computeRevealScrollDurationMs(1000, 1);
    const farDeep = computeRevealScrollDurationMs(1000, 5);

    expect(shortSingle).toBeGreaterThanOrEqual(130);
    expect(farSingle).toBeGreaterThan(shortSingle);
    expect(farSingle).toBeLessThanOrEqual(300);
    expect(farDeep).toBeLessThan(farSingle);
    expect(farDeep).toBeGreaterThanOrEqual(130);
  });

  it('merges user expand/collapse toggles without dropping masked staged ancestors', () => {
    const actual = ['src', 'src/features', 'src/features/right-side', 'docs'];
    // 寻路遮罩暂缓了 src/features 与 src/features/right-side
    const effective = ['src', 'docs'];

    // 用户中途折叠了 docs 并展开了 tests
    const nextEffective = ['src', 'tests'];
    expect(mergeUserExpandedUpdate(actual, effective, nextEffective)).toEqual([
      'src',
      'src/features',
      'src/features/right-side',
      'tests',
    ]);
  });

  it('records only previously collapsed ancestors in revealFileRequest while eagerly expanding store dirs', () => {
    const root = '/tmp/staged-reveal-repo';
    useWorkspaceStore.setState({
      expandedDirs: { [root]: ['src'] },
      revealFileRequest: null,
    });

    useWorkspaceStore.getState().revealFileInTree(root, 'src/features/right-side/FileTree.tsx');

    const state = useWorkspaceStore.getState();
    expect(state.revealFileRequest).toMatchObject({
      root,
      path: 'src/features/right-side/FileTree.tsx',
      collapsedAncestors: ['src/features', 'src/features/right-side'],
    });
    expect(state.expandedDirs[root]).toEqual(
      expect.arrayContaining(['src', 'src/features', 'src/features/right-side']),
    );
  });

  it('BUG 0132：嵌套文件夹 A > B 先关内层 B 再关外层 A 时，A 的收起计划仅匹配真实剩余后代，绝不越界吞并外层兄弟行', () => {
    const ROOT = '__root__';
    const childrenMap = new Map<string, readonly string[]>([
      [ROOT, ['A', 'sibling-1.ts', 'sibling-2.ts']],
      ['A', ['A/B', 'A/readme.md']],
      ['A/B', ['A/B/c1.ts', 'A/B/c2.ts', 'A/B/c3.ts']],
    ]);

    // 阶段 1：A 与 A/B 均展开，先关闭内层 A/B（仅保活 A/B + 仍展开的 A）
    const snapshotClosingB = computeVisibleTreeSnapshot(childrenMap, ROOT, ['A', 'A/B']);
    const planB = buildFolderDrawerAnimPlan({
      direction: 'close',
      folderId: 'A/B',
      snapshot: snapshotClosingB,
      rowHeight: 24,
      viewportHeight: 400,
    });
    expect(planB).not.toBeNull();
    expect([...planB!.descendantIds]).toEqual(['A/B/c1.ts', 'A/B/c2.ts', 'A/B/c3.ts']);
    expect(planB!.fullSpanPx).toBe(3 * 24);
    expect(planB!.expectedTotalCount).toBe(8);

    // 阶段 2：无论 B 的动画已结束，还是 B 尚在关闭中就被打断立刻关闭外层 A，
    // sanitizedNext 均已剔除 A/B，因此 A 的关闭快照仅含 ['A']，绝不残留 B 的 3 个子项
    const snapshotClosingA = computeVisibleTreeSnapshot(childrenMap, ROOT, ['A']);
    expect(snapshotClosingA.map((n) => n.id)).toEqual([
      'A',
      'A/B',
      'A/readme.md',
      'sibling-1.ts',
      'sibling-2.ts',
    ]);

    const planA = buildFolderDrawerAnimPlan({
      direction: 'close',
      folderId: 'A',
      snapshot: snapshotClosingA,
      rowHeight: 24,
      viewportHeight: 400,
    });
    expect(planA).not.toBeNull();
    expect(planA!.folderIdx).toBe(0);
    expect(planA!.lastDescIdx).toBe(2);
    expect(planA!.expectedTotalCount).toBe(5);
    expect([...planA!.descendantIds]).toEqual(['A/B', 'A/readme.md']);
    expect(planA!.fullSpanPx).toBe(2 * 24);
    expect(planA!.extraSiblingIndices).toEqual([3, 4]);

    // 校验按稳定 ID 分类：外层兄弟行绝不会被误判为 descendant 卷帘裁切
    expect(classifyRowForDrawerAnim('A', 0, planA!)).toBe('above');
    expect(classifyRowForDrawerAnim('A/B', 1, planA!)).toBe('descendant');
    expect(classifyRowForDrawerAnim('A/readme.md', 2, planA!)).toBe('descendant');
    expect(classifyRowForDrawerAnim('sibling-1.ts', 3, planA!)).toBe('sibling');
    expect(classifyRowForDrawerAnim('sibling-2.ts', 4, planA!)).toBe('sibling');
    // 即使极端并发帧下兄弟行临时落入旧数值下标区间，也因不在 descendantIds 中而绝不被误裁切
    expect(classifyRowForDrawerAnim('sibling-1.ts', 2, planA!)).toBe('above');
  });
});

// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  computeRevealScrollDurationMs,
  computeTreeRevealScrollTop,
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
});

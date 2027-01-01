/**
 * `BUG 0190` 回归测试：RightSide 大批量 Diff 列表与 Diff Sheet 双虚拟化、
 * Sheet 展开时长对齐（420ms）、拖拽调宽延迟单次落盘及挤压对话重型列免逐帧重排。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (innerInitializer: unknown) => createLive(innerInitializer as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return typeof selector === 'function' ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import { isHeavyCorridorColumn } from '@/app/layout/CorridorMotion';
import {
  SHEET_EXPAND_SETTLE_BUFFER_MS,
  SHEET_EXPAND_TRANSITION_MS,
  resolveSheetExpandSettleTimeoutMs,
} from '@/features/right-side/sheetExpandPhase';
import { RightGitPane } from '@/features/right-side/RightGitPane';
import { GitDiffSheet } from '@/features/right-side/git/GitDiffSheet';
import { gitFileId } from '@/features/right-side/git/gitChanges';
import {
  GIT_MULTI_GROUP_HEADER_HEIGHT_PX,
  GIT_MULTI_REPO_HEADER_HEIGHT_PX,
  GIT_SINGLE_GROUP_HEADER_HEIGHT_PX,
  flattenMultiMountGitList,
  flattenSingleRepoGitList,
} from '@/features/right-side/git/gitListVirtual';
import type { EnrichedGitFile } from '@/features/right-side/rightPaneUtils';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore, type RightPaneState } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

function makeFiles(count: number, stagedCount = 0): EnrichedGitFile[] {
  return Array.from({ length: count }, (_, idx) => ({
    path: `src/pkg-${String(Math.floor(idx / 50)).padStart(2, '0')}/file-${String(idx).padStart(4, '0')}.ts`,
    status: idx < stagedCount ? 'M' : '.M',
    staged: idx < stagedCount,
    added: (idx % 12) + 1,
    removed: idx % 5,
  }));
}

function withBrowserVirtualGlobals<T>(fn: () => T): T {
  const g = globalThis as Record<string, unknown>;
  const saved = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    ResizeObserver: g.ResizeObserver,
  };
  class StubResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  g.window = {
    requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0),
    cancelAnimationFrame: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  g.document = {
    documentElement: { classList: { contains: () => false } },
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  g.HTMLElement = class StubHTMLElement {};
  g.ResizeObserver = StubResizeObserver;
  try {
    return fn();
  } finally {
    for (const [key, val] of Object.entries(saved)) {
      if (val === undefined) delete g[key];
      else g[key] = val;
    }
  }
}

afterEach(() => {
  vi.restoreAllMocks();
  resetVerdorClientForTests();
  useUiStore.getState().reset();
  useSessionStore.getState().reset();
  useProjectStore.getState().reset();
  useWorkspaceStore.getState().reset();
});

describe('BUG 0190 · RightSide 大批量 Diff 虚拟化、动画门控与挤压对话性能治理', () => {
  it('Sheet 展开门控时长严格对齐 .tx-sheet 420ms，杜绝提前 70ms 挂载重型正文', () => {
    expect(SHEET_EXPAND_TRANSITION_MS).toBe(420);
    expect(resolveSheetExpandSettleTimeoutMs('full', false)).toBe(
      420 + SHEET_EXPAND_SETTLE_BUFFER_MS,
    );
  });

  it('单仓与多仓拍平纯计算精确产出统一分组坐标与 O(1) 索引表', () => {
    const files = makeFiles(500, 0);
    const single = flattenSingleRepoGitList({
      files,
      rowHeight: 28,
    });
    expect(single.items).toHaveLength(501);
    expect(single.totalHeight).toBe(GIT_SINGLE_GROUP_HEADER_HEIGHT_PX + 500 * 28);
    expect(single.indexByFileId.get(gitFileId(files[499]!))).toBe(500);

    const multi = flattenMultiMountGitList({
      entries: [
        {
          mount: { mountId: 'm1', root: '/repo-a', label: 'RepoA', isMissing: false },
          status: { isGitRepo: true, branch: 'main', headCommit: '', dirty: true, ahead: 0, behind: 0, unpushedCommits: [], changes: [] },
          allFiles: files.slice(0, 200),
          visible: files.slice(0, 200),
        },
        {
          mount: { mountId: 'm2', root: '/repo-b', label: 'RepoB', isMissing: false },
          status: { isGitRepo: true, branch: 'dev', headCommit: '', dirty: true, ahead: 0, behind: 0, unpushedCommits: [], changes: [] },
          allFiles: files.slice(200, 300),
          visible: files.slice(200, 300),
        },
      ],
      collapsedMountIds: new Set(['m2']),
      rowHeight: 28,
    });
    // 多仓无冲突时省略冗余「变更」子分组头（仓库头已展示总文件数与总 Diff），仅保留 2 仓库头 + 200 文件行
    expect(multi.items).toHaveLength(1 + 200 + 1);
    expect(multi.totalHeight).toBe(2 * GIT_MULTI_REPO_HEADER_HEIGHT_PX + 200 * 28);
    expect(multi.indexByRootAndFileId.get(`/repo-a::${gitFileId(files[199]!)}`)).toBe(200);
    expect(multi.indexByRootAndFileId.has(`/repo-b::${gitFileId(files[200]!)}`)).toBe(false);

    // 存在合并冲突时正常生成「冲突」与「变更」双子分组头以清晰区隔
    const multiWithConflict = flattenMultiMountGitList({
      entries: [
        {
          mount: { mountId: 'm1', root: '/repo-a', label: 'RepoA', isMissing: false },
          status: { isGitRepo: true, branch: 'main', headCommit: '', dirty: true, ahead: 0, behind: 0, unpushedCommits: [], changes: [] },
          allFiles: [{ path: 'conflict.ts', status: 'UU', staged: false }, files[0]!],
          visible: [{ path: 'conflict.ts', status: 'UU', staged: false }, files[0]!],
        },
      ],
      collapsedMountIds: new Set(),
      rowHeight: 28,
    });
    expect(multiWithConflict.items.filter((i) => i.kind === 'group-header')).toHaveLength(2);
    expect(multiWithConflict.totalHeight).toBe(
      GIT_MULTI_REPO_HEADER_HEIGHT_PX + 2 * GIT_MULTI_GROUP_HEADER_HEIGHT_PX + 2 * 28,
    );
  });

  it('RightSide 拖拽调宽与上下分栏拖拽期间零磁盘落盘，松手后合并为单次持久化', () => {
    const updatePreferences = vi.fn(async () => ({}) as never);
    setVerdorClientForTests({ updatePreferences } as unknown as VerdorClient);

    const ui = useUiStore.getState();
    ui.setRightDragging(true);
    for (let w = 360; w <= 560; w += 4) {
      ui.setRightBaseWidth(w);
    }
    for (let step = 35; step <= 65; step += 2) {
      ui.setSplitRatio(step / 100);
    }
    expect(updatePreferences).not.toHaveBeenCalled();
    expect(useUiStore.getState().rightBaseWidth).toBe(560);
    expect(useUiStore.getState().splitRatio).toBeCloseTo(0.65, 2);

    ui.setRightDragging(false);
    expect(updatePreferences).toHaveBeenCalledTimes(1);
    expect(updatePreferences).toHaveBeenCalledWith(
      expect.objectContaining({
        rightBaseWidth: 560,
        inspectorWidth: 560,
        splitRatio: expect.closeTo(0.65, 2),
      }),
    );

    updatePreferences.mockClear();
    ui.setRightBaseWidth(560);
    ui.setSplitRatio(useUiStore.getState().splitRatio);
    expect(updatePreferences).not.toHaveBeenCalled();
  });

  it('isHeavyCorridorColumn 准确识别重型对话列免逐帧 maxWidth 重排，轻量列仍保留平滑弹簧', () => {
    const lightEl = {
      scrollHeight: 320,
      querySelectorAll: () => ({ length: 2 }),
    } as unknown as HTMLElement;
    expect(isHeavyCorridorColumn(lightEl)).toBe(false);

    const manyBlocksEl = {
      scrollHeight: 600,
      querySelectorAll: (sel: string) => ({ length: sel.includes('data-flow-block-key') ? 12 : 0 }),
    } as unknown as HTMLElement;
    expect(isHeavyCorridorColumn(manyBlocksEl)).toBe(true);

    const tallEl = {
      scrollHeight: 2200,
      querySelectorAll: () => ({ length: 1 }),
    } as unknown as HTMLElement;
    expect(isHeavyCorridorColumn(tallEl)).toBe(true);
  });

  it('500 个修改文件在浏览器虚拟运行时：RightGitPane 与 GitDiffSheet 双虚拟化均严格控制在视口级活节点', () => {
    const files500 = makeFiles(500, 100);
    const root = '/work/huge-repo';
    useSessionStore.setState({
      activeSessionId: 'sess-500',
      view: {
        ...useSessionStore.getState().view,
        session: {
          sessionId: 'sess-500',
          title: '500 文件压测',
          workspaceRoot: root,
          effectiveCwd: root,
        } as never,
      },
    });
    useWorkspaceStore.setState({
      gitSubView: 'changes',
      diffFilter: 'all',
      gitStatusRoot: root,
      gitStatus: {
        isGitRepo: true,
        branch: 'master',
        headCommit: 'abc1234',
        dirty: true,
        ahead: 0,
        behind: 0,
        unpushedCommits: [],
        changes: files500.map((f) => ({
          path: f.path,
          oldPath: '',
          status: f.status,
          staged: f.staged,
          additions: f.added ?? 0,
          deletions: f.removed ?? 0,
          hasStats: true,
          isBinary: false,
          stagedAdditions: f.staged ? (f.added ?? 0) : 0,
          stagedDeletions: f.staged ? (f.removed ?? 0) : 0,
          hasStagedStats: f.staged,
          stagedIsBinary: false,
        })),
      },
      gitStatusByRoot: {},
    });
    useUiStore.setState({ rightOpen: true });

    const pane: RightPaneState = {
      ...useUiStore.getState().panes[0],
      activeTab: 'git',
      sheetOpen: false,
    };

    const listHtml = withBrowserVirtualGlobals(() =>
      renderToStaticMarkup(<RightGitPane paneIdx={0} pane={pane} />),
    );
    expect(listHtml).toContain('data-slot="git-virtual-list"');
    expect(listHtml).toContain('data-virtualized="true"');
    const mountedRows = (listHtml.match(/data-slot="git-file-row"/g) ?? []).length;
    expect(mountedRows).toBeGreaterThan(10);
    expect(mountedRows).toBeLessThanOrEqual(45);
    expect(listHtml).not.toContain('data-slot="git-stage-drop-section"');

    // GitDiffSheet 在浏览器虚拟运行时同样受虚拟切片约束（挂载段数 << 500）
    const sheetHtml = withBrowserVirtualGlobals(() =>
      renderToStaticMarkup(
        <GitDiffSheet
          root={root}
          files={files500}
          active={gitFileId(files500[10]!)}
          activeViewing
          comments={[]}
          moveTo={null}
          onActive={() => {}}
          onNavigate={() => {}}
          onComment={() => {}}
          onClose={() => {}}
          onStage={() => {}}
          writable
          pendingReview={null}
        />,
      ),
    );
    // 首帧 useDeferredMount 让出轻量骨架（0 个 section 阻塞首帧）
    expect(sheetHtml).toContain('data-slot="right-sheet-loading"');
    expect(sheetHtml).not.toContain('data-slot="git-diff-section"');
  });
});

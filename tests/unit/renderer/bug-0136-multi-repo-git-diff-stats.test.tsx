import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (innerInitializer: unknown) => createLive(innerInitializer as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return selector ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import { RightGitPane } from '@/features/right-side/RightGitPane';
import { toEnrichedGitFiles } from '@/features/right-side/rightPaneUtils';
import { splitGitChanges } from '@/stores/workspace/helpers';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore, type RightPaneState } from '@/stores/ui.store';
import { fileDiffKey, useWorkspaceStore } from '@/stores/workspace.store';

type GitStatusSnapshot = NonNullable<ReturnType<typeof useWorkspaceStore.getState>['gitStatus']>;
type GitFileChangeItem = GitStatusSnapshot['changes'][number];

const REPO_A = '/work/VerdorDesktop';
const REPO_B = '/work/VerdorDocument';

const BASE_PANE: RightPaneState = {
  ...useUiStore.getState().panes[0],
  activeTab: 'git',
  sheetOpen: false,
  selectedItemPath: null,
};

function makeChange(overrides: Partial<GitFileChangeItem> & { path: string }): GitFileChangeItem {
  return {
    oldPath: '',
    staged: false,
    status: '.M',
    additions: 0,
    deletions: 0,
    hasStats: true,
    isBinary: false,
    stagedAdditions: 0,
    stagedDeletions: 0,
    hasStagedStats: false,
    stagedIsBinary: false,
    ...overrides,
  };
}

function makeGitStatus(changes: GitFileChangeItem[], branch = 'master'): GitStatusSnapshot {
  return {
    isGitRepo: true,
    branch,
    headCommit: 'abcdef0',
    dirty: changes.length > 0,
    ahead: 0,
    behind: 0,
    unpushedCommits: [],
    changes,
  };
}

function setupTwoMountSession(
  statusByRoot: Record<string, GitStatusSnapshot>,
  options: {
    gitTargetRoot?: string | null;
    diffFilter?: 'all' | 'staged' | 'unstaged';
    fileDiffCache?: ReturnType<typeof useWorkspaceStore.getState>['fileDiffCache'];
  } = {},
) {
  const mounts = [
    {
      mountId: 'm-desktop',
      repoId: 'r-desktop',
      mountAlias: 'VerdorDesktop',
      status: 'active',
      activeTargetPath: REPO_A,
      originRootPath: REPO_A,
    },
    {
      mountId: 'm-doc',
      repoId: 'r-doc',
      mountAlias: 'VerdorDocument',
      status: 'active',
      activeTargetPath: REPO_B,
      originRootPath: REPO_B,
    },
  ];
  useProjectStore.setState({
    projectsById: {
      'proj-0136': {
        projectId: 'proj-0136',
        displayName: 'Verdor Multi',
        layoutMode: 'multi',
        mounts,
      } as never,
    },
    activeMountIdBySession: { 'sess-0136': 'm-desktop' },
  });
  useSessionStore.setState({
    activeSessionId: 'sess-0136',
    view: {
      ...useSessionStore.getState().view,
      session: {
        sessionId: 'sess-0136',
        title: 'BUG 0136',
        projectId: 'proj-0136',
        workspaceRoot: REPO_A,
        effectiveCwd: REPO_A,
        mountedRepos: mounts,
      } as never,
    },
  });
  useWorkspaceStore.setState({
    gitSubView: 'changes',
    diffFilter: options.diffFilter ?? 'all',
    gitTargetRoot: options.gitTargetRoot ?? null,
    gitStatusRoot: REPO_A,
    gitStatus: statusByRoot[REPO_A] ?? null,
    gitStatusByRoot: statusByRoot,
    fileDiffCache: options.fileDiffCache ?? {},
  });
}

function extractDiffAriaLabels(html: string): string[] {
  const labels: string[] = [];
  const regex = /aria-label="((?:新增|删除)[^"]+)"/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    labels.push(match[1]!.replace(/，点击查看差异$/, ''));
  }
  return labels;
}

function extractAggregateAriaLabels(html: string): string[] {
  const labels: string[] = [];
  const regex = /data-slot="git-total-diff-stat"[^>]*><span[^>]*aria-label="([^"]+)"/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    labels.push(match[1]!.replace(/，点击查看差异$/, ''));
  }
  return labels;
}

describe('BUG 0136 · 多仓 Git 变更列表与三处汇总完整使用 GetGitStatus 统计', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
    useSessionStore.getState().reset();
    useProjectStore.getState().reset();
    useWorkspaceStore.getState().reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('冷缓存、部分缓存命中与缓存淘汰后，双仓两行及分组/仓库/顶栏三处汇总均恒为 +63 -12', () => {
    const repoAChanges = [
      makeChange({ path: 'proto/session.proto', additions: 37, deletions: 0, hasStats: true }),
      makeChange({ path: 'src/WelcomeStage.tsx', additions: 26, deletions: 12, hasStats: true }),
    ];
    const statusMap = {
      [REPO_A]: makeGitStatus(repoAChanges),
      [REPO_B]: makeGitStatus([]),
    };

    // 1. 冷缓存：两行均显示数字，顶栏/仓库/分组三处汇总均为 +63 -12
    setupTwoMountSession(statusMap, { fileDiffCache: {} });
    const coldHtml = renderToStaticMarkup(React.createElement(RightGitPane, { paneIdx: 0, pane: BASE_PANE }));
    expect(extractAggregateAriaLabels(coldHtml)).toEqual([
      '新增 63 行，删除 12 行',
      '新增 63 行，删除 12 行',
      '新增 63 行，删除 12 行',
    ]);
    const coldAllLabels = extractDiffAriaLabels(coldHtml);
    expect(coldAllLabels).toContain('新增 37 行，删除 0 行');
    expect(coldAllLabels).toContain('新增 26 行，删除 12 行');

    // 2. 仅缓存第二个文件：第一行仍不丢失，三处汇总仍为 +63 -12
    const partialCacheKey = fileDiffKey(REPO_A, 'src/WelcomeStage.tsx', false);
    useWorkspaceStore.setState({
      fileDiffCache: {
        [partialCacheKey]: {
          filePath: 'src/WelcomeStage.tsx',
          staged: false,
          additions: 26,
          deletions: 12,
          isBinary: false,
          patch: '',
          source: 'daemon_rpc',
        } as never,
      },
    });
    const partialHtml = renderToStaticMarkup(React.createElement(RightGitPane, { paneIdx: 0, pane: BASE_PANE }));
    expect(extractAggregateAriaLabels(partialHtml)).toEqual([
      '新增 63 行，删除 12 行',
      '新增 63 行，删除 12 行',
      '新增 63 行，删除 12 行',
    ]);

    // 3. 缓存被淘汰清空后：仍保持一致的 +63 -12
    useWorkspaceStore.setState({ fileDiffCache: {} });
    const evictedHtml = renderToStaticMarkup(React.createElement(RightGitPane, { paneIdx: 0, pane: BASE_PANE }));
    expect(extractAggregateAriaLabels(evictedHtml)).toEqual([
      '新增 63 行，删除 12 行',
      '新增 63 行，删除 12 行',
      '新增 63 行，删除 12 行',
    ]);
  });

  it('超过 60 个变更（91 项）在冷缓存下零拉取完整补丁即可全部展示行统计与总汇总', () => {
    const loadFileDiffSpy = vi.fn();
    const ninetyOneChanges = Array.from({ length: 91 }, (_, i) =>
      makeChange({
        path: `src/file-${String(i + 1).padStart(2, '0')}.ts`,
        additions: i + 1,
        deletions: i % 3,
        hasStats: true,
      }),
    );
    const totalAdded = ninetyOneChanges.reduce((sum, item) => sum + (item.additions ?? 0), 0);
    const totalRemoved = ninetyOneChanges.reduce((sum, item) => sum + (item.deletions ?? 0), 0);

    setupTwoMountSession({
      [REPO_A]: makeGitStatus(ninetyOneChanges),
      [REPO_B]: makeGitStatus([]),
    });
    useWorkspaceStore.setState({ loadFileDiff: loadFileDiffSpy as never });

    const html = renderToStaticMarkup(React.createElement(RightGitPane, { paneIdx: 0, pane: BASE_PANE }));
    const expectedTotal = `新增 ${totalAdded} 行，删除 ${totalRemoved} 行`;
    expect(extractAggregateAriaLabels(html)).toEqual([expectedTotal, expectedTotal, expectedTotal]);
    // 91 行 + 3 处汇总 = 94 个 DiffFlipStat aria-label
    expect(extractDiffAriaLabels(html)).toHaveLength(91 + 3);
    expect(loadFileDiffSpy).not.toHaveBeenCalled();
  });

  it('跨仓同路径、同文件 MM 两侧不同统计与全部/已暂存/未暂存筛选切换均准确无串算', () => {
    const repoAChanges = [
      // 双侧修改 MM：暂存侧 +11 -2，工作区侧 +5 -3
      makeChange({
        path: 'src/index.ts',
        status: 'MM',
        additions: 5,
        deletions: 3,
        hasStats: true,
        stagedAdditions: 11,
        stagedDeletions: 2,
        hasStagedStats: true,
      }),
      // 双侧修改 MM 但暂存侧无统计：严禁把工作区 +4 抄给暂存侧双算
      makeChange({
        path: 'src/partial-mm.ts',
        status: 'MM',
        additions: 4,
        deletions: 0,
        hasStats: true,
        hasStagedStats: false,
      }),
    ];
    const repoBChanges = [
      // 与仓 A 同路径，但属于仓 B 的独立统计 +100 -10
      makeChange({
        path: 'src/index.ts',
        status: '.M',
        additions: 100,
        deletions: 10,
        hasStats: true,
      }),
    ];
    const statusMap = {
      [REPO_A]: makeGitStatus(repoAChanges),
      [REPO_B]: makeGitStatus(repoBChanges),
    };

    // 1. 筛选「全部」：
    // 顶栏 = (11+5+4+100)=+120, -(2+3+0+10)=-15
    // 仓 A = +20 -5（暂存组 +11 -2，未暂存组 +9 -3）；仓 B = +100 -10（未暂存组 +100 -10）
    setupTwoMountSession(statusMap, { diffFilter: 'all' });
    const allHtml = renderToStaticMarkup(React.createElement(RightGitPane, { paneIdx: 0, pane: BASE_PANE }));
    expect(extractAggregateAriaLabels(allHtml)).toEqual([
      '新增 120 行，删除 15 行',
      '新增 20 行，删除 5 行',
      '新增 11 行，删除 2 行',
      '新增 9 行，删除 3 行',
      '新增 100 行，删除 10 行',
      '新增 100 行，删除 10 行',
    ]);

    // 2. 筛选「已暂存」：仅仓 A 的暂存侧 +11 -2（partial-mm 暂存侧无统计不双算）
    useWorkspaceStore.setState({ diffFilter: 'staged' });
    const stagedHtml = renderToStaticMarkup(React.createElement(RightGitPane, { paneIdx: 0, pane: BASE_PANE }));
    expect(extractAggregateAriaLabels(stagedHtml)).toEqual([
      '新增 11 行，删除 2 行',
      '新增 11 行，删除 2 行',
      '新增 11 行，删除 2 行',
    ]);

    // 3. 筛选「未暂存」：顶栏 +109 -13，仓 A +9 -3，仓 B +100 -10
    useWorkspaceStore.setState({ diffFilter: 'unstaged' });
    const unstagedHtml = renderToStaticMarkup(React.createElement(RightGitPane, { paneIdx: 0, pane: BASE_PANE }));
    expect(extractAggregateAriaLabels(unstagedHtml)).toEqual([
      '新增 109 行，删除 13 行',
      '新增 9 行，删除 3 行',
      '新增 9 行，删除 3 行',
      '新增 100 行，删除 10 行',
      '新增 100 行，删除 10 行',
    ]);
  });

  it('区分未跟踪文本、二进制、无可用统计与真实零行变更，且多仓绝不借用会话工具记录跨仓补数', () => {
    const rawChanges = [
      makeChange({ path: 'src/blur-swap-text.tsx', status: '??', additions: 80, deletions: 0, hasStats: true }),
      makeChange({ path: 'assets/logo.png', status: '.M', additions: 0, deletions: 0, hasStats: true, isBinary: true }),
      makeChange({ path: 'assets/no-stats-bin.png', status: '.M', hasStats: false, isBinary: true }),
      makeChange({ path: 'src/unknown-stats.ts', status: '.M', hasStats: false, isBinary: false }),
      makeChange({ path: 'scripts/chmod-only.sh', status: '.M', additions: 0, deletions: 0, hasStats: true, isBinary: false }),
    ];

    const enriched = toEnrichedGitFiles(splitGitChanges(rawChanges));
    expect(enriched[0]).toMatchObject({ path: 'src/blur-swap-text.tsx', added: 80, removed: 0, isBinary: false });
    expect(enriched[1]).toMatchObject({ path: 'assets/logo.png', added: undefined, removed: undefined, isBinary: true });
    expect(enriched[2]).toMatchObject({ path: 'assets/no-stats-bin.png', added: undefined, removed: undefined, isBinary: true });
    expect(enriched[3]).toMatchObject({ path: 'src/unknown-stats.ts', added: undefined, removed: undefined, isBinary: undefined });
    expect(enriched[4]).toMatchObject({ path: 'scripts/chmod-only.sh', added: 0, removed: 0, isBinary: false });

    // 注入一条与 unknown-stats.ts 同名的会话工具编辑记录，验证多仓不会跨仓借用它伪造统计
    setupTwoMountSession({
      [REPO_A]: makeGitStatus(rawChanges),
      [REPO_B]: makeGitStatus([]),
    });
    useSessionStore.setState({
      committedTurns: [
        {
          turnId: 'turn-1',
          status: 'completed',
          startedUnixMs: 1_700_000_000_000,
          items: [
            {
              id: 'tc-1',
              kind: 'tool_call',
              turnId: 'turn-1',
              timestampUnixMs: 1_700_000_000_000,
              toolCallId: 'tc-1',
              toolName: 'edit_file',
              status: 'completed',
              inputJson: '{}',
              output: '',
              isError: false,
              diffStats: { added: 999, removed: 888 },
              activity: {
                verb: 'edit',
                verbLabel: { active: '编辑中', done: '已编辑' },
                target: 'src/unknown-stats.ts',
                filePath: 'src/unknown-stats.ts',
                diffStats: { added: 999, removed: 888 },
              },
            },
          ],
        },
      ],
    });

    const html = renderToStaticMarkup(React.createElement(RightGitPane, { paneIdx: 0, pane: BASE_PANE }));
    // 只有未跟踪文本 blur-swap-text.tsx 的 +80 参与显示与三处汇总，绝不混入工具记录 +999 -888 或二进制/零行假徽标
    expect(extractAggregateAriaLabels(html)).toEqual([
      '新增 80 行，删除 0 行',
      '新增 80 行，删除 0 行',
      '新增 80 行，删除 0 行',
    ]);
    expect(extractDiffAriaLabels(html)).toEqual([
      '新增 80 行，删除 0 行',
      '新增 80 行，删除 0 行',
      '新增 80 行，删除 0 行',
      '新增 80 行，删除 0 行',
    ]);
  });
});

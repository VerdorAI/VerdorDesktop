/**
 * `[Test]` Git 只读提交历史镜像双栏视图与轻量提交信息卡单元测试（`plan/0072`）。
 *
 * @remarks
 * 覆盖：
 * - 镜像双栏模式（`mode="split"`）：左表展示分支/提交信息/作者/时间，右栏仅展示提交图 SVG 与短哈希（零重复信息）；
 * - 严格移除变更文件列表与 Diff 查看器（具体差异留待后续 GitHub 与其他插件实现）；
 * - 轻量提交信息卡 {@link GitCommitInfoCard}：标题、正文、完整哈希复制、合并提交标注、父提交胶囊与快捷动作；
 * - 空仓 / 非 Git / 浅克隆 / `UNIMPLEMENTED` 降级、`head_commit` 漂移刷新提示条；
 * - 多挂载 `MountRepoSwitcher` 切仓 `historyByRoot` 隔离、冷启动 `undefined` 防误置灰与自动回落。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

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

import type { VerdorClient } from '@shared/contracts/desktop-api';
import type {
  GetGitCommitDetailResponse__Output,
  GetGitStatusResponse__Output,
  GitCommitSummary__Output,
  ListGitCommitsResponse__Output,
  ProjectMount__Output,
} from '@shared/types/index';
import {
  appendCommitsToGraphLayout,
  createInitialGraphCursor,
} from '@/features/right-side/git/commitGraphLayout';
import { GitCommitInfoCard } from '@/features/right-side/git/GitCommitInfoCard';
import {
  GitHistoryView,
  resolveDefaultHistoryMountId,
  resolveHistoryMountAvailability,
} from '@/features/right-side/git/GitHistoryView';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import {
  commitDetailKey,
  useWorkspaceStore,
  type GitHistoryBucket,
} from '@/stores/workspace.store';

const repoA = '/fixture/repo-a';
const repoB = '/fixture/repo-b';
const nonGitDir = '/fixture/notes';
const missingDir = '/fixture/missing';

const ws = useWorkspaceStore.getState;

function makeMount(
  mountId: string,
  rootPath: string,
  alias: string,
  status: ProjectMount__Output['status'] = 'ok',
): ProjectMount__Output {
  return {
    mountId,
    repoId: `repo-${mountId}`,
    mountAlias: alias,
    originRootPath: rootPath,
    activeTargetPath: rootPath,
    activeWorktreeBranch: status === 'ok' ? 'main' : '',
    isWorktree: false,
    status,
  } as ProjectMount__Output;
}

function makeCommit(
  hash: string,
  parentHashes: string[],
  subject: string,
  overrides: Partial<GitCommitSummary__Output> = {},
): GitCommitSummary__Output {
  return {
    hash,
    shortHash: hash.slice(0, 7),
    parentHashes,
    subject,
    authorName: 'Konata',
    authorEmail: 'konata@example.com',
    authorTimeUnix: String(Math.floor(Date.now() / 1000) - 120),
    refs: [],
    isHead: false,
    ...overrides,
  };
}

function makeBucket(
  commits: GitCommitSummary__Output[],
  overrides: Partial<GitHistoryBucket> = {},
): GitHistoryBucket {
  const { layouts, cursor } = appendCommitsToGraphLayout(createInitialGraphCursor(), commits, {
    hasMore: overrides.hasMore ?? false,
    linearMode: (overrides.searchQuery ?? '').trim().length > 0,
  });
  return {
    commits,
    layouts,
    cursor,
    availableRefs: [],
    refFilter: '',
    searchQuery: '',
    sortOrder: 'topo',
    headCommit: commits[0]?.hash ?? '',
    latestHeadHint: null,
    isGitRepo: true,
    isShallow: false,
    hasMore: false,
    nextSkip: commits.length,
    loading: false,
    loadingMore: false,
    error: null,
    unimplemented: false,
    ...overrides,
  };
}

function makeGitStatus(isGitRepo: boolean): GetGitStatusResponse__Output {
  return {
    isGitRepo,
    branch: isGitRepo ? 'main' : '',
    ahead: 0,
    behind: 0,
    headCommit: isGitRepo ? 'aaaaaaa1111111' : '',
    dirty: false,
    changes: [],
    unpushedCommits: [],
  };
}

function makeDetail(
  commit: GitCommitSummary__Output,
  overrides: Partial<GetGitCommitDetailResponse__Output> = {},
): GetGitCommitDetailResponse__Output {
  return {
    commit,
    body: '详细提交说明正文',
    committerName: commit.authorName,
    committerEmail: commit.authorEmail,
    committerTimeUnix: commit.authorTimeUnix,
    files: [
      {
        path: 'src/app.ts',
        oldPath: '',
        status: 'M',
        additions: 3,
        deletions: 1,
        hasStats: true,
        isBinary: false,
      },
    ],
    filesTruncated: false,
    ...overrides,
  };
}

afterEach(() => {
  ws().reset();
  useSessionStore.getState().reset();
  useUiStore.getState().reset();
  setVerdorClientForTests(null);
});

describe('GitHistoryView mount availability and selection', () => {
  it('冷启动状态未就绪（undefined）时绝不误判为非 Git 仓库', () => {
    const mounts = [makeMount('m1', repoA, 'repo-a'), makeMount('m2', repoB, 'repo-b')];
    const avail = resolveHistoryMountAvailability(mounts, {}, {});
    expect(avail.nonGitMountIds.size).toBe(0);
    expect(avail.disabledMountIds.size).toBe(0);
    expect(avail.availableMounts.map((m) => m.mountId)).toEqual(['m1', 'm2']);
    expect(resolveDefaultHistoryMountId(mounts, 'm2', {}, {})).toBe('m2');
  });

  it('混合挂载准确置灰非 Git 与缺失目录，并自动回落首个健康 Git 仓', () => {
    const mounts = [
      makeMount('m-notes', nonGitDir, 'notes'),
      makeMount('m-miss', missingDir, 'missing', 'missing'),
      makeMount('m-a', repoA, 'repo-a'),
      makeMount('m-b', repoB, 'repo-b'),
    ];
    const statuses = {
      [nonGitDir]: makeGitStatus(false),
      [repoA]: makeGitStatus(true),
    };
    const avail = resolveHistoryMountAvailability(mounts, statuses, {});
    expect([...avail.nonGitMountIds]).toEqual(['m-notes']);
    expect([...avail.disabledMountIds]).toEqual(['m-miss']);
    expect(avail.availableMounts.map((m) => m.mountId)).toEqual(['m-a', 'm-b']);
    expect(resolveDefaultHistoryMountId(mounts, 'm-notes', statuses, {})).toBe('m-a');
    expect(resolveDefaultHistoryMountId(mounts, 'm-miss', statuses, {})).toBe('m-a');
    expect(resolveDefaultHistoryMountId(mounts, 'm-b', statuses, {})).toBe('m-b');

    const onlyUnavailable = [
      makeMount('m-notes', nonGitDir, 'notes'),
      makeMount('m-miss', missingDir, 'missing', 'missing'),
    ];
    expect(resolveDefaultHistoryMountId(onlyUnavailable, 'm-notes', statuses, {})).toBeNull();
  });
});

describe('GitHistoryView mirrored split layout', () => {
  it('split 模式采用紧凑 28px 行高与反向左表（时间·作者·提交信息·分支），右栏仅保留提交图 SVG 与短哈希且无固定底卡/Diff', () => {
    const headCommit = makeCommit('aaaaaaa1111111', ['bbbbbbb2222222'], 'feat: 镜像双栏历史', {
      isHead: true,
      authorName: 'XiaoLFeng',
      refs: [{ name: 'master', fullRef: 'refs/heads/master', kind: 'branch', isCurrent: true }],
    });
    useWorkspaceStore.setState({
      historyByRoot: {
        [repoA]: makeBucket([headCommit], { hasMore: false }),
      },
      gitCommitDetails: {
        [commitDetailKey(repoA, headCommit.hash, 0)]: makeDetail(headCommit),
      },
    });

    const html = renderToStaticMarkup(
      <GitHistoryView
        mode="split"
        root={repoA}
        mounts={[makeMount('m-a', repoA, 'repo-a')]}
        showMountSwitcher={false}
        focusedMountId="m-a"
        activeHistoryRoot={repoA}
        selectedCommit={{ root: repoA, hash: headCommit.hash }}
        infoCardOpen={false}
        onSelectMount={vi.fn()}
        onSelectCommit={vi.fn()}
        onSelectParentCommit={vi.fn()}
        onCloseInfoCard={vi.fn()}
        splitHeader={{
          branchLabel: 'master',
          branchTitle: repoA,
          ahead: 2,
          behind: 0,
          subView: 'history',
          tabs: [['changes', '变更'], ['history', '历史'], ['checkpoints', '检查']],
          onChangeSubView: vi.fn(),
          onCollapseSplit: vi.fn(),
        }}
      />,
    );

    expect(html).toContain('data-history-mode="split"');
    expect(html).toContain('data-row-height="28"');
    expect(html).toContain('data-slot="git-history-hover-plate"');
    expect(html).toContain('data-slot="git-history-split-header"');
    expect(html).toContain('data-slot="git-history-split-right-header"');
    expect(html).toContain('data-slot="git-history-column-header"');
    expect(html).toContain('data-slot="git-history-collapse-split"');

    // 验证列头顺序为反向：时间 -> 作者 -> 提交信息 / 分支 -> 提交图 -> 哈希
    const timeHeaderIdx = html.indexOf('>时间<');
    const authorHeaderIdx = html.indexOf('>作者<');
    const subjectHeaderIdx = html.indexOf('>提交信息 / 分支<');
    const graphHeaderIdx = html.indexOf('>提交图<');
    const hashHeaderIdx = html.indexOf('>哈希<');
    expect(timeHeaderIdx).toBeGreaterThan(-1);
    expect(timeHeaderIdx).toBeLessThan(authorHeaderIdx);
    expect(authorHeaderIdx).toBeLessThan(subjectHeaderIdx);
    expect(subjectHeaderIdx).toBeLessThan(graphHeaderIdx);
    expect(graphHeaderIdx).toBeLessThan(hashHeaderIdx);

    // 验证行内左侧为反向排列（时间 -> 作者 -> 提交信息 -> 分支徽章），右栏仅提交图 SVG + 短哈希。
    const infoMatch = html.match(/data-slot="git-history-row-info"[^>]*>(.*?)<\/div><div data-slot="git-history-row-graph"/);
    const graphMatch = html.match(/data-slot="git-history-row-graph"[^>]*>(.*?)<\/div><\/div><\/div>/);
    const infoHtml = infoMatch?.[1] ?? '';
    expect(infoHtml).toContain('XiaoLFeng');
    expect(infoHtml).toContain('feat: 镜像双栏历史');
    expect(infoHtml).toContain('master');
    expect(infoHtml.indexOf('XiaoLFeng')).toBeLessThan(infoHtml.indexOf('feat: 镜像双栏历史'));
    expect(infoHtml.indexOf('feat: 镜像双栏历史')).toBeLessThan(infoHtml.indexOf('master'));
    expect(graphMatch?.[1]).toContain('data-slot="git-history-graph-svg"');
    expect(graphMatch?.[1]).toContain('height="28"');
    expect(graphMatch?.[1]).toContain('aaaaaaa');
    expect(graphMatch?.[1]).not.toContain('feat: 镜像双栏历史');
    expect(graphMatch?.[1]).not.toContain('XiaoLFeng');

    // 不再在左下角或底部固定渲染卡片，亦无文件列表与 Diff 查看器。
    expect(html).not.toContain('data-slot="git-commit-info-card"');
    expect(html).not.toContain('data-slot="git-commit-files-list"');
    expect(html).not.toContain('data-slot="git-commit-diff-binary"');
    expect(html).not.toContain('变更文件');
  });
});

describe('GitHistoryView rendering states', () => {
  it('覆盖 UNIMPLEMENTED、非 Git、空仓、浅克隆与 HEAD 漂移提示', () => {
    const baseProps = {
      root: repoA,
      mounts: [makeMount('m-a', repoA, 'repo-a')],
      showMountSwitcher: false,
      focusedMountId: 'm-a',
      activeHistoryRoot: repoA,
      selectedCommit: null,
      onSelectMount: vi.fn(),
      onSelectCommit: vi.fn(),
    };

    useWorkspaceStore.setState({
      historyByRoot: { [repoA]: makeBucket([], { unimplemented: true }) },
    });
    const unimplHtml = renderToStaticMarkup(<GitHistoryView {...baseProps} />);
    expect(unimplHtml).toContain('data-slot="git-history-unimplemented"');
    expect(unimplHtml).toContain('当前守护进程版本暂不支持提交历史，更新后可用');

    useWorkspaceStore.setState({
      historyByRoot: { [repoA]: makeBucket([], { isGitRepo: false }) },
    });
    const nonRepoHtml = renderToStaticMarkup(<GitHistoryView {...baseProps} />);
    expect(nonRepoHtml).toContain('data-slot="git-history-non-repo"');
    expect(nonRepoHtml).toContain('当前目录不是 Git 仓库');

    useWorkspaceStore.setState({
      historyByRoot: { [repoA]: makeBucket([]) },
    });
    const emptyHtml = renderToStaticMarkup(<GitHistoryView {...baseProps} />);
    expect(emptyHtml).toContain('data-slot="git-history-empty"');
    expect(emptyHtml).toContain('当前仓库还没有提交记录');

    const headCommit = makeCommit('aaaaaaa1111111', ['bbbbbbb2222222'], 'feat: 添加提交树', {
      isHead: true,
      refs: [{ name: 'main', fullRef: 'refs/heads/main', kind: 'branch', isCurrent: true }],
    });
    useWorkspaceStore.setState({
      historyByRoot: {
        [repoA]: makeBucket([headCommit], {
          isShallow: true,
          latestHeadHint: 'ccccccc3333333',
          hasMore: false,
        }),
      },
    });
    const populatedHtml = renderToStaticMarkup(
      <GitHistoryView {...baseProps} mode="compact" onExpandSplit={vi.fn()} />,
    );
    expect(populatedHtml).toContain('data-slot="git-history-shallow-banner"');
    expect(populatedHtml).toContain('data-slot="git-history-stale-banner"');
    expect(populatedHtml).toContain('data-slot="git-history-expand-split"');
    expect(populatedHtml).toContain('data-slot="git-history-row"');
    expect(populatedHtml).toContain('data-slot="git-history-graph-svg"');
    expect(populatedHtml).toContain('data-is-head="true"');
    expect(populatedHtml).toContain('data-truncated-parent="true"');
    expect(populatedHtml).toContain('feat: 添加提交树');
    expect(populatedHtml).toContain('aaaaaaa');
  });

  it('多挂载下按 showMountSwitcher 控制切换器显隐，并正确置灰非 Git/缺失项且保持冷启动可用', () => {
    const mounts = [
      makeMount('m-notes', nonGitDir, 'notes'),
      makeMount('m-miss', missingDir, 'missing', 'missing'),
      makeMount('m-a', repoA, 'repo-a'),
      makeMount('m-b', repoB, 'repo-b'),
    ];
    useWorkspaceStore.setState({
      gitStatusByRoot: {
        [nonGitDir]: makeGitStatus(false),
        [repoA]: makeGitStatus(true),
      },
      historyByRoot: {
        [repoA]: makeBucket([makeCommit('aaaaaaa1111111', [], 'repo-a commit')]),
        [repoB]: makeBucket([makeCommit('bbbbbbb2222222', [], 'repo-b commit')]),
      },
    });

    const withSwitcher = renderToStaticMarkup(
      <GitHistoryView
        root={repoA}
        mounts={mounts}
        showMountSwitcher
        focusedMountId="m-a"
        activeHistoryRoot={repoA}
        selectedCommit={null}
        onSelectMount={vi.fn()}
        onSelectCommit={vi.fn()}
      />,
    );
    expect(withSwitcher).toContain('data-slot="mount-repo-switcher"');
    expect(withSwitcher).toContain('data-mount-id="m-notes"');
    expect(withSwitcher).toContain('data-mount-id="m-miss"');
    expect(withSwitcher.match(/data-mount-disabled="true"/g)).toHaveLength(2);
    expect(withSwitcher).toContain('repo-a commit');
    expect(withSwitcher).not.toContain('repo-b commit');

    // gitTarget 非空时外层传 showMountSwitcher={false}，切换器隐藏。
    const withoutSwitcher = renderToStaticMarkup(
      <GitHistoryView
        root={repoB}
        mounts={mounts}
        showMountSwitcher={false}
        focusedMountId="m-b"
        activeHistoryRoot={repoB}
        selectedCommit={null}
        onSelectMount={vi.fn()}
        onSelectCommit={vi.fn()}
      />,
    );
    expect(withoutSwitcher).not.toContain('data-slot="mount-repo-switcher"');
    expect(withoutSwitcher).toContain('repo-b commit');
    expect(withoutSwitcher).not.toContain('repo-a commit');

    // 全部挂载均不可用时展示温和空态。
    const unavailableHtml = renderToStaticMarkup(
      <GitHistoryView
        root=""
        mounts={mounts.slice(0, 2)}
        showMountSwitcher
        focusedMountId={null}
        activeHistoryRoot=""
        selectedCommit={null}
        onSelectMount={vi.fn()}
        onSelectCommit={vi.fn()}
      />,
    );
    expect(unavailableHtml).toContain('data-slot="git-history-no-available-repo"');
  });
});

describe('GitCommitInfoCard rendering states', () => {
  it('合并提交展示「合并提交 · 对比主父分支」、父提交胶囊、复制哈希与引用动作，零文件列表与零 Diff', () => {
    const mergeCommit = makeCommit(
      '1111111aaaaaaa',
      ['2222222bbbbbbb', '3333333ccccccc'],
      'merge: 合并登录分支',
      {
        refs: [{ name: 'main', fullRef: 'refs/heads/main', kind: 'branch', isCurrent: true }],
      },
    );
    useWorkspaceStore.setState({
      gitCommitDetails: {
        [commitDetailKey(repoA, mergeCommit.hash, 0)]: makeDetail(mergeCommit, {
          committerName: 'GitHub',
          committerEmail: 'noreply@github.com',
        }),
      },
    });

    const html = renderToStaticMarkup(
      <GitCommitInfoCard
        root={repoA}
        commitHash={mergeCommit.hash}
        summaryHint={mergeCommit}
        onClose={vi.fn()}
        onSelectParentCommit={vi.fn()}
        onQuoteToComposer={vi.fn()}
      />,
    );
    expect(html).toContain('data-slot="git-commit-info-card"');
    expect(html).toContain('data-slot="git-commit-merge-badge"');
    expect(html).toContain('合并提交 · 对比主父分支');
    expect(html).toContain('data-slot="git-commit-copy-hash"');
    expect(html.match(/data-slot="git-commit-parent-pill"/g)).toHaveLength(2);
    expect(html).toContain('提交者：');
    expect(html).toContain('GitHub');
    expect(html).toContain('引用到对话');
    expect(html).not.toMatch(/\bborder-[tb](?:\/|\b)/);
    expect(html).not.toContain('<hr');
    expect(html).not.toContain('data-slot="git-commit-files-list"');
    expect(html).not.toContain('变更文件');
  });

  it('单父普通提交不渲染合并提交徽标', () => {
    const normalCommit = makeCommit('4444444ddddddd', ['5555555eeeeeee'], 'fix: 修复布局');
    useWorkspaceStore.setState({
      gitCommitDetails: { [commitDetailKey(repoA, normalCommit.hash, 0)]: makeDetail(normalCommit) },
    });
    const html = renderToStaticMarkup(
      <GitCommitInfoCard
        root={repoA}
        commitHash={normalCommit.hash}
        summaryHint={normalCommit}
        onClose={vi.fn()}
        onSelectParentCommit={vi.fn()}
        onQuoteToComposer={vi.fn()}
      />,
    );
    expect(html).toContain('data-slot="git-commit-info-card"');
    expect(html).not.toContain('data-slot="git-commit-merge-badge"');
    expect(html.match(/data-slot="git-commit-parent-pill"/g)).toHaveLength(1);
  });
});

describe('workspace.store git history bucket isolation', () => {
  it('多仓 historyByRoot 互不串数据，UNIMPLEMENTED 仅标记目标桶，markGitHistoryStale 精确标脏', async () => {
    const listGitCommits = vi.fn(async (input: { workspaceRoot: string }): Promise<ListGitCommitsResponse__Output> => {
      if (input.workspaceRoot === repoB) {
        throw new Error('UNIMPLEMENTED: method ListGitCommits not implemented');
      }
      return {
        isGitRepo: true,
        headCommit: 'aaaaaaa1111111',
        currentBranch: 'main',
        commits: [makeCommit('aaaaaaa1111111', [], 'repo-a init')],
        hasMore: false,
        nextSkip: 1,
        isShallow: false,
        availableRefs: [],
      };
    });
    setVerdorClientForTests({ listGitCommits } as unknown as VerdorClient);

    await ws().loadGitHistory(repoA);
    await ws().loadGitHistory(repoB);

    expect(ws().historyByRoot[repoA]?.commits.map((c) => c.subject)).toEqual(['repo-a init']);
    expect(ws().historyByRoot[repoA]?.unimplemented).toBe(false);
    expect(ws().historyByRoot[repoB]?.unimplemented).toBe(true);

    ws().selectGitCommit({ root: repoA, hash: 'aaaaaaa1111111' });
    expect(ws().selectedGitCommit).toEqual({ root: repoA, hash: 'aaaaaaa1111111' });

    ws().markGitHistoryStale(repoA);
    expect(ws().historyByRoot[repoA]?.latestHeadHint).toBeTruthy();
    expect(ws().historyByRoot[repoB]?.latestHeadHint).toBeNull();
  });
});

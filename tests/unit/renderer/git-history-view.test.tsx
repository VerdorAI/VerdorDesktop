/**
 * `[Test]` Git 只读提交历史镜像双栏布局、多挂载隔离与轻量提交信息卡单元测试（`plan/0072`、`spec/0003 <= 400` 行）。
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

import type {
  GetGitCommitDetailResponse__Output,
  GetGitStatusResponse__Output,
  GitCommitSummary__Output,
  ProjectMount__Output,
} from '@shared/types/index';
import { appendCommitsToGraphLayout, createInitialGraphCursor } from '@/features/right-side/git/commitGraphLayout';
import { GitCommitInfoCard } from '@/features/right-side/git/GitCommitInfoCard';
import {
  GitHistoryView,
  resolveDefaultHistoryMountId,
  resolveHistoryMountAvailability,
} from '@/features/right-side/git/GitHistoryView';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { commitDetailKey, useWorkspaceStore, type GitHistoryBucket } from '@/stores/workspace.store';

const repoA = '/fixture/repo-a';
const repoB = '/fixture/repo-b';
const nonGitDir = '/fixture/notes';
const missingDir = '/fixture/missing';

const makeMount = (
  mountId: string,
  rootPath: string,
  alias: string,
  status: ProjectMount__Output['status'] = 'ok',
): ProjectMount__Output =>
  ({
    mountId,
    repoId: `repo-${mountId}`,
    mountAlias: alias,
    originRootPath: rootPath,
    activeTargetPath: rootPath,
    activeWorktreeBranch: status === 'ok' ? 'main' : '',
    isWorktree: false,
    status,
  }) as ProjectMount__Output;

const makeCommit = (
  hash: string,
  parentHashes: string[],
  subject: string,
  overrides: Partial<GitCommitSummary__Output> = {},
): GitCommitSummary__Output => ({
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
});

const makeBucket = (
  commits: GitCommitSummary__Output[],
  overrides: Partial<GitHistoryBucket> = {},
): GitHistoryBucket => {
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
};

const makeGitStatus = (isGitRepo: boolean): GetGitStatusResponse__Output => ({
  isGitRepo,
  branch: isGitRepo ? 'main' : '',
  ahead: 0,
  behind: 0,
  headCommit: isGitRepo ? 'aaaaaaa1111111' : '',
  dirty: false,
  changes: [],
  unpushedCommits: [],
});

const makeDetail = (
  commit: GitCommitSummary__Output,
  overrides: Partial<GetGitCommitDetailResponse__Output> = {},
): GetGitCommitDetailResponse__Output => ({
  commit,
  body: '详细提交说明正文',
  committerName: commit.authorName,
  committerEmail: commit.authorEmail,
  committerTimeUnix: commit.authorTimeUnix,
  files: [{ path: 'src/app.ts', oldPath: '', status: 'M', additions: 3, deletions: 1, hasStats: true, isBinary: false }],
  filesTruncated: false,
  ...overrides,
});

afterEach(() => {
  useWorkspaceStore.getState().reset();
  useSessionStore.getState().reset();
  useUiStore.getState().reset();
  setVerdorClientForTests(null);
});

describe('GitHistoryView mount availability and selection', () => {
  it('冷启动 undefined 不误置灰，混合挂载准确置灰非 Git 与缺失目录并回落健康仓库', () => {
    const mounts = [
      makeMount('m-notes', nonGitDir, 'notes'),
      makeMount('m-miss', missingDir, 'missing', 'missing'),
      makeMount('m-a', repoA, 'repo-a'),
      makeMount('m-b', repoB, 'repo-b'),
    ];
    const cold = resolveHistoryMountAvailability(mounts.slice(2), {}, {});
    expect(cold.nonGitMountIds.size).toBe(0);
    expect(resolveDefaultHistoryMountId(mounts.slice(2), 'm-b', {}, {})).toBe('m-b');

    const statuses = { [nonGitDir]: makeGitStatus(false), [repoA]: makeGitStatus(true) };
    const avail = resolveHistoryMountAvailability(mounts, statuses, {});
    expect([...avail.nonGitMountIds]).toEqual(['m-notes']);
    expect([...avail.disabledMountIds]).toEqual(['m-miss']);
    expect(avail.availableMounts.map((m) => m.mountId)).toEqual(['m-a', 'm-b']);
    expect(resolveDefaultHistoryMountId(mounts, 'm-notes', statuses, {})).toBe('m-a');
    expect(resolveDefaultHistoryMountId(mounts.slice(0, 2), 'm-notes', statuses, {})).toBeNull();
  });
});

describe('GitHistoryView mirrored split layout and multi-mount states', () => {
  it('split 模式采用紧凑 28px 行高与反向左表，右栏仅保留提交图 SVG 与短哈希且无固定底卡/Diff', () => {
    const headCommit = makeCommit('aaaaaaa1111111', ['bbbbbbb2222222'], 'feat: 镜像双栏历史', {
      isHead: true,
      authorName: 'XiaoLFeng',
      refs: [{ name: 'master', fullRef: 'refs/heads/master', kind: 'branch', isCurrent: true }],
    });
    useWorkspaceStore.setState({
      historyByRoot: { [repoA]: makeBucket([headCommit]) },
      gitCommitDetails: { [commitDetailKey(repoA, headCommit.hash, 0)]: makeDetail(headCommit) },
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
          tabs: [['changes', '变更'], ['history', '历史'], ['checkpoints', '对话记录']],
          onChangeSubView: vi.fn(),
          onCollapseSplit: vi.fn(),
        }}
      />,
    );

    expect(html).toContain('data-history-mode="split"');
    expect(html).toContain('data-row-height="28"');
    expect(html).toContain('data-slot="git-history-hover-plate"');
    expect(html).toContain('data-slot="git-history-collapse-split"');

    const timeIdx = html.indexOf('>时间<');
    const authorIdx = html.indexOf('>作者<');
    const subjectIdx = html.indexOf('>提交信息 / 分支<');
    const graphIdx = html.indexOf('>提交图<');
    const hashIdx = html.indexOf('>哈希<');
    expect(timeIdx).toBeGreaterThan(-1);
    expect(timeIdx).toBeLessThan(authorIdx);
    expect(authorIdx).toBeLessThan(subjectIdx);
    expect(subjectIdx).toBeLessThan(graphIdx);
    expect(graphIdx).toBeLessThan(hashIdx);

    const infoHtml = html.match(/data-slot="git-history-row-info"[^>]*>(.*?)<\/div><div data-slot="git-history-row-graph"/)?.[1] ?? '';
    const graphHtml = html.match(/data-slot="git-history-row-graph"[^>]*>(.*?)<\/div><\/div><\/div>/)?.[1] ?? '';
    expect(infoHtml.indexOf('XiaoLFeng')).toBeLessThan(infoHtml.indexOf('feat: 镜像双栏历史'));
    expect(infoHtml.indexOf('feat: 镜像双栏历史')).toBeLessThan(infoHtml.indexOf('master'));
    expect(graphHtml).toContain('data-slot="git-history-graph-svg"');
    expect(graphHtml).toContain('aaaaaaa');
    expect(graphHtml).not.toContain('XiaoLFeng');
    expect(html).not.toContain('data-slot="git-commit-info-card"');
    expect(html).not.toContain('变更文件');
  });

  it('覆盖 UNIMPLEMENTED、非 Git、空仓及多挂载切换器显隐与置灰隔离', () => {
    const mounts = [
      makeMount('m-notes', nonGitDir, 'notes'),
      makeMount('m-miss', missingDir, 'missing', 'missing'),
      makeMount('m-a', repoA, 'repo-a'),
      makeMount('m-b', repoB, 'repo-b'),
    ];
    const baseProps = {
      root: repoA,
      mounts: [mounts[2]!],
      showMountSwitcher: false,
      focusedMountId: 'm-a',
      activeHistoryRoot: repoA,
      selectedCommit: null,
      onSelectMount: vi.fn(),
      onSelectCommit: vi.fn(),
    };

    useWorkspaceStore.setState({ historyByRoot: { [repoA]: makeBucket([], { unimplemented: true }) } });
    expect(renderToStaticMarkup(<GitHistoryView {...baseProps} />)).toContain('data-slot="git-history-unimplemented"');

    useWorkspaceStore.setState({ historyByRoot: { [repoA]: makeBucket([], { isGitRepo: false }) } });
    expect(renderToStaticMarkup(<GitHistoryView {...baseProps} />)).toContain('data-slot="git-history-non-repo"');

    useWorkspaceStore.setState({ historyByRoot: { [repoA]: makeBucket([]) } });
    expect(renderToStaticMarkup(<GitHistoryView {...baseProps} />)).toContain('data-slot="git-history-empty"');

    useWorkspaceStore.setState({
      gitStatusByRoot: { [nonGitDir]: makeGitStatus(false), [repoA]: makeGitStatus(true) },
      historyByRoot: {
        [repoA]: makeBucket([makeCommit('aaaaaaa1111111', [], 'repo-a commit')]),
        [repoB]: makeBucket([makeCommit('bbbbbbb2222222', [], 'repo-b commit')]),
      },
    });
    const withSwitcher = renderToStaticMarkup(
      <GitHistoryView root={repoA} mounts={mounts} showMountSwitcher focusedMountId="m-a" activeHistoryRoot={repoA} selectedCommit={null} onSelectMount={vi.fn()} onSelectCommit={vi.fn()} />,
    );
    expect(withSwitcher).toContain('data-slot="mount-repo-switcher"');
    expect(withSwitcher.match(/data-mount-disabled="true"/g)).toHaveLength(2);
    expect(withSwitcher).toContain('repo-a commit');
    expect(withSwitcher).not.toContain('repo-b commit');

    const unavailableHtml = renderToStaticMarkup(
      <GitHistoryView root="" mounts={mounts.slice(0, 2)} showMountSwitcher focusedMountId={null} activeHistoryRoot="" selectedCommit={null} onSelectMount={vi.fn()} onSelectCommit={vi.fn()} />,
    );
    expect(unavailableHtml).toContain('data-slot="git-history-no-available-repo"');
  });
});

describe('GitCommitInfoCard rendering states', () => {
  it('合并提交展示「合并提交 · 对比主父分支」与双父提交胶囊，普通提交不渲染合并徽标', () => {
    const mergeCommit = makeCommit('1111111aaaaaaa', ['2222222bbbbbbb', '3333333ccccccc'], 'merge: 合并登录分支', {
      refs: [{ name: 'main', fullRef: 'refs/heads/main', kind: 'branch', isCurrent: true }],
    });
    const normalCommit = makeCommit('4444444ddddddd', ['5555555eeeeeee'], 'fix: 修复布局');
    useWorkspaceStore.setState({
      gitCommitDetails: {
        [commitDetailKey(repoA, mergeCommit.hash, 0)]: makeDetail(mergeCommit, { committerName: 'GitHub', committerEmail: 'noreply@github.com' }),
        [commitDetailKey(repoA, normalCommit.hash, 0)]: makeDetail(normalCommit),
      },
    });

    const mergeHtml = renderToStaticMarkup(
      <GitCommitInfoCard root={repoA} commitHash={mergeCommit.hash} summaryHint={mergeCommit} onClose={vi.fn()} onSelectParentCommit={vi.fn()} onQuoteToComposer={vi.fn()} />,
    );
    expect(mergeHtml).toContain('data-slot="git-commit-merge-badge"');
    expect(mergeHtml).toContain('合并提交 · 对比主父分支');
    expect(mergeHtml.match(/data-slot="git-commit-parent-pill"/g)).toHaveLength(2);
    expect(mergeHtml).not.toMatch(/\bborder-[tb](?:\/|\b)/);
    expect(mergeHtml).not.toContain('变更文件');

    const normalHtml = renderToStaticMarkup(
      <GitCommitInfoCard root={repoA} commitHash={normalCommit.hash} summaryHint={normalCommit} onClose={vi.fn()} onSelectParentCommit={vi.fn()} onQuoteToComposer={vi.fn()} />,
    );
    expect(normalHtml).not.toContain('data-slot="git-commit-merge-badge"');
    expect(normalHtml.match(/data-slot="git-commit-parent-pill"/g)).toHaveLength(1);
  });
});

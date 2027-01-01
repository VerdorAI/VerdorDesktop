/**
 * `[Test]` Git 历史全自动静默刷新、无人工刷新 UI、本地 `HEAD*` 虚线泳道衔接与 detached HEAD 边界测试。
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
  GetGitStatusResponse__Output,
  GitCommitSummary__Output,
  ListGitCommitsResponse__Output,
  ProjectMount__Output,
} from '@shared/types/index';
import { appendCommitsToGraphLayout, createInitialGraphCursor } from '@/features/right-side/git/commitGraphLayout';
import { GitHistoryView } from '@/features/right-side/git/GitHistoryView';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore, type GitHistoryBucket } from '@/stores/workspace.store';

const repoA = '/fixture/repo-a';
const repoB = '/fixture/repo-b';
const ws = useWorkspaceStore.getState;

const makeMount = (mountId: string, rootPath: string): ProjectMount__Output =>
  ({
    mountId,
    repoId: `repo-${mountId}`,
    mountAlias: 'repo-a',
    originRootPath: rootPath,
    activeTargetPath: rootPath,
    activeWorktreeBranch: 'main',
    isWorktree: false,
    status: 'ok',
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
  });
  return {
    commits,
    layouts,
    cursor,
    availableRefs: [],
    refFilter: '',
    searchQuery: '',
    sortOrder: 'topo',
    headCommit: commits.find((c) => c.isHead)?.hash ?? commits[0]?.hash ?? '',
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

const dirtyStatus = (branch = 'main'): GetGitStatusResponse__Output => ({
  isGitRepo: true,
  branch,
  ahead: 0,
  behind: 0,
  headCommit: 'aaaaaaa1111111',
  dirty: true,
  changes: [
    { path: 'src/a.ts', status: ' M', staged: false, additions: 14, deletions: 3, hasStats: true },
    { path: 'src/b.ts', status: '??', staged: false, additions: 22, deletions: 0, hasStats: true },
  ] as never,
  unpushedCommits: [],
});

afterEach(() => {
  vi.useRealTimers();
  ws().reset();
  useSessionStore.getState().reset();
  useUiStore.getState().reset();
  setVerdorClientForTests(null);
});

describe('GitHistoryView 无人工刷新、本地 HEAD* 泳道无缝衔接与自动静默同步', () => {
  it('彻底移除手动刷新按钮与横幅，在 HEAD 正上方渲染本地未提交变更虚线节点并无缝衔接 HEAD 入边', () => {
    const headCommit = makeCommit('aaaaaaa1111111', ['bbbbbbb2222222'], 'feat: 添加提交树', {
      isHead: true,
      refs: [{ name: 'main', fullRef: 'refs/heads/main', kind: 'branch', isCurrent: true }],
    });
    useWorkspaceStore.setState({
      gitStatusByRoot: { [repoA]: dirtyStatus('main') },
      historyByRoot: { [repoA]: makeBucket([headCommit], { isShallow: true, hasMore: false }) },
    });

    const html = renderToStaticMarkup(
      <GitHistoryView
        root={repoA}
        mounts={[makeMount('m-a', repoA)]}
        showMountSwitcher={false}
        focusedMountId="m-a"
        activeHistoryRoot={repoA}
        selectedCommit={null}
        mode="compact"
        onExpandSplit={vi.fn()}
        onSelectMount={vi.fn()}
        onSelectCommit={vi.fn()}
        onInspectLocalChanges={vi.fn()}
      />,
    );

    expect(html).toContain('data-slot="git-history-shallow-banner"');
    expect(html).not.toContain('data-slot="git-history-stale-banner"');
    expect(html).not.toContain('data-slot="git-history-refresh-btn"');
    expect(html).toContain('data-slot="git-history-local-head-row"');
    expect(html).toContain('data-slot="git-history-local-graph-svg"');
    expect(html).toContain('data-slot="git-history-local-incoming"');
    expect(html).toContain('本地未提交变更');
    expect(html).toContain('HEAD*');
    expect(html).toContain('+36');
    expect(html).toContain('-3');
  });

  it('远端领先本地 HEAD 时绘制中间行贯通虚线，detached HEAD 不重复显示「当前 HEAD (HEAD)」', () => {
    const remoteTip = makeCommit('fffffff9999999', ['aaaaaaa1111111'], 'feat: 远端领先提交', {
      isHead: false,
      refs: [{ name: 'origin/main', fullRef: 'refs/remotes/origin/main', kind: 'remote', isCurrent: false }],
    });
    const localHead = makeCommit('aaaaaaa1111111', [], 'feat: 本地 HEAD 提交', { isHead: true });
    useWorkspaceStore.setState({
      gitStatusByRoot: { [repoA]: dirtyStatus('HEAD') },
      historyByRoot: { [repoA]: makeBucket([remoteTip, localHead], { refFilter: 'HEAD' }) },
    });

    const html = renderToStaticMarkup(
      <GitHistoryView
        root={repoA}
        mounts={[makeMount('m-a', repoA)]}
        showMountSwitcher={false}
        focusedMountId="m-a"
        activeHistoryRoot={repoA}
        selectedCommit={null}
        onSelectMount={vi.fn()}
        onSelectCommit={vi.fn()}
      />,
    );

    expect(html).toContain('data-slot="git-history-local-passthrough"');
    expect(html).toContain('data-slot="git-history-local-incoming"');
    expect(html).toContain('当前 HEAD');
    expect(html).not.toContain('当前 HEAD (HEAD)');
  });

  it('markGitHistoryStale 不触发冗余 latestHeadHint 写入，防抖静默刷新自动更新 HEAD 且识别强回退缩短历史', async () => {
    vi.useFakeTimers();
    let repoACall = 0;
    const listGitCommits = vi.fn(async (input: { workspaceRoot: string }): Promise<ListGitCommitsResponse__Output> => {
      if (input.workspaceRoot === repoB) {
        throw new Error('UNIMPLEMENTED: method ListGitCommits not implemented');
      }
      repoACall += 1;
      if (repoACall === 2) {
        return {
          isGitRepo: true,
          headCommit: 'ddddddd4444444',
          currentBranch: 'main',
          commits: [
            makeCommit('ddddddd4444444', ['aaaaaaa1111111'], 'feat: 新本地提交', { isHead: true }),
            makeCommit('aaaaaaa1111111', [], 'repo-a init'),
          ],
          hasMore: false,
          nextSkip: 2,
          isShallow: false,
          availableRefs: [],
        };
      }
      if (repoACall >= 3) {
        // 模拟仓库强回退缩短总提交数（hasMore: false 且条数变少），静默刷新必须采纳新序列
        return {
          isGitRepo: true,
          headCommit: 'ddddddd4444444',
          currentBranch: 'main',
          commits: [makeCommit('ddddddd4444444', [], 'feat: 新本地提交', { isHead: true })],
          hasMore: false,
          nextSkip: 1,
          isShallow: false,
          availableRefs: [],
        };
      }
      return {
        isGitRepo: true,
        headCommit: 'aaaaaaa1111111',
        currentBranch: 'main',
        commits: [makeCommit('aaaaaaa1111111', [], 'repo-a init', { isHead: true })],
        hasMore: false,
        nextSkip: 1,
        isShallow: false,
        availableRefs: [],
      };
    });
    setVerdorClientForTests({ listGitCommits } as unknown as VerdorClient);

    await ws().loadGitHistory(repoA);
    await ws().loadGitHistory(repoB);
    expect(ws().historyByRoot[repoB]?.unimplemented).toBe(true);

    // 标脏不写入无用 latestHeadHint，240ms 防抖后自动静默拉取最新 HEAD
    ws().markGitHistoryStale(repoA);
    expect(ws().historyByRoot[repoA]?.latestHeadHint).toBeNull();
    await vi.advanceTimersByTimeAsync(300);
    expect(ws().historyByRoot[repoA]?.headCommit).toBe('ddddddd4444444');
    expect(ws().historyByRoot[repoA]?.commits).toHaveLength(2);

    // 强回退缩短总提交数时静默刷新不误判相同而保留旧尾项
    await ws().loadGitHistory(repoA, { forceRefresh: true, silent: true });
    expect(ws().historyByRoot[repoA]?.commits).toHaveLength(1);
  });
});

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import type { GetGitStatusResponse__Output } from '@shared/types/index';
import { ACTIVITY_VERB_LABELS } from '@/entities/timeline';
import { GitChangeRow, GitChangesEmptyState } from '@/features/right-side/git/GitChangeRow';
import { GitDiffSheet } from '@/features/right-side/git/GitDiffSheet';
import {
  buildAnchorDiffWindow,
  DIFF_WINDOW_MAX_MOUNTED,
  fitDiffWindowToViewport,
  isIndexInDiffWindow,
  shouldPrefetchGitListDiffs,
  stepDiffWindow,
} from '@/features/right-side/git/gitDiffWindow';
import {
  DiffLoadCancelledError,
  DiffLoadScheduler,
  putWithLruLimit,
} from '@/stores/workspace/diffScheduler';
import { splitGitChanges } from '@/stores/workspace/helpers';
import { gitStatusLetter, orderedGitFiles } from '@/features/right-side/git/gitChanges';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { fileDiffKey, formatPendingReviewForComposer, useWorkspaceStore } from '@/stores/workspace.store';

const root = '/fixture/project';
const path = 'src/source.ts';
const patch = 'diff --git a/src/source.ts b/src/source.ts\n--- a/src/source.ts\n+++ b/src/source.ts\n@@ -9 +9,2 @@\n-old\n+new\n+next\n';
const rpcDiff = { unifiedDiff: patch, additions: 2, deletions: 1, hunkCount: 1, isBinary: false, truncated: false };
const change = (path: string, status: string, staged = false) => ({
  path,
  status,
  staged,
  oldPath: '',
  additions: 0,
  deletions: 0,
  hasStats: false,
  isBinary: false,
  stagedAdditions: 0,
  stagedDeletions: 0,
  hasStagedStats: false,
  stagedIsBinary: false,
});
const gitStatus = (changes: GetGitStatusResponse__Output['changes'] = []): GetGitStatusResponse__Output => ({
  isGitRepo: true, branch: 'topic', ahead: 2, behind: 1, headCommit: 'abc456', dirty: changes.length > 0, changes, unpushedCommits: [],
});
const ws = useWorkspaceStore.getState;
const client = (methods: Partial<VerdorClient>) => setVerdorClientForTests(methods as VerdorClient);

afterEach(() => {
  ws().reset();
  useSessionStore.getState().reset();
  useUiStore.getState().reset();
  setVerdorClientForTests(null);
});

describe('Right Git workspace contracts', () => {
  it('读取并缓存同一路径的两份独立差异，合并并发读取', async () => {
    const getFileDiff = vi.fn(async () => rpcDiff);
    client({ getFileDiff });
    const [index, duplicate, disk] = await Promise.all([
      ws().loadFileDiff(root, path, true), ws().loadFileDiff(root, path, true),
      ws().loadFileDiff(root, path, false),
    ]);
    expect(index).toBe(duplicate);
    expect(index).toMatchObject({ source: 'daemon_rpc', filePath: path, staged: true, unifiedDiff: patch });
    expect(disk.staged).toBe(false);
    expect(Object.keys(ws().fileDiffCache)).toEqual([fileDiffKey(root, path, true), fileDiffKey(root, path, false)]);
    expect(getFileDiff).toHaveBeenCalledTimes(2);
  });

  it('取消后台预拉后，同一轮挂载的邻近文件可以立即按前台优先级重新读取', async () => {
    const getFileDiff = vi.fn(async () => rpcDiff);
    client({ getFileDiff });
    const first = ws().loadFileDiff(root, 'first.ts', false, { priority: 'low' });
    const queued = ws().loadFileDiff(root, path, false, { priority: 'low' });
    ws().cancelLowPriorityDiffLoads();
    const visible = ws().loadFileDiff(root, path, false, { priority: 'normal' });

    await expect(queued).rejects.toBeInstanceOf(DiffLoadCancelledError);
    await expect(visible).resolves.toMatchObject({ filePath: path, unifiedDiff: patch });
    await first;
    expect(getFileDiff).toHaveBeenCalledTimes(2);
  });

  it('旧 Daemon 从会话补丁降级，并区分普通连接错误', async () => {
    const original = useSessionStore.getState().view;
    useSessionStore.setState({
      view: { ...original, items: [{
        kind: 'tool_call', id: 'tool-edit', toolCallId: 'edit', turnId: 'turn', toolName: 'edit',
        inputJson: '{}', output: patch, isError: false, status: 'completed', timestampUnixMs: 130,
        activity: { verb: 'edit', verbLabel: ACTIVITY_VERB_LABELS.edit, target: path, filePath: `${root}/${path}` },
        diffStats: { added: 2, removed: 1 },
      }] },
    });
    const getFileDiff = vi.fn()
      .mockRejectedValueOnce(new Error('CONNECTION_LOST'))
      .mockRejectedValueOnce(Object.assign(new Error('RPC unsupported'), { code: 12 }));
    client({ getFileDiff });
    await expect(ws().loadFileDiff(root, path, false)).rejects.toThrow('CONNECTION_LOST');
    expect(ws().gitCapabilities.supportsFileDiffRpc).toBeNull();
    const diff = await ws().loadFileDiff(root, path, false);
    // BUG 0114：旧版 Daemon 不支持 GetFileDiff 时诚实返回空 diff，严禁从时间线伪造补丁。
    expect(diff).toMatchObject({ unifiedDiff: '', source: 'session_fallback', additions: 0, hunkCount: 0 });
    expect(ws().gitCapabilities.supportsFileDiffRpc).toBe(false);
    expect((await ws().loadFileDiff(root, 'different.ts', false)).unifiedDiff).toBe('');
    expect(getFileDiff).toHaveBeenCalledTimes(2);
  });

  it('暂存、回滚与提交使用响应状态，只失效受影响的缓存', async () => {
    const other = 'notes.md';
    const staged = gitStatus([change(path, 'M', true), change(other, '??')]);
    const discarded = gitStatus([change(path, 'M', true)]);
    const committed = { ...gitStatus(), headCommit: 'def789' };
    const stageWorkspaceFiles = vi.fn(async () => ({ status: staged }));
    const discardWorkspaceFiles = vi.fn(async () => ({ status: discarded }));
    const commitWorkspaceChanges = vi.fn(async () => ({ status: committed, commitHash: 'def789' }));
    client({ stageWorkspaceFiles, discardWorkspaceFiles, commitWorkspaceChanges, getFileDiff: async () => rpcDiff });
    await Promise.all([ws().loadFileDiff(root, path, false), ws().loadFileDiff(root, other, false)]);
    await ws().stageFiles(root, [path]);
    expect(ws().gitStatus).toBe(staged);
    expect(Object.keys(ws().fileDiffCache)).toEqual([fileDiffKey(root, other, false)]);
    await ws().loadFileDiff(root, path, true);
    await ws().discardFiles(root, [other]);
    expect(ws().gitStatus).toBe(discarded);
    expect(Object.keys(ws().fileDiffCache)).toEqual([fileDiffKey(root, path, true)]);
    await ws().commitChanges(root, '  更新源码  ');
    expect(commitWorkspaceChanges).toHaveBeenCalledWith({ workspaceRoot: root, message: '更新源码', amend: false });
    expect(ws().gitStatus).toBe(committed);
    expect(ws().fileDiffCache).toEqual({});
  });

  it('旧 Daemon 禁用写操作并保留已有状态', async () => {
    const unavailable = vi.fn().mockRejectedValue(new Error('UNIMPLEMENTED: stage'));
    client({ stageWorkspaceFiles: unavailable });
    const status = gitStatus([change(path, 'M')]);
    useWorkspaceStore.setState({ gitStatus: status });
    await expect(ws().stageFiles(root, [path])).rejects.toThrow('UNIMPLEMENTED');
    expect(ws().gitCapabilities.supportsStageCommitRpc).toBe(false);
    await expect(ws().discardFiles(root, [path])).rejects.toThrow('不支持 Git 写操作');
    expect(ws().gitStatus).toBe(status);
  });

  it('批注保持添加顺序，格式化区分旧版行并且可单条移除', () => {
    const first = ws().addPendingReviewComment({ filePath: path, startLine: 9, endLine: 12, comment: '解释状态\n补充边界', side: 'deletions' });
    ws().addPendingReviewComment({ filePath: 'README.md', startLine: 4, endLine: 4, comment: '更新示例' });
    expect(ws().formatPendingReviewForComposer()).toBe(
      '请处理以下代码审阅意见：\n- src/source.ts:L9–L12（旧版）\n  解释状态\n  补充边界\n- README.md:L4\n  更新示例',
    );
    ws().removePendingReviewComment(first);
    expect(formatPendingReviewForComposer(ws().pendingReviewComments)).not.toContain(path);
    ws().clearPendingReviewComments();
    expect(ws().formatPendingReviewForComposer()).toBe('');
  });

  it('按冲突置顶与统一变更排序，归并双侧变更、展示重命名来源与无边框正方形状态徽标', () => {
    const changes = splitGitChanges([
      { ...change('z/new.txt', '??'), additions: 12, deletions: 0, hasStats: true },
      {
        ...change(path, 'MM', true),
        additions: 3,
        deletions: 1,
        hasStats: true,
        stagedAdditions: 5,
        stagedDeletions: 2,
        hasStagedStats: true,
      },
      {
        ...change('pkg/new/controller.ts', 'R', false),
        oldPath: 'pkg/old/handler.ts',
        additions: 4,
        deletions: 1,
        hasStats: true,
      },
      change('a/conflict.txt', 'UU', true),
    ]);
    const sorted = orderedGitFiles(changes);
    expect(sorted.map(({ path: p, status, staged }) => [p, gitStatusLetter(status), staged])).toEqual([
      ['a/conflict.txt', 'C', false],
      ['pkg/new/controller.ts', 'R', false],
      [path, 'M', false],
      ['z/new.txt', 'A', false],
    ]);
    // 双向变更（MM）归并为单条统一变更并合并两侧统计；未跟踪新增与重命名原路径完整保留
    expect(changes.filter((item) => item.path === path)).toHaveLength(1);
    expect(changes.find((item) => item.path === path)?.additions).toBe(8);
    expect(changes.find((item) => item.path === 'z/new.txt')?.additions).toBe(12);
    expect(changes.find((item) => item.path === 'pkg/new/controller.ts')?.oldPath).toBe('pkg/old/handler.ts');

    const html = renderToStaticMarkup(React.createElement(React.Fragment, null, ...sorted.map((file) =>
      React.createElement(GitChangeRow, { key: `${file.path}:${file.staged}`, file, active: false, onSelect: () => {} }),
    )));
    expect(html.match(/data-slot="git-file-status"[^>]*>([CRMA])</g)?.map((tag) => tag.slice(-2, -1))).toEqual(['C', 'R', 'M', 'A']);
    expect(html).toContain('data-slot="git-file-rename-from"');
    expect(html).toContain('handler.ts');
    expect(html).toContain('title="pkg/old/handler.ts → pkg/new/controller.ts"');
    expect(html).toContain('size-[18px]');
    expect(html).not.toContain('>src/source.ts<');
    expect(html.match(/data-slot="git-file-row"[^>]*>/g)?.every((tag) => !tag.includes('border'))).toBe(true);
    expect(html.match(/data-slot="git-file-status"[^>]*>/g)?.every((tag) => !tag.includes('border'))).toBe(true);
    expect(renderToStaticMarkup(React.createElement(GitChangesEmptyState, { status: 'non-repo' }))).toContain('当前目录不是 Git 仓库');

    // Diff 详情段头完整展示 oldPath → path
    const renameSheetHtml = renderToStaticMarkup(
      React.createElement(GitDiffSheet, {
        root,
        files: [{ path: 'pkg/new/controller.ts', oldPath: 'pkg/old/handler.ts', status: 'R', staged: false, added: 4, removed: 1 }],
        active: 'unstaged::pkg/new/controller.ts',
        comments: [],
        moveTo: null,
        onActive: () => {},
        onNavigate: () => {},
        onComment: () => {},
        onClose: () => {},
        onStage: () => {},
        writable: true,
        pendingReview: null,
      }),
    );
    expect(renameSheetHtml).toContain('data-slot="git-diff-section-rename"');
    expect(renameSheetHtml).toContain('pkg/old/handler.ts → pkg/new/controller.ts');
  });

  it('BUG 0020: 并发调度器限流至 2 路、支持高优目标抢占、滚离取消与 LRU 淘汰上限', async () => {
    const scheduler = new DiffLoadScheduler(2);
    const resolvers = new Map<string, (v: string) => void>();
    const started: string[] = [];

    const enqueue = (key: string, priority: 'high' | 'normal' = 'normal') =>
      scheduler.schedule(
        key,
        () => {
          started.push(key);
          return new Promise<string>((resolve) => {
            resolvers.set(key, resolve);
          });
        },
        priority,
      );

    const p1 = enqueue('f1', 'normal');
    const p2 = enqueue('f2', 'normal');
    const p3 = enqueue('f3', 'normal');
    const p4 = enqueue('f4', 'normal');
    const pHigh = enqueue('f-target', 'high');

    // 最大并发 2：仅 f1 与 f2 处于在飞，其余在队
    expect(started).toEqual(['f1', 'f2']);
    expect(scheduler.stats()).toEqual({ active: 2, queued: 3 });

    // 滑出视口的 f3 可直接取消而不发出 RPC
    expect(scheduler.cancel('f3')).toBe(true);
    await expect(p3).rejects.toBeInstanceOf(DiffLoadCancelledError);

    // f1 完成后，高优目标 f-target 必须先于普通排队项 f4 执行
    resolvers.get('f1')!('ok-1');
    await expect(p1).resolves.toBe('ok-1');
    expect(started).toEqual(['f1', 'f2', 'f-target']);

    resolvers.get('f2')!('ok-2');
    resolvers.get('f-target')!('ok-target');
    await expect(p2).resolves.toBe('ok-2');
    await expect(pHigh).resolves.toBe('ok-target');
    expect(started).toEqual(['f1', 'f2', 'f-target', 'f4']);

    resolvers.get('f4')!('ok-4');
    await expect(p4).resolves.toBe('ok-4');

    // LRU 淘汰上限：超出 maxEntries 自动剔除最旧条目
    let lru: Record<string, number> = {};
    for (let i = 1; i <= 5; i++) {
      lru = putWithLruLimit(lru, `k${i}`, i, 3);
    }
    expect(Object.keys(lru)).toEqual(['k3', 'k4', 'k5']);
  });

  it('BUG 0020: 大批量变更下 GitDiffSheet 仅挂载极小锚点窗口并按滚动步进扩窗与滑动卸载', () => {
    // 1. 锚点窗口纯计算：50 个文件点击第 25 个时仅激活 [24, 26]
    const anchorWin = buildAnchorDiffWindow(50, 25);
    expect(anchorWin).toEqual({ start: 24, end: 26 });
    expect(isIndexInDiffWindow(25, anchorWin)).toBe(true);
    expect(isIndexInDiffWindow(0, anchorWin)).toBe(false);

    // 2. 向下步进扩展 +3，持续步进后总挂载数严格不超过 DIFF_WINDOW_MAX_MOUNTED (8)
    let win = buildAnchorDiffWindow(50, 0);
    expect(win).toEqual({ start: 0, end: 1 });
    win = stepDiffWindow(win, 50, 'down');
    expect(win).toEqual({ start: 0, end: 4 });
    win = stepDiffWindow(win, 50, 'down');
    expect(win).toEqual({ start: 0, end: 7 });
    win = stepDiffWindow(win, 50, 'down');
    expect(win).toEqual({ start: 3, end: 10 });
    expect(win.end - win.start + 1).toBeLessThanOrEqual(DIFF_WINDOW_MAX_MOUNTED);

    // 3. 向上回滚时同步向头部步进并卸载尾部
    win = stepDiffWindow(win, 50, 'up');
    expect(win).toEqual({ start: 0, end: 7 });

    // 4. 50 文件渲染检验：仅锚点附近极少数段为 data-mounted="true"，其余渲染离屏占位盒
    const fiftyFiles = Array.from({ length: 50 }, (_, idx) => ({
      path: `src/file-${idx}.ts`,
      status: 'M',
      staged: false,
    }));
    const sheetHtml = renderToStaticMarkup(
      React.createElement(GitDiffSheet, {
        root,
        files: fiftyFiles,
        active: `unstaged::${fiftyFiles[20]!.path}`,
        comments: [],
        moveTo: null,
        onActive: () => {},
        onNavigate: () => {},
        onComment: () => {},
        onClose: () => {},
        onStage: () => {},
        writable: true,
        pendingReview: null,
      }),
    );
    const mountedCount = (sheetHtml.match(/data-mounted="true"/g) ?? []).length;
    const offscreenPlaceholderCount = (
      sheetHtml.match(/data-slot="git-diff-offscreen-placeholder"/g) ?? []
    ).length;
    expect(mountedCount).toBe(3); // [19, 20, 21]
    expect(offscreenPlaceholderCount).toBe(47);
  });

  it('自动定位后无需滚动即可分批填满视口，正文变矮或跳到末尾时也能向前补齐', () => {
    const viewport = { top: 0, bottom: 660 };
    const fit = (win: ReturnType<typeof buildAnchorDiffWindow>, topIndex: number, height: number) =>
      fitDiffWindowToViewport(win, 50, viewport, (index) => ({
        top: (index - topIndex) * height, bottom: (index + 1 - topIndex) * height,
      }));
    const anchor = buildAnchorDiffWindow(50, 25);
    expect(fit(anchor, 25, 500)).toBe(anchor);
    const expanded = fit(anchor, 25, 120);
    expect(expanded).toEqual({ start: 24, end: 29 });
    const filled = fit(expanded, 25, 120);
    expect(filled.end).toBeGreaterThanOrEqual(30);
    expect(filled.end - filled.start + 1).toBeLessThanOrEqual(DIFF_WINDOW_MAX_MOUNTED);
    expect(fit(filled, 25, 120)).toBe(filled);

    const end = buildAnchorDiffWindow(50, 49);
    const backfilled = fit(fit(end, 44, 110), 44, 110);
    expect(backfilled.start).toBeLessThanOrEqual(44);
    expect(backfilled.end).toBe(49);
  });

  it('两端均靠近视口时不反复卸载可见文件，出现缺口只替换完全离屏的项', () => {
    const full = { start: 10, end: 17 };
    const boundsAt = (index: number) => ({ top: (index - 10) * 100, bottom: (index - 9) * 100 });
    const fit = (top: number, bottom: number) => fitDiffWindowToViewport(full, 50, { top, bottom }, boundsAt);
    expect(fit(10, 780)).toBe(full);
    expect(fit(-10, 810)).toBe(full);
    expect(fit(120, 840)).toEqual({ start: 11, end: 18 });
    expect(fit(-40, 680)).toEqual({ start: 9, end: 16 });
    expect(fit(0, 0)).toBe(full);
  });

  it('BUG 0020 契约防线: 严格遵循 sheet-on-select（未点击绝不自动弹 Sheet），仅在列表合上态按视口步进预拉并在 Sheet 展开后立即让路', () => {
    const base = {
      rightOpen: true,
      root,
      subView: 'changes' as const,
      sheetOpen: false,
      isGitRepo: true,
      fileCount: 12,
    };

    // 1. 点开 Git 列表且 Sheet 合上时：允许列表视口步进预拉（不触碰 sheetOpen）
    expect(shouldPrefetchGitListDiffs(base)).toBe(true);

    // 2. 用户主动点击文件展开 Sheet 后：列表背景预拉立刻让路给高优目标 Diff 与步进窗口
    expect(shouldPrefetchGitListDiffs({ ...base, sheetOpen: true })).toBe(false);

    // 3. 收起右侧栏、切去历史/检查点、非 Git 仓或无变更时均不触发预拉
    expect(shouldPrefetchGitListDiffs({ ...base, rightOpen: false })).toBe(false);
    expect(shouldPrefetchGitListDiffs({ ...base, subView: 'history' })).toBe(false);
    expect(shouldPrefetchGitListDiffs({ ...base, isGitRepo: false })).toBe(false);
    expect(shouldPrefetchGitListDiffs({ ...base, fileCount: 0 })).toBe(false);
  });
});

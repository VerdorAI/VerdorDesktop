import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import type { GetGitStatusResponse__Output } from '@shared/types/index';
import { ACTIVITY_VERB_LABELS } from '@/entities/timeline';
import { GitChangeRow, GitChangesEmptyState } from '@/features/right-side/git/GitChangeRow';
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
const change = (path: string, status: string, staged = false) => ({ path, status, staged, oldPath: '' });
const gitStatus = (changes: GetGitStatusResponse__Output['changes'] = []): GetGitStatusResponse__Output => ({
  isGitRepo: true, branch: 'topic', ahead: 2, behind: 1, headCommit: 'abc456', dirty: changes.length > 0, changes,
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
    expect(diff).toMatchObject({ unifiedDiff: patch, source: 'session_fallback', additions: 2, hunkCount: 1 });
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

  it('按冲突、暂存、未暂存排序，渲染紧凑单字母尾标与非 Git 空态', () => {
    const changes = splitGitChanges([change('z/new.txt', '??'), change(path, 'MM', true), change('a/conflict.txt', 'UU', true)]);
    const sorted = orderedGitFiles(changes, 'all');
    expect(sorted.map(({ status, staged }) => [gitStatusLetter(status), staged])).toEqual([
      ['C', false], ['M', true], ['M', false], ['U', false],
    ]);
    const html = renderToStaticMarkup(React.createElement(React.Fragment, null, ...sorted.map((file) =>
      React.createElement(GitChangeRow, { key: `${file.path}:${file.staged}`, file, active: false, onSelect: () => {} }),
    )));
    expect(html.match(/data-slot="git-file-status"[^>]*>([CMU])</g)?.map((tag) => tag.slice(-2, -1))).toEqual(['C', 'M', 'M', 'U']);
    expect(html).not.toContain('>src/source.ts<');
    expect(html.match(/data-slot="git-file-row"[^>]*>/g)?.every((tag) => !tag.includes('border'))).toBe(true);
    expect(renderToStaticMarkup(React.createElement(GitChangesEmptyState, { status: 'non-repo' }))).toContain('当前目录不是 Git 仓库');
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import type { CallbackFrame__Output, GetGitStatusResponse__Output } from '@shared/types/index';
import { normalizeCallbackFrame } from '@/platform/web/streams';
import { setVerdorClientForTests } from '@/platform/runtime';
import {
  DiffLoadCancelledError,
  DiffLoadScheduler,
} from '@/stores/workspace/diffScheduler';
import {
  computeDiffViewActivity,
  selectProgressiveDiffTargets,
} from '@/stores/workspace/diffSync';
import { fileDiffKey, useWorkspaceStore } from '@/stores/workspace.store';

const root = '/fixture/diff-sync-repo';
const ws = useWorkspaceStore.getState;
const mockClient = (methods: Partial<VerdorClient>) =>
  setVerdorClientForTests(methods as VerdorClient);

const makeChange = (path: string, status = 'M', additions = 2, deletions = 1) => ({
  path,
  status,
  staged: false,
  oldPath: '',
  additions,
  deletions,
  hasStats: true,
  isBinary: false,
  stagedAdditions: 0,
  stagedDeletions: 0,
  hasStagedStats: false,
  stagedIsBinary: false,
});

const makeStatus = (
  changes: GetGitStatusResponse__Output['changes'],
): GetGitStatusResponse__Output => ({
  isGitRepo: true,
  branch: 'main',
  headCommit: 'abc1234',
  dirty: changes.length > 0,
  ahead: 0,
  behind: 0,
  changes,
  unpushedCommits: [],
});

afterEach(() => {
  vi.useRealTimers();
  ws().reset();
  setVerdorClientForTests(null);
});

describe('BUG 0127: Diff 回调增量同步、激活查看态门控与温和渐进异步加载', () => {
  it('normalizeCallbackFrame 正确归一化 Connect snake_case 与 camelCase 工作区 Diff 回调帧', () => {
    const frame = normalizeCallbackFrame({
      callback_id: '42',
      timestamp_unix_ms: '1700000010000',
      topic: 'CALLBACK_TOPIC_WORKSPACE_DIFF_CHANGED',
      workspace_diff_changed: {
        workspace_root: root,
        revision: '3',
        git_meta_changed: false,
        changed_paths: ['src/a.ts'],
        overflow: false,
        branch: 'main',
        head_commit: 'abc1234',
        ahead: 1,
        behind: 0,
        has_git_summary: true,
        file_updates: [
          {
            relative_path: 'src/a.ts',
            staged: false,
            removed: false,
            diff_omitted: false,
            change: {
              path: 'src/a.ts',
              status: ' M',
              staged: false,
              old_path: '',
              additions: 5,
              deletions: 1,
              has_stats: true,
              is_binary: false,
            },
            diff: {
              unified_diff: 'diff --git a/src/a.ts b/src/a.ts\n+hello\n',
              additions: 5,
              deletions: 1,
              hunk_count: 1,
              is_binary: false,
              truncated: false,
            },
          },
        ],
      },
    });

    expect(frame.payload).toBe('workspaceDiffChanged');
    expect(frame.workspaceDiffChanged?.workspaceRoot).toBe(root);
    expect(frame.workspaceDiffChanged?.revision).toBe('3');
    expect(frame.workspaceDiffChanged?.fileUpdates).toHaveLength(1);
    expect(frame.workspaceDiffChanged?.fileUpdates[0]?.diff?.unifiedDiff).toContain('+hello');
    expect(frame.workspaceDiffChanged?.fileUpdates[0]?.change?.additions).toBe(5);
  });

  it('DiffLoadScheduler 低优任务按单路温和节拍异步推进，高优抢占且失活可批量取消低优队列', async () => {
    vi.useFakeTimers();
    const scheduler = new DiffLoadScheduler(2, 120);
    const started: string[] = [];
    const resolvers = new Map<string, (val: string) => void>();

    const enqueue = (key: string, priority: 'high' | 'normal' | 'low') =>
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

    // 1. 一次排入 4 个低优渐进任务：只启动第 1 个，绝不一次性全部发出。
    const l1 = enqueue('low-1', 'low');
    const l2 = enqueue('low-2', 'low');
    const l3 = enqueue('low-3', 'low');
    const l4 = enqueue('low-4', 'low');
    expect(started).toEqual(['low-1']);
    expect(scheduler.lowQueuedCount()).toBe(3);

    // 2. low-1 完成后进入 120ms 节拍冷却，未到冷却不抢发 low-2。
    resolvers.get('low-1')!('done-1');
    await expect(l1).resolves.toBe('done-1');
    expect(started).toEqual(['low-1']);

    // 3. 冷却期间用户点击目标文件（提权 low-3 为 high）：立即越过冷却插队执行。
    scheduler.prioritize('low-3', 'high');
    expect(started).toEqual(['low-1', 'low-3']);

    // 4. 完成 high 任务后推进 120ms 冷却，低优渐进继续拉取 low-2。
    resolvers.get('low-3')!('done-3');
    await expect(l3).resolves.toBe('done-3');
    await vi.advanceTimersByTimeAsync(120);
    expect(started).toEqual(['low-1', 'low-3', 'low-2']);

    // 5. 用户关闭 Diff（失活）：cancelLowPriority 立刻取消剩余低优排队项 low-4。
    expect(scheduler.cancelLowPriority()).toBe(1);
    await expect(l4).rejects.toBeInstanceOf(DiffLoadCancelledError);

    resolvers.get('low-2')!('done-2');
    await expect(l2).resolves.toBe('done-2');
  });

  it('激活查看态门控与径向渐进目标挑选严格隔离后台与已缓存条目', () => {
    const base = {
      isWindowVisible: true,
      rightOpen: true,
      subView: 'changes' as const,
      sheetOpen: true,
      hasActiveRepo: true,
    };
    expect(computeDiffViewActivity(base)).toEqual({ listActive: true, sheetActive: true });
    expect(computeDiffViewActivity({ ...base, isWindowVisible: false })).toEqual({
      listActive: false,
      sheetActive: false,
    });
    expect(computeDiffViewActivity({ ...base, rightOpen: false })).toEqual({
      listActive: false,
      sheetActive: false,
    });
    expect(computeDiffViewActivity({ ...base, subView: 'worktrees' })).toEqual({
      listActive: false,
      sheetActive: false,
    });
    expect(computeDiffViewActivity({ ...base, sheetOpen: false })).toEqual({
      listActive: true,
      sheetActive: false,
    });

    const files = Array.from({ length: 6 }, (_, i) => ({
      path: `src/f${i}.ts`,
      staged: false,
    }));
    const targets = selectProgressiveDiffTargets({
      root,
      files,
      anchorIndex: 2,
      fileDiffCache: {
        [fileDiffKey(root, 'src/f2.ts', false)]: {
          filePath: 'src/f2.ts',
          staged: false,
          unifiedDiff: '+ok',
          additions: 1,
          deletions: 0,
          hunkCount: 1,
          isBinary: false,
          truncated: false,
          source: 'daemon_rpc',
        },
      },
    });
    // 从锚点 2 向外径向扩散（跳过已缓存的 f2）：3, 1, 4, 0, 5
    expect(targets.map((t) => t.path)).toEqual([
      'src/f3.ts',
      'src/f1.ts',
      'src/f4.ts',
      'src/f0.ts',
      'src/f5.ts',
    ]);
  });

  it('激活态按回调原地局部更新单文件 Diff（零全局刷新），失活态仅记轻量脏态且切回后自动对齐', async () => {
    const initialStatus = makeStatus([makeChange('src/a.ts', ' M', 1, 0), makeChange('src/b.ts', ' M', 2, 0)]);
    const getGitStatus = vi.fn(async () => initialStatus);
    const getFileDiff = vi.fn(async ({ relativePath }: { relativePath: string }) => ({
      unifiedDiff: `diff ${relativePath} v-rpc`,
      additions: 3,
      deletions: 1,
      hunkCount: 1,
      isBinary: false,
      truncated: false,
    }));
    mockClient({ getGitStatus, getFileDiff, listWorktrees: async () => [] });

    await ws().loadWorkspaceGit(root);
    await ws().loadFileDiff(root, 'src/a.ts', false);
    await ws().loadFileDiff(root, 'src/b.ts', false);
    const keyA = fileDiffKey(root, 'src/a.ts', false);
    const keyB = fileDiffKey(root, 'src/b.ts', false);
    const origBRef = ws().fileDiffCache[keyB];

    // 1. 进入激活查看态：收到仅变更 src/a.ts 的内联回调 -> 原地替换 a.ts，b.ts 保持原引用且零额外 RPC。
    ws().setDiffViewActivity(true, [root], true);
    getFileDiff.mockClear();

    const frameInline: CallbackFrame__Output = {
      callbackId: '1',
      timestampUnixMs: '1000',
      sessionId: '',
      turnId: '',
      topic: 'CALLBACK_TOPIC_WORKSPACE_DIFF_CHANGED',
      payload: 'workspaceDiffChanged',
      heartbeat: null,
      toolEditProgress: null,
      workspaceDiffChanged: {
        workspaceRoot: root,
        revision: '1',
        gitMetaChanged: false,
        changedPaths: ['src/a.ts'],
        overflow: false,
        branch: 'main',
        headCommit: 'abc1234',
        ahead: 0,
        behind: 0,
        hasGitSummary: true,
        fileUpdates: [
          {
            relativePath: 'src/a.ts',
            staged: false,
            removed: false,
            diffOmitted: false,
            change: makeChange('src/a.ts', ' M', 9, 2),
            diff: {
              unifiedDiff: 'diff src/a.ts v-callback',
              additions: 9,
              deletions: 2,
              hunkCount: 1,
              isBinary: false,
              truncated: false,
            },
          },
        ],
      },
    };
    ws().handleCallbackFrame(frameInline);
    expect(ws().fileDiffCache[keyA]?.unifiedDiff).toBe('diff src/a.ts v-callback');
    expect(ws().fileDiffCache[keyB]).toBe(origBRef);
    expect(getFileDiff).not.toHaveBeenCalled();

    // 2. 支持 Diff 回调后收到粗粒度 workspaceFsChanged(gitChanged=true) 绝不整仓清空 fileDiffCache。
    ws().invalidateDirectories(root, ['src'], true);
    expect(ws().fileDiffCache[keyA]?.unifiedDiff).toBe('diff src/a.ts v-callback');
    expect(ws().fileDiffCache[keyB]).toBe(origBRef);

    // 3. 收到 diffOmitted=true 回调：保留旧画面（不闪空）并仅对 src/a.ts 发起单文件 SWR 补拉。
    ws().handleCallbackFrame({
      ...frameInline,
      callbackId: '2',
      workspaceDiffChanged: {
        ...frameInline.workspaceDiffChanged!,
        revision: '2',
        fileUpdates: [
          {
            relativePath: 'src/a.ts',
            staged: false,
            removed: false,
            diffOmitted: true,
            change: makeChange('src/a.ts', ' M', 12, 3),
            diff: null,
          },
        ],
      },
    });
    // 补拉在途时旧内容仍保留，不出现 undefined 闪烁。
    expect(ws().fileDiffCache[keyA]?.unifiedDiff).toBeDefined();
    await vi.waitFor(() => expect(ws().fileDiffCache[keyA]?.unifiedDiff).toBe('diff src/a.ts v-rpc'));
    expect(getFileDiff).toHaveBeenCalledTimes(1);
    expect(ws().fileDiffCache[keyB]).toBe(origBRef);

    // 4. 离开激活查看态后收到 src/b.ts 变更回调：零 GetFileDiff 请求，仅记录轻量脏台账。
    ws().setDiffViewActivity(false, [], false);
    getFileDiff.mockClear();
    getGitStatus.mockClear();

    ws().handleCallbackFrame({
      ...frameInline,
      callbackId: '3',
      workspaceDiffChanged: {
        ...frameInline.workspaceDiffChanged!,
        revision: '3',
        changedPaths: ['src/b.ts'],
        fileUpdates: [
          {
            relativePath: 'src/b.ts',
            staged: false,
            removed: false,
            diffOmitted: true,
            change: makeChange('src/b.ts', ' M', 7, 1),
            diff: null,
          },
        ],
      },
    });
    expect(getFileDiff).not.toHaveBeenCalled();
    expect(ws().diffDirtyByRoot[root]?.paths).toContain('src/b.ts');

    // 5. 切回激活查看态：自动消费脏台账静默对账并局部补拉 src/b.ts。
    ws().setDiffViewActivity(true, [root], true);
    await vi.waitFor(() => expect(ws().fileDiffCache[keyB]?.unifiedDiff).toBe('diff src/b.ts v-rpc'));
    expect(ws().diffDirtyByRoot[root]).toBeUndefined();
    expect(getGitStatus).toHaveBeenCalledTimes(1);
  });
});

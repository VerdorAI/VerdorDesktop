import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import type { DirectoryEntry__Output, ReadWorkspaceFileResult } from '@shared/types/index';
import { sortFileTreeEntries } from '@/components/ui/file-tree';
import { getFilePreviewKind } from '@/features/right-side/files/filePreview';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useUiStore } from '@/stores/ui.store';
import {
  FILE_PREVIEW_IDLE_TTL_MS,
  useWorkspaceStore,
  workspaceCacheKey,
} from '@/stores/workspace.store';

const root = '/fixture/project';
const entry = (path: string, isDir = false, isIgnored = false): DirectoryEntry__Output => ({
  path, name: path.split('/').at(-1)!, isDir, isIgnored, sizeBytes: '120', modTimeUnixMs: '1700000000', gitStatus: '',
});
const file = (fields: Partial<ReadWorkspaceFileResult> = {}): ReadWorkspaceFileResult => ({
  textContent: '', binaryData: new Uint8Array(), detectedMime: 'text/plain',
  totalBytes: 0, truncated: false, isBinary: false, sha256: 'sha-1', ...fields,
});
const ws = useWorkspaceStore.getState;
const client = (methods: Partial<VerdorClient>) => setVerdorClientForTests(methods as VerdorClient);

afterEach(() => {
  ws().reset();
  useUiStore.getState().reset();
  setVerdorClientForTests(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Right Files workspace contracts', () => {
  it('缓存目录并支持灰显忽略项与目录优先的自然字母序', async () => {
    const entries = [entry('z10.txt'), entry('z2.txt'), entry('vendor', true, true), entry('docs', true)];
    const listDirectory = vi.fn(async () => ({ entries, truncated: false }));
    client({ listDirectory });
    const loaded = await ws().loadDirectory(root);
    expect(sortFileTreeEntries(loaded).map(({ path }) => path)).toEqual(['docs', 'vendor', 'z2.txt', 'z10.txt']);
    expect((await ws().loadDirectory(root, '', false)).some((item) => item.isIgnored)).toBe(false);
    expect(listDirectory).toHaveBeenCalledOnce();
    expect(ws().directoryCache[workspaceCacheKey(root, '')]).toBe(loaded);
  });

  it('旧版目录 RPC 回退到 300 条补全结果并合成为逐层目录', async () => {
    const listDirectory = vi.fn().mockRejectedValue(new Error('UNIMPLEMENTED'));
    const completeMention = vi.fn(async (_root: string, _query: string, limit?: number) => [
      { path: 'README.md', label: 'README.md', score: 1, kind: 'file' },
      ...(limit === 300 ? [{ path: `${root}/src/nested/example.ts`, label: 'example.ts', score: 2, kind: 'file' }] : []),
    ]);
    client({ listDirectory, completeMention });
    await ws().completeMention(root, '', 20);
    expect(await ws().loadDirectory(root)).toEqual([
      expect.objectContaining({ path: 'README.md', isDir: false }),
      expect.objectContaining({ path: 'src', isDir: true }),
    ]);
    expect(await ws().loadDirectory(root, 'src/nested')).toEqual([
      expect.objectContaining({ path: 'src/nested/example.ts', isDir: false }),
    ]);
    expect(listDirectory).toHaveBeenCalledOnce();
    expect(completeMention).toHaveBeenLastCalledWith(root, '', 300);
    expect(ws().supportsFsRpc).toBe(false);
  });

  it('按 UTF-8 字节偏移追加分页，文件改写时重新开始', async () => {
    const readWorkspaceFile = vi.fn()
      .mockResolvedValueOnce(file({ textContent: '竹a', truncated: true, totalBytes: 7 }))
      .mockResolvedValueOnce(file({ textContent: '影', totalBytes: 7 }));
    client({ readWorkspaceFile });
    const path = 'docs/文.txt';
    expect(await ws().readWorkspaceFile(root, path)).toMatchObject({ truncated: true, nextOffsetBytes: 4 });
    expect(await ws().readWorkspaceFile(root, path, { append: true })).toMatchObject({ textContent: '竹a影', truncated: false });
    expect(readWorkspaceFile.mock.calls[1][0]).toMatchObject({ offsetBytes: 4, maxBytes: 262144 });
    readWorkspaceFile.mockResolvedValueOnce(file({ sha256: 'different', textContent: 'suffix' }))
      .mockResolvedValueOnce(file({ sha256: 'different', textContent: 'new contents' }));
    expect(await ws().readWorkspaceFile(root, path, { append: true })).toMatchObject({ textContent: 'new contents' });
    expect(readWorkspaceFile.mock.lastCall?.[0]).toMatchObject({ offsetBytes: 0 });
  });

  it('位图和 SVG 以 Blob URL 隔离，LRU 淘汰和 reset 释放 URL', async () => {
    const created: Blob[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      created.push(blob as Blob);
      return `blob:test-${created.length}`;
    });
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    client({ readWorkspaceFile: async ({ relativePath }) => relativePath.endsWith('.svg')
      ? file({ detectedMime: 'image/svg+xml', textContent: '<svg xmlns="http://www.w3.org/2000/svg"/>' })
      : file({ detectedMime: 'image/png', binaryData: Uint8Array.from([137, 80, 78, 71]), isBinary: true, totalBytes: 4 }) });
    await ws().readWorkspaceFile(root, 'artwork.svg', { allowImage: true });
    for (let n = 0; n < 39; n++) await ws().readWorkspaceFile(root, `image-${n}.png`, { allowImage: true });
    expect(created[0].type).toBe('image/svg+xml');
    expect(created[1].type).toBe('image/png');
    await ws().readWorkspaceFile(root, 'artwork.svg', { allowImage: true });
    await ws().readWorkspaceFile(root, 'new.png', { allowImage: true });
    expect(Object.keys(ws().filePreviewCache)).toHaveLength(40);
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:test-2');
    ws().reset();
    expect(revoke).toHaveBeenCalledWith('blob:test-1');
    expect(revoke).toHaveBeenCalledTimes(41);
  });

  it('目录变更精准失效子树，合并展开状态的监听登记', async () => {
    vi.useFakeTimers();
    const canonicalRoot = '/canonical/project';
    const watchWorkspaceDirs = vi.fn(async () => ({
      watchedCount: 3, truncated: false, workspaceRoot: canonicalRoot,
    }));
    client({
      listDirectory: async () => ({ entries: [], truncated: false }),
      readWorkspaceFile: async () => file({ textContent: 'cached' }),
      watchWorkspaceDirs,
    });
    for (const dir of ['src', 'src/nested', 'docs']) {
      await ws().loadDirectory(root, dir);
      await ws().readWorkspaceFile(root, `${dir}/file.txt`);
    }
    ws().setExpandedDirs(root, ['src']);
    ws().toggleExpandedDir(root, 'src/nested');
    await vi.advanceTimersByTimeAsync(220);
    expect(watchWorkspaceDirs).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      workspaceRoot: root, relativeDirs: ['', 'src', 'src/nested'], includeGitDir: true,
    }));
    ws().invalidateDirectories(canonicalRoot, ['src']);
    expect(Object.keys(ws().directoryCache)).toEqual([workspaceCacheKey(root, 'docs')]);
    expect(Object.keys(ws().filePreviewCache)).toEqual([workspaceCacheKey(root, 'docs/file.txt')]);
  });

  it('Git 通知刷新状态并仅清除此仓库的差异缓存', async () => {
    const otherRoot = '/fixture/other';
    const latest = { isGitRepo: true, branch: 'after-change', headCommit: 'def', dirty: true, ahead: 0, behind: 0, changes: [], unpushedCommits: [] };
    const getGitStatus = vi.fn(async () => latest);
    client({
      getGitStatus, listWorktrees: async () => [],
      getFileDiff: async () => ({ unifiedDiff: '', additions: 0, deletions: 0, hunkCount: 0, isBinary: false, truncated: false }),
    });
    await ws().loadFileDiff(root, 'main.ts', false);
    await ws().loadFileDiff(otherRoot, 'main.ts', false);
    ws().invalidateDirectories(root, [], true);
    await vi.waitFor(() => expect(ws().gitStatus).toBe(latest));
    expect(getGitStatus).toHaveBeenCalledExactlyOnceWith(root);
    expect(Object.keys(ws().fileDiffCache)).toEqual([workspaceCacheKey(otherRoot, 'unstaged::main.ts')]);
  });

  it('按扩展名区分 Markdown、SVG、位图与普通源码', () => {
    expect(['guide.MDX', 'icons/logo.svg', 'preview.WEBP', 'bin/file.zip', 'code.tsx'].map(getFilePreviewKind))
      .toEqual(['markdown', 'svg', 'image', 'source', 'source']);
  });

  it('切换项目工作区时退订旧工作区监听，且非活跃工作区 Git 通知不触发后台拉取', async () => {
    vi.useFakeTimers();
    const otherRoot = '/fixture/other';
    const watchWorkspaceDirs = vi.fn(async ({ workspaceRoot }: { workspaceRoot: string }) => ({
      watchedCount: 1, truncated: false, workspaceRoot,
    }));
    const getGitStatus = vi.fn(async () => ({
      isGitRepo: true, branch: 'main', headCommit: 'abc', dirty: false, ahead: 0, behind: 0, changes: [], unpushedCommits: [],
    }));
    client({ watchWorkspaceDirs, getGitStatus, listWorktrees: async () => [] });

    ws().setWorkspaceRoot(root);
    ws().setExpandedDirs(root, ['src']);
    await vi.advanceTimersByTimeAsync(220);
    expect(watchWorkspaceDirs).toHaveBeenCalledWith(expect.objectContaining({
      workspaceRoot: root, relativeDirs: ['', 'src'], includeGitDir: true,
    }));

    // 切换到另一项目，应主动退订旧工作区监听
    ws().setWorkspaceRoot(otherRoot);
    expect(watchWorkspaceDirs).toHaveBeenCalledWith(expect.objectContaining({
      workspaceRoot: root, relativeDirs: [], includeGitDir: false,
    }));

    // 非活跃工作区收到 gitChanged 通知时，仅清理缓存而不在后台触发 getGitStatus
    ws().invalidateDirectories(root, [], true);
    expect(getGitStatus).not.toHaveBeenCalled();
  });

  it('SWR 静默刷新保留旧快照不闪 loadingGit，合并高频 Git 失效事件，且绑定工作区自动注册监听', async () => {
    vi.useFakeTimers();
    const initial = { isGitRepo: true, branch: 'main', headCommit: 'aaa', dirty: false, ahead: 0, behind: 0, changes: [], unpushedCommits: [] };
    const updated = { isGitRepo: true, branch: 'main', headCommit: 'bbb', dirty: true, ahead: 1, behind: 0, changes: [], unpushedCommits: [] };
    let resolveSecond!: (v: typeof updated) => void;
    const getGitStatus = vi.fn()
      .mockResolvedValueOnce(initial)
      .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve; }));
    const watchWorkspaceDirs = vi.fn(async ({ workspaceRoot }: { workspaceRoot: string }) => ({
      watchedCount: 2, truncated: false, workspaceRoot,
    }));
    client({ getGitStatus, listWorktrees: async () => [], watchWorkspaceDirs });

    // 设置活跃工作区即自动后台注册监听（不依赖右侧栏展开）
    ws().setWorkspaceRoot(root);
    await vi.advanceTimersByTimeAsync(200);
    expect(watchWorkspaceDirs).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      workspaceRoot: root, relativeDirs: [''], includeGitDir: true,
    }));

    // 首次拉取填充缓存
    await ws().loadWorkspaceGit(root);
    expect(ws().gitStatus).toBe(initial);
    expect(ws().loadingGit).toBe(false);

    // 连续触发 3 次 Git 失效通知应防抖合并为 1 次静默 SWR 刷新，期间保留旧快照且 loadingGit 维持 false
    ws().invalidateDirectories(root, [], true);
    ws().invalidateDirectories(root, [], true);
    ws().invalidateDirectories(root, [], true);
    await vi.advanceTimersByTimeAsync(260);
    expect(getGitStatus).toHaveBeenCalledTimes(2);
    expect(ws().gitStatus).toBe(initial);
    expect(ws().loadingGit).toBe(false);

    // 新快照就绪后原子替换
    resolveSecond(updated);
    await Promise.resolve();
    await Promise.resolve();
    expect(ws().gitStatus).toBe(updated);
    expect(ws().loadingGit).toBe(false);
  });

  it('已打开文件标签父目录自动纳入监听、重连强制重武装监听，且 SWR 校对按 sha256 静默更新', async () => {
    vi.useFakeTimers();
    const watchWorkspaceDirs = vi.fn(async ({ workspaceRoot }: { workspaceRoot: string }) => ({
      watchedCount: 2, truncated: false, workspaceRoot,
    }));
    let fileBody = 'v1';
    let fileHash = 'sha-v1';
    let dirEntries = [{ name: 'note.md', path: 'deep/sub/note.md', isDir: false, sizeBytes: '2', modTimeUnixMs: '1', isIgnored: false, gitStatus: '' }];
    const listDirectory = vi.fn(async () => ({ entries: dirEntries, truncated: false }));
    const readWorkspaceFile = vi.fn(async () => file({ textContent: fileBody, sha256: fileHash }));
    client({ watchWorkspaceDirs, listDirectory, readWorkspaceFile });

    // 即使 deep/sub 未在目录树展开，只要作为文件标签打开就应纳入监听目录
    useUiStore.getState().openFileTabInPane(0, root, 'deep/sub/note.md');
    ws().ensureWorkspaceWatch(root, { force: true });
    await vi.advanceTimersByTimeAsync(100);
    expect(watchWorkspaceDirs).toHaveBeenCalledWith(expect.objectContaining({
      workspaceRoot: root, relativeDirs: ['', 'deep/sub'], includeGitDir: true,
    }));

    // 重连时调用 rearmWorkspaceWatches 即使工作区曾登记过也必须重新订阅
    watchWorkspaceDirs.mockClear();
    ws().rearmWorkspaceWatches();
    await vi.advanceTimersByTimeAsync(100);
    expect(watchWorkspaceDirs).toHaveBeenCalledWith(expect.objectContaining({
      workspaceRoot: root, relativeDirs: ['', 'deep/sub'], includeGitDir: true,
    }));

    // 先加载目录与文件，sha256 未变时 SWR 校对保持缓存引用不变；外部变更后原子更新
    await ws().loadDirectory(root, '');
    const firstPreview = await ws().readWorkspaceFile(root, 'deep/sub/note.md');
    await ws().revalidateWorkspaceFiles(root, ['deep/sub/note.md']);
    expect(ws().filePreviewCache[workspaceCacheKey(root, 'deep/sub/note.md')]).toBe(firstPreview);

    fileBody = 'v2-external';
    fileHash = 'sha-v2';
    dirEntries = [
      ...dirEntries,
      { name: 'added.md', path: 'deep/sub/added.md', isDir: false, sizeBytes: '5', modTimeUnixMs: '2', isIgnored: false, gitStatus: '??' },
    ];
    await ws().revalidateWorkspaceFiles(root, ['deep/sub/note.md']);
    expect(ws().filePreviewCache[workspaceCacheKey(root, 'deep/sub/note.md')]?.textContent).toBe('v2-external');
    expect(ws().directoryCache[workspaceCacheKey(root, '')]).toHaveLength(2);
  });

  it('BUG 0038 · filePreviewCache 空闲超时主动卸载并释放 Blob URL，右侧可见阅读中的文件受保护且 reset 零残留定时器', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-11T12:00:00.000Z'));

    let urlSeq = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:ttl-${++urlSeq}`);
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const readWorkspaceFile = vi.fn(async ({ relativePath }: { relativePath: string }) =>
      relativePath.endsWith('.png')
        ? file({
            detectedMime: 'image/png',
            binaryData: Uint8Array.from([137, 80, 78, 71]),
            isBinary: true,
            totalBytes: 4,
          })
        : file({ textContent: `content:${relativePath}`, totalBytes: 16 }),
    );
    client({ readWorkspaceFile, updatePreferences: vi.fn().mockResolvedValue(undefined) });

    ws().setWorkspaceRoot(root);
    // 先清理 setWorkspaceRoot 触发的 50ms 目录监听防抖定时器，聚焦断言预览缓存定时器
    await vi.advanceTimersByTimeAsync(100);

    await ws().readWorkspaceFile(root, 'idle.png', { allowImage: true });
    await ws().readWorkspaceFile(root, 'active.md');
    expect(Object.keys(ws().filePreviewCache)).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(1);

    // 将 active.md 保持在右侧文件面板当前可见态
    useUiStore.getState().openModuleInPane(0, 'files');
    useUiStore.getState().openFileTabInPane(0, root, 'active.md');
    useUiStore.getState().selectItemForSheet(0, 'active.md');

    // 推进至空闲 TTL 到期：idle.png 自动卸载并释放 Blob ObjectURL；可见中的 active.md 顺延保留
    await vi.advanceTimersByTimeAsync(FILE_PREVIEW_IDLE_TTL_MS);
    expect(ws().filePreviewCache[workspaceCacheKey(root, 'idle.png')]).toBeUndefined();
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:ttl-1');
    expect(ws().filePreviewCache[workspaceCacheKey(root, 'active.md')]?.textContent).toBe(
      'content:active.md',
    );
    expect(vi.getTimerCount()).toBe(1);

    // 关闭右侧预览标签后再次经过空闲 TTL，active.md 亦自动卸载且定时器完全清空
    useUiStore.getState().closeFileTabInPane(0, root, 'active.md');
    await vi.advanceTimersByTimeAsync(FILE_PREVIEW_IDLE_TTL_MS);
    expect(ws().filePreviewCache[workspaceCacheKey(root, 'active.md')]).toBeUndefined();
    expect(Object.keys(ws().filePreviewCache)).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);

    // 写入新预览后立即 reset，应同步释放 ObjectURL 且零定时器泄漏
    await ws().readWorkspaceFile(root, 'ephemeral.png', { allowImage: true });
    expect(vi.getTimerCount()).toBe(1);
    ws().reset();
    expect(revoke).toHaveBeenCalledWith('blob:ttl-2');
    expect(vi.getTimerCount()).toBe(0);
  });
});

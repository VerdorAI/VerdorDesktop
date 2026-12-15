import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import type { DirectoryEntry__Output } from '@shared/types/index';
import { classifyFileTreeErrors } from '@/features/right-side/RightFilesPane';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useUiStore } from '@/stores/ui.store';
import {
  useWorkspaceStore,
  workspaceCacheKey,
} from '@/stores/workspace.store';

const rootA = '/fixture/repo-a';
const rootB = '/fixture/repo-b';

const dirEntry = (path: string, isDir = true): DirectoryEntry__Output => ({
  path,
  name: path.split('/').at(-1)!,
  isDir,
  isIgnored: false,
  sizeBytes: '0',
  modTimeUnixMs: '1700000000',
  gitStatus: '',
});

const ws = useWorkspaceStore.getState;
const client = (methods: Partial<VerdorClient>) =>
  setVerdorClientForTests(methods as VerdorClient);

afterEach(() => {
  ws().reset();
  useUiStore.getState().reset();
  setVerdorClientForTests(null);
  vi.restoreAllMocks();
});

describe('BUG 0131 · 右侧文件树陈旧展开子目录自愈剪枝与错误分层边界', () => {
  it('已删除的非空展开子目录返回 NOT_FOUND 时自动从 expandedDirs 与缓存剪枝，不向上抛出整栏报错', async () => {
    const listDirectory = vi.fn(async ({ relativeDir = '' }: { relativeDir?: string }) => {
      if (relativeDir === '') {
        return {
          entries: [dirEntry('docs', true), dirEntry('tmp-removed', true)],
          truncated: false,
        };
      }
      if (relativeDir === 'tmp-removed') {
        const err = new Error('[gRPC NOT_FOUND] directory does not exist') as Error & {
          grpcCode?: number;
        };
        err.grpcCode = 5;
        throw err;
      }
      return { entries: [dirEntry('docs/guide.md', false)], truncated: false };
    });
    client({ listDirectory });

    await ws().loadDirectory(rootA, '');
    ws().setExpandedDirs(rootA, ['docs', 'tmp-removed', 'tmp-removed/nested']);

    // 加载已删除子目录：静默自愈返回空数组，不抛错
    const res = await ws().loadDirectory(rootA, 'tmp-removed');
    expect(res).toEqual([]);
    expect(ws().expandedDirs[rootA]).toEqual(['docs']);
    expect(ws().directoryCache[workspaceCacheKey(rootA, 'tmp-removed')]).toBeUndefined();
    // 父目录缓存中的失效目录条目也同步剔除
    expect(ws().directoryCache[workspaceCacheKey(rootA, '')]?.map((e) => e.path)).toEqual([
      'docs',
    ]);
  });

  it('父目录刷新拿到最新条目后，自动前瞻剪枝已消失的直接子目录及其深层 expandedDirs', async () => {
    const listDirectory = vi.fn(async ({ relativeDir = '' }: { relativeDir?: string }) => {
      if (relativeDir === '') {
        return { entries: [dirEntry('docs', true)], truncated: false };
      }
      return { entries: [], truncated: false };
    });
    client({ listDirectory });

    ws().setExpandedDirs(rootA, ['docs', 'docs/sub', 'gone-dir', 'gone-dir/deep']);
    await ws().loadDirectory(rootA, '', true, { force: true });

    expect(ws().expandedDirs[rootA]).toEqual(['docs', 'docs/sub']);
  });

  it('工作区根目录本身（dir === ""）加载失败时依然正常抛错，不静默吞掉真正的根异常', async () => {
    const listDirectory = vi.fn(async () => {
      const err = new Error('[gRPC NOT_FOUND] root missing') as Error & { grpcCode?: number };
      err.grpcCode = 5;
      throw err;
    });
    client({ listDirectory });

    await expect(ws().loadDirectory(rootA, '')).rejects.toThrow(/NOT_FOUND/);
  });

  it('classifyFileTreeErrors 严格区分整栏阻断错误、多挂载局部根错误与非 NOT_FOUND 子目录错误', () => {
    const labels = new Map([
      [rootA, 'VerdorDocument'],
      [rootB, 'VerdorDesktop'],
    ]);

    // 1. 多挂载下某子目录陈旧 NOT_FOUND：完全不触发任何 UI 报错
    expect(
      classifyFileTreeErrors({
        treeErrors: { [`${rootA}::old/deleted`]: 'Error: [gRPC NOT_FOUND] no such file' },
        isMultiMount: true,
        activeRoots: [rootA, rootB],
        mountLabelsByRoot: labels,
        hasAnyLoadedDirectory: true,
      }),
    ).toEqual({
      blockingRootError: null,
      mountRootErrors: {},
      scopedDirErrors: [],
    });

    // 2. 多挂载下仅单个仓库根目录失败、其余仓库正常：不弹出整栏错误块，隔离到该仓库根节点
    expect(
      classifyFileTreeErrors({
        treeErrors: { [`${rootB}::`]: 'Error: [gRPC NOT_FOUND] missing repo' },
        isMultiMount: true,
        activeRoots: [rootA, rootB],
        mountLabelsByRoot: labels,
        hasAnyLoadedDirectory: true,
      }),
    ).toEqual({
      blockingRootError: null,
      mountRootErrors: { [rootB]: 'Error: [gRPC NOT_FOUND] missing repo' },
      scopedDirErrors: [],
    });

    // 3. 单挂载（或全部有效根目录均失败且无可展示内容）：展示整栏阻断错误
    expect(
      classifyFileTreeErrors({
        treeErrors: { [`${rootA}::`]: 'Error: [gRPC NOT_FOUND] workspace deleted' },
        isMultiMount: false,
        activeRoots: [rootA],
        mountLabelsByRoot: labels,
        hasAnyLoadedDirectory: false,
      }),
    ).toEqual({
      blockingRootError: 'Error: [gRPC NOT_FOUND] workspace deleted',
      mountRootErrors: {},
      scopedDirErrors: [],
    });

    // 4. 非空子目录权限不足（EACCES）：不弹出整栏错误块，归入 scopedDirErrors 标明项目与子目录
    expect(
      classifyFileTreeErrors({
        treeErrors: { [`${rootA}::private/keys`]: 'Error: EACCES permission denied' },
        isMultiMount: true,
        activeRoots: [rootA, rootB],
        mountLabelsByRoot: labels,
        hasAnyLoadedDirectory: true,
      }),
    ).toEqual({
      blockingRootError: null,
      mountRootErrors: {},
      scopedDirErrors: [
        {
          key: `${rootA}::private/keys`,
          root: rootA,
          dir: 'private/keys',
          mountLabel: 'VerdorDocument',
          message: 'Error: EACCES permission denied',
        },
      ],
    });
  });
});

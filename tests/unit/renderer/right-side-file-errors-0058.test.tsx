import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { findElement, mountHookHarness, type HookDispatcher } from './helpers/settings-test-harness';
import { FileLoadError } from '@/features/right-side/FileLoadError';
import { RightFilesPane } from '@/features/right-side/RightFilesPane';
import { FilePreviewSheet } from '@/features/right-side/files/FilePreviewSheet';
import { GitDiffSheet } from '@/features/right-side/git/GitDiffSheet';
import { DiffViewer } from '@/components/common/DiffViewer';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import {
  EXTERNAL_WORKSPACE_ROOT, externalFileCacheKey, fileDiffKey, useWorkspaceStore, workspaceCacheKey,
  type CachedFilePreview, type FileDiffData,
} from '@/stores/workspace.store';

const bridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  const hooks = Object.fromEntries(Object.entries(actual).map(([name, original]) => {
    const key = name === 'useLayoutEffect' ? 'useEffect' : name;
    if (typeof original !== 'function' || !/^use(State|Effect|Ref|Callback|Memo|Context)$/.test(key)) return [name, original];
    return [name, (...args: unknown[]) => Reflect.apply(bridge.current?.[key as keyof HookDispatcher] ?? original, null, args)];
  }));
  return { ...hooks, default: hooks };
});

// Node 下由测试显式推进渲染，选择器读取本轮最新缓存。
vi.mock('zustand', async (importOriginal) => {
  const actual = await importOriginal<typeof import('zustand')>();
  function create(init?: unknown): unknown {
    if (!init) return create;
    const store = actual.create(init as never);
    return Object.assign((select = (state: unknown) => state) => select(store.getState()), store);
  }
  return { ...actual, create };
});

const root = '/workspace';
const path = 'src/example.ts';
const props = { root, path, paneIdx: 0, hasDiff: true, staged: true, onQuote: vi.fn() } as const;
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const failure = (tree: React.ReactNode) => findElement(tree, (el) => el.type === FileLoadError);

function clickRetry(tree: React.ReactNode, text: string) {
  const alert = failure(tree)!;
  const html = renderToStaticMarkup(alert);
  expect(html).toContain('role="alert"');
  expect(html).toContain(text);
  expect(html).not.toContain('sensitive');
  const body = FileLoadError(alert.props as React.ComponentProps<typeof FileLoadError>);
  const button = findElement(body, (el) => el.type === 'button');
  (button!.props.onClick as () => void)();
}

afterEach(() => {
  useSessionStore.setState(useSessionStore.getInitialState(), true);
  useUiStore.setState(useUiStore.getInitialState(), true);
  useWorkspaceStore.setState(useWorkspaceStore.getInitialState(), true);
});

describe('BUG 0058 · 文件和差异读取失败', () => {
  it('外部图片保留路径与只读标识，权限恢复后走原读取通道', async () => {
    const image = '/tmp/example.png';
    const preview: CachedFilePreview = {
      path: image, textContent: '', requestedImage: true, binaryObjectUrl: 'blob:photo',
      totalBytes: 10, isBinary: true, detectedMime: 'image/png', truncated: false, sha256: '', fetchedUnixMs: 1,
    };
    const read = vi.fn().mockRejectedValueOnce(new Error('PERMISSION_DENIED sensitive')).mockImplementation(async () => {
      useWorkspaceStore.setState({ filePreviewCache: { [externalFileCacheKey(image)]: preview } });
      return preview;
    });
    useWorkspaceStore.setState({ readExternalFile: read });
    const pane = mountHookHarness(bridge, FilePreviewSheet, {
      ...props, root: EXTERNAL_WORKSPACE_ROOT, path: image, isExternal: true, mode: 'render',
    });
    await flush();
    const tree = pane.rerender();
    expect(renderToStaticMarkup(tree)).toContain('外部 · 只读');
    expect(renderToStaticMarkup(tree)).toContain(image);
    clickRetry(tree, '当前没有读取权限');
    pane.rerender();
    await flush();
    const recovered = pane.rerender();
    expect(read).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenLastCalledWith(image, { allowImage: true });
    expect(failure(recovered)).toBeNull();
    expect(findElement(recovered, (el) => el.type === 'img')?.props.src).toBe('blob:photo');
    pane.unmount();
  });

  it('后续分页失败保留已读内容，并按追加模式重试', async () => {
    const page: CachedFilePreview = {
      path, textContent: 'first', totalBytes: 10, isBinary: false, detectedMime: 'text/plain',
      truncated: true, sha256: '', fetchedUnixMs: 1, nextOffsetBytes: 5,
    };
    const key = workspaceCacheKey(root, path);
    const read = vi.fn().mockRejectedValueOnce(new Error('sensitive')).mockImplementation(async () => {
      const complete = { ...page, textContent: 'firstlast', truncated: false };
      useWorkspaceStore.setState({ filePreviewCache: { [key]: complete } });
      return complete;
    });
    useWorkspaceStore.setState({ readWorkspaceFile: read, filePreviewCache: { [key]: page } });
    const pane = mountHookHarness(bridge, FilePreviewSheet, { ...props, mode: 'source' });
    const more = findElement(pane.getTree(), (el) => el.type === 'button' && String(el.props.children).includes('继续加载'));
    (more!.props.onClick as () => void)();
    await flush();
    const failed = pane.rerender();
    expect(
      findElement(failed, (el) => el.props?.code === 'first' || el.props?.value === 'first'),
    ).not.toBeNull();
    clickRetry(failed, '无法继续读取文件');
    await flush();
    const recovered = pane.rerender();
    expect(read).toHaveBeenLastCalledWith(root, path, { allowImage: false, append: true });
    expect(
      findElement(recovered, (el) => el.props?.code === 'firstlast' || el.props?.value === 'firstlast'),
    ).not.toBeNull();
    expect(failure(recovered)).toBeNull();
    pane.unmount();
  });

  it.each(['preview', 'git'])('%s 差异重试保留暂存状态，空差异不报错', async (entry) => {
    const diff: FileDiffData = {
      filePath: path, staged: true, unifiedDiff: '', source: 'daemon_rpc', additions: 0, deletions: 0,
      hunkCount: 0, isBinary: false, truncated: false,
    };
    const load = vi.fn().mockRejectedValueOnce(new Error('ENOENT sensitive')).mockImplementation(async () => {
      useWorkspaceStore.setState({ fileDiffCache: { [fileDiffKey(root, path, true)]: diff } });
      return diff;
    });
    useWorkspaceStore.setState({ loadFileDiff: load });
    const sheet = entry === 'git' ? mountHookHarness(bridge, GitDiffSheet, {
      root, files: [{ path, staged: true, status: 'M' }], active: null, moveTo: null, comments: [],
      onActive: vi.fn(), onNavigate: vi.fn(), onComment: vi.fn(), onStage: vi.fn(), writable: false, pendingReview: null,
    }) : null;
    const section = findElement(sheet?.getTree(), (el) => el.props?.file !== undefined && 'mountedInWindow' in el.props);
    const sectionHarness = sheet
      ? mountHookHarness(bridge, section!.type as React.ComponentType<Record<string, unknown>>, section!.props)
      : null;
    const sectionBody = sectionHarness
      ? findElement(sectionHarness.getTree(), (el) => el.props?.file !== undefined && 'conflict' in el.props)
      : null;
    const pane = sectionBody
      ? mountHookHarness(bridge, sectionBody.type as React.ComponentType<Record<string, unknown>>, sectionBody.props)
      : mountHookHarness(bridge, FilePreviewSheet, { ...props, mode: 'diff' });
    await flush();
    clickRetry(pane.rerender(), '未找到文件');
    pane.rerender();
    await flush();
    const recovered = pane.rerender();
    expect(load).toHaveBeenCalledTimes(2);
    expect(load.mock.calls[1].slice(0, 3)).toEqual([root, path, true]);
    expect(failure(recovered)).toBeNull();
    expect(findElement(recovered, (el) => el.type === DiffViewer)?.props.diff).toBe('');
    pane.unmount();
    sectionHarness?.unmount();
    sheet?.unmount();
  });

  it.each(['', 'example'])('文件列表重试保留搜索条件「%s」，空结果不报错', async (fsFilter) => {
    useSessionStore.setState(({ view }) => ({ view: { ...view, session: {
      ...view.session!, workspaceRoot: root, effectiveCwd: root, mountedRepos: [], projectId: '',
    } } }));
    useUiStore.getState().openModuleInPane(0, 'files');
    const load = vi.fn().mockRejectedValueOnce(new Error('sensitive')).mockImplementation(async () => {
      if (!fsFilter) useWorkspaceStore.setState({ directoryCache: { [workspaceCacheKey(root, '')]: [] } });
      return [];
    });
    useWorkspaceStore.setState({
      ensureWorkspaceWatch: vi.fn(), loadWorkspaceGit: vi.fn(), revalidateWorkspaceFiles: vi.fn(),
      loadDirectory: load, completeMention: load,
    });
    const pane = mountHookHarness(bridge, RightFilesPane, {
      paneIdx: 0, pane: { ...useUiStore.getState().panes[0], fsFilter },
    });
    await flush();
    clickRetry(pane.rerender(), fsFilter ? '无法搜索文件' : '无法加载文件列表');
    pane.rerender();
    await flush();
    expect(failure(pane.rerender())).toBeNull();
    expect(load.mock.calls).toEqual(Array(2).fill(fsFilter ? [root, fsFilter, 200] : [root, '']));
    pane.unmount();
  });

  it('超出预览上限不提供无效重试', () => {
    const html = renderToStaticMarkup(<FileLoadError operation="preview" message="file too large" onRetry={vi.fn()} />);
    expect(html).toContain('预览大小上限');
    expect(html).not.toContain('<button');
  });
});

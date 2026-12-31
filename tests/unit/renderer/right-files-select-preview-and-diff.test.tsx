import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DirectoryEntry__Output, SessionSummary__Output } from '@shared/types/index';
import type { HookDispatcher } from './helpers/settings-test-harness';

type ExtendedHookDispatcher = HookDispatcher & {
  useLayoutEffect: typeof React.useLayoutEffect;
};

const hookBridge = vi.hoisted(() => ({ current: null as ExtendedHookDispatcher | null }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useState: ((...args: Parameters<typeof actual.useState>) =>
      hookBridge.current ? hookBridge.current.useState(...args) : actual.useState(...args)) as typeof actual.useState,
    useMemo: ((...args: Parameters<typeof actual.useMemo>) =>
      hookBridge.current ? hookBridge.current.useMemo(...args) : actual.useMemo(...args)) as typeof actual.useMemo,
    useCallback: ((...args: Parameters<typeof actual.useCallback>) =>
      hookBridge.current ? hookBridge.current.useCallback(...args) : actual.useCallback(...args)) as typeof actual.useCallback,
    useRef: ((...args: Parameters<typeof actual.useRef>) =>
      hookBridge.current ? hookBridge.current.useRef(...args) : actual.useRef(...args)) as typeof actual.useRef,
    useEffect: ((...args: Parameters<typeof actual.useEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...args) : actual.useEffect(...args)) as typeof actual.useEffect,
    useLayoutEffect: ((...args: Parameters<typeof actual.useLayoutEffect>) =>
      hookBridge.current ? hookBridge.current.useLayoutEffect(...args) : actual.useLayoutEffect(...args)) as typeof actual.useLayoutEffect,
    useContext: ((...args: Parameters<typeof actual.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...args) : actual.useContext(...args)) as typeof actual.useContext,
  };
  return { ...wrapped, default: wrapped };
});

// Node 环境下用真实 `@headless-tree/core` 的 createTree 走受控 React hooks，避免 node_modules 绕过 react mock。
vi.mock('@headless-tree/react', async () => {
  const { createTree } = await vi.importActual<typeof import('@headless-tree/core')>('@headless-tree/core');
  return {
    useTree: <T,>(config: Parameters<typeof createTree<T>>[0]) => {
      const [holder] = React.useState(() => {
        const instance = createTree<T>(config);
        instance.setMounted(true);
        return { current: instance };
      });
      const [state, setState] = React.useState(() => holder.current.getState());
      holder.current.setConfig((prev) => ({
        ...prev,
        ...config,
        state: { ...state, ...config.state },
        setState: (nextState) => {
          setState(nextState as never);
          config.setState?.(nextState);
        },
      }));
      holder.current.rebuildTree();
      return holder.current;
    },
  };
});

// Node 环境下无真实滚动容器布局，直出全量虚拟项以便验证文件树交互语义。
vi.mock('@tanstack/react-virtual', async () => {
  const actual = await vi.importActual<typeof import('@tanstack/react-virtual')>('@tanstack/react-virtual');
  return {
    ...actual,
    useVirtualizer: (options: { count: number; estimateSize: () => number }) => {
      const size = options.estimateSize();
      return {
        getTotalSize: () => options.count * size,
        getVirtualItems: () =>
          Array.from({ length: options.count }, (_, index) => ({
            index,
            start: index * size,
            size,
            key: index,
          })),
        measure: () => {},
        scrollToIndex: () => {},
      };
    },
  };
});

// Node 环境下代理 zustand.create 令组件渲染直读最新 store 状态。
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

import { SafeMarkdownImage, type SafeMarkdownImageProps } from '@/components/markdown';
import { FileTree } from '@/components/ui/file-tree';
import { TimelineStep } from '@/features/chat-timeline/TimelineStep';
import { LinkHoverCard } from '@/features/link-preview';
import { RightFilesPane } from '@/features/right-side/RightFilesPane';
import {
  FILE_GIT_STATUS_META,
  FileGitStatusBadge,
  normalizeFileGitStatus,
} from '@/features/right-side/files/FileGitStatusBadge';
import { FilePreviewSheet } from '@/features/right-side/files/FilePreviewSheet';
import {
  setSimulatedRuntimeOverride,
  setVerdorClientForTests,
} from '@/platform/runtime';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import {
  EXTERNAL_WORKSPACE_ROOT,
  externalFileCacheKey,
  useWorkspaceStore,
  workspaceCacheKey,
} from '@/stores/workspace.store';
import { findElement } from './helpers/settings-test-harness';

const ROOT = '/fixture/verdor-files';

function makeEntry(
  path: string,
  options: { isDir?: boolean; gitStatus?: string; isIgnored?: boolean } = {},
): DirectoryEntry__Output {
  return {
    path,
    name: path.split('/').at(-1) ?? path,
    isDir: options.isDir ?? false,
    isIgnored: options.isIgnored ?? false,
    sizeBytes: '256',
    modTimeUnixMs: '1700000000',
    gitStatus: options.gitStatus ?? '',
  };
}

function findAllElements(
  node: React.ReactNode,
  predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
): Array<React.ReactElement<Record<string, unknown>>> {
  const hits: Array<React.ReactElement<Record<string, unknown>>> = [];
  const visit = (current: React.ReactNode): void => {
    if (!current || typeof current !== 'object') return;
    if (Array.isArray(current)) {
      for (const child of current) visit(child);
      return;
    }
    const el = current as React.ReactElement<Record<string, unknown>>;
    if (predicate(el)) hits.push(el);
    visit(el.props?.children as React.ReactNode);
  };
  visit(node);
  return hits;
}

interface SimpleHookSlot {
  readonly kind: 'state' | 'memo' | 'callback' | 'ref' | 'effect' | 'layout';
  value: unknown;
  deps?: readonly unknown[];
}

function mountSimpleComponent<P extends object>(
  component: React.ComponentType<P>,
  initialProps: P,
  options: { runEffects?: boolean } = {},
) {
  const renderComponent = (
    typeof component === 'function'
      ? component
      : (component as unknown as { type: React.FC<P> }).type
  ) as React.FC<P>;
  const slots: SimpleHookSlot[] = [];
  let mounted = false;
  let currentProps = initialProps;
  let lastTree: React.ReactNode = null;

  const depsChanged = (prev?: readonly unknown[], next?: readonly unknown[]) => {
    if (!prev || !next || prev.length !== next.length) return true;
    for (let i = 0; i < prev.length; i += 1) {
      if (!Object.is(prev[i], next[i])) return true;
    }
    return false;
  };

  const cleanups: Array<() => void> = [];
  const render = (nextProps?: P) => {
    if (nextProps !== undefined) currentProps = nextProps;
    let cursor = 0;
    const pendingEffects: Array<{ slot: SimpleHookSlot; fn: () => void | (() => void) }> = [];

    const assertSlot = (kind: SimpleHookSlot['kind']): SimpleHookSlot => {
      const idx = cursor++;
      if (!mounted) {
        const slot: SimpleHookSlot = { kind, value: undefined };
        slots.push(slot);
        return slot;
      }
      const existing = slots[idx];
      if (!existing || existing.kind !== kind) {
        throw new Error(`Hook order mismatch at ${idx}: expected ${existing?.kind}, got ${kind}`);
      }
      return existing;
    };

    hookBridge.current = {
      useState: ((init?: unknown) => {
        const slot = assertSlot('state');
        if (!mounted) slot.value = typeof init === 'function' ? (init as () => unknown)() : init;
        const setState = (updater: unknown) => {
          slot.value =
            typeof updater === 'function'
              ? (updater as (prev: unknown) => unknown)(slot.value)
              : updater;
        };
        return [slot.value, setState] as never;
      }) as typeof React.useState,
      useMemo: ((factory: () => unknown, deps?: readonly unknown[]) => {
        const slot = assertSlot('memo');
        if (!mounted || depsChanged(slot.deps, deps)) {
          slot.value = factory();
          slot.deps = deps;
        }
        return slot.value as never;
      }) as typeof React.useMemo,
      useCallback: ((fn: unknown, deps?: readonly unknown[]) => {
        const slot = assertSlot('callback');
        if (!mounted || depsChanged(slot.deps, deps)) {
          slot.value = fn;
          slot.deps = deps;
        }
        return slot.value as never;
      }) as typeof React.useCallback,
      useRef: ((init: unknown) => {
        const slot = assertSlot('ref');
        if (!mounted) slot.value = { current: init };
        return slot.value as never;
      }) as typeof React.useRef,
      useEffect: ((effect: () => void | (() => void), deps?: readonly unknown[]) => {
        const slot = assertSlot('effect');
        if (!mounted || depsChanged(slot.deps, deps)) {
          slot.deps = deps;
          if (options.runEffects) pendingEffects.push({ slot, fn: effect });
        }
      }) as typeof React.useEffect,
      useLayoutEffect: ((effect: () => void | (() => void), deps?: readonly unknown[]) => {
        const slot = assertSlot('layout');
        if (!mounted || depsChanged(slot.deps, deps)) {
          slot.deps = deps;
          pendingEffects.push({ slot, fn: effect });
        }
      }) as typeof React.useLayoutEffect,
      useContext: ((ctx: React.Context<unknown>) =>
        (ctx as unknown as { _currentValue?: unknown })._currentValue) as typeof React.useContext,
    };

    try {
      lastTree = renderComponent(currentProps) as React.ReactNode;
      mounted = true;
    } finally {
      hookBridge.current = null;
    }
    for (const entry of pendingEffects) {
      if (typeof entry.slot.value === 'function') {
        (entry.slot.value as () => void)();
      }
      const cleanup = entry.fn();
      entry.slot.value = typeof cleanup === 'function' ? cleanup : undefined;
      if (typeof cleanup === 'function') cleanups.push(cleanup);
    }
    return lastTree;
  };

  const unmount = () => {
    for (const slot of slots) {
      if ((slot.kind === 'effect' || slot.kind === 'layout') && typeof slot.value === 'function') {
        (slot.value as () => void)();
        slot.value = undefined;
      }
    }
  };

  return { render, unmount, getTree: () => lastTree };
}

function makeFakeMouseEvent() {
  const stopPropagation = vi.fn();
  return {
    stopPropagation,
    ctrlKey: false,
    shiftKey: false,
    metaKey: false,
    target: null,
  } as unknown as React.MouseEvent<HTMLElement> & { stopPropagation: ReturnType<typeof vi.fn> };
}

function seedActiveSession() {
  const summary = {
    sessionId: 'sess-files-test',
    title: '文件预览联调',
    workspaceRoot: ROOT,
    effectiveCwd: ROOT,
    worktreePath: '',
    worktreeBranch: '',
    harnessKind: 'HARNESS_KIND_PI',
    harnessCapabilities: null,
    externalSessionId: '',
    instructionMeta: null,
    latestSeq: '0',
    activeTurnId: '',
    turnStatus: 'TURN_STATUS_UNSPECIFIED',
    createdUnixMs: '1700000000',
    updatedUnixMs: '1700000000',
    modelProvider: '',
    modelId: '',
    undoCount: 0,
    projectId: '',
    projectHash: '',
    mountedRepos: [],
    parentSessionId: '',
    subsessionDepth: 0,
    subsessionState: '',
    spawnPurpose: '',
    configOptions: [],
    tags: [],
    lastReadSeq: '0',
    pendingContextDeltaCount: 0,
    pinned: false,
  } as unknown as SessionSummary__Output;
  useSessionStore.setState((prev) => ({
    ...prev,
    view: {
      ...prev.view,
      session: summary,
    },
  }));
  useUiStore.getState().openModuleInPane(0, 'files');
}

afterEach(() => {
  hookBridge.current = null;
  setVerdorClientForTests(null);
  setSimulatedRuntimeOverride(null);
  useWorkspaceStore.getState().reset();
  useUiStore.getState().reset();
  useProjectStore.getState().reset();
  useSessionStore.getState().reset();
  vi.restoreAllMocks();
});

describe('FileGitStatusBadge · 无边框正方形语义状态标签与事件隔离', () => {
  it('准确归一化 M/A/??(A)/D/R/C，渲染严格正方形无外圈边框的语义底色块', () => {
    expect(normalizeFileGitStatus('M')).toBe('M');
    expect(normalizeFileGitStatus('.M')).toBe('M');
    expect(normalizeFileGitStatus('A.')).toBe('A');
    expect(normalizeFileGitStatus('??')).toBe('A');
    expect(normalizeFileGitStatus('D')).toBe('D');
    expect(normalizeFileGitStatus('R.')).toBe('R');
    expect(normalizeFileGitStatus('UU')).toBe('C');
    expect(normalizeFileGitStatus('T.')).toBe('M');
    expect(normalizeFileGitStatus('')).toBeNull();

    const cases: Array<[string, keyof typeof FILE_GIT_STATUS_META, string]> = [
      ['M', 'M', 'bg-amber/14 text-amber'],
      ['A.', 'A', 'bg-emphasis/14 text-emphasis'],
      ['??', 'A', 'bg-emphasis/14 text-emphasis'],
      ['D', 'D', 'bg-destructive/14 text-destructive'],
      ['R', 'R', 'bg-review/14 text-review'],
      ['UU', 'C', 'bg-amber/22 text-amber font-semibold'],
    ];

    for (const [raw, code, expectedTokens] of cases) {
      const interactiveHtml = renderToStaticMarkup(
        <FileGitStatusBadge status={raw} filePath="src/app.ts" onClick={() => {}} />,
      );
      expect(interactiveHtml).toContain('<button');
      expect(interactiveHtml).toContain('data-slot="file-git-status-diff-btn"');
      expect(interactiveHtml).toContain(`data-git-status="${code}"`);
      expect(interactiveHtml).toContain('size-[18px]');
      expect(interactiveHtml).not.toContain('border');
      expect(interactiveHtml).toContain(expectedTokens);
      expect(interactiveHtml).toContain(`查看变更对比（${FILE_GIT_STATUS_META[code].label}）`);
      expect(interactiveHtml).not.toContain('??');

      const readonlyHtml = renderToStaticMarkup(<FileGitStatusBadge status={raw} />);
      expect(readonlyHtml).toContain('<span');
      expect(readonlyHtml).toContain('data-slot="file-git-status-badge"');
      expect(readonlyHtml).toContain('size-[18px]');
      expect(readonlyHtml).not.toContain('border');
      expect(readonlyHtml).toContain('aria-hidden="true"');
      expect(readonlyHtml).not.toContain('<button');
      expect(readonlyHtml).not.toContain('cursor-pointer');
    }
  });

  it('可点击胶囊在 click / pointerDown / mouseDown 均阻断冒泡并触发回调', () => {
    const onClick = vi.fn();
    const element = FileGitStatusBadge({
      status: '??',
      filePath: 'src/new.ts',
      onClick,
    }) as React.ReactElement<Record<string, unknown>>;

    const clickEv = makeFakeMouseEvent();
    const pointerEv = makeFakeMouseEvent();
    const mouseEv = makeFakeMouseEvent();

    (element.props.onPointerDown as (e: unknown) => void)(pointerEv);
    (element.props.onMouseDown as (e: unknown) => void)(mouseEv);
    (element.props.onClick as (e: unknown) => void)(clickEv);

    expect(pointerEv.stopPropagation).toHaveBeenCalledOnce();
    expect(mouseEv.stopPropagation).toHaveBeenCalledOnce();
    expect(clickEv.stopPropagation).toHaveBeenCalledOnce();
    expect(onClick).toHaveBeenCalledOnce();
  });
});

describe('FileTree · 单击直开与右侧 Diff 胶囊独立交互', () => {
  it('单击文件行立即触发 onOpen；点击右侧 Diff 胶囊仅触发 onOpenDiff；目录行仅展开不弹 Diff', () => {
    const onOpen = vi.fn();
    const onOpenDiff = vi.fn();
    const onExpandedChange = vi.fn();

    const directories = {
      '': [
        makeEntry('src', { isDir: true, gitStatus: 'M' }),
        makeEntry('README.md', { gitStatus: 'M' }),
        makeEntry('new-file.ts', { gitStatus: '??' }),
      ],
    };

    const harness = mountSimpleComponent(FileTree, {
      directories,
      expanded: [],
      selectedPath: null,
      onExpandedChange,
      onOpen,
      onOpenDiff,
    });
    const tree = harness.render();

    const rows = findAllElements(tree, (el) => el.props['data-slot'] === 'file-tree-row');
    expect(rows.map((row) => row.props['data-entry-path'])).toEqual([
      'src',
      'new-file.ts',
      'README.md',
    ]);

    // 1. 单击文件行左主区应立即调用一次 onOpen，不触发 onOpenDiff
    const readmeRow = rows.find((row) => row.props['data-entry-path'] === 'README.md')!;
    (readmeRow.props.onClick as (e: unknown) => void)(makeFakeMouseEvent());
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenLastCalledWith(expect.objectContaining({ path: 'README.md' }));
    expect(onOpenDiff).not.toHaveBeenCalled();

    // 2. 点击未跟踪文件行右侧 Diff 胶囊仅触发 onOpenDiff，不覆写触发 onOpen
    const newFileRow = rows.find((row) => row.props['data-entry-path'] === 'new-file.ts')!;
    const newFileBadgeEl = findElement(newFileRow, (el) => el.type === FileGitStatusBadge)!;
    expect(newFileBadgeEl.props.status).toBe('??');
    expect(typeof newFileBadgeEl.props.onClick).toBe('function');
    (newFileBadgeEl.props.onClick as (e: unknown) => void)(makeFakeMouseEvent());
    expect(onOpenDiff).toHaveBeenCalledTimes(1);
    expect(onOpenDiff).toHaveBeenLastCalledWith(expect.objectContaining({ path: 'new-file.ts' }));
    expect(onOpen).toHaveBeenCalledTimes(1);

    // 3. 目录行单击仅触发 onExpandedChange，目录行状态胶囊不绑定 onClick（不弹出 Diff）
    const dirRow = rows.find((row) => row.props['data-entry-path'] === 'src')!;
    const dirBadgeEl = findElement(dirRow, (el) => el.type === FileGitStatusBadge)!;
    expect(dirBadgeEl.props.status).toBe('M');
    expect(dirBadgeEl.props.onClick).toBeUndefined();
    (dirRow.props.onClick as (e: unknown) => void)(makeFakeMouseEvent());
    expect(onExpandedChange).toHaveBeenCalledWith(['src']);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpenDiff).toHaveBeenCalledTimes(1);
  });
});

describe('RightFilesPane · 双通路预览路由、hasDiff 兜底与搜索扁平列表一致', () => {
  it('按后缀自动切 source/render，点击 Diff 胶囊直达 diff 并在 gitStatus 未返回时通过树条目兜底 hasDiff', () => {
    seedActiveSession();
    useWorkspaceStore.setState((prev) => ({
      ...prev,
      directoryCache: {
        [workspaceCacheKey(ROOT, '')]: [
          makeEntry('src/index.ts', { gitStatus: 'M' }),
          makeEntry('docs/guide.md', { gitStatus: '' }),
          makeEntry('assets/logo.svg', { gitStatus: '' }),
          makeEntry('assets/cover.png', { gitStatus: '' }),
          makeEntry('scratch.ts', { gitStatus: '??' }),
        ],
      },
      // 刻意不填 gitStatusByRoot，模拟切工作区首帧 gitStatus 尚未返回
      gitStatusByRoot: {},
    }));

    const harness = mountSimpleComponent(RightFilesPane, {
      paneIdx: 0,
      pane: useUiStore.getState().panes[0],
    });
    const tree = harness.render();
    const fileTreeEl = findElement(tree, (el) => el.type === FileTree)!;
    const onOpen = fileTreeEl.props.onOpen as (entry: DirectoryEntry__Output) => void;
    const onOpenDiff = fileTreeEl.props.onOpenDiff as (entry: DirectoryEntry__Output) => void;

    // 单击普通源码文件 -> source
    onOpen(makeEntry('src/index.ts', { gitStatus: 'M' }));
    expect(useUiStore.getState().panes[0]).toMatchObject({
      sheetOpen: true,
      selectedItemPath: 'src/index.ts',
      fsViewMode: 'source',
    });

    // 单击可渲染文件（.md / .svg / .png）-> render
    for (const renderable of ['docs/guide.md', 'assets/logo.svg', 'assets/cover.png']) {
      onOpen(makeEntry(renderable));
      expect(useUiStore.getState().panes[0]).toMatchObject({
        sheetOpen: true,
        selectedItemPath: renderable,
        fsViewMode: 'render',
      });
    }

    // 点击未跟踪文件右侧 Diff 胶囊 -> 直达 diff，且 FilePreviewSheet 拿到 hasDiff=true、staged=false
    onOpenDiff(makeEntry('scratch.ts', { gitStatus: '??' }));
    expect(useUiStore.getState().panes[0]).toMatchObject({
      sheetOpen: true,
      selectedItemPath: 'scratch.ts',
      fsViewMode: 'diff',
    });

    const sheetTree = harness.render({
      paneIdx: 0,
      pane: useUiStore.getState().panes[0],
    });
    const sheetEl = findElement(sheetTree, (el) => el.type === FilePreviewSheet)!;
    expect(sheetEl.props).toMatchObject({
      path: 'scratch.ts',
      mode: 'diff',
      hasDiff: true,
      staged: false,
    });

    // gitStatus 就绪且为纯已暂存新增（A.）时，统一 HEAD ↔ Worktree 视图归并传 staged=false
    useWorkspaceStore.setState((prev) => ({
      ...prev,
      gitStatusByRoot: {
        [ROOT]: {
          isGitRepo: true,
          branch: 'master',
          headCommit: 'abc123',
          dirty: true,
          ahead: 0,
          behind: 0,
          unpushedCommits: [],
          changes: [{
            path: 'staged-only.ts', oldPath: '', status: 'A.', staged: true,
            additions: 0, deletions: 0, hasStats: false, isBinary: false,
            stagedAdditions: 0, stagedDeletions: 0, hasStagedStats: false, stagedIsBinary: false,
          }],
        },
      },
    }));
    onOpenDiff(makeEntry('staged-only.ts', { gitStatus: 'A' }));
    const stagedTree = harness.render({
      paneIdx: 0,
      pane: useUiStore.getState().panes[0],
    });
    const stagedSheetEl = findElement(stagedTree, (el) => el.type === FilePreviewSheet)!;
    expect(stagedSheetEl.props).toMatchObject({
      path: 'staged-only.ts',
      mode: 'diff',
      hasDiff: true,
      staged: false,
    });
  });

  it('搜索扁平列表同步展示 Diff Label 胶囊并支持点击直达 Diff', () => {
    seedActiveSession();
    useUiStore.getState().setPaneFsFilter(0, 'guide');
    useWorkspaceStore.setState((prev) => ({
      ...prev,
      gitStatusByRoot: {
        [ROOT]: {
          isGitRepo: true,
          branch: 'master',
          headCommit: 'abc123',
          dirty: true,
          ahead: 0,
          behind: 0,
          unpushedCommits: [],
          changes: [{
            path: 'docs/guide.md', oldPath: '', status: '.M', staged: false,
            additions: 0, deletions: 0, hasStats: false, isBinary: false,
            stagedAdditions: 0, stagedDeletions: 0, hasStagedStats: false, stagedIsBinary: false,
          }],
        },
      },
      mentionsCache: {
        [`${ROOT}::guide::200`]: [
          { path: 'docs/guide.md', label: 'guide.md', score: 1, kind: 'file' },
        ],
      },
    }));

    const harness = mountSimpleComponent(
      RightFilesPane,
      {
        paneIdx: 0,
        pane: useUiStore.getState().panes[0],
      },
      { runEffects: true },
    );

    // 第 1 次渲染执行 effect 将 searchCached 同步写入 found；第 2 次渲染呈现树形搜索结果（BUG 0139）
    harness.render();
    const searchTreeRoot = harness.render({
      paneIdx: 0,
      pane: useUiStore.getState().panes[0],
    });
    const searchTree = findElement(
      searchTreeRoot,
      (el) => el.props['data-slot'] === 'right-files-search-tree',
    )!;
    expect(searchTree).toBeTruthy();

    const treeEl = findElement(searchTree, (el) => el.type === FileTree)!;
    expect(treeEl).toBeTruthy();
    expect(treeEl.props.expanded).toContain('docs');
    const treeDirs = treeEl.props.directories as Record<string, readonly DirectoryEntry__Output[]>;
    expect(treeDirs.docs).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'guide.md', path: 'docs/guide.md', isDir: false })]),
    );

    // 左区点击打开 Markdown 渲染视图
    (treeEl.props.onOpen as (entry: DirectoryEntry__Output) => void)({
      name: 'guide.md',
      path: 'docs/guide.md',
      isDir: false,
      sizeBytes: '0',
      modTimeUnixMs: '0',
      isIgnored: false,
      gitStatus: '',
    });
    expect(useUiStore.getState().panes[0]).toMatchObject({
      sheetOpen: true,
      selectedItemPath: 'docs/guide.md',
      fsViewMode: 'render',
    });

    // 右区 Diff Label 胶囊直达 Diff 视图
    const gitStatusMap = treeEl.props.gitStatusByPath as ReadonlyMap<string, string>;
    expect(gitStatusMap.get('docs/guide.md')).toBe('.M');
    (treeEl.props.onOpenDiff as (entry: DirectoryEntry__Output) => void)({
      name: 'guide.md',
      path: 'docs/guide.md',
      isDir: false,
      sizeBytes: '0',
      modTimeUnixMs: '0',
      isIgnored: false,
      gitStatus: '.M',
    });
    expect(useUiStore.getState().panes[0]).toMatchObject({
      sheetOpen: true,
      selectedItemPath: 'docs/guide.md',
      fsViewMode: 'diff',
    });
  });

  it('FileTree 支持双击固定（onPin），且多文件标签栏实现单击预览替换、双击固定与关闭回退', async () => {
    seedActiveSession();
    const { RightSideCardHeader } = await import('@/features/right-side/RightSideCardHeader');

    // 1. FileTree 双击文件行触发 onPin，且按钮区域双击不误触发
    const onOpen = vi.fn();
    const onPin = vi.fn();
    const treeHarness = mountSimpleComponent(FileTree, {
      directories: {
        '': [
          makeEntry('a/index.ts'),
          makeEntry('b/index.ts'),
          makeEntry('README.md'),
        ],
      },
      expanded: [],
      selectedPath: null,
      onExpandedChange: vi.fn(),
      onOpen,
      onPin,
    });
    const treeEl = treeHarness.render();
    const readmeRow = findAllElements(treeEl, (el) => el.props['data-slot'] === 'file-tree-row')
      .find((row) => row.props['data-entry-path'] === 'README.md')!;
    (readmeRow.props.onDoubleClick as (e: unknown) => void)(makeFakeMouseEvent());
    expect(onPin).toHaveBeenCalledOnce();
    expect(onPin).toHaveBeenLastCalledWith(expect.objectContaining({ path: 'README.md' }));

    // 2. 单击打开临时预览标签 -> 再次单击另一个未固定文件时原地替换预览槽位
    const ui = useUiStore.getState();
    ui.openFileTabInPane(0, ROOT, 'a/index.ts', { mode: 'source' });
    expect(useUiStore.getState().panes[0].openFileTabs).toEqual([
      { root: ROOT, path: 'a/index.ts', pinned: false, mode: 'source' },
    ]);

    ui.openFileTabInPane(0, ROOT, 'README.md', { mode: 'render' });
    expect(useUiStore.getState().panes[0].openFileTabs).toEqual([
      { root: ROOT, path: 'README.md', pinned: false, mode: 'render' },
    ]);

    // 3. 双击固定后不再被后续单击替换，形成多文件并排标签并记住各自视图模式
    ui.pinFileTabInPane(0, ROOT, 'README.md');
    ui.openFileTabInPane(0, ROOT, 'a/index.ts', { pinned: true, mode: 'diff' });
    ui.openFileTabInPane(0, ROOT, 'b/index.ts', { pinned: false, mode: 'source' });
    expect(useUiStore.getState().panes[0].openFileTabs).toEqual([
      { root: ROOT, path: 'README.md', pinned: true, mode: 'render' },
      { root: ROOT, path: 'a/index.ts', pinned: true, mode: 'diff' },
      { root: ROOT, path: 'b/index.ts', pinned: false, mode: 'source' },
    ]);

    // 4. RightSideCardHeader 在红框处渲染多文件标签栏：固定态正体、预览态斜体，且同名 index.ts 显示目录消歧
    const headerHtml = renderToStaticMarkup(
      React.createElement(RightSideCardHeader, {
        paneIdx: 0,
        pane: useUiStore.getState().panes[0],
        effectiveActiveTab: 'files',
        registeredPluginSlots: [],
        activePluginSlot: null,
        isMobileViewport: false,
        isMobileFullscreenSheet: false,
        headerTitleRef: React.createRef<HTMLDivElement | null>(),
      }),
    );
    expect(headerHtml).toContain('data-slot="files-open-tabs-bar"');
    expect(headerHtml).toContain('data-file-path="README.md" data-pinned="true"');
    expect(headerHtml).toContain('data-file-path="b/index.ts" data-pinned="false"');
    expect(headerHtml).toContain('italic');

    // 5. 切回已固定标签自动恢复各自模式，关闭当前标签切至相邻标签，全部关闭自动合拢 Sheet
    ui.activateFileTabInPane(0, ROOT, 'a/index.ts');
    expect(useUiStore.getState().panes[0]).toMatchObject({
      selectedItemPath: 'a/index.ts',
      fsViewMode: 'diff',
    });
    ui.closeFileTabInPane(0, ROOT, 'a/index.ts');
    expect(useUiStore.getState().panes[0]).toMatchObject({
      sheetOpen: true,
      selectedItemPath: 'b/index.ts',
      fsViewMode: 'source',
    });
    ui.closeFileTabInPane(0, ROOT, 'b/index.ts');
    ui.closeFileTabInPane(0, ROOT, 'README.md');
    expect(useUiStore.getState().panes[0]).toMatchObject({
      sheetOpen: false,
      selectedItemPath: null,
      openFileTabs: [],
    });
  });

  it('BUG 0026 · 0 挂载与切挂载外部临时标签、分页续读、Electron 选文件/拖拽及零 watch/diff 边界', async () => {
    const { RightSideCardHeader } = await import('@/features/right-side/RightSideCardHeader');
    const externalPath = '/Users/xiaolfeng/notes/outside.md';
    const watchSpy = vi.fn();
    const diffSpy = vi.fn();
    const readExternalSpy = vi
      .fn()
      .mockResolvedValueOnce({
        textContent: '# 第一页\n',
        binaryData: new Uint8Array(),
        detectedMime: 'text/markdown',
        totalBytes: 24,
        truncated: true,
        isBinary: false,
        sha256: 'sha-ext-page',
        resolvedPath: '/Users/xiaolfeng/notes/outside.md',
      })
      .mockResolvedValueOnce({
        textContent: '![插图](./cover.png)\n',
        binaryData: new Uint8Array(),
        detectedMime: 'text/markdown',
        totalBytes: 24,
        truncated: false,
        isBinary: false,
        sha256: 'sha-ext-page',
        resolvedPath: '/Users/xiaolfeng/notes/outside.md',
      });
    const selectFileSpy = vi.fn().mockResolvedValue('/tmp/picked-note.txt');

    setSimulatedRuntimeOverride('electron');
    setVerdorClientForTests({
      readExternalFile: readExternalSpy,
      watchWorkspaceDirs: watchSpy,
      getFileDiff: diffSpy,
      selectFile: selectFileSpy,
      getPathForFile: (file: { readonly name?: string }) =>
        file?.name === 'dropped.md' ? '/tmp/dropped.md' : '',
      updatePreferences: vi.fn().mockResolvedValue(undefined),
    } as never);

    // 1. 0 挂载态打开外部文件 -> store 按 UTF-8 分页读取 + 0 watch/diff 调用
    useWorkspaceStore.getState().openRightSideForFile(externalPath, 0);
    await useWorkspaceStore.getState().readExternalFile(externalPath);
    expect(useWorkspaceStore.getState().filePreviewCache[externalFileCacheKey(externalPath)]).toMatchObject({
      textContent: '# 第一页\n',
      truncated: true,
      resolvedPath: '/Users/xiaolfeng/notes/outside.md',
    });
    await useWorkspaceStore.getState().readExternalFile(externalPath, { append: true });
    expect(useWorkspaceStore.getState().filePreviewCache[externalFileCacheKey(externalPath)]).toMatchObject({
      textContent: '# 第一页\n![插图](./cover.png)\n',
      truncated: false,
    });
    expect(watchSpy).not.toHaveBeenCalled();
    expect(diffSpy).not.toHaveBeenCalled();

    // 2. 0 挂载态渲染 RightFilesPane + FilePreviewSheet：直出外部内容与「外部 · 只读」徽标（非空态占位），Electron 显示「打开外部文件」
    useUiStore.getState().setPaneFsViewMode(0, 'render');
    const zeroMountHarness = mountSimpleComponent(RightFilesPane, {
      paneIdx: 0,
      pane: useUiStore.getState().panes[0],
    });
    const zeroMountTree = zeroMountHarness.render();
    const previewSheetEl = findElement(zeroMountTree, (el) => el.type === FilePreviewSheet);
    expect(previewSheetEl).toBeTruthy();
    expect(previewSheetEl?.props).toMatchObject({
      root: EXTERNAL_WORKSPACE_ROOT,
      path: externalPath,
      isExternal: true,
      hasDiff: false,
    });
    expect(findElement(zeroMountTree, (el) => el.props['data-slot'] === 'right-files-sheet-empty')).toBeNull();

    const sheetHtml = renderToStaticMarkup(
      React.createElement(FilePreviewSheet, {
        root: EXTERNAL_WORKSPACE_ROOT,
        path: externalPath,
        isExternal: true,
        paneIdx: 0,
        mode: 'render',
        hasDiff: false,
        staged: false,
        onQuote: vi.fn(),
      }),
    );
    expect(sheetHtml).toContain('data-slot="file-preview-external-badge"');
    expect(sheetHtml).toContain('外部 · 只读');
    expect(sheetHtml).toContain('第一页');

    // Electron 运行时显示主动选文件入口并触发打开；切换 Web 运行时自动隐藏
    const pickBtn = findElement(
      zeroMountTree,
      (el) => el.props['data-slot'] === 'files-open-external-btn',
    );
    expect(pickBtn).toBeTruthy();
    await (pickBtn!.props.onClick as () => Promise<void>)();
    expect(selectFileSpy).toHaveBeenCalledOnce();
    expect(useUiStore.getState().panes[0].selectedItemPath).toBe('/tmp/picked-note.txt');

    // 拖拽本地文件 -> getPathForFile 解析后打开外部预览；空路径给出诚实 info Toast
    const paneRoot = findElement(zeroMountTree, (el) => el.props['data-slot'] === 'right-files-pane')!;
    (paneRoot.props.onDrop as (e: unknown) => void)({
      preventDefault: vi.fn(),
      dataTransfer: { files: [{ name: 'dropped.md' }] },
    });
    expect(useUiStore.getState().panes[0].selectedItemPath).toBe('/tmp/dropped.md');

    (paneRoot.props.onDrop as (e: unknown) => void)({
      preventDefault: vi.fn(),
      dataTransfer: { files: [{ name: 'web-blob.md' }] },
    });
    expect(
      useUiStore.getState().toasts.some((t) => t.level === 'info' && t.message.includes('本机路径')),
    ).toBe(true);

    setSimulatedRuntimeOverride('web');
    const webHarness = mountSimpleComponent(RightFilesPane, {
      paneIdx: 0,
      pane: useUiStore.getState().panes[0],
    });
    const webTree = webHarness.render();
    expect(findElement(webTree, (el) => el.props['data-slot'] === 'files-open-external-btn')).toBeNull();
    expect(findElement(webTree, (el) => el.props['data-slot'] === 'unmounted-open-external-file-btn')).toBeNull();
    setSimulatedRuntimeOverride('electron');
    setVerdorClientForTests({
      readExternalFile: readExternalSpy,
      watchWorkspaceDirs: watchSpy,
      getFileDiff: diffSpy,
      selectFile: selectFileSpy,
      getPathForFile: (file: { readonly name?: string }) =>
        file?.name === 'dropped.md' ? '/tmp/dropped.md' : '',
      updatePreferences: vi.fn().mockResolvedValue(undefined),
    } as never);

    // 3. 切入挂载仓库后，RightSideCardHeader 仍保留外部标签及「外部」语义角标
    seedActiveSession();
    const headerHtml = renderToStaticMarkup(
      React.createElement(RightSideCardHeader, {
        paneIdx: 0,
        pane: useUiStore.getState().panes[0],
        effectiveActiveTab: 'files',
        registeredPluginSlots: [],
        activePluginSlot: null,
        isMobileViewport: false,
        isMobileFullscreenSheet: false,
        headerTitleRef: React.createRef<HTMLDivElement | null>(),
      }),
    );
    expect(headerHtml).toContain('data-slot="files-open-tab-external-badge"');
    expect(headerHtml).toContain('data-external="true"');

    // 4. 混合标签关闭外部标签时回退到可见工作区标签（不塌陷 Sheet），从外部预览切向 git 时清空外部 selectedItemPath
    useUiStore.getState().openFileTabInPane(0, ROOT, 'src/app.ts', { pinned: true, mode: 'source' });
    useUiStore.getState().activateFileTabInPane(0, EXTERNAL_WORKSPACE_ROOT, '/tmp/dropped.md');
    expect(useUiStore.getState().panes[0].selectedItemPath).toBe('/tmp/dropped.md');

    useUiStore.getState().closeFileTabInPane(0, EXTERNAL_WORKSPACE_ROOT, '/tmp/dropped.md', {
      activeRoot: ROOT,
    });
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(true);
    expect(useUiStore.getState().panes[0].selectedItemPath).toBe('src/app.ts');

    // 切向 git 前先打开外部标签：切至 git 时清空 selectedItemPath 并关闭外部预览 Sheet
    useUiStore.getState().openFileTabInPane(0, EXTERNAL_WORKSPACE_ROOT, '/tmp/picked-note.txt', {
      isExternal: true,
    });
    useUiStore.getState().openModuleInPane(0, 'git');
    expect(useUiStore.getState().panes[0]).toMatchObject({
      activeTab: 'git',
      sheetOpen: false,
      selectedItemPath: null,
    });

    // 5. ~/ 路径通过 readExternalFile 返回 resolvedPath 后同步归一化并去重 Tab 与缓存
    useUiStore.getState().openModuleInPane(0, 'files');
    const canonicalExternal = '/Users/xiaolfeng/notes/canonical.md';
    readExternalSpy.mockResolvedValueOnce({
      textContent: '# Canonical',
      binaryData: new Uint8Array(),
      detectedMime: 'text/markdown',
      totalBytes: 11,
      truncated: false,
      isBinary: false,
      sha256: 'sha-canon',
      resolvedPath: canonicalExternal,
    });
    useWorkspaceStore.getState().openRightSideForFile(canonicalExternal, 0);
    useUiStore.getState().pinFileTabInPane(0, EXTERNAL_WORKSPACE_ROOT, canonicalExternal);
    useWorkspaceStore.getState().openRightSideForFile('~/notes/canonical.md', 0);
    await useWorkspaceStore.getState().readExternalFile('~/notes/canonical.md');
    expect(useUiStore.getState().panes[0].selectedItemPath).toBe(canonicalExternal);
    expect(
      useUiStore
        .getState()
        .panes[0].openFileTabs.filter((t) => t.root === EXTERNAL_WORKSPACE_ROOT),
    ).toEqual([
      expect.objectContaining({
        root: EXTERNAL_WORKSPACE_ROOT,
        path: canonicalExternal,
        pinned: true,
        isExternal: true,
      }),
    ]);
    expect(useWorkspaceStore.getState().filePreviewCache[externalFileCacheKey('~/notes/canonical.md')]).toBeUndefined();
    expect(useWorkspaceStore.getState().filePreviewCache[externalFileCacheKey(canonicalExternal)]?.textContent).toBe(
      '# Canonical',
    );
  });

  it('BUG 0026 · TimelineStep 外部文件 edit 点击平滑回退外部预览；SafeMarkdownImage 外部加载并正确 revokeObjectURL', async () => {
    // 1. TimelineStep edit 步骤指向仓库外路径时，点击降级到 openRightSideForFile（绝不弹 Diff 越界错误）
    seedActiveSession();
    useWorkspaceStore.setState({ workspaceRoot: ROOT });
    const editStepHarness = mountSimpleComponent(TimelineStep, {
      step: {
        kind: 'tool_call',
        item: {
          id: 'tool-ext-edit',
          kind: 'tool_call',
          turnId: 'turn-ext-edit',
          toolCallId: 'tc-ext-edit',
          toolName: 'edit_file',
          inputJson: '{}',
          status: 'completed',
          isError: false,
          output: '',
          timestampUnixMs: 1,
          diffStats: { added: 3, removed: 1 },
          activity: {
            verb: 'edit',
            verbLabel: { active: '正在编辑', done: '已编辑' },
            target: '/Users/xiaolfeng/.gitconfig',
            filePath: '/Users/xiaolfeng/.gitconfig',
            diffStats: { added: 3, removed: 1 },
          },
        },
      },
      showConnector: false,
      enterDelayMs: null,
    });
    const stepTree = editStepHarness.render();
    const hoverCardEl = findElement(stepTree, (el) => el.type === LinkHoverCard);
    expect(hoverCardEl).toBeTruthy();
    (hoverCardEl!.props.onOpenInRightSide as () => void)();
    expect(useUiStore.getState().panes[0]).toMatchObject({
      sheetOpen: true,
      selectedItemPath: '/Users/xiaolfeng/.gitconfig',
      openFileTabs: [
        expect.objectContaining({
          root: EXTERNAL_WORKSPACE_ROOT,
          path: '/Users/xiaolfeng/.gitconfig',
          isExternal: true,
        }),
      ],
    });
    expect(useUiStore.getState().toasts).toHaveLength(0);

    // 2. SafeMarkdownImage 无 workspaceRoot 时仍支持 readExternalFile 加载，并在卸载时调用 revokeObjectURL
    const createdUrls: string[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      const next = `blob:ext-img-${createdUrls.length + 1}`;
      createdUrls.push(next);
      return next;
    });
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const readExternalImgSpy = vi.fn(async () => ({
      textContent: '<svg xmlns="http://www.w3.org/2000/svg"/>',
      binaryData: new Uint8Array(),
      detectedMime: 'image/svg+xml',
      totalBytes: 42,
      truncated: false,
      isBinary: false,
      sha256: 'sha-svg-1',
    }));
    const readWorkspaceImgSpy = vi.fn();
    setVerdorClientForTests({
      readExternalFile: readExternalImgSpy,
      readWorkspaceFile: readWorkspaceImgSpy,
    } as never);

    const RawSafeMarkdownImage = (
      SafeMarkdownImage as unknown as { type: React.FC<SafeMarkdownImageProps> }
    ).type;
    const imgHarness = mountSimpleComponent(
      RawSafeMarkdownImage,
      {
        src: './diagram.svg',
        alt: '架构图',
        baseDir: '/Users/xiaolfeng/notes',
        imagePolicy: 'workspace-and-guarded-remote',
      },
      { runEffects: true },
    );
    imgHarness.render();
    await Promise.resolve();
    await Promise.resolve();

    expect(readWorkspaceImgSpy).not.toHaveBeenCalled();
    expect(readExternalImgSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        path: '/Users/xiaolfeng/notes/diagram.svg',
        allowBinaryImage: true,
      }),
    );
    const loadedTree = imgHarness.render() as React.ReactElement<{ readonly resolvedSrc?: string }>;
    expect(loadedTree.props.resolvedSrc).toBe('blob:ext-img-1');
    expect(renderToStaticMarkup(loadedTree)).toContain('src="blob:ext-img-1"');

    imgHarness.unmount();
    expect(revokeSpy).toHaveBeenCalledWith('blob:ext-img-1');
  });

  it('BUG 0088（已升级 design/0059）：外部只读与可写源码共用统一编辑器画布，自动换行直连全局偏好且无切换割裂按钮', () => {
    const extPath = '/Users/xiaolfeng/demo/ModelConfigPopover.tsx';
    useWorkspaceStore.setState((prev) => ({
      ...prev,
      filePreviewCache: {
        ...prev.filePreviewCache,
        [externalFileCacheKey(extPath)]: {
          path: extPath,
          textContent: 'export const answer = 42;\nconsole.log(answer);\n',
          detectedMime: 'text/plain',
          totalBytes: 47,
          truncated: false,
          isBinary: false,
          sha256: 'sha-bug-0088',
          loadedFromStart: true,
          fetchedUnixMs: Date.now(),
        },
      },
    }));

    const harness = mountSimpleComponent(FilePreviewSheet, {
      root: EXTERNAL_WORKSPACE_ROOT,
      path: extPath,
      isExternal: true,
      paneIdx: 0,
      mode: 'source',
      hasDiff: false,
      staged: false,
      onQuote: vi.fn(),
    });
    const tree = harness.render();

    const editorHost = findElement(tree, (el) => el.props['data-slot'] === 'unified-code-editor-host');
    expect(editorHost).toBeTruthy();
    expect(editorHost?.props['data-readonly']).toBe('true');
    expect(editorHost?.props['data-can-review']).toBe('false');
    expect(
      findElement(tree, (el) => el.props['data-slot'] === 'source-editor-toggle-readonly-btn'),
    ).toBeNull();

    const wrapBtn = findElement(tree, (el) => el.props['data-slot'] === 'source-wrap-btn');
    const copyBtn = findElement(tree, (el) => el.props['data-slot'] === 'source-copy-btn');
    expect(wrapBtn).toBeTruthy();
    expect(copyBtn).toBeTruthy();

    // 点击顶栏自动换行按钮应直接同步切换全局 useUiStore.codeWrap
    const initialWrap = useUiStore.getState().codeWrap;
    (wrapBtn!.props.onClick as () => void)();
    expect(useUiStore.getState().codeWrap).toBe(!initialWrap);

    // 静态渲染核验：无嵌套 CodeBlock 卡片头栏、无割裂切换按钮、外层源码视口为 overflow-hidden
    const html = renderToStaticMarkup(
      React.createElement(FilePreviewSheet, {
        root: EXTERNAL_WORKSPACE_ROOT,
        path: extPath,
        isExternal: true,
        paneIdx: 0,
        mode: 'source',
        hasDiff: false,
        staged: false,
        onQuote: vi.fn(),
      }),
    );
    expect(html).not.toContain('· 2 行');
    expect(html).not.toContain('source-editor-toggle-readonly-btn');
    expect(html).not.toContain('workspace-source-textarea');
    expect(html).toContain('data-slot="source-editor-viewport"');
    expect(html).toContain('overflow-hidden');
  });
});

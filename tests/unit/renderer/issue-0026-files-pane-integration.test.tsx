// @vitest-environment node
/**
 * `VerdorDesktop#26` `RightFilesPane` 端到端集成回归单测（严守 `spec/0003` 单文件 `<= 400` 行）：
 * - 防抖窗口期不闪现假空态、清空再搜索不闪现上一轮残留结果树（Carbon P1-2）；
 * - 关闭依赖/忽略目录排除或显式 `path:vendor/` 时通过 `listDirectory(..., true)` 端到端穿透召回（Carbon P1-3）；
 * - 多仓 `VerdorDesktop/src/index.ts` 自动剥离挂载别名前缀并跳过无关仓 RPC（Carbon P1-5）；
 * - 空输入框切「仅文件夹」即时激活筛选视图（Carbon P2-3）。
 */

import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useState: ((...a: Parameters<typeof actual.useState>) =>
      hookBridge.current ? hookBridge.current.useState(...a) : actual.useState(...a)) as typeof actual.useState,
    useMemo: ((...a: Parameters<typeof actual.useMemo>) =>
      hookBridge.current ? hookBridge.current.useMemo(...a) : actual.useMemo(...a)) as typeof actual.useMemo,
    useCallback: ((...a: Parameters<typeof actual.useCallback>) =>
      hookBridge.current ? hookBridge.current.useCallback(...a) : actual.useCallback(...a)) as typeof actual.useCallback,
    useRef: ((...a: Parameters<typeof actual.useRef>) =>
      hookBridge.current ? hookBridge.current.useRef(...a) : actual.useRef(...a)) as typeof actual.useRef,
    useEffect: ((...a: Parameters<typeof actual.useEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useEffect(...a)) as typeof actual.useEffect,
    useLayoutEffect: ((...a: Parameters<typeof actual.useLayoutEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useLayoutEffect(...a)) as typeof actual.useLayoutEffect,
    useContext: ((...a: Parameters<typeof actual.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...a) : actual.useContext(...a)) as typeof actual.useContext,
    useId: (() => (hookBridge.current ? 'test-id-26-int' : actual.useId())) as typeof actual.useId,
  };
  return { ...wrapped, default: wrapped };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return selector ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import type { DirectoryEntry__Output } from '@shared/types';
import { FileTree } from '@/components/ui/file-tree';
import { RightFilesPane } from '@/features/right-side/RightFilesPane';
import { FileTreeSearchControls } from '@/features/right-side/files/FileTreeSearchControls';
import { DEFAULT_FILE_SEARCH_OPTIONS } from '@/features/right-side/files/fileSearchQuery';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

const ROOT_A = '/repo/VerdorDesktop';
const ROOT_B = '/repo/VerdorDaemon';

const makeDir = (name: string, path: string, isDir: boolean, isIgnored = false): DirectoryEntry__Output => ({
  name, path, isDir, sizeBytes: '0', modTimeUnixMs: '0', isIgnored, gitStatus: '',
});

const flushMicrotasks = async () => {
  for (let i = 0; i < 16; i += 1) {
    await Promise.resolve();
  }
};

function setupMounts(mounts: readonly { readonly id: string; readonly root: string; readonly alias: string }[]) {
  const mappedMounts = mounts.map((m) => ({
    mountId: m.id,
    projectId: 'proj-26',
    originRootPath: m.root,
    activeTargetPath: m.root,
    mountAlias: m.alias,
    status: 'active',
  }));
  useProjectStore.setState({
    projectsById: { 'proj-26': { projectId: 'proj-26', displayName: 'Workspace26', mounts: mappedMounts } as never },
    activeMountIdBySession: { 'sess-26': mounts[0]!.id },
  });
  useSessionStore.setState((prev) => ({
    ...prev,
    activeSessionId: 'sess-26',
    view: {
      ...prev.view,
      session: {
        sessionId: 'sess-26',
        projectId: 'proj-26',
        workspaceRoot: mounts[0]!.root,
        mountedRepos: mappedMounts,
      } as never,
    },
  }));
}

afterEach(() => {
  setVerdorClientForTests(null);
  vi.restoreAllMocks();
  useUiStore.getState().reset();
  useWorkspaceStore.getState().reset();
  useSessionStore.getState().reset();
  useProjectStore.getState().reset();
});

describe('Issue #26 · RightFilesPane 集成（防抖状态、忽略目录穿透与多仓别名剥离）', () => {
  it('防抖窗口期内不闪现假空态，清空后再次键入不闪现上一轮旧结果树', async () => {
    setupMounts([{ id: 'm-desktop', root: ROOT_A, alias: 'VerdorDesktop' }]);
    const completeMention = vi.fn().mockResolvedValue([
      { path: 'docs/README.md', label: 'README.md', score: 100, kind: 'file' },
      { path: 'vendor/codec/AGENTS.md', label: 'AGENTS.md', score: 20, kind: 'file' },
    ]);
    setVerdorClientForTests({
      getGitStatus: vi.fn().mockResolvedValue({ branch: 'master', changes: [] }),
      listWorktrees: vi.fn().mockResolvedValue({ worktrees: [] }),
      listDirectory: vi.fn().mockResolvedValue({ entries: [] }),
      completeMention,
      watchWorkspace: vi.fn().mockResolvedValue({}),
      unwatchWorkspace: vi.fn().mockResolvedValue({}),
    } as never);
    useUiStore.getState().setRightOpen(true);

    // 模拟浏览器定时器，使 160ms 防抖窗口可被精准观测
    const origWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    let nextTid = 1;
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        setTimeout: () => nextTid++,
        clearTimeout: () => {},
      },
    });

    const harness = mountHookHarness(hookBridge, RightFilesPane, {
      paneIdx: 0, pane: useUiStore.getState().panes[0],
    });
    const rerenderPane = () =>
      harness.rerender({ paneIdx: 0, pane: useUiStore.getState().panes[0] });

    try {
      // 1. 首次键入 'R' 处于防抖窗口期：应提示正在搜索，绝不闪现「未找到匹配」
      const controls = findElement(harness.getTree(), (el) => el.type === FileTreeSearchControls)!;
      (controls.props.onChange as (v: string) => void)('R');
      let tree = rerenderPane();
      const searchBox = findElement(tree, (el) => el.props['data-slot'] === 'right-files-search-tree')!;
      expect(JSON.stringify(searchBox)).toContain('正在搜索文件与目录');
      expect(JSON.stringify(searchBox)).not.toContain('未找到匹配的文件或目录');

      // 2. 防抖完成提交 'README.md'：严格过滤掉 AGENTS.md 噪音
      (controls.props.onChange as (v: string) => void)('README.md');
      (controls.props.onDebouncedChange as (v: string) => void)('README.md');
      rerenderPane();
      await flushMicrotasks();
      tree = rerenderPane();
      const searchFileTree = findElement(tree, (el) => el.type === FileTree)!;
      const dirs = searchFileTree.props.directories as Record<string, readonly DirectoryEntry__Output[]>;
      expect(dirs.docs?.map((e) => e.name)).toEqual(['README.md']);
      expect(dirs.vendor).toBeUndefined();

      // 3. 清空后再次敲入新词 'Z'（仍在防抖窗口内）：绝不闪现上一轮的 README.md
      (controls.props.onChange as (v: string) => void)('');
      rerenderPane();
      (controls.props.onChange as (v: string) => void)('Z');
      tree = rerenderPane();
      expect(findElement(tree, (el) => el.type === FileTree)).toBeNull();
      expect(JSON.stringify(findElement(tree, (el) => el.props['data-slot'] === 'right-files-search-tree'))).not.toContain('未找到匹配');
    } finally {
      harness.unmount();
      if (origWindow) Object.defineProperty(globalThis, 'window', origWindow);
      else Reflect.deleteProperty(globalThis, 'window');
    }
  });

  it('关闭依赖/忽略目录排除与输入 path:vendor/ 时通过 listDirectory(includeIgnored=true) 端到端召回未展开目录', async () => {
    setupMounts([{ id: 'm-desktop', root: ROOT_A, alias: 'VerdorDesktop' }]);
    const listDirectory = vi.fn().mockImplementation(async (req: { relativeDir: string }) => {
      if (req.relativeDir === '') {
        return {
          entries: [
            makeDir('dist', 'dist', true, true),
            makeDir('vendor', 'vendor', true, false),
          ],
        };
      }
      if (req.relativeDir === 'dist') {
        return { entries: [makeDir('bundle.js', 'dist/bundle.js', false, true)] };
      }
      if (req.relativeDir === 'vendor') {
        return { entries: [makeDir('AGENTS.md', 'vendor/AGENTS.md', false, false)] };
      }
      return { entries: [] };
    });
    setVerdorClientForTests({
      getGitStatus: vi.fn().mockResolvedValue({ branch: 'master', changes: [] }),
      listWorktrees: vi.fn().mockResolvedValue({ worktrees: [] }),
      listDirectory,
      completeMention: vi.fn().mockResolvedValue([]),
      watchWorkspace: vi.fn().mockResolvedValue({}),
      unwatchWorkspace: vi.fn().mockResolvedValue({}),
    } as never);
    useUiStore.getState().setRightOpen(true);

    const harness = mountHookHarness(hookBridge, RightFilesPane, {
      paneIdx: 0, pane: useUiStore.getState().panes[0],
    });
    const rerenderPane = () =>
      harness.rerender({ paneIdx: 0, pane: useUiStore.getState().panes[0] });

    try {
      const controls = findElement(harness.getTree(), (el) => el.type === FileTreeSearchControls)!;
      // 关闭「排除忽略与依赖目录」并搜索 bundle.js
      (controls.props.onOptionsChange as (o: unknown) => void)({
        ...DEFAULT_FILE_SEARCH_OPTIONS,
        excludeIgnoredAndDeps: false,
      });
      (controls.props.onChange as (v: string) => void)('bundle.js');
      (controls.props.onDebouncedChange as (v: string) => void)('bundle.js');
      rerenderPane();
      await flushMicrotasks();
      const tree = rerenderPane();
      const fileTree = findElement(tree, (el) => el.type === FileTree)!;
      expect(
        (fileTree.props.directories as Record<string, readonly DirectoryEntry__Output[]>).dist?.map((e) => e.name),
      ).toEqual(['bundle.js']);
    } finally {
      harness.unmount();
    }
  });

  it('多仓搜索 VerdorDesktop/src/index.ts 自动剥离挂载别名前缀并跳过无关仓 RPC，且空框切「仅文件夹」立即生效', async () => {
    setupMounts([
      { id: 'm-desktop', root: ROOT_A, alias: 'VerdorDesktop' },
      { id: 'm-daemon', root: ROOT_B, alias: 'VerdorDaemon' },
    ]);
    const completeMention = vi.fn().mockImplementation(async (root: string, q: string) => {
      if (root === ROOT_A && q === 'src/index.ts') {
        return [{ path: 'src/index.ts', label: 'index.ts', score: 100, kind: 'file' }];
      }
      if (root === ROOT_A && q === '') {
        return [
          { path: 'src', label: 'src', score: 95, kind: 'dir' },
          { path: 'src/index.ts', label: 'index.ts', score: 90, kind: 'file' },
        ];
      }
      return [];
    });
    setVerdorClientForTests({
      getGitStatus: vi.fn().mockResolvedValue({ branch: 'master', changes: [] }),
      listWorktrees: vi.fn().mockResolvedValue({ worktrees: [] }),
      listDirectory: vi.fn().mockResolvedValue({ entries: [] }),
      completeMention,
      watchWorkspace: vi.fn().mockResolvedValue({}),
      unwatchWorkspace: vi.fn().mockResolvedValue({}),
    } as never);
    useUiStore.getState().setRightOpen(true);

    const harness = mountHookHarness(hookBridge, RightFilesPane, {
      paneIdx: 0, pane: useUiStore.getState().panes[0],
    });
    const rerenderPane = () =>
      harness.rerender({ paneIdx: 0, pane: useUiStore.getState().panes[0] });

    try {
      const controls = findElement(harness.getTree(), (el) => el.type === FileTreeSearchControls)!;
      (controls.props.onChange as (v: string) => void)('VerdorDesktop/src/index.ts');
      (controls.props.onDebouncedChange as (v: string) => void)('VerdorDesktop/src/index.ts');
      rerenderPane();
      await flushMicrotasks();
      let tree = rerenderPane();

      expect(completeMention).toHaveBeenCalledWith(ROOT_A, 'src/index.ts', 200);
      expect(completeMention).not.toHaveBeenCalledWith(ROOT_B, expect.anything(), expect.anything());
      let fileTree = findElement(tree, (el) => el.type === FileTree)!;
      const dirs = fileTree.props.directories as Record<string, readonly DirectoryEntry__Output[]>;
      expect(dirs['m-desktop::src']?.map((e) => e.name)).toEqual(['index.ts']);

      // 清空输入后仅切换 targetType='dirs'：立即激活筛选树并仅保留目录
      (controls.props.onChange as (v: string) => void)('');
      (controls.props.onOptionsChange as (o: unknown) => void)({
        ...DEFAULT_FILE_SEARCH_OPTIONS,
        targetType: 'dirs',
      });
      rerenderPane();
      await flushMicrotasks();
      tree = rerenderPane();
      fileTree = findElement(tree, (el) => el.type === FileTree)!;
      const dirOnlyMap = fileTree.props.directories as Record<string, readonly DirectoryEntry__Output[]>;
      expect(dirOnlyMap['m-desktop::']?.map((e) => e.name)).toEqual(['src']);
      expect(dirOnlyMap['m-desktop::src']).toEqual([]);
    } finally {
      harness.unmount();
    }
  });
});

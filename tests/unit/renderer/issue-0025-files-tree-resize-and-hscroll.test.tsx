// @vitest-environment node
/**
 * `VerdorDesktop#25` 回归单测（严守 `spec/0003` 单文件 `<= 400` 行）：
 * - `filesTreeWidthPx` 四层清洗、水合、拖拽期零写盘与松手单次持久化；
 * - Sheet / 内嵌双栏 / 最大化 / 窄屏下的最大宽度限幅与无损自适应钳制；
 * - 文件树与 Git 变更列表水平滚动上限公式（`maxLeft + maxPinnedRight + tailGap`）及右侧固定栏 `sticky right-0`；
 * - `RightFilesPane` 拖拽手柄显隐、真实鼠标拖拽、双击/键盘重置与折叠恢复宽度的全链路一致性。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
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
    useId: (() => (hookBridge.current ? 'test-id-25' : actual.useId())) as typeof actual.useId,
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

import type { DesktopPreferences, DirectoryEntry__Output } from '@shared/types';
import { sanitizePreferences } from '../../../src/main/storage/store-sanitize';
import { FileTree } from '@/components/ui/file-tree';
import { RightFilesPane } from '@/features/right-side/RightFilesPane';
import { RightGitPane } from '@/features/right-side/RightGitPane';
import { FilePreviewSheet } from '@/features/right-side/files/FilePreviewSheet';
import {
  clampFilesTreeWidth,
  computeFilesTreeMaxWidth,
  computeHorizontalScrollContentWidth,
  estimateMonospaceTextWidth,
  FILES_TREE_WIDTH_DEFAULT,
  FILES_TREE_WIDTH_MAX,
  FILES_TREE_WIDTH_MIN,
} from '@/features/right-side/files/fileTreeLayout';
import { GitChangeRow } from '@/features/right-side/git/GitChangeRow';
import { setVerdorClientForTests } from '@/platform/runtime';
import { patchPreferencesInStorage, readPreferencesFromStorage } from '@/platform/web/storage';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

const ROOT = '/repo/verdor-issue-25';

function createMockClient(prefsOverride: Partial<DesktopPreferences> = {}) {
  const client = {
    getPreferences: vi.fn().mockResolvedValue(prefsOverride),
    updatePreferences: vi.fn().mockResolvedValue(prefsOverride),
    getGitStatus: vi.fn().mockResolvedValue({ branch: 'master', changes: [] }),
    listWorktrees: vi.fn().mockResolvedValue({ worktrees: [] }),
    listDirectory: vi.fn().mockResolvedValue({ entries: [] }),
    readFile: vi.fn().mockResolvedValue({
      content: new TextEncoder().encode('# Hello'),
      truncated: false, totalBytes: '7', isBinary: false, mimeType: 'text/markdown',
    }),
    watchWorkspace: vi.fn().mockResolvedValue({}),
    unwatchWorkspace: vi.fn().mockResolvedValue({}),
  };
  setVerdorClientForTests(client as never);
  return client;
}

function setupWorkspaceSession(sessionId = 'sess-issue-25') {
  useProjectStore.setState({
    projectsById: { 'proj-25': { projectId: 'proj-25', displayName: 'VerdorDesktop', originRootPath: ROOT } as never },
    activeMountIdBySession: { [sessionId]: 'mount-25' },
  });
  useSessionStore.setState((prev) => ({
    ...prev,
    activeSessionId: sessionId,
    view: {
      ...prev.view,
      session: {
        sessionId,
        workspaceRoot: ROOT,
        mounts: [{
          mountId: 'mount-25', projectId: 'proj-25', originRootPath: ROOT,
          activeTargetPath: ROOT, mountAlias: 'VerdorDesktop', status: 'active',
        }],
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

describe('Issue #25 · 文件树宽度持久化、清洗与动态上限钳制', () => {
  it('sanitizePreferences、Web storage 与 ui.store 正确清洗、限幅、水合并持久化 filesTreeWidthPx', async () => {
    const defaults = {
      lastMode: null, lastWorkspaceRoot: ROOT, sidebarWidth: 240, terminalHeight: 240,
      terminalOpen: false, markdownAutoSave: true, sourceAutoSave: false,
      filesTreeCollapsed: false, filesTreeWidthPx: FILES_TREE_WIDTH_DEFAULT, clientId: 'client-25',
    } as DesktopPreferences;

    expect(sanitizePreferences({ filesTreeWidthPx: 360.4 }, defaults).filesTreeWidthPx).toBe(360);
    expect(sanitizePreferences({ filesTreeWidthPx: 120 }, defaults).filesTreeWidthPx).toBe(FILES_TREE_WIDTH_MIN);
    expect(sanitizePreferences({ filesTreeWidthPx: 980 }, defaults).filesTreeWidthPx).toBe(FILES_TREE_WIDTH_MAX);
    expect(sanitizePreferences({ filesTreeWidthPx: Number.NaN }, defaults).filesTreeWidthPx).toBe(FILES_TREE_WIDTH_DEFAULT);

    patchPreferencesInStorage({ filesTreeWidthPx: 412 });
    expect(readPreferencesFromStorage().filesTreeWidthPx).toBe(412);
    patchPreferencesInStorage({ filesTreeWidthPx: 9999 });
    expect(readPreferencesFromStorage().filesTreeWidthPx).toBe(FILES_TREE_WIDTH_MAX);

    const client = createMockClient({ filesTreeWidthPx: 390 });
    await useUiStore.getState().hydrateFromPreferences();
    expect(useUiStore.getState().filesTreeWidthPx).toBe(390);

    useUiStore.getState().setFilesTreeWidthPx(430, { persist: false });
    expect(useUiStore.getState().filesTreeWidthPx).toBe(430);
    expect(client.updatePreferences).not.toHaveBeenCalled();

    useUiStore.getState().setFilesTreeWidthPx(999, { persist: true });
    expect(useUiStore.getState().filesTreeWidthPx).toBe(FILES_TREE_WIDTH_MAX);
    expect(client.updatePreferences).toHaveBeenLastCalledWith({ filesTreeWidthPx: FILES_TREE_WIDTH_MAX });

    useUiStore.getState().resetFilesTreeWidthPx();
    expect(useUiStore.getState().filesTreeWidthPx).toBe(FILES_TREE_WIDTH_DEFAULT);
    expect(client.updatePreferences).toHaveBeenLastCalledWith({ filesTreeWidthPx: FILES_TREE_WIDTH_DEFAULT });
  });

  it('在 Sheet、内嵌双栏、最大化超宽屏与极窄窗口下精准计算最大宽度并无损钳制', () => {
    expect(computeFilesTreeMaxWidth(640)).toBe(307);
    expect(clampFilesTreeWidth(420, 640)).toBe(307);
    expect(computeFilesTreeMaxWidth(960)).toBe(460);
    expect(clampFilesTreeWidth(420, 960)).toBe(420);
    expect(computeFilesTreeMaxWidth(1800)).toBe(FILES_TREE_WIDTH_MAX);
    expect(clampFilesTreeWidth(900, 1800)).toBe(FILES_TREE_WIDTH_MAX);
    expect(computeFilesTreeMaxWidth(480)).toBe(220);
    expect(computeFilesTreeMaxWidth(360)).toBe(180);
    expect(clampFilesTreeWidth(380, 360)).toBe(180);
    expect(clampFilesTreeWidth(320, 0)).toBe(320);
    expect(clampFilesTreeWidth(100, 0)).toBe(FILES_TREE_WIDTH_MIN);
  });
});

describe('Issue #25 · RightFilesPane 拖拽调宽、键盘/双击重置与折叠保宽', () => {
  it('在 Sheet / 最大化展开树态呈现手柄并支持双击与键盘调节，收起再展开恢复自定义宽度', () => {
    setupWorkspaceSession();
    const client = createMockClient();
    useUiStore.getState().setRightOpen(true);
    useUiStore.getState().setFilesTreeWidthPx(360, { persist: false });
    useUiStore.getState().openFileTabInPane(0, ROOT, 'README.md', { pinned: true });

    const harness = mountHookHarness(hookBridge, RightFilesPane, {
      paneIdx: 0, pane: useUiStore.getState().panes[0], inlineDetail: false,
    });
    const rerenderPane = (inlineDetail = false) =>
      harness.rerender({ paneIdx: 0, pane: useUiStore.getState().panes[0], inlineDetail });

    try {
      let handle = findElement(harness.getTree(), (el) => el.props['data-slot'] === 'files-tree-resize-handle')!;
      expect(handle.props['aria-valuenow']).toBe(360);
      expect((findElement(harness.getTree(), (el) => el.props['data-slot'] === 'right-files-list-shell')!.props.style as React.CSSProperties).width).toBe(360);

      const preventDefault = vi.fn();
      (handle.props.onKeyDown as (ev: unknown) => void)({ key: 'ArrowLeft', preventDefault });
      expect(useUiStore.getState().filesTreeWidthPx).toBe(376);
      expect(client.updatePreferences).toHaveBeenLastCalledWith({ filesTreeWidthPx: 376 });

      let tree = rerenderPane();
      handle = findElement(tree, (el) => el.props['data-slot'] === 'files-tree-resize-handle')!;
      (handle.props.onKeyDown as (ev: unknown) => void)({ key: 'ArrowRight', preventDefault });
      expect(useUiStore.getState().filesTreeWidthPx).toBe(360);

      useUiStore.getState().setFilesTreeCollapsed(true);
      tree = rerenderPane();
      expect(findElement(tree, (el) => el.props['data-slot'] === 'files-tree-resize-handle')).toBeNull();
      expect((findElement(tree, (el) => el.props['data-slot'] === 'right-files-list-shell')!.props.style as React.CSSProperties).width).toBe(0);

      useUiStore.getState().setFilesTreeCollapsed(false);
      tree = rerenderPane();
      expect((findElement(tree, (el) => el.props['data-slot'] === 'right-files-list-shell')!.props.style as React.CSSProperties).width).toBe(360);

      useUiStore.getState().enterFilePreviewMaximize(0);
      tree = rerenderPane();
      expect(findElement(tree, (el) => el.props['data-slot'] === 'files-tree-resize-handle')).toBeNull();
      (findElement(tree, (el) => el.type === FilePreviewSheet)!.props.onExpandTree as () => void)();
      tree = rerenderPane();
      handle = findElement(tree, (el) => el.props['data-slot'] === 'files-tree-resize-handle')!;
      expect(handle.props['aria-valuenow']).toBe(360);

      (handle.props.onDoubleClick as (ev: unknown) => void)({ preventDefault: vi.fn(), stopPropagation: vi.fn() });
      expect(useUiStore.getState().filesTreeWidthPx).toBe(FILES_TREE_WIDTH_DEFAULT);

      useUiStore.getState().exitFilePreviewMaximize();
      useUiStore.getState().collapsePaneSheet(0);
      expect(findElement(rerenderPane(false), (el) => el.props['data-slot'] === 'files-tree-resize-handle')).toBeNull();
    } finally {
      harness.unmount();
    }
  });

  it('支持鼠标左键拖拽调节文件树宽度（拖拽期不写盘，松手单次持久化并清理 resizing-col）', () => {
    setupWorkspaceSession();
    const client = createMockClient();
    useUiStore.getState().setRightOpen(true);
    useUiStore.getState().setFilesTreeWidthPx(280, { persist: false });
    useUiStore.getState().openFileTabInPane(0, ROOT, 'README.md', { pinned: true });
    client.updatePreferences.mockClear();

    const listeners = new Map<string, Set<(ev: unknown) => void>>();
    const bodyClasses = new Set<string>();
    const origWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const origDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        addEventListener: (type: string, fn: (ev: unknown) => void) => {
          (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(fn);
        },
        removeEventListener: (type: string, fn: (ev: unknown) => void) => { listeners.get(type)?.delete(fn); },
      },
    });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: { body: { classList: { add: (c: string) => bodyClasses.add(c), remove: (c: string) => bodyClasses.delete(c) } } },
    });

    const harness = mountHookHarness(hookBridge, RightFilesPane, {
      paneIdx: 0, pane: useUiStore.getState().panes[0], inlineDetail: false,
    });
    try {
      const handle = findElement(harness.getTree(), (el) => el.props['data-slot'] === 'files-tree-resize-handle')!;
      // 零位移单击手柄绝不触发持久化写盘，保护宽屏偏好不被窄容器钳制覆写
      (handle.props.onMouseDown as (ev: unknown) => void)({
        button: 0, clientX: 600, preventDefault: vi.fn(), stopPropagation: vi.fn(),
      });
      for (const fn of listeners.get('mouseup') ?? []) fn({});
      expect(client.updatePreferences).not.toHaveBeenCalled();

      // 真实拖拽：向左拖 120px 期间零写盘，继续拖至上限松手单次写盘
      (handle.props.onMouseDown as (ev: unknown) => void)({
        button: 0, clientX: 600, preventDefault: vi.fn(), stopPropagation: vi.fn(),
      });
      expect(bodyClasses.has('resizing-col')).toBe(true);

      for (const fn of listeners.get('mousemove') ?? []) fn({ clientX: 480 });
      expect(client.updatePreferences).not.toHaveBeenCalled();

      for (const fn of listeners.get('mousemove') ?? []) fn({ clientX: -300 });
      for (const fn of listeners.get('mouseup') ?? []) fn({});
      expect(bodyClasses.has('resizing-col')).toBe(false);
      expect(useUiStore.getState().filesTreeWidthPx).toBe(FILES_TREE_WIDTH_MAX);
      expect(client.updatePreferences).toHaveBeenCalledTimes(1);
      expect(client.updatePreferences).toHaveBeenLastCalledWith({ filesTreeWidthPx: FILES_TREE_WIDTH_MAX });
    } finally {
      harness.unmount();
      if (origWindow) Object.defineProperty(globalThis, 'window', origWindow);
      else Reflect.deleteProperty(globalThis, 'window');
      if (origDocument) Object.defineProperty(globalThis, 'document', origDocument);
      else Reflect.deleteProperty(globalThis, 'document');
    }
  });
});

describe('Issue #25 · 水平滚动上限公式与右侧非滚动固定栏（FileTree + GitChangeRow）', () => {
  it('水平滚动最大画布宽度严格等于「最长文件宽度 + 最宽右侧 + - <Git> 栏 + 尾距」且不溢出时零滚动条', () => {
    expect(
      computeHorizontalScrollContentWidth({
        viewportWidthPx: 280, maxLeftWidthPx: 180, maxPinnedRightWidthPx: 64, tailGapPx: 12,
      }),
    ).toEqual({ contentWidthPx: null, overflowing: false });

    expect(
      computeHorizontalScrollContentWidth({
        viewportWidthPx: 280, maxLeftWidthPx: 340, maxPinnedRightWidthPx: 92, tailGapPx: 12,
      }),
    ).toEqual({ contentWidthPx: 444, overflowing: true });

    expect(estimateMonospaceTextWidth('工作区长文档名称', 12)).toBeGreaterThan(
      estimateMonospaceTextWidth('abcdefgh', 12),
    );
  });

  it('FileTree 滚动容器与 GitChangeRow 左侧不截断、右侧 A/R/+ - 徽标走 sticky right-0 固定', () => {
    const entries: DirectoryEntry__Output[] = [{
      name: 'very-long-workspace-configuration-document-name-for-horizontal-scroll.md',
      path: 'very-long-workspace-configuration-document-name-for-horizontal-scroll.md',
      isDir: false, sizeBytes: '128', modTimeUnixMs: '0', isIgnored: false, gitStatus: 'M',
    }];
    const treeHtml = renderToStaticMarkup(
      React.createElement(FileTree, {
        directories: { '': entries }, expanded: [], onExpandedChange: vi.fn(), onOpen: vi.fn(),
      }),
    );
    expect(treeHtml).toContain('data-slot="file-tree-scroll"');
    expect(treeHtml).toContain('overflow-auto');
    expect(treeHtml).toContain('min-width:100%');

    const gitRowHtml = renderToStaticMarkup(
      React.createElement(
        GitChangeRow,
        {
          file: {
            path: 'docs/very-long-diff-entry-filename-with-status-badges.md',
            status: 'R', staged: false, added: 128, removed: 45,
          },
          active: false, rowHeight: 28, horizontallyOverflowing: true, onSelect: vi.fn(),
        },
        React.createElement('span', { 'data-slot': 'test-diff-stat' }, '+128 -45'),
      ),
    );
    expect(gitRowHtml).toContain('data-slot="git-file-name"');
    expect(gitRowHtml).not.toMatch(/data-slot="git-file-name"[^>]*truncate/);
    expect(gitRowHtml).toMatch(/data-slot="git-file-right-rail"[^>]*verdor-git-rail-fade sticky right-0/);
    expect(gitRowHtml).not.toContain('shadow-[-10px_0_10px_-6px_var(--card)]');
    expect(gitRowHtml).toContain('+128 -45');
    expect(gitRowHtml).toContain('data-slot="git-file-status"');
    const activeRowHtml = renderToStaticMarkup(
      React.createElement(GitChangeRow, {
        file: { path: 'a.ts', status: 'M', staged: false },
        active: true, rowHeight: 28, onSelect: vi.fn(),
      }),
    );
    expect(activeRowHtml).toMatch(/data-slot="git-file-row"[^>]*data-active="true"/);
  });

  it('RightGitPane 多仓非虚拟化列表的仓库头与分组头均固定左右 sticky 栏，避免水平滚动推出视口', () => {
    const rootA = '/repo/verdor-a';
    const rootB = '/repo/verdor-b';
    createMockClient();
    const mounts = [
      { mountId: 'ma', projectId: 'proj-multi', originRootPath: rootA, activeTargetPath: rootA, mountAlias: 'RepoA', status: 'active' },
      { mountId: 'mb', projectId: 'proj-multi', originRootPath: rootB, activeTargetPath: rootB, mountAlias: 'RepoB', status: 'active' },
    ];
    useProjectStore.setState({
      projectsById: { 'proj-multi': { projectId: 'proj-multi', displayName: 'Multi', mounts } as never },
      activeMountIdBySession: { 'sess-multi': 'ma' },
    });
    useSessionStore.setState((prev) => ({
      ...prev,
      activeSessionId: 'sess-multi',
      view: { ...prev.view, session: { sessionId: 'sess-multi', projectId: 'proj-multi', workspaceRoot: rootA, mountedRepos: mounts } as never },
    }));
    useWorkspaceStore.setState({
      gitSubView: 'changes',
      gitStatusByRoot: {
        [rootA]: {
          isGitRepo: true, branch: 'master', ahead: 1, behind: 0, unpushedCommits: [],
          changes: [{ path: 'src/very-long-git-diff-filename-for-sticky-header.ts', status: '.M', staged: false, additions: 42, deletions: 8, hasStats: true, isBinary: false, stagedAdditions: 0, stagedDeletions: 0, hasStagedStats: false, stagedIsBinary: false }],
        } as never,
        [rootB]: { isGitRepo: true, branch: 'dev', ahead: 0, behind: 0, unpushedCommits: [], changes: [] } as never,
      },
    });
    useUiStore.getState().setRightOpen(true);
    const gitHtml = renderToStaticMarkup(
      React.createElement(RightGitPane, { paneIdx: 0, pane: { ...useUiStore.getState().panes[0], activeTab: 'git' } }),
    );
    expect(gitHtml).toContain('data-slot="git-multi-mount-list"');
    expect(gitHtml).toContain('sticky left-2');
    expect(gitHtml).toContain('sticky right-0');
    expect(gitHtml).toContain('data-slot="git-file-right-rail"');
  });
});

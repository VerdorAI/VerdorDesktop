// @vitest-environment node
/**
 * BUG 0175 三端（Markdown/文件预览 + Git Diff + 内置浏览器）静止阅读零刷新/零跳顶回归测试：
 * 1. 宽屏内嵌双栏态 5 分钟空闲 TTL 与多挂载同名文件不误驱逐正在预览的文件；
 * 2. 目录级变更 `invalidateDirectories` 对当前可见预览采用 SWR 原地校对与 SHA-256 零重渲染短路；
 * 3. `useWorkspaceFile` 组件级兜底：单帧缓存失效不触发 `preview=undefined` 卸载；
 * 4. `GitDiffSheet` 的 `moveTo` 按 `sequence` 仅消费一次，后台 `files` 引用刷新绝不再次 `scrollIntoView` 回顶；
 * 5. `browser.store` 水合保留已物化存活手动标签（含站内跳转新 URL 与未落盘新标签）且 `connectBrowserSurface` 零重复 `navigate`/`disposeView`；
 * 6. `right-side-session.coordinator` 幂等投影在状态一致时不重建 `ui.store.panes` 引用。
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
    useId: (() => (hookBridge.current ? 'test-id' : actual.useId())) as typeof actual.useId,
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

import type { DesktopBrowserBridge } from '@shared/contracts/apis/browser';
import { connectBrowserSurface } from '@/features/right-side/browser/browserSurface';
import { useWorkspaceFile } from '@/features/right-side/files/filePreview';
import { GitDiffSheet } from '@/features/right-side/git/GitDiffSheet';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useBrowserStore } from '@/stores/browser.store';
import { createDefaultSessionRightSide } from '@/stores/right-side-sanitizer';
import {
  hydrateSessionFromServer,
  resetCoordinatorForTest,
} from '@/stores/right-side-session.coordinator';
import { RIGHT_INLINE_DETAIL_MIN_WIDTH, useUiStore } from '@/stores/ui.store';
import {
  FILE_PREVIEW_IDLE_TTL_MS,
  fileDiffKey,
  useWorkspaceStore,
  workspaceCacheKey,
} from '@/stores/workspace.store';

const ROOT_A = '/repo/alpha';
const ROOT_B = '/repo/beta';

function mockFileRpc(overrides: Record<string, unknown> = {}) {
  const readWorkspaceFile = vi.fn().mockResolvedValue({
    textContent: '# 长文档\n\n正文内容',
    binaryData: undefined,
    totalBytes: 24,
    truncated: false,
    isBinary: false,
    detectedMime: 'text/markdown',
    sha256: 'sha-stable-0175',
  });
  const listDirectory = vi.fn().mockResolvedValue({ entries: [], truncated: false });
  const getFileDiff = vi.fn().mockResolvedValue({
    unifiedDiff: '@@ -1 +1 @@\n-old\n+new\n',
    additions: 1,
    deletions: 1,
    hunkCount: 1,
    isBinary: false,
    truncated: false,
  });
  const client = {
    readWorkspaceFile,
    listDirectory,
    getFileDiff,
    getGitStatus: vi.fn().mockResolvedValue({
      isGitRepo: true,
      branch: 'master',
      headCommit: 'abc',
      dirty: true,
      ahead: 0,
      behind: 0,
      changes: [{ path: 'docs/guide.md', oldPath: '', status: ' M', additions: 2, deletions: 1 }],
      unpushedCommits: [],
    }),
    watchWorkspaceDirs: vi.fn().mockResolvedValue({ watchedCount: 1, truncated: false, workspaceRoot: ROOT_A }),
    ...overrides,
  };
  setVerdorClientForTests(client as never);
  return { client, readWorkspaceFile, listDirectory, getFileDiff };
}

afterEach(() => {
  setVerdorClientForTests(null);
  vi.restoreAllMocks();
  resetCoordinatorForTest();
  useUiStore.getState().reset();
  useWorkspaceStore.getState().reset();
  useBrowserStore.getState().reset();
});

describe('BUG 0175 · 文件预览 TTL 保护、SWR 校对与组件保活', () => {
  it('宽屏内嵌双栏态满 5 分钟 TTL 不驱逐当前阅读文件，并按多挂载 root 精准区分同名文件', async () => {
    mockFileRpc();
    const ws = useWorkspaceStore.getState;
    const ui = useUiStore.getState;

    await ws().readWorkspaceFile(ROOT_A, 'README.md');
    await ws().readWorkspaceFile(ROOT_B, 'README.md');
    await ws().readWorkspaceFile(ROOT_B, 'notes/bg.md');

    // 模拟宽屏内嵌双栏态：rightBaseWidth >= 640 且 pane.sheetOpen === false
    ui().setRightOpen(true);
    ui().setRightBaseWidth(RIGHT_INLINE_DETAIL_MIN_WIDTH + 80);
    ui().openFileTabInPane(0, ROOT_B, 'README.md', { pinned: true, mode: 'render' });
    expect(ui().panes[0].sheetOpen).toBe(false);
    expect(ui().panes[0].selectedItemRoot).toBe(ROOT_B);

    const evicted = ws().pruneExpiredFilePreviews(Date.now() + FILE_PREVIEW_IDLE_TTL_MS + 60_000);
    expect(evicted).toBe(2);
    expect(ws().filePreviewCache[workspaceCacheKey(ROOT_B, 'README.md')]).toBeDefined();
    expect(ws().filePreviewCache[workspaceCacheKey(ROOT_A, 'README.md')]).toBeUndefined();
    expect(ws().filePreviewCache[workspaceCacheKey(ROOT_B, 'notes/bg.md')]).toBeUndefined();
  });

  it('目录级变更通知对当前可见预览走 SWR 保留旧缓存并命中 SHA-256 短路，零卸载零引用变化', async () => {
    const { readWorkspaceFile } = mockFileRpc();
    const ws = useWorkspaceStore.getState;
    const ui = useUiStore.getState;

    ws().setWorkspaceRoot(ROOT_A);
    const initial = await ws().readWorkspaceFile(ROOT_A, 'docs/guide.md');
    await ws().readWorkspaceFile(ROOT_A, 'docs/other.md');

    ui().setRightOpen(true);
    ui().openFileTabInPane(0, ROOT_A, 'docs/guide.md', { pinned: true, mode: 'render' });

    const beforeRef = ws().filePreviewCache[workspaceCacheKey(ROOT_A, 'docs/guide.md')];
    expect(beforeRef).toBe(initial);

    // 同目录任意无关文件变动触发目录级通知：后台文件可淘汰，但当前可见 docs/guide.md 绝不先删缓存
    ws().invalidateDirectories(ROOT_A, ['docs'], false);
    expect(ws().filePreviewCache[workspaceCacheKey(ROOT_A, 'docs/guide.md')]).toBe(beforeRef);
    expect(ws().filePreviewCache[workspaceCacheKey(ROOT_A, 'docs/other.md')]).toBeUndefined();

    // 等待异步 force:true 校对完成：SHA-256 一致时保持对象引用 100% 恒定
    await vi.waitFor(() => expect(readWorkspaceFile).toHaveBeenCalledTimes(3));
    expect(ws().filePreviewCache[workspaceCacheKey(ROOT_A, 'docs/guide.md')]).toBe(beforeRef);
  });

  it('useWorkspaceFile 为同文件保留最近有效预览防止单帧缓存缺失引发卸载，切文件立即释放', async () => {
    mockFileRpc();
    const ws = useWorkspaceStore.getState;
    const loaded = await ws().readWorkspaceFile(ROOT_A, 'docs/guide.md');

    const Probe: React.FC<{ path: string }> = ({ path }) => {
      const { preview } = useWorkspaceFile(ROOT_A, path, false, false);
      return React.createElement('div', { 'data-preview-sha': preview?.sha256 ?? 'none' });
    };

    const harness = mountHookHarness(hookBridge, Probe, { path: 'docs/guide.md' });
    try {
      expect(findElement(harness.getTree(), (el) => el.props['data-preview-sha'] === loaded!.sha256)).not.toBeNull();

      // 模拟外部瞬态清缓存 1 帧：同路径仍保活上一次有效预览
      useWorkspaceStore.setState({ filePreviewCache: {} });
      const rerendered = harness.rerender({ path: 'docs/guide.md' });
      expect(findElement(rerendered, (el) => el.props['data-preview-sha'] === loaded!.sha256)).not.toBeNull();

      // 切到另一未缓存路径时立刻释放旧文件引用
      const switched = harness.rerender({ path: 'docs/another.md' });
      expect(findElement(switched, (el) => el.props['data-preview-sha'] === 'none')).not.toBeNull();
    } finally {
      harness.unmount();
    }
  });
});

describe('BUG 0175 · Git Diff 静止零跳顶与可见 Diff SWR', () => {
  it('GitDiffSheet 的 moveTo 按 sequence 仅消费一次，后台刷新生成新 files 数组绝不重复 scrollIntoView', () => {
    const fileA = { path: 'src/a.ts', status: 'M', staged: false };
    const fileB = { path: 'src/b.ts', status: 'M', staged: false };
    const scrollIntoViewA = vi.fn();
    const scrollIntoViewB = vi.fn();

    const makeProps = (
      files: typeof fileA[],
      moveTo: { id: string; sequence: number } | null,
    ) => ({
      root: ROOT_A,
      files,
      active: 'unstaged::src/a.ts',
      activeViewing: true,
      comments: [],
      moveTo,
      onActive: vi.fn(),
      onNavigate: vi.fn(),
      onComment: vi.fn(),
      onStage: vi.fn(),
      writable: true,
      pendingReview: null,
    });

    const moveTo1 = { id: 'unstaged::src/a.ts', sequence: 1 };
    const harness = mountHookHarness(hookBridge, GitDiffSheet, makeProps([fileA, fileB], null));
    try {
      // 绑定 mock section DOM（模拟首次挂载完成的两个 section）
      const sections = [
        findElement(harness.getTree(), (el) => el.props.id === 'unstaged::src/a.ts'),
        findElement(harness.getTree(), (el) => el.props.id === 'unstaged::src/b.ts'),
      ];
      (sections[0]?.props.onAttachSection as (id: string, node: unknown) => void)?.(
        'unstaged::src/a.ts',
        { scrollIntoView: scrollIntoViewA },
      );
      (sections[1]?.props.onAttachSection as (id: string, node: unknown) => void)?.(
        'unstaged::src/b.ts',
        { scrollIntoView: scrollIntoViewB },
      );

      // 1. 首次收到 sequence=1：精确跳转 1 次
      harness.rerender(makeProps([fileA, fileB], moveTo1));
      expect(scrollIntoViewA).toHaveBeenCalledTimes(1);

      // 2. 模拟后台 Git 状态刷新产出全新 files 数组引用（同一 moveTo1）：绝不重复跳顶
      harness.rerender(makeProps([{ ...fileA }, { ...fileB }], moveTo1));
      harness.rerender(makeProps([{ ...fileA }, { ...fileB }], { ...moveTo1 }));
      expect(scrollIntoViewA).toHaveBeenCalledTimes(1);

      // 3. 用户显式点击新目标 sequence=2：正常触发新跳转
      harness.rerender(makeProps([{ ...fileA }, { ...fileB }], { id: 'unstaged::src/b.ts', sequence: 2 }));
      expect(scrollIntoViewB).toHaveBeenCalledTimes(1);
    } finally {
      harness.unmount();
    }
  });

  it('writeWorkspaceFile 保存时若该文件 Diff 正在展示，保留旧缓存并发起 SWR 刷新而不闪回空态', async () => {
    const { getFileDiff } = mockFileRpc({
      writeWorkspaceFile: vi.fn().mockResolvedValue({ totalBytes: 30, sha256: 'sha-new' }),
    });
    const ws = useWorkspaceStore.getState;
    const ui = useUiStore.getState;

    await ws().loadFileDiff(ROOT_A, 'docs/guide.md', false);
    const key = fileDiffKey(ROOT_A, 'docs/guide.md', false);
    const beforeDiff = ws().fileDiffCache[key];
    expect(beforeDiff).toBeDefined();

    ui().setRightOpen(true);
    ui().openFileTabInPane(0, ROOT_A, 'docs/guide.md', { pinned: true, mode: 'diff' });

    await ws().writeWorkspaceFile(ROOT_A, 'docs/guide.md', '# 更新后内容');
    expect(ws().fileDiffCache[key]).toBeDefined();
    await vi.waitFor(() => expect(getFileDiff).toHaveBeenCalledTimes(2));
  });
});

describe('BUG 0175 · 内置浏览器水合保活与协调器幂等投影', () => {
  it('hydrateSessionManualTabs 保留站内已跳转的存活手动标签与未落盘新标签，绝不触发 loadURL 重刷或 disposeView', () => {
    const bridge: DesktopBrowserBridge = {
      navigate: vi.fn().mockResolvedValue(undefined),
      goBack: vi.fn().mockResolvedValue(undefined),
      goForward: vi.fn().mockResolvedValue(undefined),
      reload: vi.fn().mockResolvedValue(undefined),
      openDevTools: vi.fn().mockResolvedValue(undefined),
      syncBounds: vi.fn().mockResolvedValue(undefined),
      setOccluded: vi.fn().mockResolvedValue({}),
      revealSurface: vi.fn().mockResolvedValue(undefined),
      disposeView: vi.fn().mockResolvedValue(undefined),
      onNavigationState: vi.fn().mockReturnValue(() => {}),
    };
    const bounds = { x: 0, y: 0, width: 800, height: 600 };

    const store = useBrowserStore.getState();
    store.setActiveSession('sess-browser-0175');
    const tab1 = store.createTab('pane-0', 'http://localhost:5173', { openSheet: true });
    const surface = connectBrowserSurface({
      paneKey: 'pane-0',
      bridge,
      initiallyOccluded: false,
      getBounds: () => bounds,
    });
    try {
      expect(bridge.navigate).toHaveBeenCalledTimes(1);

      // 模拟用户在页面内点击链接完成站内跳转，并另开一个尚未落盘的手动标签
      store.applyNavigationState({
        paneKey: tab1.surfaceKey,
        url: 'http://localhost:5173/docs#section-2',
        title: 'Section 2',
        isLoading: false,
        canGoBack: true,
        canGoForward: false,
        recentConsoleErrors: [],
      });
      const tab2 = store.createTab('pane-0', 'http://localhost:5173/preview', { openSheet: false });
      store.selectTab('pane-0', tab1.id, { openSheet: true });
      vi.mocked(bridge.navigate).mockClear();

      // 服务端快照回包携带旧 URL 且不含 tab2：绝不把 tab1 重置为 hydratedLazy 或覆盖回旧 URL，也绝不销毁 tab2
      store.hydrateSessionManualTabs('sess-browser-0175', {
        'pane-0': {
          active_tab_id: tab1.id,
          preset: 'fill',
          tabs: [{ id: tab1.id, url: 'http://localhost:5173', title: 'Home', preset: 'fill' }],
        },
        'pane-1': { active_tab_id: '', preset: 'fill', tabs: [] },
      });

      const pane = useBrowserStore.getState().byPane['pane-0'];
      expect(pane.tabs.map((t) => t.id)).toEqual([tab1.id, tab2.id]);
      expect(pane.tabs[0]?.url).toBe('http://localhost:5173/docs#section-2');
      expect(pane.tabs[0]?.hydratedLazy).toBe(false);
      expect(pane.activeTabId).toBe(tab1.id);
      expect(bridge.navigate).not.toHaveBeenCalled();
      expect(bridge.disposeView).not.toHaveBeenCalled();
    } finally {
      surface.dispose();
    }
  });

  it('hydrateSessionFromServer 幂等投影在状态完全一致时不重建 ui.store.panes 引用', () => {
    const payload = createDefaultSessionRightSide({
      hasWorkspaceOrMounts: true,
      boardPlacement: 'embedded',
      fallbackBaseWidth: 420,
    });
    const record = {
      sessionId: 'sess-idem',
      schemaVersion: 1,
      revision: 2,
      stateJson: JSON.stringify(payload),
      updatedByClientId: 'other-client',
      updatedUnixMs: Date.now(),
    };
    const ctx = {
      validRoots: [ROOT_A],
      hasWorkspaceOrMounts: true,
      validMountIds: [],
      registeredPluginTabIds: [],
      pluginsReady: true,
      validTerminalTaskIds: [],
      terminalTasksReady: false,
      isArchived: false,
    };

    hydrateSessionFromServer('sess-idem', record, ctx, { isCurrentActive: true });
    const panesBefore = useUiStore.getState().panes;

    // 再次收到相同/不高于本地修订号的快照：保持 ui.store.panes 引用 100% 稳定
    hydrateSessionFromServer('sess-idem', record, ctx, { isCurrentActive: true });
    expect(useUiStore.getState().panes).toBe(panesBefore);
  });
});

// @vitest-environment node
/**
 * BUG 0178 全链路回归测试：
 * - `filesTreeCollapsed` 偏好清洗、水合与持久化；
 * - 文件预览应用内最大化状态机、全量自动退出守卫与原生浏览器遮挡联动；
 * - `RightFilesPane` 零卸载折叠、防白屏自愈与禅模式独立覆写；
 * - `FilePreviewSheet`、`RightSideCardHeader`、`Escape` 优先级链与 `ReviewDraftPopover` 防泄漏。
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

import type { DesktopPreferences } from '@shared/types';
import { sanitizePreferences } from '../../../src/main/storage/store-sanitize';
import { ReviewDraftPopover } from '@/components/markdown-editor/ReviewDraftPopover';
import { RightFilesPane } from '@/features/right-side/RightFilesPane';
import { RightSideCardHeader } from '@/features/right-side/RightSideCardHeader';
import { FilePreviewSheet } from '@/features/right-side/files/FilePreviewSheet';
import { dismissTopmostEscapeLayer } from '@/lib/keybindings';
import { setSimulatedRuntimeOverride, setVerdorClientForTests } from '@/platform/runtime';
import { enterSessionOptimistic } from '@/stores/right-side-session.coordinator';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import {
  selectGlobalOverlayOccluded,
  selectPaneOccludedForBrowser,
  useUiStore,
} from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

const ROOT = '/repo/verdor-0178';

function createMockClient(prefsOverride: Partial<DesktopPreferences> = {}) {
  const client = {
    getPreferences: vi.fn().mockResolvedValue(prefsOverride),
    updatePreferences: vi.fn().mockResolvedValue(prefsOverride),
    getGitStatus: vi.fn().mockResolvedValue({ branch: 'master', changes: [] }),
    listWorktrees: vi.fn().mockResolvedValue({ worktrees: [] }),
    listDirectory: vi.fn().mockResolvedValue({ entries: [] }),
    readFile: vi.fn().mockResolvedValue({
      content: new TextEncoder().encode('# Hello'),
      truncated: false,
      totalBytes: '7',
      isBinary: false,
      mimeType: 'text/markdown',
    }),
    watchWorkspace: vi.fn().mockResolvedValue({}),
    unwatchWorkspace: vi.fn().mockResolvedValue({}),
  };
  setVerdorClientForTests(client as never);
  return client;
}

function setupWorkspaceSession(sessionId = 'sess-0178') {
  useProjectStore.setState({
    projectsById: { 'proj-1': { projectId: 'proj-1', displayName: 'VerdorDesktop', originRootPath: ROOT } as never },
    activeMountIdBySession: { [sessionId]: 'mount-1' },
  });
  useSessionStore.setState((prev) => ({
    ...prev,
    activeSessionId: sessionId,
    view: {
      ...prev.view,
      session: {
        sessionId,
        workspaceRoot: ROOT,
        mounts: [{ mountId: 'mount-1', projectId: 'proj-1', originRootPath: ROOT, activeTargetPath: ROOT, mountAlias: 'VerdorDesktop', status: 'active' }],
      } as never,
    },
  }));
}

afterEach(() => {
  setSimulatedRuntimeOverride(null);
  setVerdorClientForTests(null);
  vi.restoreAllMocks();
  useUiStore.getState().reset();
  useWorkspaceStore.getState().reset();
  useSessionStore.getState().reset();
  useProjectStore.getState().reset();
});

describe('BUG 0178 · 偏好持久化与最大化状态守卫', () => {
  it('sanitizePreferences 与 ui.store 正确清洗、水合并持久化 filesTreeCollapsed', async () => {
    const defaults = {
      lastMode: null, lastWorkspaceRoot: ROOT, sidebarWidth: 240, terminalHeight: 240,
      terminalOpen: false, markdownAutoSave: true, sourceAutoSave: false,
      filesTreeCollapsed: false, clientId: 'test-client',
    } as DesktopPreferences;

    expect(sanitizePreferences({ filesTreeCollapsed: true }, defaults).filesTreeCollapsed).toBe(true);
    expect(
      sanitizePreferences({ filesTreeCollapsed: 'bad' as unknown as boolean }, defaults).filesTreeCollapsed,
    ).toBe(false);

    const client = createMockClient({ filesTreeCollapsed: true });
    await useUiStore.getState().hydrateFromPreferences();
    expect(useUiStore.getState().filesTreeCollapsed).toBe(true);

    useUiStore.getState().toggleFilesTreeCollapsed();
    expect(useUiStore.getState().filesTreeCollapsed).toBe(false);
    expect(client.updatePreferences).toHaveBeenLastCalledWith({ filesTreeCollapsed: false });

    useUiStore.getState().setFilesTreeCollapsed(true);
    expect(useUiStore.getState().filesTreeCollapsed).toBe(true);
    expect(client.updatePreferences).toHaveBeenLastCalledWith({ filesTreeCollapsed: true });
  });

  it('最大化支持全模块与插件统一进入，空白启动台禁入，正确联动浏览器遮挡并在边界动作自动退出', () => {
    const ui = useUiStore.getState;
    ui().enterFilePreviewMaximize(0);
    expect(ui().filePreviewMaximizedPane).toBeNull();

    // 右侧已展开但尚未打开任何标签（空白启动台）时不允许进入最大化
    ui().setRightOpen(true);
    ui().closeTabInPane(0, ui().panes[0].activeTab ?? 'files');
    for (const tab of [...ui().panes[0].openTabs]) {
      ui().closeTabInPane(0, tab);
    }
    expect(ui().panes[0].activeTab).toBeNull();
    ui().enterFilePreviewMaximize(0);
    expect(ui().filePreviewMaximizedPane).toBeNull();

    // 任意激活模块（如 files / git / browser）均支持全屏最大化
    ui().openModuleInPane(0, 'files');
    ui().openFileTabInPane(0, ROOT, 'README.md', { pinned: true });
    ui().openFileTabInPane(0, ROOT, 'src/main.ts', { pinned: true });
    ui().enterFilePreviewMaximize(0);
    expect(ui().filePreviewMaximizedPane).toBe(0);
    expect(selectGlobalOverlayOccluded(ui())).toBe(true);
    expect(selectPaneOccludedForBrowser(ui(), 1)).toBe(true);

    // 最大化态切换同分栏其他标签（如切到 browser / git）保持全屏，且全屏浏览器本身不被全局遮挡冻结
    ui().openModuleInPane(0, 'browser');
    expect(ui().filePreviewMaximizedPane).toBe(0);
    expect(selectGlobalOverlayOccluded(ui())).toBe(false);
    expect(selectPaneOccludedForBrowser(ui(), 0)).toBe(false);
    expect(selectPaneOccludedForBrowser(ui(), 1)).toBe(true);

    // 关闭最后一个标签退回空启动台时自动退出最大化
    for (const tab of [...ui().panes[0].openTabs]) {
      ui().closeTabInPane(0, tab);
    }
    expect(ui().filePreviewMaximizedPane).toBeNull();
    expect(selectGlobalOverlayOccluded(ui())).toBe(false);

    const reenter = () => {
      ui().setRightOpen(true);
      ui().openFileTabInPane(0, ROOT, 'README.md', { pinned: true });
      ui().enterFilePreviewMaximize(0);
      expect(ui().filePreviewMaximizedPane).toBe(0);
    };

    reenter(); ui().setRightSplit(true); expect(ui().filePreviewMaximizedPane).toBeNull();

    ui().openFileTabInPane(1, ROOT, 'README.md', { pinned: true });
    ui().enterFilePreviewMaximize(1);
    expect(ui().filePreviewMaximizedPane).toBe(1);
    ui().setRightSplit(false);
    expect(ui().filePreviewMaximizedPane).toBeNull();

    reenter(); ui().collapsePaneSheet(0); expect(ui().filePreviewMaximizedPane).toBeNull();
    reenter(); ui().setRightOpen(false); expect(ui().filePreviewMaximizedPane).toBeNull();
    reenter(); enterSessionOptimistic('sess-next'); expect(ui().filePreviewMaximizedPane).toBeNull();
  });
});

describe('BUG 0178 · RightFilesPane 零卸载折叠、防白屏与禅模式覆写', () => {
  it('折叠文件树保持 DOM 挂载与 inert，关闭最后文件自动展树且不污染持久化偏好，禅模式独立覆写', () => {
    setupWorkspaceSession();
    createMockClient();
    useUiStore.getState().setRightOpen(true);
    useUiStore.getState().openFileTabInPane(0, ROOT, 'README.md', { pinned: true });

    const harness = mountHookHarness(hookBridge, RightFilesPane, {
      paneIdx: 0,
      pane: useUiStore.getState().panes[0],
      inlineDetail: false,
    });
    const rerenderPane = () =>
      harness.rerender({ paneIdx: 0, pane: useUiStore.getState().panes[0], inlineDetail: false });

    try {
      let shell = findElement(harness.getTree(), (el) => el.props['data-slot'] === 'right-files-list-shell')!;
      expect(shell.props['data-collapsed']).toBe('false');
      expect(shell.props.inert).toBe(false);
      const collapseBtn = findElement(harness.getTree(), (el) => el.props['data-slot'] === 'files-tree-collapse-btn')!;
      let sheetEl = findElement(harness.getTree(), (el) => el.type === FilePreviewSheet)!;
      expect(sheetEl.props.isTreeCollapsed).toBe(false);

      // 点击收起：保持 right-files-list 零卸载，外层切 inert + w-0
      (collapseBtn.props.onClick as () => void)();
      let tree = rerenderPane();
      expect(useUiStore.getState().filesTreeCollapsed).toBe(true);
      shell = findElement(tree, (el) => el.props['data-slot'] === 'right-files-list-shell')!;
      expect(shell.props['data-collapsed']).toBe('true');
      expect(shell.props.inert).toBe(true);
      expect(shell.props['aria-hidden']).toBe(true);
      expect(String(shell.props.className)).toContain('w-0');
      expect(findElement(tree, (el) => el.props['data-slot'] === 'right-files-list')).not.toBeNull();

      // 防白屏：关闭最后一个文件后自动展树，但持久化 filesTreeCollapsed 仍为 true
      useUiStore.getState().closeFileTabInPane(0, ROOT, 'README.md');
      tree = rerenderPane();
      expect(useUiStore.getState().filesTreeCollapsed).toBe(true);
      shell = findElement(tree, (el) => el.props['data-slot'] === 'right-files-list-shell')!;
      expect(shell.props['data-collapsed']).toBe('false');
      expect(shell.props.inert).toBe(false);

      // 禅模式最大化自动临时折树且不污染持久化偏好，支持临时展树并在退出后恢复持久化态
      useUiStore.getState().setFilesTreeCollapsed(false);
      useUiStore.getState().openFileTabInPane(0, ROOT, 'README.md', { pinned: true });
      useUiStore.getState().enterFilePreviewMaximize(0);
      tree = rerenderPane();
      expect(useUiStore.getState().filesTreeCollapsed).toBe(false);
      expect(findElement(tree, (el) => el.props['data-slot'] === 'right-files-list-shell')!.props['data-collapsed']).toBe('true');
      expect(
        findElement(tree, (el) => el.props['data-slot'] === 'right-files-pane')!.props['data-file-preview-maximized'],
      ).toBe('true');
      sheetEl = findElement(tree, (el) => el.type === FilePreviewSheet)!;
      expect(sheetEl.props.isTreeCollapsed).toBe(true);

      (sheetEl.props.onExpandTree as () => void)();
      tree = rerenderPane();
      expect(findElement(tree, (el) => el.props['data-slot'] === 'right-files-list-shell')!.props['data-collapsed']).toBe('false');
      expect(useUiStore.getState().filesTreeCollapsed).toBe(false);

      useUiStore.getState().exitFilePreviewMaximize();
      tree = rerenderPane();
      expect(findElement(tree, (el) => el.props['data-slot'] === 'right-files-list-shell')!.props['data-collapsed']).toBe('false');
    } finally {
      harness.unmount();
    }
  });

  it('FilePreviewSheet 渲染展开树按钮，RightSideCardHeader 在右上角承载最大化切换并在 macOS Electron 最大化下避让交通灯', () => {
    createMockClient();
    const onExpandTree = vi.fn();
    const sheetHarness = mountHookHarness(hookBridge, FilePreviewSheet, {
      root: ROOT, path: 'README.md', paneIdx: 0, mode: 'render', hasDiff: false, staged: false,
      onQuote: vi.fn(), isTreeCollapsed: true, onExpandTree,
    });
    try {
      const expandBtn = findElement(sheetHarness.getTree(), (el) => el.props['data-slot'] === 'files-tree-expand-btn')!;
      expect(findElement(sheetHarness.getTree(), (el) => el.props['data-slot'] === 'file-preview-maximize-btn')).toBeNull();
      expect(findElement(sheetHarness.getTree(), (el) => el.props['aria-label'] === '收起预览')).toBeNull();
      expect(expandBtn.props['aria-label']).toBe('展开文件树');
      (expandBtn.props.onClick as () => void)();
      expect(onExpandTree).toHaveBeenCalledTimes(1);
    } finally {
      sheetHarness.unmount();
    }

    setSimulatedRuntimeOverride('electron');
    const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { platform: 'MacIntel', userAgent: 'Macintosh' },
    });
    try {
      useUiStore.getState().setRightOpen(true);
      useUiStore.getState().openFileTabInPane(0, ROOT, 'README.md', { pinned: true });
      useUiStore.getState().enterFilePreviewMaximize(0);
      const headerHarness = mountHookHarness(hookBridge, RightSideCardHeader, {
        paneIdx: 0, pane: useUiStore.getState().panes[0], effectiveActiveTab: 'files',
        registeredPluginSlots: [], activePluginSlot: null, isMobileViewport: false,
        isMobileFullscreenSheet: false, isFilePreviewMaximized: true, headerTitleRef: { current: null },
      });
      try {
        let headerEl = findElement(headerHarness.getTree(), (el) => el.props['data-pane-header'] === 0)!;
        expect(headerEl.props['data-file-preview-maximized']).toBe('true');
        expect(String(headerEl.props.className)).toContain('h-[52px]');
        expect(String(headerEl.props.className)).toContain('pl-[92px]');
        expect(String(headerEl.props.className)).toContain('verdor-drag-region');
        expect(findElement(headerHarness.getTree(), (el) => el.props['aria-label'] === '收起详情')).toBeNull();

        const maxBtn = findElement(
          headerHarness.getTree(),
          (el) => el.props['data-slot'] === 'file-preview-maximize-btn',
        )!;
        expect(maxBtn).not.toBeNull();
        expect(maxBtn.props['aria-label']).toBe('退出最大化');
        expect(maxBtn.props['aria-pressed']).toBe(true);
        (maxBtn.props.onClick as () => void)();
        expect(useUiStore.getState().filePreviewMaximizedPane).toBeNull();

        useUiStore.getState().setWindowFullscreen(true);
        headerEl = findElement(headerHarness.rerender(), (el) => el.props['data-pane-header'] === 0)!;
        expect(String(headerEl.props.className)).toContain('h-11');
        expect(String(headerEl.props.className)).not.toContain('pl-[92px]');
      } finally {
        headerHarness.unmount();
      }
    } finally {
      if (origNav) Object.defineProperty(globalThis, 'navigator', origNav);
      else Reflect.deleteProperty(globalThis, 'navigator');
    }
  });
});

describe('BUG 0178 · Escape 优先级链与 ReviewDraftPopover 防泄漏', () => {
  it('按命令面板 -> 最大化预览 -> 抽屉逐层退出，且 Popover 打开时让渡 Escape', () => {
    const ui = useUiStore.getState;
    ui().setRightOpen(true);
    ui().openFileTabInPane(0, ROOT, 'README.md', { pinned: true });
    ui().enterFilePreviewMaximize(0);
    ui().setCommandPaletteOpen(true);

    const runEscape = () => {
      const s = ui();
      return dismissTopmostEscapeLayer([
        { id: 'command-palette', isActive: () => s.commandPaletteOpen, dismiss: () => s.setCommandPaletteOpen(false) },
        {
          id: 'file-preview-maximized',
          isActive: () => s.popoverOpenCount === 0 && s.filePreviewMaximizedPane !== null,
          dismiss: () => s.exitFilePreviewMaximize(),
        },
        {
          id: 'right-side-sheet',
          isActive: () => s.popoverOpenCount === 0 && (s.panes[0].sheetOpen || s.panes[1].sheetOpen),
          dismiss: () => s.collapseAllSheets(),
        },
      ]);
    };

    expect(runEscape()).toBe('command-palette');
    expect(ui().filePreviewMaximizedPane).toBe(0);

    ui().setPopoverOpen(true);
    expect(runEscape()).toBeNull();
    expect(ui().filePreviewMaximizedPane).toBe(0);
    ui().setPopoverOpen(false);

    expect(runEscape()).toBe('file-preview-maximized');
    expect(ui().filePreviewMaximizedPane).toBeNull();
    expect(ui().panes[0].sheetOpen).toBe(true);

    expect(runEscape()).toBe('right-side-sheet');
    expect(ui().panes[0].sheetOpen).toBe(false);
  });

  it('ReviewDraftPopover 按 Escape 同时调用 preventDefault 与 stopPropagation', () => {
    const onClose = vi.fn();
    const harness = mountHookHarness(hookBridge, ReviewDraftPopover, {
      filePath: 'README.md',
      target: { startBlock: 1, endBlock: 1, approxStartLine: 1, approxEndLine: 1, blockTextHash: 'abc' },
      onSubmit: vi.fn(),
      onClose,
    });
    try {
      const formEl = findElement(harness.getTree(), (el) => el.props['data-slot'] === 'markdown-review-draft')!;
      const preventDefault = vi.fn();
      const stopPropagation = vi.fn();
      (formEl.props.onKeyDown as (ev: unknown) => void)({ key: 'Escape', preventDefault, stopPropagation });
      expect(preventDefault).toHaveBeenCalledTimes(1);
      expect(stopPropagation).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      harness.unmount();
    }
  });
});

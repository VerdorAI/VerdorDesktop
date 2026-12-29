import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeBackgroundTaskSummary, type BackgroundTaskSummary__Output } from '@shared/types/index';
import { findElement, mountHookHarness, type HookDispatcher } from './helpers/settings-test-harness';

const bridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  const hooks = Object.fromEntries(
    Object.entries(actual).map(([name, original]) => {
      if (name === 'useImperativeHandle') {
        return [
          name,
          (...args: unknown[]) =>
            bridge.current ? undefined : Reflect.apply(original as (...a: unknown[]) => unknown, null, args),
        ];
      }
      if (name === 'useDeferredValue') {
        return [
          name,
          (...args: unknown[]) =>
            bridge.current ? args[0] : Reflect.apply(original as (...a: unknown[]) => unknown, null, args),
        ];
      }
      const key = name === 'useLayoutEffect' ? 'useEffect' : name;
      if (typeof original !== 'function' || !/^use(State|Effect|Ref|Callback|Memo|Context)$/.test(key)) {
        return [name, original];
      }
      return [
        name,
        (...args: unknown[]) =>
          Reflect.apply(bridge.current?.[key as keyof HookDispatcher] ?? original, null, args),
      ];
    }),
  );
  return { ...hooks, default: hooks };
});

vi.mock('zustand', async (importOriginal) => {
  const actual = await importOriginal<typeof import('zustand')>();
  function create(init?: unknown): unknown {
    if (!init) return create;
    const store = actual.create(init as never);
    return Object.assign((select = (state: unknown) => state) => select(store.getState()), store);
  }
  return { ...actual, create };
});

vi.mock('zustand/react/shallow', () => ({
  useShallow: <T,>(selector: T) => selector,
}));

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
}));

import { MarketRSide } from '@/features/market/MarketRSide';
import { BoardCardsStack } from '@/features/right-side/board/BoardCardsStack';
import { FilePreviewSheet } from '@/features/right-side/files/FilePreviewSheet';
import { RightFilesPane } from '@/features/right-side/RightFilesPane';
import { RightGitPane } from '@/features/right-side/RightGitPane';
import { RightSideBoardTab } from '@/features/right-side/RightSideBoardTab';
import { RightSideBrowserTab } from '@/features/right-side/RightSideBrowserTab';
import { RightSideCard } from '@/features/right-side/RightSideCard';
import { RightSideTerminalTab } from '@/features/right-side/RightSideTerminalTab';
import { SheetContentLoading } from '@/features/right-side/SheetContentLoading';
import { XtermViewport } from '@/features/terminal/XtermViewport';
import { UsageRSide } from '@/features/usage/UsageRSide';
import { useMarketStore } from '@/stores/market.store';
import { useSessionStore } from '@/stores/session.store';
import { useTerminalStore } from '@/stores/terminal.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore, workspaceCacheKey } from '@/stores/workspace.store';

interface FakeBrowserRaf {
  readonly flushNextFrame: () => number;
  readonly restore: () => void;
}

function installFakeBrowserRaf(): FakeBrowserRaf {
  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevDocument = g.document;
  let nextId = 1;
  const queue = new Map<number, FrameRequestCallback>();

  g.window = {
    innerWidth: 1440,
    requestAnimationFrame: (cb: FrameRequestCallback) => {
      const id = nextId++;
      queue.set(id, cb);
      return id;
    },
    cancelAnimationFrame: (id: number) => {
      queue.delete(id);
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    setTimeout,
    clearTimeout,
  };
  g.document = {
    documentElement: { classList: { contains: () => false } },
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  return {
    flushNextFrame: () => {
      const batch = Array.from(queue.entries());
      queue.clear();
      for (const [, cb] of batch) cb(performance.now());
      return batch.length;
    },
    restore: () => {
      queue.clear();
      if (prevWindow === undefined) delete g.window;
      else g.window = prevWindow;
      if (prevDocument === undefined) delete g.document;
      else g.document = prevDocument;
    },
  };
}

function collectElements(
  node: React.ReactNode,
  predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
  out: Array<React.ReactElement<Record<string, unknown>>> = [],
): Array<React.ReactElement<Record<string, unknown>>> {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) collectElements(child, predicate, out);
    return out;
  }
  const el = node as React.ReactElement<Record<string, unknown>>;
  if (predicate(el)) out.push(el);
  collectElements(el.props?.children as React.ReactNode, predicate, out);
  return out;
}

function makeTask(id: string, sessionId: string): BackgroundTaskSummary__Output {
  return normalizeBackgroundTaskSummary({
    taskId: id, sessionId, workspaceRoot: '/repo', scope: 'TASK_SCOPE_SESSION',
    status: 'TASK_STATUS_RUNNING', title: `Task ${id}`, kind: 'agent_pty', command: 'echo hi',
    cols: 80, rows: 24, exitCode: 0, viewportOwnerClientId: '',
    createdUnixMs: '1000', updatedUnixMs: '1000',
  });
}

let activeRaf: FakeBrowserRaf | null = null;

afterEach(() => {
  activeRaf?.restore();
  activeRaf = null;
  useSessionStore.getState().reset();
  useUiStore.getState().reset();
  useTerminalStore.getState().reset();
  useWorkspaceStore.getState().reset();
  useMarketStore.getState().reset();
  vi.restoreAllMocks();
});

describe('RSide 全模块异步刷新与按需懒保活契约', () => {
  it('RightSideCard 全标签首帧异步让帧且 1s 内零骨架闪烁，未曾激活的 board/terminal/browser 绝不提前挂载，激活后保持存活直至关闭', () => {
    vi.useFakeTimers();
    try {
      activeRaf = installFakeBrowserRaf();
      useSessionStore.setState({ activeSessionId: 'sess-rside' });
      const ui = useUiStore.getState();
      ui.setRightOpen(true);
      ui.openModuleInPane(0, 'board');
      ui.openModuleInPane(0, 'terminal');
      ui.openModuleInPane(0, 'browser');
      ui.openModuleInPane(0, 'files');
      ui.openModuleInPane(0, 'git');

      const card = mountHookHarness(bridge, RightSideCard, { paneIdx: 0, viewportWidth: 1440 });
      // 首帧（< 1s）：呈现静默空白占位（零 SheetContentLoading 闪烁），git 与未访问的 board/terminal/browser 全部未同步挂载
      expect(findElement(card.getTree(), (el) => el.props?.['data-slot'] === 'right-pane-async-blank')).not.toBeNull();
      expect(findElement(card.getTree(), (el) => el.type === SheetContentLoading)).toBeNull();
      expect(findElement(card.getTree(), (el) => el.type === RightGitPane)).toBeNull();
      expect(findElement(card.getTree(), (el) => el.type === RightSideBoardTab)).toBeNull();
      expect(findElement(card.getTree(), (el) => el.type === RightSideTerminalTab)).toBeNull();
      expect(findElement(card.getTree(), (el) => el.type === RightSideBrowserTab)).toBeNull();

      // 放行一帧：当前激活的 git 挂载并进入入场态，未曾访问的 board/terminal/browser 依旧保持未挂载
      activeRaf.flushNextFrame();
      const afterGit = card.rerender();
      expect(findElement(afterGit, (el) => el.type === RightGitPane)).not.toBeNull();
      expect(findElement(afterGit, (el) => el.type === RightSideTerminalTab)).toBeNull();
      vi.advanceTimersByTime(200);
      card.rerender();

      // 切到 terminal：旧非保活 git 先进入退场态，terminal 绝不抢先同步挂载，且零骨架屏闪烁
      useUiStore.getState().openModuleInPane(0, 'terminal');
      const termFrame0 = card.rerender();
      expect(findElement(termFrame0, (el) => el.type === SheetContentLoading)).toBeNull();
      expect(findElement(termFrame0, (el) => el.type === RightSideTerminalTab)).toBeNull();

      activeRaf.flushNextFrame();
      vi.advanceTimersByTime(120);
      const termFrame1 = card.rerender();
      expect(findElement(termFrame1, (el) => el.type === RightSideTerminalTab)?.props.visible).toBe(true);
      vi.advanceTimersByTime(200);
      card.rerender();

      // 切到 files：terminal 继续保活（visible=false 不卸载），files 首帧静默空白不提前挂载，下一帧挂载
      useUiStore.getState().openModuleInPane(0, 'files');
      const filesFrame0 = card.rerender();
      expect(findElement(filesFrame0, (el) => el.type === RightSideTerminalTab)?.props.visible).toBe(false);
      expect(findElement(filesFrame0, (el) => el.type === RightFilesPane)).toBeNull();
      expect(findElement(filesFrame0, (el) => el.type === SheetContentLoading)).toBeNull();

      activeRaf.flushNextFrame();
      const filesFrame1 = card.rerender();
      expect(findElement(filesFrame1, (el) => el.type === RightFilesPane)).not.toBeNull();
      expect(findElement(filesFrame1, (el) => el.type === RightSideTerminalTab)?.props.visible).toBe(false);

      // 显式关闭 terminal 标签：保活实例立即回收卸载
      useUiStore.getState().closeTabInPane(0, 'terminal');
      expect(findElement(card.rerender(), (el) => el.type === RightSideTerminalTab)).toBeNull();
      card.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('RightSideTerminalTab 对多后台任务实行按需懒保活，首帧不批量实例化全部 XtermViewport', () => {
    activeRaf = installFakeBrowserRaf();
    useSessionStore.setState({ activeSessionId: 'sess-term' });
    useUiStore.getState().setRightOpen(true);
    useUiStore.getState().openModuleInPane(0, 'terminal');
    useTerminalStore.setState({
      tasks: [makeTask('t-1', 'sess-term'), makeTask('t-2', 'sess-term'), makeTask('t-3', 'sess-term')],
      activeTaskId: 't-1',
    });

    const term = mountHookHarness(bridge, RightSideTerminalTab, { paneIdx: 0, visible: true });
    // 合上态（sheetOpen: false）纯列表页：即使经过 rAF 也绝不提前挂载任何隐藏 XtermViewport
    activeRaf.flushNextFrame();
    expect(collectElements(term.rerender(), (el) => el.type === XtermViewport)).toHaveLength(0);
    expect(findElement(term.getTree(), (el) => el.type === SheetContentLoading)).toBeNull();

    // 选中 t-1 展开 Sheet：首帧 0 个 XtermViewport 被同步实例化，展示轻量加载态
    useUiStore.getState().selectItemForSheet(0, 't-1');
    const expandedFrame0 = term.rerender();
    expect(collectElements(expandedFrame0, (el) => el.type === XtermViewport)).toHaveLength(0);
    expect(findElement(expandedFrame0, (el) => el.type === SheetContentLoading)).not.toBeNull();

    // 下一帧：仅挂载当前选中的 t-1，未查看的 t-2 / t-3 不创建 Xterm 实例
    activeRaf.flushNextFrame();
    const viewports1 = collectElements(term.rerender(), (el) => el.type === XtermViewport);
    expect(viewports1.map((el) => (el.props.task as BackgroundTaskSummary__Output).taskId)).toEqual(['t-1']);

    // 切换到 t-3：首帧 t-1 保活隐藏且展示 t-3 占位，下一帧挂载 t-3 并同时保留 t-1
    useTerminalStore.getState().setActiveTask('t-3');
    useUiStore.getState().selectItemForSheet(0, 't-3');
    const switchFrame0 = term.rerender();
    expect(collectElements(switchFrame0, (el) => el.type === XtermViewport)).toHaveLength(1);
    expect(findElement(switchFrame0, (el) => el.type === SheetContentLoading)).not.toBeNull();

    activeRaf.flushNextFrame();
    const viewports2 = collectElements(term.rerender(), (el) => el.type === XtermViewport);
    expect(viewports2.map((el) => (el.props.task as BackgroundTaskSummary__Output).taskId)).toEqual(['t-1', 't-3']);
    term.unmount();
  });

  it('BoardCardsStack 原地并发刷新零骨架闪烁，FilePreviewSheet 大文件切换首帧让出占位再异步解锁正文', () => {
    activeRaf = installFakeBrowserRaf();
    useSessionStore.setState({ activeSessionId: 'sess-board' });

    // 悬浮/内嵌看板切会话绝不回退 SheetContentLoading 骨架导致一闪一闪
    const board = mountHookHarness(bridge, BoardCardsStack, { visible: true, embedded: false });
    expect(findElement(board.getTree(), (el) => el.type === SheetContentLoading)).toBeNull();
    useSessionStore.setState({ activeSessionId: 'sess-board-2' });
    expect(findElement(board.rerender(), (el) => el.type === SheetContentLoading)).toBeNull();
    board.unmount();

    const root = '/repo/docs';
    const path = 'docs/guide.md';
    useWorkspaceStore.setState({
      filePreviewCache: {
        [workspaceCacheKey(root, path)]: {
          path,
          textContent: '# Big Doc\n' + 'paragraph '.repeat(500),
          sha256: 'abc',
          isBinary: false,
          truncated: false,
          totalBytes: 5000,
          loadedFromStart: true,
          detectedMime: 'text/markdown',
          requestedImage: false,
          fetchedUnixMs: 1000,
        },
      },
    });
    const preview = mountHookHarness(bridge, FilePreviewSheet, {
      root, path, paneIdx: 0, mode: 'render', hasDiff: false, staged: false, onQuote: vi.fn(),
    });
    expect(findElement(preview.getTree(), (el) => el.type === SheetContentLoading)).not.toBeNull();
    activeRaf.flushNextFrame();
    expect(findElement(preview.rerender(), (el) => el.type === SheetContentLoading)).toBeNull();
    preview.unmount();
  });

  it('MarketRSide 与 UsageRSide 在展开或切换目标时首帧即出顶栏并异步解锁正文', () => {
    activeRaf = installFakeBrowserRaf();

    const market = mountHookHarness(bridge, MarketRSide, {
      selection: { kind: 'sources' },
      workspaceRoot: '/repo',
      wideRead: false,
      isMobile: false,
      onToggleWideRead: vi.fn(),
      onClose: vi.fn(),
      onSelect: vi.fn(),
    });
    expect(findElement(market.getTree(), (el) => el.props?.['data-market-rside-ready'] === 'false')).not.toBeNull();
    expect(findElement(market.getTree(), (el) => el.type === SheetContentLoading)).not.toBeNull();
    activeRaf.flushNextFrame();
    expect(findElement(market.rerender(), (el) => el.props?.['data-market-rside-ready'] === 'true')).not.toBeNull();
    market.unmount();

    const usage = mountHookHarness(bridge, UsageRSide, {
      providerId: 'claude',
      snapshot: null,
      detail: null,
      activeRange: '7d',
      loading: false,
      error: null,
      refreshing: false,
      onClose: vi.fn(),
      onRefreshProvider: vi.fn(),
      onOpenSession: vi.fn(),
      onManageAuth: vi.fn(),
    });
    expect(findElement(usage.getTree(), (el) => el.props?.['data-usage-rside-ready'] === 'false')).not.toBeNull();
    activeRaf.flushNextFrame();
    expect(findElement(usage.rerender(), (el) => el.props?.['data-usage-rside-ready'] === 'true')).not.toBeNull();

    // 切换目标助手立即重新进入首帧让出态，再经下一帧解锁
    expect(
      findElement(
        usage.rerender({
          providerId: 'codex', snapshot: null, detail: null, activeRange: '7d',
          loading: false, error: null, refreshing: false,
          onClose: vi.fn(), onRefreshProvider: vi.fn(), onOpenSession: vi.fn(), onManageAuth: vi.fn(),
        }),
        (el) => el.props?.['data-usage-rside-ready'] === 'false',
      ),
    ).not.toBeNull();
    activeRaf.flushNextFrame();
    expect(findElement(usage.rerender(), (el) => el.props?.['data-usage-rside-ready'] === 'true')).not.toBeNull();
    usage.unmount();
  });
});

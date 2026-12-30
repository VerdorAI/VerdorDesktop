import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerdorClient } from '@shared/contracts/desktop-api';
import {
  SESSION_RIGHT_SIDE_SCHEMA_VERSION,
  type PersistedSessionRightPaneState,
  type SessionRightSideRecordDto,
  type SessionRightSideStatePayload,
} from '@shared/types/right-side';
import { findElement, mountHookHarness, type HookDispatcher } from './helpers/settings-test-harness';

const bridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  const hooks = Object.fromEntries(
    Object.entries(actual).map(([name, original]) => {
      if (name === 'useImperativeHandle') {
        return [name, (...args: unknown[]) => (bridge.current ? undefined : Reflect.apply(original as (...a: unknown[]) => unknown, null, args))];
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

import { DiffViewer } from '@/components/common/DiffViewer';
import { FlowTimelineViewport } from '@/features/chat-timeline/FlowTimelineViewport';
import { gitFileId } from '@/features/right-side/git/gitChanges';
import { GitDiffSheet } from '@/features/right-side/git/GitDiffSheet';
import { SheetContentLoading } from '@/features/right-side/SheetContentLoading';
import {
  isBrowserAsyncRenderRuntime,
  scheduleAfterPaintTransition,
  useDeferredMount,
  useProgressiveCount,
  useProgressiveTailStart,
} from '@/lib/asyncRender';
import {
  completeConversationEntrance,
  resetConversationEntranceGateForTests,
} from '@/app/layout/conversationEntranceGate';
import { resetVerdorClientForTests, setVerdorClientForTests } from '@/platform/runtime';
import { resetCoordinatorForTest } from '@/stores/right-side-session.coordinator';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { makeSessionSummary } from './helpers/timeline-fixtures';

interface FakeBrowserRaf {
  readonly flushNextFrame: () => number;
  readonly flushAllFrames: (maxFrames?: number) => number;
  readonly cancelledIds: number[];
  readonly restore: () => void;
}

function installFakeBrowserRaf(): FakeBrowserRaf {
  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevDocument = g.document;
  let nextId = 1;
  const queue = new Map<number, FrameRequestCallback>();
  const cancelledIds: number[] = [];

  g.window = {
    requestAnimationFrame: (cb: FrameRequestCallback) => {
      const id = nextId++;
      queue.set(id, cb);
      return id;
    },
    cancelAnimationFrame: (id: number) => {
      if (queue.delete(id)) cancelledIds.push(id);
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

  const flushNextFrame = () => {
    const batch = Array.from(queue.entries());
    queue.clear();
    for (const [, cb] of batch) cb(performance.now());
    return batch.length;
  };
  return {
    flushNextFrame,
    flushAllFrames: (maxFrames = 10) => {
      let total = 0;
      for (let i = 0; i < maxFrames && queue.size > 0; i += 1) total += flushNextFrame();
      return total;
    },
    cancelledIds,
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

function makeGitDiffRecord(sessionId: string, root: string, path: string): SessionRightSideRecordDto {
  const emptyPane: PersistedSessionRightPaneState = {
    open_tabs: [], active_tab: '', open_plugin_tabs: [], active_plugin_tab_id: '',
    open_file_tabs: [], sheet_open: false, custom_sheet_width: null,
    selected_item_path: '', selected_item_root: '', fs_view_mode: 'source', fs_filter: '',
  };
  const payload: SessionRightSideStatePayload = {
    right_open: true, right_base_width: 440, right_split: false, split_ratio: 0.5,
    panes: [
      { ...emptyPane, open_tabs: ['git'], active_tab: 'git', sheet_open: true, selected_item_path: path, selected_item_root: root },
      emptyPane,
    ],
    git: { sub_view: 'changes', diff_filter: 'all', diff_view_mode: 'unified' },
    terminal: { active_task_id: '' },
    workspace_context: { active_mount_id: '' },
    browser: {
      'pane-0': { active_tab_id: '', preset: 'fill', tabs: [] },
      'pane-1': { active_tab_id: '', preset: 'fill', tabs: [] },
    },
  };
  return {
    sessionId, schemaVersion: SESSION_RIGHT_SIDE_SCHEMA_VERSION, revision: 2,
    stateJson: JSON.stringify(payload), updatedByClientId: 'other', updatedUnixMs: 1000,
  };
}

let activeRaf: FakeBrowserRaf | null = null;

afterEach(() => {
  activeRaf?.restore();
  activeRaf = null;
  resetCoordinatorForTest();
  useSessionStore.getState().reset();
  useUiStore.getState().reset();
  useWorkspaceStore.getState().reset();
  resetVerdorClientForTests();
  vi.restoreAllMocks();
});

describe('异步让帧、渐进挂载与会话切换防卡顿契约', () => {
  it('Node 环境默认同步直通；浏览器运行时按帧延迟并在连切时取消陈旧帧', () => {
    expect(isBrowserAsyncRenderRuntime()).toBe(false);
    const syncCalls: string[] = [];
    scheduleAfterPaintTransition(() => syncCalls.push('node-sync'), 2);
    expect(syncCalls).toEqual(['node-sync']);

    activeRaf = installFakeBrowserRaf();
    expect(isBrowserAsyncRenderRuntime()).toBe(true);

    const ran: string[] = [];
    const cancelA = scheduleAfterPaintTransition(() => ran.push('A'), 1);
    const cancelB = scheduleAfterPaintTransition(() => ran.push('B'), 2);
    cancelA();
    expect(activeRaf.cancelledIds).toHaveLength(1);
    expect(ran).toEqual([]);

    activeRaf.flushNextFrame();
    expect(ran).toEqual([]);
    activeRaf.flushNextFrame();
    expect(ran).toEqual(['B']);
    cancelB();
  });

  it('useDeferredMount / useProgressiveCount / useProgressiveTailStart 按帧推进并在 resetKey 变更时重置', () => {
    activeRaf = installFakeBrowserRaf();

    const DeferredProbe = (p: { resetKey: string; immediate?: boolean }) =>
      React.createElement('span', { 'data-ready': String(useDeferredMount(p.resetKey, { immediate: p.immediate })) });
    const deferred = mountHookHarness(bridge, DeferredProbe, { resetKey: 'sess-1' });
    expect((deferred.getTree() as React.ReactElement<{ 'data-ready': string }>).props['data-ready']).toBe('false');
    activeRaf.flushNextFrame();
    expect((deferred.rerender() as React.ReactElement<{ 'data-ready': string }>).props['data-ready']).toBe('true');

    // 切到 sess-2 立即回到未就绪，连切到 sess-3 取消 sess-2 陈旧帧
    expect((deferred.rerender({ resetKey: 'sess-2' }) as React.ReactElement<{ 'data-ready': string }>).props['data-ready']).toBe('false');
    expect((deferred.rerender({ resetKey: 'sess-3' }) as React.ReactElement<{ 'data-ready': string }>).props['data-ready']).toBe('false');
    expect(activeRaf.cancelledIds.length).toBeGreaterThanOrEqual(1);
    activeRaf.flushNextFrame();
    expect((deferred.rerender({ resetKey: 'sess-3' }) as React.ReactElement<{ 'data-ready': string }>).props['data-ready']).toBe('true');
    deferred.unmount();

    const CountProbe = (p: { total: number; resetKey: string }) =>
      React.createElement('span', {
        'data-count': useProgressiveCount(p.total, { initialBatch: 40, stepBatch: 60, resetKey: p.resetKey }),
      });
    const progressive = mountHookHarness(bridge, CountProbe, { total: 120, resetKey: 'repo-a' });
    expect((progressive.getTree() as React.ReactElement<{ 'data-count': number }>).props['data-count']).toBe(40);
    activeRaf.flushNextFrame();
    expect((progressive.rerender() as React.ReactElement<{ 'data-count': number }>).props['data-count']).toBe(100);
    activeRaf.flushNextFrame();
    expect((progressive.rerender() as React.ReactElement<{ 'data-count': number }>).props['data-count']).toBe(120);
    expect((progressive.rerender({ total: 120, resetKey: 'repo-b' }) as React.ReactElement<{ 'data-count': number }>).props['data-count']).toBe(40);
    progressive.unmount();

    const TailProbe = (p: { total: number; resetKey: string }) =>
      React.createElement('span', {
        'data-start': useProgressiveTailStart(p.total, { initialTail: 14, stepBatch: 20, resetKey: p.resetKey }),
      });
    const tail = mountHookHarness(bridge, TailProbe, { total: 50, resetKey: 'sess-a' });
    expect((tail.getTree() as React.ReactElement<{ 'data-start': number }>).props['data-start']).toBe(36);
    activeRaf.flushNextFrame();
    expect((tail.rerender() as React.ReactElement<{ 'data-start': number }>).props['data-start']).toBe(16);
    activeRaf.flushNextFrame();
    expect((tail.rerender() as React.ReactElement<{ 'data-start': number }>).props['data-start']).toBe(0);
    // 同一会话全量解锁后，后续新对话提交追加块不回退裁剪顶部 DOM（避免估算 Spacer 塌陷引发视口上跳）
    expect((tail.rerender({ total: 58, resetKey: 'sess-a' }) as React.ReactElement<{ 'data-start': number }>).props['data-start']).toBe(0);
    // 切到短会话（<= initialTail）并随后对话增长越过 initialTail，同样保持 0 不卸载顶部
    expect((tail.rerender({ total: 10, resetKey: 'sess-short' }) as React.ReactElement<{ 'data-start': number }>).props['data-start']).toBe(0);
    expect((tail.rerender({ total: 22, resetKey: 'sess-short' }) as React.ReactElement<{ 'data-start': number }>).props['data-start']).toBe(0);
    // 切换到全新长会话时重新启用尾部优先渐进挂载
    expect((tail.rerender({ total: 50, resetKey: 'sess-long' }) as React.ReactElement<{ 'data-start': number }>).props['data-start']).toBe(36);
    tail.unmount();
  });

  it('DiffViewer 对超大补丁在浏览器首帧渲染轻量占位，下一帧再解锁完整差异；SSR 模式保持同步', () => {
    const bigLines = Array.from({ length: 240 }, (_, i) => `+const value_${i} = ${i}; // padding-${'x'.repeat(30)}`);
    const largePatch = `diff --git a/src/big.ts b/src/big.ts\n--- a/src/big.ts\n+++ b/src/big.ts\n@@ -1,1 +1,240 @@\n-const init = 0;\n${bigLines.join('\n')}\n`;
    expect(largePatch.length).toBeGreaterThan(8 * 1024);

    const ssrHtml = renderToStaticMarkup(<DiffViewer filePath="src/big.ts" diff={largePatch} />);
    expect(ssrHtml).toContain('value_0');
    expect(ssrHtml).not.toContain('diff-viewer-async-loading');

    activeRaf = installFakeBrowserRaf();
    const viewer = mountHookHarness(bridge, DiffViewer, { filePath: 'src/big.ts', diff: largePatch });
    expect(renderToStaticMarkup(viewer.getTree() as React.ReactElement)).toContain('diff-viewer-async-loading');

    activeRaf.flushNextFrame();
    expect(findElement(viewer.rerender(), (el) => el.props?.['data-slot'] === 'diff-viewer-async-loading')).toBeNull();
    viewer.unmount();
  });

  it('GitDiffSheet 在浏览器跳入大量变更文件时：首帧显示加载态，下一帧先仅挂 1 个锚点，再渐进扩至邻近窗口，且离屏节零正文挂钩', () => {
    activeRaf = installFakeBrowserRaf();
    const files = Array.from({ length: 25 }, (_, i) => ({
      path: `src/file-${String(i).padStart(2, '0')}.ts`,
      status: 'M',
      staged: false,
    }));
    const sheet = mountHookHarness(bridge, GitDiffSheet, {
      root: '/repo/heavy', files, active: gitFileId(files[10]!),
      moveTo: null, comments: [], onActive: vi.fn(), onNavigate: vi.fn(),
      onComment: vi.fn(), onStage: vi.fn(), writable: false, pendingReview: null,
    });

    expect(findElement(sheet.getTree(), (el) => el.type === SheetContentLoading)).not.toBeNull();

    // 第 1 帧解锁内容：仅锚点 file-10 处于 mountedInWindow=true（radius=0）
    activeRaf.flushNextFrame();
    const sectionsFrame1 = collectElements(
      sheet.rerender(),
      (el) => el.props?.file !== undefined && 'mountedInWindow' in el.props,
    );
    expect(sectionsFrame1).toHaveLength(25);
    expect(
      sectionsFrame1.filter((el) => el.props.mountedInWindow === true).map((el) => (el.props.file as { path: string }).path),
    ).toEqual(['src/file-10.ts']);

    // 离屏节不挂载 Diff 正文子组件（零 fileDiffCache 订阅与拉取副作用）
    const offscreen = sectionsFrame1.find((el) => el.props.mountedInWindow === false)!;
    const offscreenHarness = mountHookHarness(bridge, offscreen.type as React.ComponentType<Record<string, unknown>>, offscreen.props);
    expect(findElement(offscreenHarness.getTree(), (el) => el.props?.file !== undefined && 'conflict' in el.props)).toBeNull();
    offscreenHarness.unmount();

    // 第 2 帧：窗口渐进扩展至 [9, 11] 邻近预热
    activeRaf.flushNextFrame();
    const mountedFrame2 = collectElements(
      sheet.rerender(),
      (el) => el.props?.file !== undefined && el.props.mountedInWindow === true,
    ).map((el) => (el.props.file as { path: string }).path);
    expect(mountedFrame2).toEqual(['src/file-09.ts', 'src/file-10.ts', 'src/file-11.ts']);
    sheet.unmount();
  });

  it('FlowTimelineViewport 在浏览器中对非虚拟化长历史先挂载末尾 28 块与顶部 Spacer，随后逐帧向上补齐', () => {
    activeRaf = installFakeBrowserRaf();
    const blocks = Array.from({ length: 60 }, (_, i) => ({ id: `blk-${i}` }));
    const viewport = mountHookHarness(bridge, FlowTimelineViewport<{ id: string }>, {
      resetKey: 'sess-heavy', blocks, getKey: (b) => b.id, estimateHeight: () => 40,
      renderBlock: (b) => React.createElement('p', null, b.id), virtualThreshold: 70,
    });

    const frame0Blocks = collectElements(viewport.getTree(), (el) => el.props?.['data-slot'] === 'flow-timeline-block');
    const frame0Spacer = findElement(viewport.getTree(), (el) => el.props?.['data-slot'] === 'flow-timeline-spacer');
    expect(frame0Blocks).toHaveLength(28);
    expect(frame0Blocks[0]!.props['data-flow-block-key']).toBe('blk-32');
    expect(frame0Blocks[27]!.props['data-flow-block-key']).toBe('blk-59');
    expect((frame0Spacer?.props.style as { height?: string })?.height).toBe(`${32 * 40}px`);

    activeRaf.flushNextFrame();
    expect(collectElements(viewport.rerender(), (el) => el.props?.['data-slot'] === 'flow-timeline-block')).toHaveLength(52);

    activeRaf.flushNextFrame();
    const frame2Tree = viewport.rerender();
    expect(collectElements(frame2Tree, (el) => el.props?.['data-slot'] === 'flow-timeline-block')).toHaveLength(60);
    expect(findElement(frame2Tree, (el) => el.props?.['data-slot'] === 'flow-timeline-spacer')).toBeNull();
    viewport.unmount();
  });

  it('selectSession 切换会话时立即释放旧历史，优先提交对话内容，待对话入场完毕再原子投影 RSide 并在连切时隔离陈旧会话', async () => {
    activeRaf = installFakeBrowserRaf();
    const summaryA = makeSessionSummary({ sessionId: 'sess-a', title: '旧会话 A', workspaceRoot: '/repo/a' });
    const summaryB = makeSessionSummary({ sessionId: 'sess-b', title: '多 Diff 会话 B', workspaceRoot: '/repo/b' });
    const summaryC = makeSessionSummary({ sessionId: 'sess-c', title: '轻会话 C', workspaceRoot: '' });
    const recordB = makeGitDiffRecord('sess-b', '/repo/b', 'src/heavy.ts');

    setVerdorClientForTests({
      getSessionSnapshot: vi.fn(async (sid: string) => ({
        session: sid === 'sess-b' ? summaryB : summaryC,
        messages: [], pendingApprovals: [], approvalExecutions: [],
        hasMoreMessages: false, oldestMessageSeq: '0', latestSeq: '1',
        rightSideState: sid === 'sess-b' ? recordB : undefined,
      })),
      watchSession: vi.fn(async () => ({ watching: true })),
      unwatchSession: vi.fn(async () => {}),
      updateSessionMetadata: vi.fn(async () => ({})),
    } as unknown as VerdorClient);

    useSessionStore.setState({
      sessions: [summaryA, summaryB, summaryC],
      activeSessionId: 'sess-a',
      committedTurns: [{ turnId: 'old-turn', status: 'completed', startedUnixMs: 1, items: [] }],
      activeTurn: { turnId: 'old-live', status: 'running', startedUnixMs: 2, items: [] },
      view: { ...useSessionStore.getState().view, session: summaryA },
    });

    // 切向 B：发起瞬间旧历史立刻释放且 loadingSnapshot=true，不拖着 A 的历史卡顿
    const selectB = useSessionStore.getState().selectSession('sess-b');
    expect(useSessionStore.getState().activeSessionId).toBe('sess-b');
    expect(useSessionStore.getState().loadingSnapshot).toBe(true);
    expect(useSessionStore.getState().committedTurns).toEqual([]);
    expect(useSessionStore.getState().activeTurn).toBeNull();
    expect(useSessionStore.getState().view.session?.sessionId).toBe('sess-b');

    await selectB;
    // 对话优先策略（spec/0020）：快照返回先提交对话内容，RSide 投影延后至对话入场动画落稳后执行
    expect(useSessionStore.getState().loadingSnapshot).toBe(false);
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);

    completeConversationEntrance('sess-b');
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(true);
    expect(useUiStore.getState().panes[0].selectedItemPath).toBe('src/heavy.ts');

    // 重新切离后快速连切 B -> C（B 尚未完成对话入场就被 C 打断）：B 的挂起投影自动作废，C 接管后状态不被污染
    await useSessionStore.getState().selectSession('sess-c');
    completeConversationEntrance('sess-c');
    activeRaf.flushAllFrames();
    const pendingB = useSessionStore.getState().selectSession('sess-b');
    await pendingB;
    await useSessionStore.getState().selectSession('sess-c');
    completeConversationEntrance('sess-c');
    activeRaf.flushAllFrames();
    expect(useSessionStore.getState().activeSessionId).toBe('sess-c');
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);
    expect(useUiStore.getState().panes[0].selectedItemPath).toBeNull();
    resetConversationEntranceGateForTests();
  });
});

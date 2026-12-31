// @vitest-environment node
/**
 * `SduiCommentThreadNode` 双轨主体秒开与评论渐进滚动懒加载回归测试：
 * - 冷开详情时 `overviewDataKey` 先行呈现标题与主楼正文，评论区展示异步加载轻骨架而非“暂无动态”；
 *   热缓存命中主 `discussion` 切片时零冗余 `overview` 请求；
 * - 长讨论首帧仅挂载前 `timelineChunkSize` 条评论，点击「加载更多」按批增量展开，
 *   派发 `SDUI_THREAD_JUMP_EVENT` 指向未挂载的锚点时自动扩窗渲染；
 * - `timelineMeta.hasMore === true` 时触发 `timelinePageDataKey` 远端续页，支持失败重试与按 `id` 去重。
 */

import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PluginViewNodeDto } from '@shared/types/index';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useId: (() => (hookBridge.current ? ':lazy-thread:' : actual.useId())) as typeof actual.useId,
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
    useSyncExternalStore: ((
      sub: Parameters<typeof actual.useSyncExternalStore>[0],
      getSnap: () => unknown,
      getServer?: () => unknown,
    ) =>
      hookBridge.current ? getSnap() : actual.useSyncExternalStore(sub, getSnap, getServer)) as typeof actual.useSyncExternalStore,
  };
  return { ...wrapped, default: wrapped };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (s: unknown) => unknown) =>
      selector ? selector(store.getState()) : store.getState();
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import { SduiHostContext, type SduiHostContextValue } from '@/features/plugins/sdui/primitives/context';
import {
  SDUI_THREAD_JUMP_EVENT,
  SduiCommentThreadNode,
  type SduiThreadJumpEventDetail,
} from '@/features/plugins/sdui/primitives/SduiCommentThreadNode';
import {
  buildPluginDataSliceCacheKey,
  sharedPluginDataSliceCache,
} from '@/features/plugins/sdui/viewCache';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import { useUiStore } from '@/stores/ui.store';

const HOST_CTX: SduiHostContextValue = {
  pluginId: 'verdor-github',
  workspaceRoot: '/ws/verdor',
  sessionId: 'sess-1',
  viewId: 'pr-VerdorAI/VerdorDesktop#99',
  slot: 'sheet',
  paneIdx: 0,
  edgeChrome: true,
  isSlotVisible: true,
};

function makeThreadNode(dataKey: string): PluginViewNodeDto {
  return {
    id: 'pr-comment-thread',
    kind: 'comment_thread',
    label: '',
    text: '',
    tone: 'default',
    surface: 'base',
    dataKey,
    stateKey: '',
    actionId: '',
    actionKind: '',
    actionPayloadJson: '',
    propsJson: '{}',
    visibleWhen: '',
    clientOnly: false,
    linkTargetId: '',
    children: [],
  };
}

function makeComments(start: number, count: number) {
  return Array.from({ length: count }, (_, idx) => {
    const id = start + idx;
    return { id: `comment-${id}`, entryKind: 'comment', author: `dev${id}`, createdAt: '2026-12-28', body: `Comment body #${id}` };
  });
}

function countRenderedAnchors(tree: React.ReactNode): string[] {
  const anchors: string[] = [];
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (React.isValidElement(node)) {
      const p = node.props as Record<string, unknown>;
      const anchor = p['data-sdui-thread-anchor'];
      if (typeof anchor === 'string' && anchor !== 'root') anchors.push(anchor);
      walk(p.children);
    }
  };
  walk(tree);
  return anchors;
}

describe('SduiCommentThreadNode 双轨主体秒开与渐进滚动懒加载', () => {
  const rawHostCtx = SduiHostContext as unknown as { _currentValue: SduiHostContextValue };
  let prevHostCtx: SduiHostContextValue;

  beforeEach(() => {
    prevHostCtx = rawHostCtx._currentValue;
    rawHostCtx._currentValue = HOST_CTX;
    sharedPluginDataSliceCache.clear();
    useUiStore.setState({ resolvedMotionMode: 'full', isWindowVisible: true });
    useConnectionStore.setState({ activeNodeId: 'local', focusedNodeId: 'local' });
  });

  afterEach(() => {
    rawHostCtx._currentValue = prevHostCtx;
    hookBridge.current = null;
    vi.restoreAllMocks();
  });

  it('冷开时 overviewDataKey 先呈现主楼且展示评论异步加载态；热缓存命中时零冗余 overview 请求', async () => {
    const overviewKey = 'pr:VerdorAI/VerdorDesktop#99:overview';
    const discussionKey = 'pr:VerdorAI/VerdorDesktop#99:discussion';
    let resolveDiscussion!: (res: { notModified: boolean; etag: string; payloadJson: string; staleAfterMs: number }) => void;

    const querySpy = vi.spyOn(usePluginStore.getState(), 'queryPluginData').mockImplementation((input) => {
      if (input.dataKey === overviewKey) {
        return Promise.resolve({
          notModified: false,
          etag: 'ov-1',
          payloadJson: JSON.stringify({
            entityKind: 'pr',
            overviewOnly: true,
            repo: 'VerdorAI/VerdorDesktop',
            number: 99,
            state: 'open',
            title: 'Fast Overview Title',
            bodyAuthor: 'xiaolfeng',
            bodyMarkdown: 'Main PR description ready immediately',
            commentsCount: 38,
          }),
          staleAfterMs: 30_000,
        });
      }
      return new Promise((resolve) => { resolveDiscussion = resolve; });
    });

    const node = makeThreadNode(discussionKey);
    const props = {
      entityKind: 'pr',
      repo: 'VerdorAI/VerdorDesktop',
      number: 99,
      overviewDataKey: overviewKey,
      lazyTimeline: true,
      timelineChunkSize: 8,
    };

    const harness = mountHookHarness(hookBridge, SduiCommentThreadNode, {
      node,
      props,
      state: {},
      onStateChange: vi.fn(),
      onAction: vi.fn(),
    });
    await Promise.resolve();
    await Promise.resolve();
    harness.rerender();

    expect(findElement(harness.getTree(), (e) => e.props['data-slot'] === 'sdui-thread-root-post')).not.toBeNull();
    expect(findElement(harness.getTree(), (e) => e.props['data-slot'] === 'sdui-thread-discussion-loading')).not.toBeNull();
    expect(querySpy.mock.calls.some((c) => c[0].dataKey === overviewKey)).toBe(true);
    expect(querySpy.mock.calls.some((c) => c[0].dataKey === discussionKey && c[0].paramsJson === '{"lazyTimeline":true}')).toBe(true);

    resolveDiscussion({
      notModified: false,
      etag: 'disc-1',
      payloadJson: JSON.stringify({
        entityKind: 'pr',
        repo: 'VerdorAI/VerdorDesktop',
        number: 99,
        state: 'open',
        title: 'Fast Overview Title',
        bodyAuthor: 'xiaolfeng',
        bodyMarkdown: 'Main PR description ready immediately',
        timeline: makeComments(1, 3),
      }),
      staleAfterMs: 30_000,
    });
    await Promise.resolve();
    await Promise.resolve();
    harness.rerender();
    expect(findElement(harness.getTree(), (e) => e.props['data-slot'] === 'sdui-thread-discussion-loading')).toBeNull();
    expect(countRenderedAnchors(harness.getTree())).toEqual(['comment-1', 'comment-2', 'comment-3']);
    harness.unmount();

    const discCacheKey = buildPluginDataSliceCacheKey({
      nodeKey: 'local',
      workspaceScope: '/ws/verdor',
      pluginId: 'verdor-github',
      dataKey: discussionKey,
      paramsJson: '{"lazyTimeline":true}',
    });
    sharedPluginDataSliceCache.set({
      key: discCacheKey,
      nodeKey: 'local',
      workspaceScope: '/ws/verdor',
      pluginId: 'verdor-github',
      dataKey: discussionKey,
      paramsJson: '{"lazyTimeline":true}',
      etag: 'disc-1',
      payloadJson: JSON.stringify({
        entityKind: 'pr',
        repo: 'VerdorAI/VerdorDesktop',
        number: 99,
        state: 'open',
        title: 'Cached Title',
        bodyMarkdown: 'Cached body',
        timeline: makeComments(1, 2),
      }),
      fetchedAtMs: Date.now(),
      staleAfterMs: 60_000,
    });
    querySpy.mockClear();
    const warmHarness = mountHookHarness(hookBridge, SduiCommentThreadNode, {
      node,
      props,
      state: {},
      onStateChange: vi.fn(),
      onAction: vi.fn(),
    });
    expect(querySpy.mock.calls.some((c) => c[0].dataKey === overviewKey)).toBe(false);
    warmHarness.unmount();
  });

  it('长讨论渐进按批懒渲染、点击加载更多扩批，且锚点跳转自动穿透扩窗', () => {
    const listeners = new Map<string, Set<EventListener>>();
    const prevWin = globalThis.window;
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: {
        addEventListener: (type: string, fn: EventListener) => {
          const set = listeners.get(type) ?? new Set();
          set.add(fn);
          listeners.set(type, set);
        },
        removeEventListener: (type: string, fn: EventListener) => {
          listeners.get(type)?.delete(fn);
        },
      },
    });

    try {
      const harness = mountHookHarness(hookBridge, SduiCommentThreadNode, {
        node: makeThreadNode(''),
        props: {
          entityKind: 'issue',
          repo: 'VerdorAI/VerdorDesktop',
          number: 99,
          state: 'open',
          title: 'Many comments issue',
          bodyMarkdown: 'Root body',
          timelineChunkSize: 6,
          timeline: makeComments(1, 25),
        },
        state: {},
        onStateChange: vi.fn(),
        onAction: vi.fn(),
      });

      expect(countRenderedAnchors(harness.getTree())).toHaveLength(6);
      const loadMoreBtn = findElement(harness.getTree(), (e) => e.props['data-sdui-thread-load-more'] === 'true');
      expect(loadMoreBtn).not.toBeNull();

      (loadMoreBtn!.props.onClick as () => void)();
      harness.rerender();
      expect(countRenderedAnchors(harness.getTree())).toHaveLength(12);

      const jumpEvent = {
        detail: { viewId: 'pr-VerdorAI/VerdorDesktop#99', anchorId: 'comment-22' } satisfies SduiThreadJumpEventDetail,
      } as unknown as Event;
      for (const fn of listeners.get(SDUI_THREAD_JUMP_EVENT) ?? []) fn(jumpEvent);
      harness.rerender();
      expect(countRenderedAnchors(harness.getTree())).toContain('comment-22');
      harness.unmount();
    } finally {
      if (prevWin === undefined) {
        Reflect.deleteProperty(globalThis, 'window');
      } else {
        Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: prevWin });
      }
    }
  });

  it('远端分页 timelineMeta.hasMore 触发 timelinePageDataKey 续拉，支持失败重试与按 id 去重', async () => {
    let pageCalls = 0;
    const querySpy = vi.spyOn(usePluginStore.getState(), 'queryPluginData').mockImplementation(async (input) => {
      if (input.dataKey === 'pr:VerdorAI/VerdorDesktop#99:timeline') {
        pageCalls += 1;
        if (pageCalls === 1) {
          return { notModified: false, etag: '', payloadJson: '', staleAfterMs: 0, errorReason: 'NETWORK_ERROR' };
        }
        return {
          notModified: false,
          etag: 'p2',
          payloadJson: JSON.stringify({
            timeline: [...makeComments(4, 1), ...makeComments(5, 3)],
            timelineMeta: { hasMore: false, nextCursor: '', shownCount: 4, totalCount: 7 },
          }),
          staleAfterMs: 30_000,
        };
      }
      return { notModified: false, etag: '', payloadJson: '', staleAfterMs: 0 };
    });

    const harness = mountHookHarness(hookBridge, SduiCommentThreadNode, {
      node: makeThreadNode(''),
      props: {
        entityKind: 'pr',
        repo: 'VerdorAI/VerdorDesktop',
        number: 99,
        state: 'open',
        title: 'Paged PR',
        bodyMarkdown: 'Root body',
        timelinePageDataKey: 'pr:VerdorAI/VerdorDesktop#99:timeline',
        timelineChunkSize: 4,
        timeline: makeComments(1, 4),
        timelineMeta: { hasMore: true, nextCursor: 'CUR_1', shownCount: 4, totalCount: 7 },
      },
      state: {},
      onStateChange: vi.fn(),
      onAction: vi.fn(),
    });

    const loadMoreBtn = findElement(harness.getTree(), (e) => e.props['data-sdui-thread-load-more'] === 'true');
    expect(loadMoreBtn).not.toBeNull();
    (loadMoreBtn!.props.onClick as () => void)();
    await Promise.resolve();
    await Promise.resolve();
    harness.rerender();

    expect(querySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        dataKey: 'pr:VerdorAI/VerdorDesktop#99:timeline',
        paramsJson: '{"cursor":"CUR_1"}',
      }),
    );
    expect(countRenderedAnchors(harness.getTree())).toHaveLength(4);
    const retryBtn = findElement(harness.getTree(), (e) => e.props['data-sdui-thread-retry-more'] === 'true');
    expect(retryBtn).not.toBeNull();

    (retryBtn!.props.onClick as () => void)();
    await Promise.resolve();
    await Promise.resolve();
    harness.rerender();

    expect(countRenderedAnchors(harness.getTree())).toEqual([
      'comment-1', 'comment-2', 'comment-3', 'comment-4', 'comment-5', 'comment-6', 'comment-7',
    ]);
    expect(findElement(harness.getTree(), (e) => e.props['data-slot'] === 'sdui-thread-lazy-footer')).toBeNull();
    harness.unmount();
  });
});

/**
 * 会话切换对话优先编排与有序时间线入场回归测试（spec/0020 · spec/0003 <= 400 行）：
 * 1. 切换会话直接切走旧时间线，不再等待 RightSide / 悬浮看板，立即加载对话内容并按序滑入；
 * 2. 对话加载与入场动画（或新建会话 MagicSendGenie 飞行）落稳后，再原子释放 RightSide 与悬浮看板投影；
 * 3. 慢网加载期间显现骨架屏且绝不提前超时放行右侧；
 * 4. 时间线按严格从上到下顺序依次滑入并在完成后回收全部内联样式，遵守 full / reduced / off 三档降级。
 */

import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { findElement, mountHookHarness, type HookDispatcher } from './helpers/settings-test-harness';

const bridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  const hooks = Object.fromEntries(
    Object.entries(actual).map(([name, original]) => {
      if (name === 'useImperativeHandle') {
        return [name, (...a: unknown[]) => (bridge.current ? undefined : Reflect.apply(original as (...x: unknown[]) => unknown, null, a))];
      }
      if (name === 'useDeferredValue') {
        return [name, (...a: unknown[]) => (bridge.current ? a[0] : Reflect.apply(original as (...x: unknown[]) => unknown, null, a))];
      }
      const key = name === 'useLayoutEffect' ? 'useEffect' : name;
      if (typeof original !== 'function' || !/^use(State|Effect|Ref|Callback|Memo|Context|Reducer)$/.test(key)) return [name, original];
      if (key === 'useReducer') {
        return [name, (reducer: (s: unknown, a: unknown) => unknown, init: unknown) => {
          if (!bridge.current) return Reflect.apply(original as (...x: unknown[]) => unknown, null, [reducer, init]);
          const [val, setVal] = bridge.current.useState(init);
          return [val, (action: unknown) => setVal((prev: unknown) => reducer(prev, action))];
        }];
      }
      return [name, (...a: unknown[]) => Reflect.apply(bridge.current?.[key as keyof HookDispatcher] ?? original, null, a)];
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
vi.mock('zustand/react/shallow', () => ({ useShallow: <T,>(selector: T) => selector }));

const recordedAnimations = vi.hoisted(() => [] as Array<{ el: HTMLElement; delay: number; duration: number; onComplete?: () => void }>);
vi.mock('motion/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('motion/react')>();
  return {
    ...actual,
    animate: (target: unknown, keyframes: unknown, options?: { delay?: number; duration?: number; onComplete?: () => void }) => {
      if (target && typeof target === 'object' && 'dataset' in target && 'style' in target) {
        recordedAnimations.push({ el: target as HTMLElement, delay: options?.delay ?? 0, duration: options?.duration ?? 0, onComplete: options?.onComplete });
        return { stop: vi.fn() };
      }
      return (actual.animate as (...args: unknown[]) => unknown)(target, keyframes, options);
    },
  };
});

import {
  beginConversationEntrance,
  isRightSideDeferredForSession,
  registerDeferredRightSideAction,
  resetConversationEntranceGateForTests,
} from '@/app/layout/conversationEntranceGate';
import { consumePendingGenieMessage, markPendingGenieMessage, resetMagicSendGenieState } from '@/components/ui/magic-send-genie';
import { ChatTimeline } from '@/features/chat-timeline/ChatTimeline';
import { FlowTimelineViewport } from '@/features/chat-timeline/FlowTimelineViewport';
import { MessageTurn } from '@/features/chat-timeline/MessageTurn';
import { ActiveTurnTail } from '@/features/chat-timeline/ActiveTurnTail';
import {
  collectOrderedEntranceTargets,
  computeSequentialEntranceDelaysSec,
  runSequentialTimelineEntrance,
  TIMELINE_SEQUENTIAL_ENTER_CAP_MS,
  TIMELINE_SEQUENTIAL_ENTER_DURATION_MS,
} from '@/features/chat-timeline/sequentialTimelineEntrance';
import { SheetContentLoading } from '@/features/right-side/SheetContentLoading';
import { CHOREO_STAGGER_ITEM_SEC, CHOREO_STAGGER_MAX_SPAN_SEC, VIEW_SWITCH_SKELETON_DELAY_MS } from '@/lib/motion';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { makeSessionSummary } from './helpers/timeline-fixtures';
import type { TimelineTurn } from '@/entities/timeline';

function installFakeBrowserRaf(): () => void {
  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevDocument = g.document;
  let nextId = 1;
  const queue = new Map<number, FrameRequestCallback>();
  g.window = {
    innerWidth: 1440,
    requestAnimationFrame: (cb: FrameRequestCallback) => { const id = nextId++; queue.set(id, cb); return id; },
    cancelAnimationFrame: (id: number) => { queue.delete(id); },
    addEventListener: () => {}, removeEventListener: () => {}, setTimeout, clearTimeout, setInterval, clearInterval,
  };
  g.document = { documentElement: { classList: { contains: () => false } }, addEventListener: () => {}, removeEventListener: () => {} };
  return () => {
    if (prevWindow === undefined) delete g.window; else g.window = prevWindow;
    if (prevDocument === undefined) delete g.document; else g.document = prevDocument;
  };
}

function makeTurn(turnId: string, userText: string, assistantText: string): TimelineTurn {
  return {
    turnId, status: 'completed', startedUnixMs: 1000,
    items: [
      { id: `${turnId}-u`, kind: 'user', turnId, text: userText, timestampUnixMs: 1001 },
      { id: `${turnId}-a`, kind: 'assistant', turnId, text: assistantText, timestampUnixMs: 1002 },
    ],
  };
}

interface FakeEl {
  dataset: Record<string, string | undefined>;
  style: { opacity: string; transform: string; willChange: string; removeProperty: (prop: string) => void };
  children: FakeEl[];
  rect: { top: number; bottom: number; height: number };
  getBoundingClientRect: () => { top: number; bottom: number; height: number };
  querySelector: (selector: string) => FakeEl | null;
}

function createFakeElement(slot: string, rect: { top: number; bottom: number; height: number }, children: FakeEl[] = []): FakeEl {
  const style = {
    opacity: '', transform: '', willChange: '',
    removeProperty(prop: string) {
      if (prop === 'opacity') style.opacity = '';
      if (prop === 'transform') style.transform = '';
      if (prop === 'will-change') style.willChange = '';
    },
  };
  const el: FakeEl = {
    dataset: slot ? { slot } : {}, style, children, rect, getBoundingClientRect: () => el.rect,
    querySelector: (selector: string) => {
      const m = /\[data-slot="([^"]+)"\]/.exec(selector);
      if (!m) return null;
      const walk = (nodes: FakeEl[]): FakeEl | null => {
        for (const n of nodes) {
          if (n.dataset.slot === m[1]) return n;
          const found = walk(n.children);
          if (found) return found;
        }
        return null;
      };
      return walk(el.children);
    },
  };
  return el;
}

let restoreBrowser: (() => void) | null = null;
const prevHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;

afterEach(() => {
  restoreBrowser?.();
  restoreBrowser = null;
  vi.useRealTimers();
  resetConversationEntranceGateForTests();
  resetMagicSendGenieState();
  recordedAnimations.length = 0;
  useSessionStore.getState().reset();
  useUiStore.setState({ resolvedMotionMode: 'full', isWindowVisible: true, rightOpen: false, floatingBoardVisible: false });
  if (prevHTMLElement === undefined) delete (globalThis as Record<string, unknown>).HTMLElement;
  else (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
});

describe('对话优先入场编排与时间线有序滑入回归', () => {
  it('切会话立即加载对话并进入 entering，不等待右侧；待对话入场动画落稳后再释放 RightSide 与悬浮看板', () => {
    vi.useFakeTimers();
    restoreBrowser = installFakeBrowserRaf();
    const sessA = makeSessionSummary({ sessionId: 'sess-a', title: '对话 A' });
    const sessB = makeSessionSummary({ sessionId: 'sess-b', title: '对话 B' });
    const turnA = makeTurn('t-a1', '问题 A', '回答 A');
    const turnB = makeTurn('t-b1', '问题 B', '回答 B');
    useSessionStore.setState({
      activeSessionId: 'sess-a', loadingSnapshot: false, committedTurns: [turnA],
      view: { ...useSessionStore.getState().view, session: sessA, committedTurns: [turnA] },
    });

    const timeline = mountHookHarness(bridge, ChatTimeline, {});
    expect(findElement(timeline.getTree(), (el) => el.type === FlowTimelineViewport)?.props.resetKey).toBe('sess-a');

    beginConversationEntrance('sess-b', { mode: 'session-switch' });
    const projectedRightSide = vi.fn();
    registerDeferredRightSideAction('sess-b', 'right-side-projection', projectedRightSide);
    useSessionStore.setState({
      activeSessionId: 'sess-b', loadingSnapshot: false, committedTurns: [turnB],
      view: { ...useSessionStore.getState().view, session: sessB, committedTurns: [turnB] },
    });

    const enteringTree = timeline.rerender();
    expect(findElement(enteringTree, (el) => el.props?.['data-slot'] === 'chat-timeline')?.props['data-transition-stage']).toBe('entering');
    expect(findElement(enteringTree, (el) => el.type === FlowTimelineViewport)?.props.resetKey).toBe('sess-b');
    expect(isRightSideDeferredForSession('sess-b')).toBe(true);
    expect(projectedRightSide).not.toHaveBeenCalled();

    vi.advanceTimersByTime(TIMELINE_SEQUENTIAL_ENTER_CAP_MS);
    timeline.rerender();
    expect(isRightSideDeferredForSession('sess-b')).toBe(false);
    expect(projectedRightSide).toHaveBeenCalledTimes(1);
    timeline.unmount();
  });

  it('慢网加载期间不提前放行右侧；满阈值显现时间线骨架屏，快照到达且入场动画完毕后再加载右侧', () => {
    vi.useFakeTimers();
    restoreBrowser = installFakeBrowserRaf();
    const sessA = makeSessionSummary({ sessionId: 'sess-a', title: '对话 A' });
    const sessB = makeSessionSummary({ sessionId: 'sess-b', title: '对话 B' });
    const turnA = makeTurn('t-a1', '问题 A', '回答 A');
    const turnB = makeTurn('t-b1', '问题 B', '回答 B');
    useSessionStore.setState({
      activeSessionId: 'sess-a', loadingSnapshot: false, committedTurns: [turnA],
      view: { ...useSessionStore.getState().view, session: sessA, committedTurns: [turnA] },
    });
    const timeline = mountHookHarness(bridge, ChatTimeline, {});

    beginConversationEntrance('sess-b', { mode: 'session-switch' });
    const projectedRightSide = vi.fn();
    registerDeferredRightSideAction('sess-b', 'right-side-projection', projectedRightSide);
    useSessionStore.setState({
      activeSessionId: 'sess-b', loadingSnapshot: true, committedTurns: [],
      view: { ...useSessionStore.getState().view, session: sessB, committedTurns: [] },
    });
    expect(findElement(timeline.rerender(), (el) => el.type === FlowTimelineViewport)).toBeNull();

    vi.advanceTimersByTime(VIEW_SWITCH_SKELETON_DELAY_MS + 200);
    const skeletonTree = timeline.rerender();
    expect(findElement(skeletonTree, (el) => el.type === SheetContentLoading)?.props.dataSlot).toBe('timeline-async-skeleton');
    expect(isRightSideDeferredForSession('sess-b')).toBe(true);
    expect(projectedRightSide).not.toHaveBeenCalled();

    useSessionStore.setState({
      loadingSnapshot: false, committedTurns: [turnB],
      view: { ...useSessionStore.getState().view, session: sessB, committedTurns: [turnB] },
    });
    const enteringTree = timeline.rerender();
    expect(findElement(enteringTree, (el) => el.type === SheetContentLoading)).toBeNull();
    expect(findElement(enteringTree, (el) => el.type === FlowTimelineViewport)?.props.resetKey).toBe('sess-b');
    expect(projectedRightSide).not.toHaveBeenCalled();

    vi.advanceTimersByTime(TIMELINE_SEQUENTIAL_ENTER_CAP_MS);
    timeline.rerender();
    expect(isRightSideDeferredForSession('sess-b')).toBe(false);
    expect(projectedRightSide).toHaveBeenCalledTimes(1);
    timeline.unmount();
  });

  it('route-enter 已缓存会话强制播入场动画；new-session 与 MagicSendGenie 严格互斥并在落稳后展开看板', () => {
    vi.useFakeTimers();
    restoreBrowser = installFakeBrowserRaf();

    const sessCached = makeSessionSummary({ sessionId: 'sess-cached', title: '热缓存会话' });
    const turnCached = makeTurn('t-c1', '旧问', '旧答');
    beginConversationEntrance('sess-cached', { mode: 'route-enter' });
    const releaseCachedRight = vi.fn();
    registerDeferredRightSideAction('sess-cached', 'right-side-projection', releaseCachedRight);
    useSessionStore.setState({
      activeSessionId: 'sess-cached', loadingSnapshot: false, committedTurns: [turnCached],
      view: { ...useSessionStore.getState().view, session: sessCached, committedTurns: [turnCached] },
    });

    const routeEnterTimeline = mountHookHarness(bridge, ChatTimeline, {});
    expect(findElement(routeEnterTimeline.getTree(), (el) => el.props?.['data-slot'] === 'chat-timeline')?.props['data-transition-stage']).toBe('entering');
    expect(releaseCachedRight).not.toHaveBeenCalled();
    vi.advanceTimersByTime(TIMELINE_SEQUENTIAL_ENTER_CAP_MS);
    routeEnterTimeline.rerender();
    expect(releaseCachedRight).toHaveBeenCalledTimes(1);
    routeEnterTimeline.unmount();

    // new-session + MagicSendGenie：不叠加时间线 entering，待 Genie 落稳即刻放行看板
    const sessNew = makeSessionSummary({ sessionId: 'sess-new', title: '新建对话' });
    beginConversationEntrance('sess-new', { mode: 'new-session' });
    const openStartBoard = vi.fn();
    registerDeferredRightSideAction('sess-new', 'session-start-board', openStartBoard);
    markPendingGenieMessage('sess-new', '你好幽篁', { messageId: 'cmd-1' });
    useSessionStore.setState({
      activeSessionId: 'sess-new', loadingSnapshot: true, committedTurns: [],
      firstMessageBySession: { 'sess-new': { text: '你好幽篁', failed: false, clientCmdId: 'cmd-1' } },
      view: { ...useSessionStore.getState().view, session: sessNew, committedTurns: [] },
    });
    const newTimeline = mountHookHarness(bridge, ChatTimeline, {});
    expect(isRightSideDeferredForSession('sess-new')).toBe(true);
    expect(openStartBoard).not.toHaveBeenCalled();

    consumePendingGenieMessage('sess-new', '你好幽篁', 'cmd-1');
    newTimeline.rerender();
    expect(isRightSideDeferredForSession('sess-new')).toBe(false);
    expect(openStartBoard).toHaveBeenCalledTimes(1);
    newTimeline.unmount();
  });

  it('有序时间线滑入严格按从上到下递增延迟、落稳回收内联样式，ActiveTurnTail 防因果双动画且遵守三档降级', () => {
    vi.useFakeTimers();
    restoreBrowser = installFakeBrowserRaf();
    (globalThis as Record<string, unknown>).HTMLElement = Object;

    expect(computeSequentialEntranceDelaysSec(4)).toEqual([0, 0.036, 0.072, 0.108]);
    expect(computeSequentialEntranceDelaysSec(4)[1]).toBe(CHOREO_STAGGER_ITEM_SEC);
    const denseDelays = computeSequentialEntranceDelaysSec(12);
    expect(denseDelays[denseDelays.length - 1]!).toBeLessThanOrEqual(CHOREO_STAGGER_MAX_SPAN_SEC);

    const offscreen = createFakeElement('flow-timeline-block', { top: -300, bottom: -200, height: 100 });
    const historyUser = createFakeElement('flow-timeline-block', { top: 20, bottom: 80, height: 60 });
    const activeStep = createFakeElement('active-step-block', { top: 100, bottom: 150, height: 50 });
    const activeProse = createFakeElement('active-prose-block', { top: 160, bottom: 230, height: 70 });
    const recapBar = createFakeElement('session-recap-bar', { top: 240, bottom: 300, height: 60 });

    const scrollEl = createFakeElement('flow-timeline-viewport', { top: 0, bottom: 500, height: 500 }, [
      createFakeElement('chat-timeline-column', { top: -300, bottom: 300, height: 600 }, [
        createFakeElement('flow-timeline-list', { top: -300, bottom: 80, height: 380 }, [offscreen, historyUser]),
        createFakeElement('', { top: 100, bottom: 300, height: 200 }, [
          createFakeElement('active-turn-tail', { top: 100, bottom: 230, height: 130 }, [
            createFakeElement('message-turn', { top: 100, bottom: 230, height: 130 }, [activeStep, activeProse]),
          ]),
          recapBar,
        ]),
      ]),
    ]);

    const targets = collectOrderedEntranceTargets(scrollEl as unknown as HTMLElement);
    expect(targets).toEqual([historyUser, activeStep, activeProse, recapBar]);

    const onComplete = vi.fn();
    const cleanup = runSequentialTimelineEntrance(scrollEl as unknown as HTMLElement, { motionMode: 'full', onComplete });
    expect(recordedAnimations.map((a) => a.el)).toEqual(targets);
    expect(recordedAnimations[0]!.duration).toBeCloseTo(TIMELINE_SEQUENTIAL_ENTER_DURATION_MS / 1000, 4);
    for (const anim of recordedAnimations) anim.onComplete?.();
    expect(onComplete).toHaveBeenCalledTimes(1);
    for (const target of targets) {
      expect(target.style.opacity).toBe('');
      expect(target.style.transform).toBe('');
      expect(target.dataset.entranceOrder).toBeUndefined();
    }
    cleanup();

    recordedAnimations.length = 0;
    runSequentialTimelineEntrance(scrollEl as unknown as HTMLElement, { motionMode: 'reduced' });
    runSequentialTimelineEntrance(scrollEl as unknown as HTMLElement, { motionMode: 'off' });
    expect(recordedAnimations).toHaveLength(0);

    const runningTurn: TimelineTurn = {
      turnId: 'turn-running-1', status: 'running', startedUnixMs: 1000,
      items: [
        { id: 'item-u1', kind: 'user', turnId: 'turn-running-1', text: '查一下', timestampUnixMs: 1001 },
        {
          id: 'item-t1', kind: 'tool_call', turnId: 'turn-running-1', toolCallId: 'tc-1', toolName: 'read_file',
          inputJson: '{}', output: '', isError: false, status: 'completed', timestampUnixMs: 1002,
          activity: { verb: 'read', verbLabel: { active: '读取', done: '已读取' }, target: 'a.ts' },
        },
        { id: 'item-a1', kind: 'assistant', turnId: 'turn-running-1', text: '结果如下', timestampUnixMs: 1003 },
      ],
    };
    const sessRunning = makeSessionSummary({ sessionId: 'sess-running', title: '运行中' });
    useSessionStore.setState({
      activeSessionId: 'sess-running', loadingSnapshot: false, activeTurn: runningTurn,
      view: { ...useSessionStore.getState().view, session: sessRunning, activeTurn: runningTurn },
    });
    const animatedStepIds = new Set<string>();
    const tail = mountHookHarness(bridge, ActiveTurnTail, { animatedStepIds });
    const hydratedIds = findElement(tail.getTree(), (el) => el.type === MessageTurn)?.props.hydratedItemIds as ReadonlySet<string>;
    expect(hydratedIds?.has('item-t1')).toBe(true);
    expect(animatedStepIds.has('item-t1')).toBe(true);
    tail.unmount();
  });
});

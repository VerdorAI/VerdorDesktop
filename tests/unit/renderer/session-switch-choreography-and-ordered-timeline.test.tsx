/**
 * 会话切换编排与有序时间线入场回归测试：
 * 1. 切换会话直接切走旧时间线（零退场滞留），先等待 RightSide 与悬浮看板动画全部落稳；
 * 2. 布局动画执行完毕后再检查目标消息是否就绪：已就绪立即替换为真实内容，未就绪继续等待并按阈值显现骨架屏；
 * 3. 已放行的同一会话内手动开关 RightSide / 悬浮看板不会重新关门清空时间线；
 * 4. 时间线按严格从上到下的视觉顺序依次滑入（历史块 → 活跃轮次步骤/正文 → 状态行/回顾框），
 *    杜绝「文本先滑入、时间线步骤后续」的错乱，并严格遵守 full / reduced / off 三档降级。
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
      if (typeof original !== 'function' || !/^use(State|Effect|Ref|Callback|Memo|Context|Reducer)$/.test(key)) {
        return [name, original];
      }
      if (key === 'useReducer') {
        return [
          name,
          (reducer: (s: unknown, a: unknown) => unknown, init: unknown) => {
            if (!bridge.current) {
              return Reflect.apply(original as (...a: unknown[]) => unknown, null, [reducer, init]);
            }
            const [val, setVal] = bridge.current.useState(init);
            return [val, (action: unknown) => setVal((prev: unknown) => reducer(prev, action))];
          },
        ];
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

const recordedAnimations = vi.hoisted(() => [] as Array<{
  el: HTMLElement;
  delay: number;
  duration: number;
  onComplete?: () => void;
}>);

vi.mock('motion/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('motion/react')>();
  return {
    ...actual,
    animate: (
      target: unknown,
      keyframes: unknown,
      options?: { delay?: number; duration?: number; onComplete?: () => void },
    ) => {
      if (target && typeof target === 'object' && 'dataset' in target && 'style' in target) {
        recordedAnimations.push({
          el: target as HTMLElement,
          delay: options?.delay ?? 0,
          duration: options?.duration ?? 0,
          onComplete: options?.onComplete,
        });
        return {
          stop: vi.fn(),
        };
      }
      return (actual.animate as (...args: unknown[]) => unknown)(target, keyframes, options);
    },
  };
});

import {
  armPendingLayoutTransition,
  beginLayoutTransition,
  isLayoutTransitionActive,
  resetLayoutTransitionGateForTests,
} from '@/app/layout/layoutTransitionGate';
import { ChatTimeline } from '@/features/chat-timeline/ChatTimeline';
import { FlowTimelineViewport } from '@/features/chat-timeline/FlowTimelineViewport';
import { MessageTurn } from '@/features/chat-timeline/MessageTurn';
import { ActiveTurnTail } from '@/features/chat-timeline/ActiveTurnTail';
import {
  collectOrderedEntranceTargets,
  computeSequentialEntranceDelaysSec,
  runSequentialTimelineEntrance,
  TIMELINE_SEQUENTIAL_ENTER_DURATION_MS,
} from '@/features/chat-timeline/sequentialTimelineEntrance';
import { SheetContentLoading } from '@/features/right-side/SheetContentLoading';
import {
  CHOREO_STAGGER_ITEM_SEC,
  CHOREO_STAGGER_MAX_SPAN_SEC,
  VIEW_SWITCH_SKELETON_DELAY_MS,
} from '@/lib/motion';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { makeSessionSummary } from './helpers/timeline-fixtures';
import type { TimelineTurn } from '@/entities/timeline';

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
    setInterval,
    clearInterval,
  };
  g.document = {
    documentElement: { classList: { contains: () => false } },
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  return {
    flushNextFrame: () => {
      const pending = Array.from(queue.entries());
      queue.clear();
      for (const [, cb] of pending) {
        cb(16);
      }
      return pending.length;
    },
    restore: () => {
      if (prevWindow === undefined) delete g.window;
      else g.window = prevWindow;
      if (prevDocument === undefined) delete g.document;
      else g.document = prevDocument;
    },
  };
}

function makeTurn(turnId: string, userText: string, assistantText: string): TimelineTurn {
  return {
    turnId,
    status: 'completed',
    startedUnixMs: 1000,
    items: [
      { id: `${turnId}-u`, kind: 'user', turnId, text: userText, timestampUnixMs: 1001 },
      { id: `${turnId}-a`, kind: 'assistant', turnId, text: assistantText, timestampUnixMs: 1002 },
    ],
  };
}

interface FakeEl {
  dataset: Record<string, string | undefined>;
  style: {
    opacity: string;
    transform: string;
    willChange: string;
    removeProperty: (prop: string) => void;
  };
  children: FakeEl[];
  rect: { top: number; bottom: number; height: number };
  getBoundingClientRect: () => { top: number; bottom: number; height: number };
  querySelector: (selector: string) => FakeEl | null;
}

function createFakeElement(
  slot: string,
  rect: { top: number; bottom: number; height: number },
  children: FakeEl[] = [],
): FakeEl {
  const styleObj = {
    opacity: '',
    transform: '',
    willChange: '',
    removeProperty(prop: string) {
      if (prop === 'opacity') styleObj.opacity = '';
      if (prop === 'transform') styleObj.transform = '';
      if (prop === 'will-change') styleObj.willChange = '';
    },
  };
  const el: FakeEl = {
    dataset: slot ? { slot } : {},
    style: styleObj,
    children,
    rect,
    getBoundingClientRect: () => el.rect,
    querySelector: (selector: string) => {
      const match = /\[data-slot="([^"]+)"\]/.exec(selector);
      if (!match) return null;
      const targetSlot = match[1];
      const walk = (nodes: FakeEl[]): FakeEl | null => {
        for (const node of nodes) {
          if (node.dataset.slot === targetSlot) return node;
          const nested = walk(node.children);
          if (nested) return nested;
        }
        return null;
      };
      return walk(el.children);
    },
  };
  return el;
}

let activeRaf: FakeBrowserRaf | null = null;
const prevHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;

afterEach(() => {
  activeRaf?.restore();
  activeRaf = null;
  vi.useRealTimers();
  resetLayoutTransitionGateForTests();
  recordedAnimations.length = 0;
  useSessionStore.getState().reset();
  useUiStore.setState({
    resolvedMotionMode: 'full',
    isWindowVisible: true,
    rightOpen: false,
    floatingBoardVisible: false,
  });
  if (prevHTMLElement === undefined) {
    delete (globalThis as Record<string, unknown>).HTMLElement;
  } else {
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
  }
});

describe('会话切换编排与时间线有序滑入回归', () => {
  it('切会话先等待 RightSide 与悬浮看板动画全部落稳，期间不挂载时间线；动画完毕且消息已拿到则立即替换入场', () => {
    vi.useFakeTimers();
    activeRaf = installFakeBrowserRaf();

    const sessA = makeSessionSummary({ sessionId: 'sess-a', title: '对话 A' });
    const sessB = makeSessionSummary({ sessionId: 'sess-b', title: '对话 B' });
    const turnA = makeTurn('t-a1', '问题 A', '回答 A');
    const turnB = makeTurn('t-b1', '问题 B', '回答 B');

    useSessionStore.setState({
      activeSessionId: 'sess-a',
      loadingSnapshot: false,
      committedTurns: [turnA],
      view: { ...useSessionStore.getState().view, session: sessA, committedTurns: [turnA] },
    });

    const timeline = mountHookHarness(bridge, ChatTimeline, {});
    expect(findElement(timeline.getTree(), (el) => el.type === FlowTimelineViewport)?.props.resetKey).toBe('sess-a');

    // 切向 B：同时启动 RightSide（走廊）与悬浮看板动画，且 B 的真实消息很快到达（loadingSnapshot=false）
    const releaseRightSide = beginLayoutTransition('corridor-right', { maxDurationMs: 650 });
    const releaseFloatingBoard = beginLayoutTransition('floating-board', { maxDurationMs: 650 });
    useSessionStore.setState({
      activeSessionId: 'sess-b',
      loadingSnapshot: false,
      committedTurns: [turnB],
      view: { ...useSessionStore.getState().view, session: sessB, committedTurns: [turnB] },
    });

    // 1. 立刻切走旧内容（无退场），在 RightSide / 悬浮看板动画进行中保持空白门控，绝不并发挂载时间线
    const gatedTree = timeline.rerender();
    expect(findElement(gatedTree, (el) => el.props?.['data-slot'] === 'chat-timeline')?.props['data-transition-stage']).toBe('waiting_blank');
    expect(findElement(gatedTree, (el) => el.type === FlowTimelineViewport)).toBeNull();
    expect(findElement(gatedTree, (el) => el.props?.['data-slot'] === 'timeline-async-blank')).not.toBeNull();

    // 2. 仅 RightSide 动画结束，但悬浮看板动画仍在执行 -> 继续等待，不提前替换
    releaseRightSide();
    const stillWaitingBoardTree = timeline.rerender();
    expect(findElement(stillWaitingBoardTree, (el) => el.props?.['data-slot'] === 'chat-timeline')?.props['data-transition-stage']).toBe('waiting_blank');
    expect(findElement(stillWaitingBoardTree, (el) => el.type === FlowTimelineViewport)).toBeNull();

    // 3. 悬浮看板动画也执行完毕 -> 检查发现消息已拿到，立即挂载 B 的真实时间线并进入 entering 顺序滑入
    releaseFloatingBoard();
    const unlockedTree = timeline.rerender();
    expect(findElement(unlockedTree, (el) => el.props?.['data-slot'] === 'chat-timeline')?.props['data-transition-stage']).toBe('entering');
    const viewport = findElement(unlockedTree, (el) => el.type === FlowTimelineViewport);
    expect(viewport?.props.resetKey).toBe('sess-b');
    expect((viewport?.props.blocks as readonly unknown[]).length).toBeGreaterThan(0);

    // 4. 同一会话 B 已放行后，用户手动再触发 RightSide / 悬浮看板开关动画，绝不重新关门清空时间线
    const releaseManualToggle = beginLayoutTransition('corridor-right', { maxDurationMs: 650 });
    const manualToggleTree = timeline.rerender();
    expect(findElement(manualToggleTree, (el) => el.type === FlowTimelineViewport)?.props.resetKey).toBe('sess-b');
    expect(findElement(manualToggleTree, (el) => el.props?.['data-slot'] === 'timeline-async-blank')).toBeNull();
    releaseManualToggle();
    timeline.unmount();
  });

  it('RightSide 动画执行完毕后若消息仍未拿到，继续等待并按阈值显现骨架屏，待消息到达后替换为真实内容', () => {
    vi.useFakeTimers();
    activeRaf = installFakeBrowserRaf();

    const sessA = makeSessionSummary({ sessionId: 'sess-a', title: '对话 A' });
    const sessB = makeSessionSummary({ sessionId: 'sess-b', title: '对话 B' });
    const turnA = makeTurn('t-a1', '问题 A', '回答 A');
    const turnB = makeTurn('t-b1', '问题 B', '回答 B');

    useSessionStore.setState({
      activeSessionId: 'sess-a',
      loadingSnapshot: false,
      committedTurns: [turnA],
      view: { ...useSessionStore.getState().view, session: sessA, committedTurns: [turnA] },
    });
    const timeline = mountHookHarness(bridge, ChatTimeline, {});

    // 切向慢网会话 B，同时播放 RightSide 动画
    const releaseRightSide = beginLayoutTransition('corridor-right', { maxDurationMs: 650 });
    useSessionStore.setState({
      activeSessionId: 'sess-b',
      loadingSnapshot: true,
      committedTurns: [],
      view: { ...useSessionStore.getState().view, session: sessB, committedTurns: [] },
    });
    expect(findElement(timeline.rerender(), (el) => el.type === FlowTimelineViewport)).toBeNull();

    // 320ms 时 RightSide 动画完毕，但消息尚未返回 -> 保持等待，不挂载空时间线
    vi.advanceTimersByTime(320);
    releaseRightSide();
    const afterAnimTree = timeline.rerender();
    expect(findElement(afterAnimTree, (el) => el.type === FlowTimelineViewport)).toBeNull();
    expect(findElement(afterAnimTree, (el) => el.type === SheetContentLoading)).toBeNull();

    // 到达骨架屏延迟阈值仍未拿到消息 -> 柔和显现时间线骨架屏
    vi.advanceTimersByTime(VIEW_SWITCH_SKELETON_DELAY_MS - 320);
    const skeletonTree = timeline.rerender();
    expect(findElement(skeletonTree, (el) => el.type === SheetContentLoading)?.props.dataSlot).toBe('timeline-async-skeleton');

    // 慢快照返回后冷会话水合再次触发悬浮看板展开动画 -> 先等看板动画跑完再替换真实内容
    const releaseColdBoard = beginLayoutTransition('floating-board', { maxDurationMs: 500 });
    useSessionStore.setState({
      loadingSnapshot: false,
      committedTurns: [turnB],
      view: { ...useSessionStore.getState().view, session: sessB, committedTurns: [turnB] },
    });
    expect(findElement(timeline.rerender(), (el) => el.type === FlowTimelineViewport)).toBeNull();

    // 看板动画落稳 -> 撤下骨架屏并立即替换为 B 的真实时间线内容
    releaseColdBoard();
    const readyTree = timeline.rerender();
    expect(findElement(readyTree, (el) => el.type === SheetContentLoading)).toBeNull();
    expect(findElement(readyTree, (el) => el.type === FlowTimelineViewport)?.props.resetKey).toBe('sess-b');
    timeline.unmount();
  });

  it('layoutTransitionGate 安全兜底：未触发释放的句柄在超时上限后自动释放，首帧探测旗帜在 rAF 自动落下', () => {
    vi.useFakeTimers();
    activeRaf = installFakeBrowserRaf();

    armPendingLayoutTransition();
    expect(isLayoutTransitionActive()).toBe(true);
    activeRaf.flushNextFrame();
    expect(isLayoutTransitionActive()).toBe(false);

    // 异常未调用 release 的动画句柄必在 maxDurationMs 后自动释放，防止卡死
    beginLayoutTransition('right-side-panel', { maxDurationMs: 400 });
    expect(isLayoutTransitionActive()).toBe(true);
    vi.advanceTimersByTime(399);
    expect(isLayoutTransitionActive()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(isLayoutTransitionActive()).toBe(false);
  });

  it('有序时间线滑入：严格按从上到下的 DOM 视觉顺序递增延迟，历史块 → 活跃步骤 → 正文 → 回顾框零错乱', () => {
    vi.useFakeTimers();
    (globalThis as Record<string, unknown>).HTMLElement = Object;

    // 1. 纯延迟序列单调递增且严格受限于 spec/0020 总跨度预算
    expect(computeSequentialEntranceDelaysSec(0)).toEqual([]);
    expect(computeSequentialEntranceDelaysSec(1)).toEqual([0]);
    const shortDelays = computeSequentialEntranceDelaysSec(4);
    expect(shortDelays).toEqual([0, 0.036, 0.072, 0.108]);
    expect(shortDelays[1]).toBe(CHOREO_STAGGER_ITEM_SEC);
    const denseDelays = computeSequentialEntranceDelaysSec(12);
    expect(denseDelays.length).toBe(12);
    for (let i = 1; i < denseDelays.length; i += 1) {
      expect(denseDelays[i]!).toBeGreaterThan(denseDelays[i - 1]!);
    }
    expect(denseDelays[denseDelays.length - 1]!).toBeLessThanOrEqual(CHOREO_STAGGER_MAX_SPAN_SEC);

    // 2. 构造完整 DOM：屏外旧历史块（应跳过）+ 视口内历史块 + 活跃轮次步骤块 + 活跃正文块 + 状态行 + 回顾框
    const offscreenBlock = createFakeElement('flow-timeline-block', { top: -300, bottom: -200, height: 100 });
    const historyUser = createFakeElement('flow-timeline-block', { top: 20, bottom: 80, height: 60 });
    const historyStep = createFakeElement('flow-timeline-block', { top: 90, bottom: 130, height: 40 });
    const activeStep = createFakeElement('active-step-block', { top: 140, bottom: 190, height: 50 });
    const activeProse = createFakeElement('active-prose-block', { top: 200, bottom: 280, height: 80 });
    const liveIndicator = createFakeElement('active-turn-live-indicator', { top: 290, bottom: 320, height: 30 });
    const recapBar = createFakeElement('session-recap-bar', { top: 330, bottom: 400, height: 70 });

    const listEl = createFakeElement('flow-timeline-list', { top: -300, bottom: 130, height: 430 }, [
      offscreenBlock,
      historyUser,
      historyStep,
    ]);
    const messageTurnEl = createFakeElement('message-turn', { top: 140, bottom: 280, height: 140 }, [
      activeStep,
      activeProse,
    ]);
    const activeTailEl = createFakeElement('active-turn-tail', { top: 140, bottom: 320, height: 180 }, [
      messageTurnEl,
      liveIndicator,
    ]);
    const footerEl = createFakeElement('', { top: 140, bottom: 400, height: 260 }, [
      activeTailEl,
      recapBar,
    ]);
    const columnEl = createFakeElement('chat-timeline-column', { top: -300, bottom: 400, height: 700 }, [
      listEl,
      footerEl,
    ]);
    const scrollEl = createFakeElement('flow-timeline-viewport', { top: 0, bottom: 600, height: 600 }, [
      columnEl,
    ]);

    const targets = collectOrderedEntranceTargets(scrollEl as unknown as HTMLElement);
    expect(targets).toEqual([historyUser, historyStep, activeStep, activeProse, liveIndicator, recapBar]);

    const onComplete = vi.fn();
    const cleanup = runSequentialTimelineEntrance(scrollEl as unknown as HTMLElement, {
      motionMode: 'full',
      onComplete,
    });

    // 验证逐条按严格递增顺序绑定动效与 data-entrance-order（历史步骤先于活跃步骤，活跃步骤先于正文，绝不颠倒）
    expect(recordedAnimations).toHaveLength(6);
    expect(recordedAnimations.map((a) => a.el)).toEqual(targets);
    expect(recordedAnimations.map((a) => a.el.dataset.entranceOrder)).toEqual(['0', '1', '2', '3', '4', '5']);
    for (let i = 1; i < recordedAnimations.length; i += 1) {
      expect(recordedAnimations[i]!.delay).toBeGreaterThan(recordedAnimations[i - 1]!.delay);
      expect(recordedAnimations[i]!.duration).toBeCloseTo(TIMELINE_SEQUENTIAL_ENTER_DURATION_MS / 1000, 4);
    }

    // 全部动画结束后清理内联样式并回调 onComplete
    for (const anim of recordedAnimations) {
      anim.onComplete?.();
    }
    expect(onComplete).toHaveBeenCalledTimes(1);
    for (const target of targets) {
      expect(target.style.opacity).toBe('');
      expect(target.style.transform).toBe('');
      expect(target.dataset.entranceOrder).toBeUndefined();
    }
    cleanup();
  });

  it('切入运行中会话时，ActiveTurnTail 将快照中已存在的步骤与正文标记为已水合，防止正文先出而步骤延迟 460ms 播因果动画', () => {
    vi.useFakeTimers();
    activeRaf = installFakeBrowserRaf();

    const runningTurn: TimelineTurn = {
      turnId: 'turn-running-1',
      status: 'running',
      startedUnixMs: 1000,
      items: [
        { id: 'item-user-1', kind: 'user', turnId: 'turn-running-1', text: '帮我查一下', timestampUnixMs: 1001 },
        {
          id: 'item-tool-1',
          kind: 'tool_call',
          turnId: 'turn-running-1',
          toolCallId: 'tc-1',
          toolName: 'read_file',
          inputJson: '{}',
          output: '',
          isError: false,
          status: 'completed',
          timestampUnixMs: 1002,
          activity: {
            verb: 'read',
            verbLabel: { active: '读取', done: '已读取' },
            target: 'ChatTimeline.tsx',
          },
        },
        { id: 'item-assistant-1', kind: 'assistant', turnId: 'turn-running-1', text: '正在分析结果', timestampUnixMs: 1003 },
      ],
    };

    const sessRunning = makeSessionSummary({ sessionId: 'sess-running', title: '运行中对话' });
    useSessionStore.setState({
      activeSessionId: 'sess-running',
      loadingSnapshot: false,
      activeTurn: runningTurn,
      view: { ...useSessionStore.getState().view, session: sessRunning, activeTurn: runningTurn },
    });

    const animatedStepIds = new Set<string>();
    const tail = mountHookHarness(bridge, ActiveTurnTail, { animatedStepIds });
    const msgTurnEl = findElement(tail.getTree(), (el) => el.type === MessageTurn);
    const hydratedIds = msgTurnEl?.props.hydratedItemIds as ReadonlySet<string> | undefined;

    expect(hydratedIds?.has('item-user-1')).toBe(true);
    expect(hydratedIds?.has('item-tool-1')).toBe(true);
    expect(hydratedIds?.has('item-assistant-1')).toBe(true);
    expect(animatedStepIds.has('item-tool-1')).toBe(true);
    tail.unmount();
  });

  it('有序时间线滑入三档降级：reduced 与 off 档不注入逐块位移内联样式', () => {
    (globalThis as Record<string, unknown>).HTMLElement = Object;
    const block = createFakeElement('flow-timeline-block', { top: 20, bottom: 80, height: 60 });
    const listEl = createFakeElement('flow-timeline-list', { top: 20, bottom: 80, height: 60 }, [block]);
    const columnEl = createFakeElement('chat-timeline-column', { top: 20, bottom: 80, height: 60 }, [listEl]);
    const scrollEl = createFakeElement('flow-timeline-viewport', { top: 0, bottom: 600, height: 600 }, [columnEl]);

    const onReducedComplete = vi.fn();
    runSequentialTimelineEntrance(scrollEl as unknown as HTMLElement, {
      motionMode: 'reduced',
      onComplete: onReducedComplete,
    });
    expect(recordedAnimations).toHaveLength(0);
    expect(block.style.opacity).toBe('');
    expect(block.style.transform).toBe('');

    const onOffComplete = vi.fn();
    runSequentialTimelineEntrance(scrollEl as unknown as HTMLElement, {
      motionMode: 'off',
      onComplete: onOffComplete,
    });
    expect(recordedAnimations).toHaveLength(0);
    expect(block.style.opacity).toBe('');
    expect(block.style.transform).toBe('');
  });
});

/**
 * `BUG 0166` 回归测试：切换对话「先退场 → 1s 静默空白缓冲 / 超时骨架屏 → 入场」统一编排状态机、
 * `ChatTimeline`、`RightSideCard` 与 `SheetContentLoading` 三档动效行为校验。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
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

import { ChatTimeline } from '@/features/chat-timeline/ChatTimeline';
import { FlowTimelineViewport } from '@/features/chat-timeline/FlowTimelineViewport';
import { RightGitPane } from '@/features/right-side/RightGitPane';
import { RightSideBoardTab } from '@/features/right-side/RightSideBoardTab';
import { RightSideCard } from '@/features/right-side/RightSideCard';
import { SheetContentLoading } from '@/features/right-side/SheetContentLoading';
import { useDelayedTransitionStage } from '@/lib/asyncRender';
import {
  VIEW_SWITCH_ENTER_DURATION_MS,
  VIEW_SWITCH_EXIT_DURATION_MS,
  VIEW_SWITCH_EXIT_REDUCED_MS,
  VIEW_SWITCH_SKELETON_DELAY_MS,
  createViewSwitchMotionPreset,
  type ResolvedMotionMode,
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

function makeTurn(turnId: string, prompt: string, reply: string): TimelineTurn {
  return {
    turnId,
    status: 'completed',
    startedUnixMs: 1_000,
    items: [
      { id: `${turnId}-u`, kind: 'user', turnId, text: prompt, timestampUnixMs: 1_001 },
      { id: `${turnId}-a`, kind: 'assistant', turnId, text: reply, timestampUnixMs: 1_002 },
    ],
  };
}

let activeRaf: FakeBrowserRaf | null = null;

afterEach(() => {
  activeRaf?.restore();
  activeRaf = null;
  vi.useRealTimers();
  useSessionStore.getState().reset();
  useUiStore.getState().reset();
  vi.restoreAllMocks();
});

describe('BUG 0166 · 会话与面板切换三段式过渡编排与 1s 延迟骨架屏', () => {
  it('useDelayedTransitionStage：快速就绪（<1s）无缝「退场→入场」零骨架；慢加载满 1s 才显现骨架；连切自动取消陈旧计时器', () => {
    vi.useFakeTimers();
    activeRaf = installFakeBrowserRaf();

    const Probe = (p: { keyId: string; ready: boolean; mode?: ResolvedMotionMode }) => {
      const st = useDelayedTransitionStage(p.keyId, {
        ready: p.ready,
        motionMode: p.mode ?? 'full',
      });
      return React.createElement('span', {
        'data-stage': st.stage,
        'data-rendered-key': st.renderedKey,
        'data-show-content': String(st.showContent),
        'data-show-blank': String(st.showBlank),
        'data-show-skeleton': String(st.showSkeleton),
      });
    };
    const read = (tree: React.ReactNode) =>
      (tree as React.ReactElement<Record<string, string>>).props;

    // 1. 首次就绪直达稳态 idle（不误播入场动画）
    const h = mountHookHarness(bridge, Probe, { keyId: 'sess-a', ready: true });
    expect(read(h.getTree())).toMatchObject({
      'data-stage': 'idle',
      'data-rendered-key': 'sess-a',
      'data-show-skeleton': 'false',
    });

    // 2. 快切 A -> B（在退场结束前即已就绪）：先退场 110ms -> 直接 entering(B) -> 180ms 后 idle(B)，全程零骨架零空白
    expect(read(h.rerender({ keyId: 'sess-b', ready: false }))).toMatchObject({
      'data-stage': 'exiting',
      'data-rendered-key': 'sess-a',
      'data-show-content': 'true',
      'data-show-skeleton': 'false',
    });
    vi.advanceTimersByTime(40);
    expect(read(h.rerender({ keyId: 'sess-b', ready: true }))).toMatchObject({
      'data-stage': 'exiting',
      'data-rendered-key': 'sess-a',
    });
    vi.advanceTimersByTime(VIEW_SWITCH_EXIT_DURATION_MS - 40);
    expect(read(h.rerender({ keyId: 'sess-b', ready: true }))).toMatchObject({
      'data-stage': 'entering',
      'data-rendered-key': 'sess-b',
      'data-show-blank': 'false',
      'data-show-skeleton': 'false',
    });
    vi.advanceTimersByTime(VIEW_SWITCH_ENTER_DURATION_MS);
    expect(read(h.rerender({ keyId: 'sess-b', ready: true }))).toMatchObject({
      'data-stage': 'idle',
      'data-rendered-key': 'sess-b',
    });

    // 3. 慢加载 B -> C：退场 110ms -> 999ms 内保持静默空白 -> 满 1000ms 显现骨架屏 -> 就绪后进入 entering
    expect(read(h.rerender({ keyId: 'sess-c', ready: false }))).toMatchObject({
      'data-stage': 'exiting',
      'data-rendered-key': 'sess-b',
    });
    vi.advanceTimersByTime(VIEW_SWITCH_EXIT_DURATION_MS);
    expect(read(h.rerender({ keyId: 'sess-c', ready: false }))).toMatchObject({
      'data-stage': 'waiting_blank',
      'data-rendered-key': 'sess-c',
      'data-show-blank': 'true',
      'data-show-skeleton': 'false',
    });
    vi.advanceTimersByTime(VIEW_SWITCH_SKELETON_DELAY_MS - 1);
    expect(read(h.rerender({ keyId: 'sess-c', ready: false }))).toMatchObject({
      'data-stage': 'waiting_blank',
      'data-show-skeleton': 'false',
    });
    vi.advanceTimersByTime(1);
    expect(read(h.rerender({ keyId: 'sess-c', ready: false }))).toMatchObject({
      'data-stage': 'waiting_skeleton',
      'data-show-skeleton': 'true',
    });

    // 4. 在骨架屏展示中连切 C -> D：立即清除 C 的骨架屏，为 D 重新起算 1000ms 静默空白
    expect(read(h.rerender({ keyId: 'sess-d', ready: false }))).toMatchObject({
      'data-stage': 'waiting_blank',
      'data-rendered-key': 'sess-d',
      'data-show-skeleton': 'false',
    });
    vi.advanceTimersByTime(500);
    // D 在 500ms 内就绪，跳过骨架直接进入 entering
    expect(read(h.rerender({ keyId: 'sess-d', ready: true }))).toMatchObject({
      'data-stage': 'entering',
      'data-rendered-key': 'sess-d',
      'data-show-skeleton': 'false',
    });

    // 5. 在退场途中连切 D -> E -> F：不重置退场计时器，退场结束直接落至最新目标 F
    expect(read(h.rerender({ keyId: 'sess-e', ready: false }))).toMatchObject({
      'data-stage': 'exiting',
      'data-rendered-key': 'sess-d',
    });
    vi.advanceTimersByTime(60);
    expect(read(h.rerender({ keyId: 'sess-f', ready: true }))).toMatchObject({
      'data-stage': 'exiting',
      'data-rendered-key': 'sess-d',
    });
    vi.advanceTimersByTime(VIEW_SWITCH_EXIT_DURATION_MS - 60);
    expect(read(h.rerender({ keyId: 'sess-f', ready: true }))).toMatchObject({
      'data-stage': 'entering',
      'data-rendered-key': 'sess-f',
    });
    h.unmount();
  });

  it('三档动效降级（full / reduced / off）：reduced 去位移不脉冲，off 跳过进退场但保留 1000ms 延迟静态骨架', () => {
    vi.useFakeTimers();
    activeRaf = installFakeBrowserRaf();

    const fullPreset = createViewSwitchMotionPreset('full');
    const reducedPreset = createViewSwitchMotionPreset('reduced');
    const offPreset = createViewSwitchMotionPreset('off');

    expect(fullPreset.exit.animate).toMatchObject({ opacity: 0, y: -6 });
    expect(fullPreset.enter.initial).toMatchObject({ opacity: 0, y: 8 });
    expect(reducedPreset.exitDurationMs).toBe(VIEW_SWITCH_EXIT_REDUCED_MS);
    expect(reducedPreset.exit.animate).toEqual({ opacity: 0 });
    expect(reducedPreset.enter.initial).toEqual({ opacity: 0 });
    expect(offPreset.exitDurationMs).toBe(0);
    expect(offPreset.enter.initial).toBe(false);

    const Probe = (p: { keyId: string; ready: boolean; mode: ResolvedMotionMode }) => {
      const st = useDelayedTransitionStage(p.keyId, { ready: p.ready, motionMode: p.mode });
      return React.createElement('span', {
        'data-stage': st.stage,
        'data-show-skeleton': String(st.showSkeleton),
      });
    };
    const h = mountHookHarness(bridge, Probe, { keyId: 'a', ready: true, mode: 'off' });
    // off 档切换跳过 exiting 直接进入 waiting_blank，满 1000ms 仍呈现静态骨架屏防闪屏
    expect((h.rerender({ keyId: 'b', ready: false, mode: 'off' }) as React.ReactElement<Record<string, string>>).props).toMatchObject({
      'data-stage': 'waiting_blank',
      'data-show-skeleton': 'false',
    });
    vi.advanceTimersByTime(VIEW_SWITCH_SKELETON_DELAY_MS);
    expect((h.rerender({ keyId: 'b', ready: false, mode: 'off' }) as React.ReactElement<Record<string, string>>).props).toMatchObject({
      'data-stage': 'waiting_skeleton',
      'data-show-skeleton': 'true',
    });
    // 就绪后 off 档直达 idle（跳过 entering）
    expect((h.rerender({ keyId: 'b', ready: true, mode: 'off' }) as React.ReactElement<Record<string, string>>).props).toMatchObject({
      'data-stage': 'idle',
      'data-show-skeleton': 'false',
    });
    h.unmount();

    // SheetContentLoading 骨架屏：无转圈图标、full 脉冲、reduced / off 静态无脉冲
    useUiStore.setState({ resolvedMotionMode: 'full', isWindowVisible: true });
    const fullHtml = renderToStaticMarkup(
      <SheetContentLoading variant="timeline" dataSlot="timeline-async-skeleton" />,
    );
    expect(fullHtml).toContain('data-slot="timeline-async-skeleton"');
    expect(fullHtml).toContain('data-loading-variant="timeline"');
    expect(fullHtml).toContain('animate-pulse');
    expect(fullHtml).not.toContain('animate-spin');

    useUiStore.setState({ resolvedMotionMode: 'reduced', isWindowVisible: true });
    const reducedHtml = renderToStaticMarkup(
      <SheetContentLoading variant="timeline" dataSlot="timeline-async-skeleton" />,
    );
    expect(reducedHtml).not.toContain('animate-pulse');
    expect(reducedHtml).not.toContain('animate-spin');
  });

  it('ChatTimeline 切会话：先原地保留旧内容退场，慢加载前 1s 静默空白零转圈，满 1s 显现时间线骨架，就绪后入场', () => {
    vi.useFakeTimers();
    activeRaf = installFakeBrowserRaf();

    const sessA = makeSessionSummary({ sessionId: 'sess-a', title: '对话 A' });
    const sessB = makeSessionSummary({ sessionId: 'sess-b', title: '对话 B' });
    const turnA = makeTurn('t-a1', '旧对话问题', '旧对话回答');
    const turnB = makeTurn('t-b1', '新对话问题', '新对话回答');

    useSessionStore.setState({
      activeSessionId: 'sess-a',
      loadingSnapshot: false,
      committedTurns: [turnA],
      view: { ...useSessionStore.getState().view, session: sessA, committedTurns: [turnA] },
    });

    const timeline = mountHookHarness(bridge, ChatTimeline, {});
    expect(findElement(timeline.getTree(), (el) => el.type === FlowTimelineViewport)?.props.resetKey).toBe('sess-a');
    expect(findElement(timeline.getTree(), (el) => el.props?.['data-slot'] === 'timeline-async-loading')).toBeNull();

    // 切向慢加载的 B（store 同步清空 committedTurns 并设 loadingSnapshot=true）
    useSessionStore.setState({
      activeSessionId: 'sess-b',
      loadingSnapshot: true,
      committedTurns: [],
      view: { ...useSessionStore.getState().view, session: sessB, committedTurns: [] },
    });
    const exitTree = timeline.rerender();
    // 第 0 帧：进入 exiting，原地保持 A 的 FlowTimelineViewport 执行淡出，绝不闪现 Loading
    expect(findElement(exitTree, (el) => el.props?.['data-slot'] === 'chat-timeline')?.props['data-transition-stage']).toBe('exiting');
    const exitingViewport = findElement(exitTree, (el) => el.type === FlowTimelineViewport);
    expect(exitingViewport?.props.resetKey).toBe('sess-a');
    expect((exitingViewport?.props.blocks as readonly unknown[]).length).toBeGreaterThan(0);
    expect(findElement(exitTree, (el) => el.type === SheetContentLoading)).toBeNull();

    // 110ms 退场结束：卸载旧视口，进入静默空白等待面（前 999ms 零骨架屏）
    vi.advanceTimersByTime(VIEW_SWITCH_EXIT_DURATION_MS);
    const blankTree = timeline.rerender();
    expect(findElement(blankTree, (el) => el.props?.['data-slot'] === 'timeline-async-blank')).not.toBeNull();
    expect(findElement(blankTree, (el) => el.type === SheetContentLoading)).toBeNull();

    vi.advanceTimersByTime(VIEW_SWITCH_SKELETON_DELAY_MS - 1);
    expect(findElement(timeline.rerender(), (el) => el.type === SheetContentLoading)).toBeNull();

    // 满 1000ms 仍未就绪：平滑呈现无转圈时间线结构化骨架屏
    vi.advanceTimersByTime(1);
    const skeletonTree = timeline.rerender();
    const skeleton = findElement(skeletonTree, (el) => el.type === SheetContentLoading);
    expect(skeleton?.props.variant).toBe('timeline');
    expect(skeleton?.props.dataSlot).toBe('timeline-async-skeleton');

    // 快照到达：骨架屏消失，B 进入 entering 挂载新视口
    useSessionStore.setState({
      loadingSnapshot: false,
      committedTurns: [turnB],
      view: { ...useSessionStore.getState().view, session: sessB, committedTurns: [turnB] },
    });
    const enterTree = timeline.rerender();
    expect(findElement(enterTree, (el) => el.type === SheetContentLoading)).toBeNull();
    expect(findElement(enterTree, (el) => el.props?.['data-slot'] === 'chat-timeline')?.props['data-transition-stage']).toBe('entering');
    expect(findElement(enterTree, (el) => el.type === FlowTimelineViewport)?.props.resetKey).toBe('sess-b');
    timeline.unmount();
  });

  it('RightSideCard 切会话：非保活 git 先退场再入场全程零骨架，慢加载满 1s 显现骨架，保活 board 零销毁重建', () => {
    vi.useFakeTimers();
    activeRaf = installFakeBrowserRaf();

    useSessionStore.setState({ activeSessionId: 'sess-1' });
    const ui = useUiStore.getState();
    ui.setRightOpen(true);
    ui.openModuleInPane(0, 'board');
    ui.openModuleInPane(0, 'git');

    const card = mountHookHarness(bridge, RightSideCard, { paneIdx: 0, viewportWidth: 1440 });
    // 首帧未解锁且 < 1s：静默空白，零骨架
    expect(findElement(card.getTree(), (el) => el.type === SheetContentLoading)).toBeNull();

    // 若首帧长时间被阻塞满 1000ms，才显现结构化骨架屏
    vi.advanceTimersByTime(VIEW_SWITCH_SKELETON_DELAY_MS);
    expect(findElement(card.rerender(), (el) => el.type === SheetContentLoading)?.props.variant).toBe('diff');

    // 放行一帧：骨架屏消失，git 入场并落稳
    activeRaf.flushNextFrame();
    expect(findElement(card.rerender(), (el) => el.type === RightGitPane)).not.toBeNull();
    expect(findElement(card.rerender(), (el) => el.type === SheetContentLoading)).toBeNull();
    vi.advanceTimersByTime(VIEW_SWITCH_ENTER_DURATION_MS);
    card.rerender();

    // 切换会话 1 -> 2（常规快切）：先退场 git，退场期间 rAF 解锁，满 110ms 无缝 entering，全程零骨架
    useSessionStore.setState({ activeSessionId: 'sess-2' });
    const exitingTree = card.rerender();
    expect(findElement(exitingTree, (el) => el.props?.['data-pane-transition-stage'] === 'exiting')).not.toBeNull();
    expect(findElement(exitingTree, (el) => el.type === SheetContentLoading)).toBeNull();

    activeRaf.flushNextFrame();
    vi.advanceTimersByTime(VIEW_SWITCH_EXIT_DURATION_MS);
    const enteringTree = card.rerender();
    expect(findElement(enteringTree, (el) => el.props?.['data-pane-transition-stage'] === 'entering')).not.toBeNull();
    expect(findElement(enteringTree, (el) => el.type === RightGitPane)).not.toBeNull();
    expect(findElement(enteringTree, (el) => el.type === SheetContentLoading)).toBeNull();

    // 激活保活 board 后切会话：零卸载、零退场、零骨架闪烁
    vi.advanceTimersByTime(VIEW_SWITCH_ENTER_DURATION_MS);
    card.rerender();
    useUiStore.getState().openModuleInPane(0, 'board');
    card.rerender();
    activeRaf.flushNextFrame();
    vi.advanceTimersByTime(VIEW_SWITCH_EXIT_DURATION_MS);
    expect(findElement(card.rerender(), (el) => el.type === RightSideBoardTab)).not.toBeNull();
    vi.advanceTimersByTime(VIEW_SWITCH_ENTER_DURATION_MS);
    card.rerender();

    useSessionStore.setState({ activeSessionId: 'sess-3' });
    const boardSwitchTree = card.rerender();
    expect(findElement(boardSwitchTree, (el) => el.type === RightSideBoardTab)).not.toBeNull();
    expect(findElement(boardSwitchTree, (el) => el.type === SheetContentLoading)).toBeNull();
    expect(findElement(boardSwitchTree, (el) => el.props?.['data-pane-transition-stage'] === 'idle')).not.toBeNull();
    card.unmount();
  });
});

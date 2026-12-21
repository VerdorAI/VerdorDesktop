import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useSyncExternalStore: (subscribe, getSnapshot, getServerSnapshot) =>
      hookBridge.current
        ? getSnapshot()
        : actual.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot),
    useDeferredValue: <T,>(value: T) =>
      hookBridge.current ? value : actual.useDeferredValue(value),
  };
  Object.assign(wrapped, {
    useReducer: <S, A>(reducer: (s: S, a: A) => S, initialArg: S) => {
      if (!hookBridge.current) {
        return actual.useReducer(reducer as never, initialArg as never);
      }
      const [state, setState] = hookBridge.current.useState(initialArg);
      return [state, (action: A) => setState((prev) => reducer(prev, action))];
    },
  });
  for (const key of [
    'useState',
    'useMemo',
    'useCallback',
    'useRef',
    'useEffect',
    'useLayoutEffect',
    'useContext',
  ] as const) {
    Object.assign(wrapped, {
      [key]: (...args: unknown[]) => {
        if (key === 'useLayoutEffect' && hookBridge.current) {
          return hookBridge.current.useEffect(
            args[0] as React.EffectCallback,
            args[1] as React.DependencyList | undefined,
          );
        }
        const dispatcher = (hookBridge.current ?? actual) as unknown as Record<
          string,
          (...a: unknown[]) => unknown
        >;
        return Reflect.apply(dispatcher[key]!, dispatcher, args);
      },
    });
  }
  return { ...wrapped, default: wrapped };
});

vi.mock('zustand/react/shallow', () => ({
  useShallow: <T, U>(selector: (state: T) => U) => selector,
}));

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (innerInitializer: unknown) => createLive(innerInitializer as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return selector ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import { ChatTimeline, FlowTimelineViewport } from '@/features/chat-timeline/index';
import { createEmptySessionViewState, type TimelineTurn } from '@/entities/timeline/index';
import { useSessionStore } from '@/stores/session.store';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

function makeTurn(turnId: string, text: string): TimelineTurn {
  return {
    turnId,
    status: 'completed',
    startedUnixMs: 1_000_000,
    items: [
      {
        id: `u-${turnId}`,
        kind: 'user',
        turnId,
        text,
        timestampUnixMs: 1_000_000,
      },
    ],
  };
}

const initialSessionStoreState = useSessionStore.getState();

afterEach(() => {
  hookBridge.current = null;
  useSessionStore.setState(initialSessionStoreState, true);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ChatTimeline 不可滚动或已贴顶时向上滚轮/触摸/按键自动加载更早历史', () => {
  it('内容短于视口无法产生原生 scroll 时，向上滚轮立即触发 loadOlderMessages，且加载后向上轻推露出历史并脱离吸底', () => {
    vi.stubGlobal('window', {
      setTimeout,
      clearTimeout,
      requestAnimationFrame: vi.fn(() => 1),
      cancelAnimationFrame: vi.fn(),
    });
    const loadOlderMessages = vi.fn(async () => {});
    const latestTurn = makeTurn('turn-latest', '当前单轮消息');
    useSessionStore.setState({
      activeSessionId: 'sess-short-1',
      loadingSnapshot: false,
      loadingOlderMessages: false,
      olderMessagesError: null,
      committedTurns: [latestTurn],
      view: {
        ...createEmptySessionViewState(),
        hasMoreMessages: true,
        committedTurns: [latestTurn],
      },
      loadOlderMessages,
    });

    const scrollEl = {
      scrollHeight: 720,
      scrollTop: 0,
      clientHeight: 900,
      dataset: {},
    } as unknown as HTMLDivElement;

    const mount = mountHookHarness(
      hookBridge,
      (props: React.ComponentProps<typeof ChatTimeline>) =>
        (
          ChatTimeline as unknown as {
            type: (p: React.ComponentProps<typeof ChatTimeline>) => React.ReactElement;
          }
        ).type(props),
      { scrollLocked: false },
    );

    try {
      const viewportEl = findElement(mount.getTree(), (el) => el.type === FlowTimelineViewport)!;
      const viewportRef = viewportEl.props.viewportRef as React.MutableRefObject<unknown>;
      const scrollToBottomSpy = vi.fn();
      viewportRef.current = {
        scrollToBottom: scrollToBottomSpy,
        getScrollElement: () => scrollEl,
      };

      const onWheel = viewportEl.props.onWheel as (event: {
        deltaY: number;
        deltaX: number;
        target: EventTarget | null;
        currentTarget: HTMLDivElement;
      }) => void;

      // 向下滚轮或纯横向滑动不误触发
      onWheel({ deltaY: 40, deltaX: 0, target: scrollEl, currentTarget: scrollEl });
      onWheel({ deltaY: -10, deltaX: 40, target: scrollEl, currentTarget: scrollEl });
      expect(loadOlderMessages).toHaveBeenCalledTimes(0);

      // 内部可滚容器仍有向上滚动余量时，不误触主时间轴加载
      const innerCodeBox = {
        scrollTop: 80,
        scrollHeight: 400,
        clientHeight: 160,
        style: { overflowY: 'auto' },
        parentElement: scrollEl,
      } as unknown as HTMLElement;
      onWheel({ deltaY: -40, deltaX: 0, target: innerCodeBox, currentTarget: scrollEl });
      expect(loadOlderMessages).toHaveBeenCalledTimes(0);

      // 内部可滚容器滚到顶（scrollTop = 0）或直接在主时间轴向上滚轮 -> 立即加载更早历史
      onWheel({ deltaY: -48, deltaX: 0, target: scrollEl, currentTarget: scrollEl });
      expect(loadOlderMessages).toHaveBeenCalledTimes(1);

      // 模拟加载中 -> 加载完成并前置更早轮次（scrollHeight 从 720 增长至 2600）
      useSessionStore.setState({ loadingOlderMessages: true });
      mount.rerender({ scrollLocked: false });

      const olderTurn = makeTurn('turn-older', '更早历史消息');
      (scrollEl as unknown as { scrollHeight: number }).scrollHeight = 2600;
      useSessionStore.setState({
        loadingOlderMessages: false,
        committedTurns: [olderTurn, latestTurn],
        view: {
          ...useSessionStore.getState().view,
          hasMoreMessages: true,
          committedTurns: [olderTurn, latestTurn],
        },
      });
      scrollToBottomSpy.mockClear();
      mount.rerender({ scrollLocked: false });

      // 不可滚动视口加载历史后应向上轻推露出一段更早历史，绝不被反向拉回底端（maxScroll = 1700）
      expect(scrollEl.scrollTop).toBe(1700 - 96);
      expect(scrollToBottomSpy).not.toHaveBeenCalled();
    } finally {
      mount.unmount();
    }
  });

  it('scrollLocked、olderMessagesError 状态下滚轮上滑不误触发；触摸下滑与 PageUp 贴顶可触发', () => {
    vi.stubGlobal('window', {
      setTimeout,
      clearTimeout,
      requestAnimationFrame: vi.fn(() => 1),
      cancelAnimationFrame: vi.fn(),
    });
    const loadOlderMessages = vi.fn(async () => {});
    const latestTurn = makeTurn('turn-1', '单轮');
    useSessionStore.setState({
      activeSessionId: 'sess-short-2',
      loadingSnapshot: false,
      loadingOlderMessages: false,
      olderMessagesError: null,
      committedTurns: [latestTurn],
      view: {
        ...createEmptySessionViewState(),
        hasMoreMessages: true,
        committedTurns: [latestTurn],
      },
      loadOlderMessages,
    });

    const scrollEl = {
      scrollHeight: 600,
      scrollTop: 0,
      clientHeight: 800,
      dataset: {},
    } as unknown as HTMLDivElement;

    const mount = mountHookHarness(
      hookBridge,
      (props: React.ComponentProps<typeof ChatTimeline>) =>
        (
          ChatTimeline as unknown as {
            type: (p: React.ComponentProps<typeof ChatTimeline>) => React.ReactElement;
          }
        ).type(props),
      { scrollLocked: true },
    );

    try {
      const bindViewport = () => {
        const viewportEl = findElement(mount.getTree(), (el) => el.type === FlowTimelineViewport)!;
        const viewportRef = viewportEl.props.viewportRef as React.MutableRefObject<unknown>;
        viewportRef.current = {
          scrollToBottom: vi.fn(),
          getScrollElement: () => scrollEl,
        };
        return viewportEl;
      };

      // 1. scrollLocked = true 时不触发加载
      let viewportEl = bindViewport();
      (viewportEl.props.onWheel as (e: unknown) => void)({
        deltaY: -60,
        deltaX: 0,
        target: scrollEl,
        currentTarget: scrollEl,
      });
      expect(loadOlderMessages).toHaveBeenCalledTimes(0);

      // 2. 存在 olderMessagesError 时滚轮不反复触发（需人工点击重试）
      useSessionStore.setState({ olderMessagesError: '网络超时' });
      mount.rerender({ scrollLocked: false });
      viewportEl = bindViewport();
      (viewportEl.props.onWheel as (e: unknown) => void)({
        deltaY: -60,
        deltaX: 0,
        target: scrollEl,
        currentTarget: scrollEl,
      });
      expect(loadOlderMessages).toHaveBeenCalledTimes(0);

      // 3. 清除错误后，触摸向下拉动（向上翻历史）和键盘 PageUp 均可触发加载
      useSessionStore.setState({ olderMessagesError: null });
      mount.rerender({ scrollLocked: false });
      viewportEl = bindViewport();

      (viewportEl.props.onTouchStart as (e: unknown) => void)({
        touches: [{ clientY: 200 }],
      });
      (viewportEl.props.onTouchMove as (e: unknown) => void)({
        touches: [{ clientY: 230 }],
        target: scrollEl,
        currentTarget: scrollEl,
      });
      expect(loadOlderMessages).toHaveBeenCalledTimes(1);

      const rootEl = findElement(
        mount.getTree(),
        (el) => el.props['data-slot'] === 'chat-timeline',
      )!;
      (rootEl.props.onKeyDownCapture as (e: unknown) => void)({
        key: 'PageUp',
        target: scrollEl,
      });
      expect(loadOlderMessages).toHaveBeenCalledTimes(2);
    } finally {
      mount.unmount();
    }
  });
});

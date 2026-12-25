import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
const deferredOverride = vi.hoisted(() => ({ lagByOneRender: false, prevValue: undefined as unknown }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useSyncExternalStore: (subscribe, getSnapshot) =>
      hookBridge.current
        ? getSnapshot()
        : actual.useSyncExternalStore(subscribe, getSnapshot, getSnapshot),
    useDeferredValue: <T,>(value: T) => {
      if (!hookBridge.current) return actual.useDeferredValue(value);
      if (!deferredOverride.lagByOneRender) return value;
      const out = deferredOverride.prevValue !== undefined ? (deferredOverride.prevValue as T) : value;
      deferredOverride.prevValue = value;
      return out;
    },
    useImperativeHandle: (ref, createHandle, deps) => {
      if (!hookBridge.current) {
        return actual.useImperativeHandle(ref, createHandle, deps);
      }
      hookBridge.current.useEffect(() => {
        const handle = createHandle();
        if (typeof ref === 'function') ref(handle);
        else if (ref && typeof ref === 'object') (ref as React.MutableRefObject<unknown>).current = handle;
        return () => {
          if (typeof ref === 'function') ref(null);
          else if (ref && typeof ref === 'object') (ref as React.MutableRefObject<unknown>).current = null;
        };
      }, deps);
    },
  };
  for (const key of [
    'useState',
    'useMemo',
    'useCallback',
    'useRef',
    'useEffect',
    'useLayoutEffect',
    'useContext',
    'useReducer',
  ] as const) {
    Object.assign(wrapped, {
      [key]: (...args: unknown[]) => {
        if (key === 'useLayoutEffect' && hookBridge.current) {
          return hookBridge.current.useEffect(
            args[0] as React.EffectCallback,
            args[1] as React.DependencyList | undefined,
          );
        }
        if (key === 'useReducer' && hookBridge.current) {
          const reducer = args[0] as (state: unknown, action: unknown) => unknown;
          const [state, setState] = hookBridge.current.useState(args[1]);
          return [state, (action: unknown) => setState((prev: unknown) => reducer(prev, action))];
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

vi.mock('@/app/layout/layoutTransitionGate', () => ({
  useLayoutTransitionActive: () => false,
}));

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

import { createEmptySessionViewState, type TimelineTurn } from '@/entities/timeline/index';
import { ChatTimeline } from '@/features/chat-timeline/ChatTimeline';
import {
  FlowTimelineViewport,
  type FlowTimelineViewportHandle,
  type FlowTimelineViewportProps,
} from '@/features/chat-timeline/FlowTimelineViewport';
import { useSessionStore } from '@/stores/session.store';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

function makeTurn(turnId: string, text: string, idx: number): TimelineTurn {
  return {
    turnId,
    status: 'completed',
    startedUnixMs: 1000 + idx * 100,
    settledUnixMs: 1050 + idx * 100,
    items: [
      { id: `${turnId}-u`, kind: 'user', turnId, text, timestampUnixMs: 1000 + idx * 100 },
      {
        id: `${turnId}-a`,
        kind: 'assistant',
        turnId,
        text: `回复：${text}`,
        timestampUnixMs: 1030 + idx * 100,
      },
    ],
  };
}

function makeRect(top: number, height: number): DOMRect {
  return {
    top,
    bottom: top + height,
    left: 0,
    right: 640,
    width: 640,
    height,
    x: 0,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

afterEach(() => {
  hookBridge.current = null;
  deferredOverride.lagByOneRender = false;
  deferredOverride.prevValue = undefined;
  vi.unstubAllGlobals();
  useSessionStore.getState().reset();
});

describe('ChatTimeline 向上加载更早历史保持当前阅读锚点', () => {
  it('一次加载超过 2 轮更早历史时（含 useDeferredValue 滞后帧）绝不丢锚点跳到新内容顶部', () => {
    vi.stubGlobal('window', {
      setTimeout,
      clearTimeout,
      requestAnimationFrame: vi.fn(() => 1),
      cancelAnimationFrame: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });

    const loadOlderMessages = vi.fn(async () => {});
    const initialTurns = [
      makeTurn('turn-10', '第 10 轮', 10),
      makeTurn('turn-11', '第 11 轮', 11),
      makeTurn('turn-12', '第 12 轮', 12),
    ];
    useSessionStore.setState({
      activeSessionId: 'sess-anchor-1',
      loadingSnapshot: false,
      loadingOlderMessages: false,
      olderMessagesError: null,
      committedTurns: initialTurns,
      view: {
        ...createEmptySessionViewState(),
        hasMoreMessages: true,
        committedTurns: initialTurns,
      },
      loadOlderMessages,
    });

    const scrollEl = {
      scrollHeight: 2400,
      scrollTop: 0,
      clientHeight: 800,
      dataset: {},
    } as unknown as HTMLDivElement;

    // 模拟真实浏览器中 React useDeferredValue 在本帧滞后一拍
    deferredOverride.lagByOneRender = true;
    deferredOverride.prevValue = initialTurns;

    const mount = mountHookHarness(hookBridge, ChatTimeline, { scrollLocked: false });

    try {
      const viewportEl = findElement(mount.getTree(), (el) => el.type === FlowTimelineViewport)!;
      const viewportRef = viewportEl.props.viewportRef as React.MutableRefObject<FlowTimelineViewportHandle | null>;
      const restoreAnchorSpy = vi.fn((anchor: { key: string; offsetInViewport: number }) => {
        // 模拟 6 轮更早历史叠加在上方（共 +1800px），锚点块原地保持在 offsetInViewport=24
        scrollEl.scrollTop = 1800;
        return anchor.key === 'user:turn-10:turn-10-u' ? 1800 : null;
      });
      viewportRef.current = {
        scrollToBottom: vi.fn(),
        getScrollElement: () => scrollEl,
        scrollToKey: () => false,
        invalidateHeights: vi.fn(),
        notifyBlockSettled: vi.fn(),
        captureTopAnchor: () => ({ key: 'user:turn-10:turn-10-u', offsetInViewport: 24 }),
        restorePrependAnchor: restoreAnchorSpy,
      };

      const onWheel = viewportEl.props.onWheel as (event: {
        deltaY: number;
        deltaX: number;
        target: EventTarget | null;
        currentTarget: HTMLDivElement;
      }) => void;
      onWheel({ deltaY: -40, deltaX: 0, target: scrollEl, currentTarget: scrollEl });
      expect(loadOlderMessages).toHaveBeenCalledTimes(1);

      useSessionStore.setState({ loadingOlderMessages: true });
      mount.rerender({ scrollLocked: false });

      // 返回 6 轮（>2 轮）更早历史并前置到 committedTurns 头部
      const olderTurns = [
        makeTurn('turn-4', '第 4 轮', 4),
        makeTurn('turn-5', '第 5 轮', 5),
        makeTurn('turn-6', '第 6 轮', 6),
        makeTurn('turn-7', '第 7 轮', 7),
        makeTurn('turn-8', '第 8 轮', 8),
        makeTurn('turn-9', '第 9 轮', 9),
      ];
      const mergedTurns = [...olderTurns, ...initialTurns];
      (scrollEl as unknown as { scrollHeight: number }).scrollHeight = 4200;
      useSessionStore.setState({
        loadingOlderMessages: false,
        committedTurns: mergedTurns,
        view: {
          ...useSessionStore.getState().view,
          hasMoreMessages: false,
          committedTurns: mergedTurns,
        },
      });
      mount.rerender({ scrollLocked: false });

      // 即使一次前置 6 轮且 useDeferredValue 滞后，也同步直通并精确将原 turn-10 锚点维持在原屏位置，绝不停在 scrollTop=0
      expect(restoreAnchorSpy).toHaveBeenCalledTimes(1);
      expect(restoreAnchorSpy).toHaveBeenCalledWith({
        key: 'user:turn-10:turn-10-u',
        offsetInViewport: 24,
        revealPx: 0,
      });
      expect(scrollEl.scrollTop).toBe(1800);
    } finally {
      mount.unmount();
    }
  });

  it('FlowTimelineViewport 跨虚拟化阈值（<=60 -> >60 块）时按锚点块精确复位，即使总估高小于旧实测高度也不跳顶', () => {
    vi.stubGlobal('window', {
      setTimeout,
      clearTimeout,
      requestAnimationFrame: vi.fn(() => 1),
      cancelAnimationFrame: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });

    interface MockBlock {
      readonly key: string;
      readonly est: number;
    }

    const initialBlocks: MockBlock[] = Array.from({ length: 40 }, (_, i) => ({
      key: `old-${i}`,
      est: 60,
    }));
    const prependedBlocks: MockBlock[] = Array.from({ length: 35 }, (_, i) => ({
      key: `new-${i}`,
      est: 50,
    }));
    const mergedBlocks = [...prependedBlocks, ...initialBlocks];

    const viewportRef: React.MutableRefObject<FlowTimelineViewportHandle | null> = { current: null };
    let mountedBlockEls: Array<{
      readonly dataset: { flowBlockKey: string };
      getBoundingClientRect: () => DOMRect;
    }> = [];

    const scrollEl = {
      scrollTop: 0,
      scrollHeight: 6000,
      clientHeight: 800,
      dataset: {},
      getBoundingClientRect: () => makeRect(0, 800),
    } as unknown as HTMLDivElement;
    const hostEl = {
      clientWidth: 640,
      getBoundingClientRect: () => makeRect(-scrollEl.scrollTop, scrollEl.scrollHeight),
      querySelectorAll: () => mountedBlockEls,
    } as unknown as HTMLDivElement;

    const baseProps: FlowTimelineViewportProps<MockBlock> = {
      viewportRef,
      blocks: initialBlocks,
      getKey: (b) => b.key,
      estimateHeight: (b) => b.est,
      renderBlock: (b) => React.createElement('div', { key: b.key }, b.key),
      virtualThreshold: 60,
      resetKey: 'sess-virt-1',
    };
    const mount = mountHookHarness(hookBridge, FlowTimelineViewport<MockBlock>, baseProps);

    try {
      // 绑定伪造 DOM 引用到 FlowTimelineViewport 内部 ref
      const tree = mount.getTree() as React.ReactElement<Record<string, unknown>>;
      const scrollRefProp = (tree.props as { ref?: React.MutableRefObject<HTMLDivElement | null> }).ref;
      const listHostEl = findElement(tree, (el) => el.props['data-slot'] === 'flow-timeline-list');
      const listHostRefProp = (
        listHostEl?.props as { ref?: React.MutableRefObject<HTMLDivElement | null> } | undefined
      )?.ref;
      if (scrollRefProp) scrollRefProp.current = scrollEl;
      if (listHostRefProp) listHostRefProp.current = hostEl;

      // 加载前：非虚拟化（40 块），视口顶部首个可见块为 old-0（offset=16px）
      mountedBlockEls = [
        { dataset: { flowBlockKey: 'old-0' }, getBoundingClientRect: () => makeRect(16, 120) },
      ];
      const captured = viewportRef.current?.captureTopAnchor();
      expect(captured).toEqual({ key: 'old-0', offsetInViewport: 16 });

      // 加载后：总块数 75 > 60 切换为虚拟化模式，且因未测高总估高（35*50 + 40*60 = 4150）小于旧实测 6000；
      // 此时旧窗口里挂载的是新顶部块（old-0 暂未挂载）
      (scrollEl as unknown as { scrollHeight: number }).scrollHeight = 4150;
      mountedBlockEls = [
        { dataset: { flowBlockKey: 'new-0' }, getBoundingClientRect: () => makeRect(0, 50) },
      ];
      mount.rerender({ ...baseProps, blocks: mergedBlocks });

      const restoredTop = viewportRef.current?.restorePrependAnchor({
        key: captured!.key,
        offsetInViewport: captured!.offsetInViewport,
      });
      // old-0 位于索引 35，前 35 块估高 35*50 = 1750px；扣除 offsetInViewport=16 -> 精确停在 1734px，绝不留在 0！
      expect(restoredTop).toBe(1750 - 16);
      expect(scrollEl.scrollTop).toBe(1750 - 16);
    } finally {
      mount.unmount();
    }
  });
});

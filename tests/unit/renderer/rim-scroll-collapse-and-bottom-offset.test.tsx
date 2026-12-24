import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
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

import {
  ChatTimeline,
  FALLBACK_EXPANDED_QUEUE_RIM_OVERHANG_PX,
  FALLBACK_SINGLE_COLLAPSED_RIM_OVERHANG_PX,
  FALLBACK_STACKED_COLLAPSED_RIM_OVERHANG_PX,
  FlowTimelineViewport,
  MAX_SCROLL_TO_BOTTOM_RIM_OFFSET_PX,
  estimateFallbackFloatingRimOverhangPx,
  resolveEffectiveRimBottomOffsetPx,
  shouldAutoCollapseRimOnWheel,
} from '@/features/chat-timeline/index';
import { measureFloatingRimOverhangPx } from '@/features/composer/index';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

afterEach(() => {
  hookBridge.current = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function createFakeLayoutChain(
  barHeight: number,
  cards: readonly { cardHeight: number; offsetsToBar: readonly number[] }[],
): HTMLElement {
  const bar = {
    offsetHeight: barHeight,
    offsetTop: 0,
    offsetParent: null,
    getBoundingClientRect: () => ({ top: 600 }),
    querySelectorAll: () => cardNodes,
  } as unknown as HTMLElement;

  const cardNodes = cards.map(({ cardHeight, offsetsToBar }) => {
    let parent: HTMLElement = bar;
    for (let i = offsetsToBar.length - 1; i >= 1; i -= 1) {
      const ancestor = parent;
      parent = {
        offsetTop: offsetsToBar[i]!,
        offsetParent: ancestor,
      } as unknown as HTMLElement;
    }
    return {
      offsetHeight: cardHeight,
      offsetTop: offsetsToBar[0] ?? 0,
      offsetParent: parent,
      getBoundingClientRect: () => ({ top: 600 }),
    } as unknown as HTMLElement;
  });

  return bar;
}

describe('时间轴滚轮自动折叠 Rim 与「回到底部」高度避让策略', () => {
  it('shouldAutoCollapseRimOnWheel 准确区分纵向浏览、纯横向滚动与底沿向下轻碰', () => {
    // 向上滚轮一律折叠（含位于最底部或短对话场景，方便窥看被托盘盖住的末尾回复）
    expect(shouldAutoCollapseRimOnWheel({ deltaY: -24, deltaX: 0, distanceToBottomPx: 0 })).toBe(true);
    expect(shouldAutoCollapseRimOnWheel({ deltaY: -8, deltaX: 2, distanceToBottomPx: 320 })).toBe(true);

    // 中途向下滚动浏览历史时折叠，但已在最底部向下轻碰时不误折叠
    expect(shouldAutoCollapseRimOnWheel({ deltaY: 36, deltaX: 0, distanceToBottomPx: 180 })).toBe(true);
    expect(shouldAutoCollapseRimOnWheel({ deltaY: 36, deltaX: 0, distanceToBottomPx: 0 })).toBe(false);
    expect(shouldAutoCollapseRimOnWheel({ deltaY: 36, deltaX: 0, distanceToBottomPx: 2 })).toBe(false);

    // 过滤触控板微小抖动与代码块/宽表格上的横向滚动
    expect(shouldAutoCollapseRimOnWheel({ deltaY: -2, deltaX: 0, distanceToBottomPx: 200 })).toBe(false);
    expect(shouldAutoCollapseRimOnWheel({ deltaY: -12, deltaX: 40, distanceToBottomPx: 200 })).toBe(false);
    expect(shouldAutoCollapseRimOnWheel({ deltaY: 0, deltaX: -50, distanceToBottomPx: 200 })).toBe(false);
  });

  it('estimateFallbackFloatingRimOverhangPx 与 resolveEffectiveRimBottomOffsetPx 正确切换回退值、实测值与上限钳制', () => {
    expect(estimateFallbackFloatingRimOverhangPx({ hasCollapsedAsk: false, queueState: 'none' })).toBe(0);
    expect(estimateFallbackFloatingRimOverhangPx({ hasCollapsedAsk: true, queueState: 'none' }))
      .toBe(FALLBACK_SINGLE_COLLAPSED_RIM_OVERHANG_PX);
    expect(estimateFallbackFloatingRimOverhangPx({ hasCollapsedAsk: false, queueState: 'collapsed' }))
      .toBe(FALLBACK_SINGLE_COLLAPSED_RIM_OVERHANG_PX);
    expect(estimateFallbackFloatingRimOverhangPx({ hasCollapsedAsk: true, queueState: 'collapsed' }))
      .toBe(FALLBACK_STACKED_COLLAPSED_RIM_OVERHANG_PX);
    expect(estimateFallbackFloatingRimOverhangPx({ hasCollapsedAsk: false, queueState: 'expanded' }))
      .toBe(FALLBACK_EXPANDED_QUEUE_RIM_OVERHANG_PX);
    expect(estimateFallbackFloatingRimOverhangPx({ hasCollapsedAsk: false, queueState: 'none', hasCompactRim: true }))
      .toBe(FALLBACK_SINGLE_COLLAPSED_RIM_OVERHANG_PX);
    expect(estimateFallbackFloatingRimOverhangPx({ hasCollapsedAsk: false, queueState: 'none', hasExpandedFloatingRim: true }))
      .toBe(FALLBACK_EXPANDED_QUEUE_RIM_OVERHANG_PX);

    // 实测值优先于回退估算（包括 topDockSlot 压低托盘后实测为 0 的场景）
    expect(resolveEffectiveRimBottomOffsetPx(26, { hasCollapsedAsk: true, queueState: 'none' })).toBe(26);
    expect(resolveEffectiveRimBottomOffsetPx(0, { hasCollapsedAsk: true, queueState: 'none' })).toBe(0);
    expect(resolveEffectiveRimBottomOffsetPx(null, { hasCollapsedAsk: true, queueState: 'collapsed' }))
      .toBe(FALLBACK_STACKED_COLLAPSED_RIM_OVERHANG_PX);
    expect(resolveEffectiveRimBottomOffsetPx(999, { hasCollapsedAsk: false, queueState: 'expanded' }))
      .toBe(MAX_SCROLL_TO_BOTTOM_RIM_OFFSET_PX);
    expect(resolveEffectiveRimBottomOffsetPx(null, { hasCollapsedAsk: false, queueState: 'none' })).toBe(0);
  });

  it('measureFloatingRimOverhangPx 基于无 transform 的静态布局链精确计算单层、双层与展开态探出高度', () => {
    expect(measureFloatingRimOverhangPx(null)).toBeNull();
    expect(measureFloatingRimOverhangPx(createFakeLayoutChain(0, []))).toBeNull();
    expect(measureFloatingRimOverhangPx(createFakeLayoutChain(96, []))).toBe(0);

    // 单层折叠条：card.offsetTop(40) + slot.offsetTop(-72) + anchor.offsetTop(8) = -24 => 探出 24px
    expect(
      measureFloatingRimOverhangPx(
        createFakeLayoutChain(96, [{ cardHeight: 44, offsetsToBar: [40, -72, 8] }]),
      ),
    ).toBe(24);

    // 双层折叠叠放（Ask 收起 + 队列收起）：取最高探出 60px
    expect(
      measureFloatingRimOverhangPx(
        createFakeLayoutChain(96, [
          { cardHeight: 44, offsetsToBar: [40, -72, 8] },
          { cardHeight: 44, offsetsToBar: [40, -108, 8] },
        ]),
      ),
    ).toBe(60);

    // 顶部存在阻塞卡将托盘推入输入舱内部（layoutTop = +32 > 0）=> 探出 0px
    expect(
      measureFloatingRimOverhangPx(
        createFakeLayoutChain(180, [{ cardHeight: 44, offsetsToBar: [40, -72, 64] }]),
      ),
    ).toBe(0);
  });

  it('ChatTimeline 在存在悬浮 Rim 探出高度时通过合成层位移抬高「回到底部」按钮避免遮挡', () => {
    const plainHtml = renderToStaticMarkup(<ChatTimeline bottomFloatingRimOffsetPx={0} />);
    expect(plainHtml).toContain('data-slot="scroll-to-bottom-anchor"');
    expect(plainHtml).not.toContain('data-rim-offset-px=');
    expect(plainHtml).not.toContain('translate3d(0, -');

    const offsetHtml = renderToStaticMarkup(<ChatTimeline bottomFloatingRimOffsetPx={36} />);
    expect(offsetHtml).toContain('data-slot="scroll-to-bottom-anchor"');
    expect(offsetHtml).toContain('data-rim-offset-px="36"');
    expect(offsetHtml).toContain('translate3d(0, -36px, 0)');
  });

  it('ChatTimeline 在滚轮滚动（含 Ask scrollLocked 态）触发自动折叠回调，点击「回到底部」按抵达时机触发自动展开', () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', {
      setTimeout,
      clearTimeout,
      requestAnimationFrame: vi.fn(),
      cancelAnimationFrame: vi.fn(),
    });
    const onUserWheelScroll = vi.fn();
    const onScrollToBottomClick = vi.fn();
    const onScrollToBottomSettled = vi.fn();

    const mount = mountHookHarness(hookBridge, (props: React.ComponentProps<typeof ChatTimeline>) =>
      (ChatTimeline as unknown as { type: (p: React.ComponentProps<typeof ChatTimeline>) => React.ReactElement }).type(props),
    {
      scrollLocked: true,
      bottomFloatingRimOffsetPx: 32,
      onUserWheelScroll,
      onScrollToBottomClick,
      onScrollToBottomSettled,
    });

    try {
      const viewportEl = findElement(mount.getTree(), (el) => el.type === FlowTimelineViewport);
      expect(viewportEl).toBeTruthy();
      const onWheel = viewportEl!.props.onWheel as (event: {
        deltaY: number;
        deltaX: number;
        currentTarget: { scrollHeight: number; scrollTop: number; clientHeight: number };
      }) => void;

      const fakeScrollTarget = { scrollHeight: 1600, scrollTop: 600, clientHeight: 500 };

      // 1. 即使 Ask 展开处于 scrollLocked=true，在时间轴上向上滚轮也会触发自动折叠回调
      onWheel({
        deltaY: -40,
        deltaX: 0,
        currentTarget: fakeScrollTarget,
      });
      expect(onUserWheelScroll).toHaveBeenCalledTimes(1);
      expect(onUserWheelScroll).toHaveBeenLastCalledWith({
        deltaY: -40,
        deltaX: 0,
        distanceToBottomPx: 500,
      });

      // 2. 纯横向滚动或已在最底部向下轻碰不误触发折叠
      onWheel({
        deltaY: 0,
        deltaX: 30,
        currentTarget: fakeScrollTarget,
      });
      onWheel({
        deltaY: 20,
        deltaX: 0,
        currentTarget: { scrollHeight: 1600, scrollTop: 1100, clientHeight: 500 },
      });
      expect(onUserWheelScroll).toHaveBeenCalledTimes(1);

      // 3. 点击「回到底部」立即通知非阻塞托盘展开，并在抵达底部后通知 Ask 展开
      const btnEl = findElement(
        mount.getTree(),
        (el) => el.props['data-slot'] === 'scroll-to-bottom-btn',
      );
      expect(btnEl).toBeTruthy();
      (btnEl!.props.onClick as () => void)();
      expect(onScrollToBottomClick).toHaveBeenCalledTimes(1);
      expect(onScrollToBottomSettled).toHaveBeenCalledTimes(1);
    } finally {
      mount.unmount();
    }
  });

  it('ChatTimeline 在平滑滚底途中若用户再次向上滚轮则取消延迟展开，顺利抵达时触发 onScrollToBottomSettled', () => {
    vi.useFakeTimers();
    const fakeWin = { setTimeout, clearTimeout, requestAnimationFrame: vi.fn(), cancelAnimationFrame: vi.fn() };
    vi.stubGlobal('window', fakeWin);

    const onScrollToBottomClick = vi.fn();
    const onScrollToBottomSettled = vi.fn();
    const scrollEl = Object.assign(new EventTarget(), {
      scrollHeight: 2000,
      scrollTop: 200,
      clientHeight: 500,
      dataset: {},
    }) as unknown as HTMLDivElement;

    const mount = mountHookHarness(hookBridge, (props: React.ComponentProps<typeof ChatTimeline>) =>
      (ChatTimeline as unknown as { type: (p: React.ComponentProps<typeof ChatTimeline>) => React.ReactElement }).type(props),
    {
      scrollLocked: false,
      bottomFloatingRimOffsetPx: 32,
      onScrollToBottomClick,
      onScrollToBottomSettled,
    });

    try {
      const viewportEl = findElement(mount.getTree(), (el) => el.type === FlowTimelineViewport)!;
      const scrollToBottomSpy = vi.fn();
      const viewportRef = viewportEl.props.viewportRef as React.MutableRefObject<unknown>;
      viewportRef.current = {
        scrollToBottom: scrollToBottomSpy,
        scrollToBlock: vi.fn(),
        getScrollElement: () => scrollEl,
      };
      const onWheel = viewportEl.props.onWheel as (event: {
        deltaY: number;
        deltaX: number;
        currentTarget: HTMLDivElement;
      }) => void;
      const btnEl = findElement(
        mount.getTree(),
        (el) => el.props['data-slot'] === 'scroll-to-bottom-btn',
      )!;
      const onClickBtn = btnEl.props.onClick as () => void;

      // 场景 1：点击回到底部后，未抵达前不提前触发 onScrollToBottomSettled；收到 scrollend 立即触发
      onClickBtn();
      expect(scrollToBottomSpy).toHaveBeenCalledWith('smooth');
      expect(onScrollToBottomClick).toHaveBeenCalledTimes(1);
      expect(onScrollToBottomSettled).toHaveBeenCalledTimes(0);

      scrollEl.dispatchEvent(new Event('scrollend'));
      expect(onScrollToBottomSettled).toHaveBeenCalledTimes(1);

      // 场景 2：点击回到底部后平滑滚动中途用户再次向上滚轮，取消延迟展开（不强行弹出 Ask）
      onClickBtn();
      expect(onScrollToBottomClick).toHaveBeenCalledTimes(2);
      onWheel({
        deltaY: -32,
        deltaX: 0,
        currentTarget: scrollEl,
      });
      vi.advanceTimersByTime(400);
      expect(onScrollToBottomSettled).toHaveBeenCalledTimes(1);
    } finally {
      mount.unmount();
      vi.unstubAllGlobals();
    }
  });
});

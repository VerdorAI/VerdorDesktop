/**
 * Timeline 连续行间滑板（Hover Plate）与滚动/跨段防护回归测试（spec/0008 · spec/0020 · spec/0003 <= 400 行）：
 * 1. shouldGlideBetweenTimelineRows 精准区分相邻步骤行连续滑移与跨正文远距跳转原地淡入；
 * 2. TimelineHoverPlateHost 在相邻步骤行间跨过 6px 缝隙保持滑板连贯不闪灭，停留在正文超宽限期后淡出；
 * 3. 跨越大段正文跳往远处行时先重置隐身再原地淡入，严禁跨屏长途飞渡；
 * 4. 遵守 full / reduced / off 与窗口离屏三档动效降级，并验证 SemanticCollapsibleGroup / TimelineStep 正确标注可点击行。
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
      const key = name === 'useLayoutEffect' ? 'useEffect' : name;
      if (
        typeof original !== 'function' ||
        !/^use(State|Effect|Ref|Callback|Memo|Context|Reducer)$/.test(key)
      ) {
        return [name, original];
      }
      return [
        name,
        (...a: unknown[]) =>
          Reflect.apply(bridge.current?.[key as keyof HookDispatcher] ?? original, null, a),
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

import { SemanticCollapsibleGroup } from '@/components/ui/semantic-timeline-rail';
import {
  TIMELINE_HOVER_CONTINUOUS_MAX_GAP_PX,
  TIMELINE_HOVER_GAP_GRACE_MS,
  TIMELINE_HOVER_ROW_SELECTOR,
  TimelineHoverPlateHost,
  shouldGlideBetweenTimelineRows,
} from '@/features/chat-timeline/TimelineHoverPlateHost';
import { useUiStore } from '@/stores/ui.store';

interface FakeStyle {
  opacity: string;
  transform: string;
  width: string;
  height: string;
  transitionProperty: string;
  willChange: string;
}

class FakeElement {
  readonly dataset: Record<string, string | undefined>;
  readonly style: FakeStyle = {
    opacity: '',
    transform: '',
    width: '',
    height: '',
    transitionProperty: '',
    willChange: '',
  };
  readonly clientLeft = 0;
  readonly clientTop = 0;
  readonly scrollLeft = 0;
  readonly scrollTop = 0;
  readonly isConnected = true;
  readonly children: FakeElement[] = [];
  parent: FakeElement | null = null;
  rect: { left: number; top: number; right: number; bottom: number; width: number; height: number };

  constructor(
    rect: { left: number; top: number; width: number; height: number },
    dataset: Record<string, string | undefined> = {},
  ) {
    this.dataset = dataset;
    this.rect = {
      ...rect,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
    };
  }

  append(child: FakeElement): FakeElement {
    child.parent = this;
    this.children.push(child);
    return child;
  }

  contains(other: unknown): boolean {
    if (other === this) return true;
    for (const child of this.children) {
      if (child.contains(other)) return true;
    }
    return false;
  }

  closest(selector: string): FakeElement | null {
    if (selector !== TIMELINE_HOVER_ROW_SELECTOR) return null;
    let cur: FakeElement | null = this;
    while (cur) {
      if (cur.dataset.timelineHoverRow === 'true') return cur;
      cur = cur.parent;
    }
    return null;
  }

  getBoundingClientRect() {
    return this.rect;
  }
}

const prevElement = (globalThis as Record<string, unknown>).Element;
const prevRaf = (globalThis as Record<string, unknown>).requestAnimationFrame;
const prevCancelRaf = (globalThis as Record<string, unknown>).cancelAnimationFrame;

afterEach(() => {
  vi.useRealTimers();
  bridge.current = null;
  useUiStore.getState().reset();
  const g = globalThis as Record<string, unknown>;
  if (prevElement === undefined) delete g.Element;
  else g.Element = prevElement;
  if (prevRaf === undefined) delete g.requestAnimationFrame;
  else g.requestAnimationFrame = prevRaf;
  if (prevCancelRaf === undefined) delete g.cancelAnimationFrame;
  else g.cancelAnimationFrame = prevCancelRaf;
});

describe('Timeline 连续行间滑板（Hover Plate）行为与三档降级', () => {
  it('shouldGlideBetweenTimelineRows 区分相邻步骤滑移与跨正文远距跳转', () => {
    expect(shouldGlideBetweenTimelineRows(null, { top: 100, bottom: 124 })).toBe(false);
    // 6px 行间缝隙 -> 连续滑移
    expect(
      shouldGlideBetweenTimelineRows({ top: 100, bottom: 124 }, { top: 130, bottom: 154 }),
    ).toBe(true);
    // 刚好等于最大阈值 -> 连续滑移
    expect(
      shouldGlideBetweenTimelineRows(
        { top: 100, bottom: 124 },
        { top: 124 + TIMELINE_HOVER_CONTINUOUS_MAX_GAP_PX, bottom: 148 + TIMELINE_HOVER_CONTINUOUS_MAX_GAP_PX },
      ),
    ).toBe(true);
    // 跨越大段回复正文 -> 不飞渡，静默重置原地淡入
    expect(
      shouldGlideBetweenTimelineRows({ top: 100, bottom: 124 }, { top: 420, bottom: 444 }),
    ).toBe(false);
  });

  it('相邻行间跨缝隙保持连续滑动、远距跳转先隐身再原地锚定、停留在正文超时淡出', () => {
    vi.useFakeTimers();
    const g = globalThis as Record<string, unknown>;
    g.Element = FakeElement;
    const rafQueue: FrameRequestCallback[] = [];
    g.requestAnimationFrame = (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    };
    g.cancelAnimationFrame = () => {};

    const harness = mountHookHarness(bridge, TimelineHoverPlateHost, { children: null });
    const hostEl = harness.getTree() as React.ReactElement<Record<string, unknown>>;
    const plateEl = findElement(
      hostEl,
      (el) => el.props['data-slot'] === 'timeline-hover-plate',
    );
    expect(hostEl.props['data-timeline-hover-plate-host']).toBe('true');
    expect(plateEl?.props.className).toContain('-z-[1]');
    expect(plateEl?.props.className).toContain('transition-[transform,width,height,opacity]');

    const containerNode = new FakeElement({ left: 100, top: 20, width: 700, height: 600 });
    const plateNode = new FakeElement({ left: 0, top: 0, width: 0, height: 0 });
    const rowA = containerNode.append(
      new FakeElement({ left: 124, top: 100, width: 676, height: 24 }, { timelineHoverRow: 'true' }),
    );
    const gapNode = containerNode.append(
      new FakeElement({ left: 124, top: 124, width: 676, height: 6 }),
    );
    const rowB = containerNode.append(
      new FakeElement({ left: 124, top: 130, width: 650, height: 24 }, { timelineHoverRow: 'true' }),
    );
    const farRowC = containerNode.append(
      new FakeElement({ left: 124, top: 440, width: 676, height: 24 }, { timelineHoverRow: 'true' }),
    );

    (hostEl.props.ref as React.MutableRefObject<unknown>).current = containerNode;
    (plateEl!.props.ref as React.MutableRefObject<unknown>).current = plateNode;

    const onPointerMove = hostEl.props.onPointerMove as (ev: {
      pointerType: string;
      target: unknown;
    }) => void;
    const onPointerLeave = hostEl.props.onPointerLeave as (ev: { pointerType: string }) => void;

    // 1. 首次移入行 A：首帧仅对 opacity 过渡（0ms 锚定，不从 (0,0) 飞入）
    onPointerMove({ pointerType: 'mouse', target: rowA });
    expect(plateNode.style.opacity).toBe('1');
    expect(plateNode.style.transitionProperty).toBe('opacity');
    expect(plateNode.style.transform).toBe('translate3d(24px, 80px, 0)');
    expect(plateNode.style.width).toBe('676px');
    // 冲刷首帧 rAF，恢复 transform/width/height 连续过渡
    while (rafQueue.length > 0) rafQueue.shift()!(16);
    expect(plateNode.style.transitionProperty).toBe('');

    // 2. 掠过 6px 缝隙（未超 85ms 宽限期）进入相邻行 B：保持亮起连续滑移（transitionProperty 仍为空）
    onPointerMove({ pointerType: 'mouse', target: gapNode });
    vi.advanceTimersByTime(30);
    expect(plateNode.style.opacity).toBe('1');
    onPointerMove({ pointerType: 'mouse', target: rowB });
    expect(plateNode.style.opacity).toBe('1');
    expect(plateNode.style.transitionProperty).toBe('');
    expect(plateNode.style.transform).toBe('translate3d(24px, 110px, 0)');
    expect(plateNode.style.width).toBe('650px');

    // 3. 跨越大段正文跳往远处行 C（垂直间距 > 140px）：先隐身复位再以 opacity-only 瞬时锚定，杜绝飞渡
    onPointerMove({ pointerType: 'mouse', target: farRowC });
    expect(plateNode.style.opacity).toBe('1');
    expect(plateNode.style.transitionProperty).toBe('opacity');
    expect(plateNode.style.transform).toBe('translate3d(24px, 420px, 0)');

    // 4. 移到空白/正文停留超过宽限期：柔和淡出隐藏
    onPointerMove({ pointerType: 'mouse', target: gapNode });
    vi.advanceTimersByTime(TIMELINE_HOVER_GAP_GRACE_MS + 10);
    expect(plateNode.style.opacity).toBe('0');

    // 5. 移出整个宿主容器：0ms 立即隐藏；触屏指针不触发滑板
    onPointerMove({ pointerType: 'mouse', target: rowA });
    expect(plateNode.style.opacity).toBe('1');
    onPointerLeave({ pointerType: 'mouse' });
    expect(plateNode.style.opacity).toBe('0');
    onPointerMove({ pointerType: 'touch', target: rowA });
    expect(plateNode.style.opacity).toBe('0');

    harness.unmount();
  });

  it('三档动效降级与 SemanticCollapsibleGroup 吸顶非吸顶行标记正确', () => {
    useUiStore.setState({ resolvedMotionMode: 'reduced', isWindowVisible: true });
    const reducedHtml = renderToStaticMarkup(
      <TimelineHoverPlateHost>
        <div />
      </TimelineHoverPlateHost>,
    );
    expect(reducedHtml).toContain('data-motion-effective="reduced"');
    expect(reducedHtml).toContain('transition-opacity');
    expect(reducedHtml).not.toContain('transition-[transform');

    useUiStore.setState({ resolvedMotionMode: 'off', isWindowVisible: true });
    const offHtml = renderToStaticMarkup(
      <TimelineHoverPlateHost>
        <div />
      </TimelineHoverPlateHost>,
    );
    expect(offHtml).toContain('data-motion-effective="off"');
    expect(offHtml).not.toContain('transition-');

    const rail = {
      chained: true,
      indentKind: 'text' as const,
      dotTopPx: 12,
      dotKind: 'bamboo-solid' as const,
      prevTone: null,
      fromTone: 'bamboo' as const,
      toTone: null,
    };
    const normalGroupHtml = renderToStaticMarkup(
      <SemanticCollapsibleGroup rail={rail} open={false} onToggle={() => {}} title="过程步骤">
        <div />
      </SemanticCollapsibleGroup>,
    );
    expect(normalGroupHtml).toContain('data-timeline-hover-row="true"');

    // 实色吸顶展开态（sticky && open）不让位给底层滑板，保留自身 bg-background + hover:bg-muted 防遮挡
    const stickyOpenHtml = renderToStaticMarkup(
      <SemanticCollapsibleGroup rail={rail} open sticky onToggle={() => {}} title="过程步骤">
        <div />
      </SemanticCollapsibleGroup>,
    );
    expect(stickyOpenHtml).not.toContain('data-timeline-hover-row="true"');
  });
});

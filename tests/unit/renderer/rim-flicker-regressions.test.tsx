import fs from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';

interface PhaseAwareBridge extends HookDispatcher {
  useLayoutEffect: typeof React.useLayoutEffect;
}

const hookBridge = vi.hoisted(() => ({ current: null as PhaseAwareBridge | null }));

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

import { ScrollEdgeBlurFade } from '@/components/common/ScrollEdgeBlurFade';
import {
  ComposerDockedRim,
  DOCKED_RIM_PRIORITY,
} from '@/features/composer/ComposerDockedRim';
import { findElement } from './helpers/settings-test-harness';

interface EffectSlot {
  kind: 'state' | 'memo' | 'callback' | 'ref' | 'layoutEffect' | 'effect';
  value: unknown;
  deps?: readonly unknown[];
  cleanup?: (() => void) | void;
}

function depsChanged(prev?: readonly unknown[], next?: readonly unknown[]): boolean {
  if (!prev || !next || prev.length !== next.length) return true;
  return prev.some((v, i) => !Object.is(v, next[i]));
}

function mountPhasedComponent<P extends object>(
  component: React.ComponentType<P>,
  initialProps: P,
) {
  const renderFn = (
    typeof component === 'function'
      ? component
      : (component as unknown as { type?: React.FC<P> })?.type
  ) as React.FC<P>;
  const slots: EffectSlot[] = [];
  let mounted = false;
  let currentProps = initialProps;
  let lastTree: React.ReactNode = null;

  const render = (nextProps?: P) => {
    if (nextProps !== undefined) currentProps = nextProps;
    let cursor = 0;
    const pendingLayout: Array<{ idx: number; effect: () => void | (() => void) }> = [];
    const pendingPassive: Array<{ idx: number; effect: () => void | (() => void) }> = [];

    const assertSlot = (kind: EffectSlot['kind']): EffectSlot => {
      const idx = cursor++;
      if (!mounted) {
        const slot: EffectSlot = { kind, value: undefined };
        slots.push(slot);
        return slot;
      }
      const existing = slots[idx];
      if (!existing || existing.kind !== kind) throw new Error(`Hook mismatch at ${idx}`);
      return existing;
    };

    hookBridge.current = {
      useState: ((init?: unknown) => {
        const slot = assertSlot('state');
        if (!mounted) slot.value = typeof init === 'function' ? (init as () => unknown)() : init;
        return [
          slot.value,
          (u: unknown) => {
            slot.value = typeof u === 'function' ? (u as (p: unknown) => unknown)(slot.value) : u;
          },
        ] as never;
      }) as typeof React.useState,
      useMemo: ((factory: () => unknown, deps?: readonly unknown[]) => {
        const slot = assertSlot('memo');
        if (!mounted || depsChanged(slot.deps, deps)) {
          slot.value = factory();
          slot.deps = deps;
        }
        return slot.value as never;
      }) as typeof React.useMemo,
      useCallback: ((fn: unknown, deps?: readonly unknown[]) => {
        const slot = assertSlot('callback');
        if (!mounted || depsChanged(slot.deps, deps)) {
          slot.value = fn;
          slot.deps = deps;
        }
        return slot.value as never;
      }) as typeof React.useCallback,
      useRef: ((init?: unknown) => {
        const slot = assertSlot('ref');
        if (!mounted) slot.value = { current: init };
        return slot.value as never;
      }) as typeof React.useRef,
      useLayoutEffect: ((effect: () => void | (() => void), deps?: readonly unknown[]) => {
        const idx = cursor;
        const slot = assertSlot('layoutEffect');
        if (!mounted || depsChanged(slot.deps, deps)) {
          slot.deps = deps;
          pendingLayout.push({ idx, effect });
        }
      }) as typeof React.useLayoutEffect,
      useEffect: ((effect: () => void | (() => void), deps?: readonly unknown[]) => {
        const idx = cursor;
        const slot = assertSlot('effect');
        if (!mounted || depsChanged(slot.deps, deps)) {
          slot.deps = deps;
          pendingPassive.push({ idx, effect });
        }
      }) as typeof React.useEffect,
      useContext: (() => null) as typeof React.useContext,
    };

    try {
      lastTree = renderFn(currentProps) as React.ReactNode;
      mounted = true;
    } finally {
      hookBridge.current = null;
    }

    for (const item of [...pendingLayout, ...pendingPassive]) {
      const slot = slots[item.idx]!;
      if (typeof slot.cleanup === 'function') slot.cleanup();
      slot.cleanup = item.effect();
    }
    return lastTree;
  };

  const unmount = () => {
    for (const slot of slots) {
      if ((slot.kind === 'layoutEffect' || slot.kind === 'effect') && typeof slot.cleanup === 'function') {
        slot.cleanup();
        slot.cleanup = undefined;
      }
    }
  };

  render(initialProps);
  return { rerender: render, unmount, getTree: () => lastTree };
}

function createFakeScrollElement(initial: { scrollTop: number; scrollHeight: number; clientHeight: number }) {
  const styles = new Map<string, string>();
  const setCalls: Array<{ prop: string; value: string }> = [];
  const removeCalls: string[] = [];
  const datasetStore: Record<string, string | undefined> = {};
  const datasetDeletes: string[] = [];

  const dataset = new Proxy(datasetStore, {
    set(target, prop, value) {
      target[String(prop)] = String(value);
      return true;
    },
    deleteProperty(target, prop) {
      datasetDeletes.push(String(prop));
      delete target[String(prop)];
      return true;
    },
  });

  const el = {
    ...initial,
    children: [],
    dataset,
    style: {
      setProperty(prop: string, value: string) {
        styles.set(prop, value);
        setCalls.push({ prop, value });
      },
      removeProperty(prop: string) {
        styles.delete(prop);
        removeCalls.push(prop);
        return '';
      },
      getPropertyValue: (prop: string) => styles.get(prop) ?? '',
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  return { el: el as unknown as HTMLElement, raw: el, styles, setCalls, removeCalls, datasetDeletes };
}

afterEach(() => {
  hookBridge.current = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('对话 Rim 与滚动视口防闪烁回归测试（根因 1–4）', () => {
  it('ScrollEdgeBlurFade 量化整数像素且同节点 observeKey 变更不拆装遮罩属性与 CSS 变量', () => {
    const observeSpy = vi.fn();
    const disconnectSpy = vi.fn();

    class FakeResizeObserver {
      constructor(_cb: ResizeObserverCallback) {}
      observe = observeSpy;
      unobserve = vi.fn();
      disconnect = disconnectSpy;
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);

    // 模拟 2× Retina 下半像素 scrollTop（max=859, scrollTop=854.7 -> distance=4.3 -> bottom=0.3 -> 量化为 0px）
    const fake = createFakeScrollElement({
      scrollTop: 854.7,
      scrollHeight: 1467,
      clientHeight: 608,
    });
    const getScrollElement = () => fake.el;

    const mount = mountPhasedComponent(ScrollEdgeBlurFade, {
      getScrollElement,
      observeKey: 'sess-1:idle',
    });
    expect(observeSpy).toHaveBeenCalledWith(fake.el);
    expect(fake.styles.get('--verdor-edge-top')).toBe('44px');
    expect(fake.styles.get('--verdor-edge-bottom')).toBe('0px');
    expect(fake.raw.dataset.scrollEdgeViewport).toBe('');

    // observeKey 变化但底层滚动元素相同：严禁触发 removeProperty 或 delete dataset.scrollEdgeViewport
    const setCountBefore = fake.setCalls.length;
    mount.rerender({
      getScrollElement,
      observeKey: 'sess-1:entering',
    });
    expect(fake.removeCalls).toEqual([]);
    expect(fake.datasetDeletes).toEqual([]);
    expect(fake.setCalls.length).toBe(setCountBefore);

    // 真正卸载时才回收属性与 CSS 变量
    mount.unmount();
    expect(fake.datasetDeletes).toContain('scrollEdgeViewport');
    expect(fake.removeCalls).toEqual(['--verdor-edge-top', '--verdor-edge-bottom']);
    expect(disconnectSpy).toHaveBeenCalled();
  });

  it('ScrollEdgeBlurFade 严禁在 useLayoutEffect 阶段创建 ResizeObserver，以保证晚于 ChatTimeline 自动吸底观察器', () => {
    const roPhaseLog: string[] = [];
    let activePhase = 'none';

    class PhaseTrackingRO {
      constructor(_cb: ResizeObserverCallback) {
        roPhaseLog.push(activePhase);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', PhaseTrackingRO);

    const fake = createFakeScrollElement({ scrollTop: 500, scrollHeight: 1200, clientHeight: 500 });
    const renderFn = (ScrollEdgeBlurFade as unknown as { type: React.FC<{ getScrollElement: () => HTMLElement }> }).type;
    const layoutEffects: Array<() => void | (() => void)> = [];
    const passiveEffects: Array<() => void | (() => void)> = [];

    hookBridge.current = {
      useState: ((i?: unknown) => [i, () => {}] as never) as typeof React.useState,
      useMemo: ((f: () => unknown) => f()) as typeof React.useMemo,
      useCallback: ((f: unknown) => f) as typeof React.useCallback,
      useRef: ((i: unknown) => ({ current: i })) as typeof React.useRef,
      useLayoutEffect: ((fn: () => void | (() => void)) => {
        layoutEffects.push(fn);
      }) as typeof React.useLayoutEffect,
      useEffect: ((fn: () => void | (() => void)) => {
        passiveEffects.push(fn);
      }) as typeof React.useEffect,
      useContext: (() => null) as typeof React.useContext,
    };
    renderFn({ getScrollElement: () => fake.el });
    hookBridge.current = null;

    activePhase = 'layoutEffect';
    for (const fn of layoutEffects) fn();
    expect(roPhaseLog).toEqual([]);

    activePhase = 'effect';
    for (const fn of passiveEffects) fn();
    expect(roPhaseLog).toEqual(['effect']);
  });

  it('globals.css 为 [data-timeline-scroll] 固定 scrollbar-gutter: stable，防止 scrollLocked 切换导致整列横向跳动', () => {
    const css = fs.readFileSync(
      path.resolve(__dirname, '../../../src/renderer/styles/globals.css'),
      'utf8',
    );
    expect(css).toMatch(/\[data-timeline-scroll\]\s*\{[^}]*scrollbar-gutter:\s*stable/);
  });

  it('ComposerDockedRim 彻底取消常规流占位，统一在唯一悬浮壳体内以 <hr> 分隔并发分段并保留自下而上丝绒滑出动效', () => {
    // 即使传入历史 layer="docked" 也绝不渲染占文档流的常规槽位
    const legacyDockedHtml = renderToStaticMarkup(
      <ComposerDockedRim
        motionMode="full"
        layer="docked"
        config={[
          {
            key: 'docked-plan',
            priority: DOCKED_RIM_PRIORITY.PLAN,
            presentation: 'docked',
            compact: true,
            content: <div>执行计划</div>,
          },
        ]}
      />,
    );
    expect(legacyDockedHtml).toBe('');

    const html = renderToStaticMarkup(
      <ComposerDockedRim
        motionMode="full"
        layer="floating-glass"
        config={[
          {
            key: 'docked-plan',
            priority: DOCKED_RIM_PRIORITY.PLAN,
            presentation: 'floating-glass',
            floatingAnchor: 'stack-top',
            compact: true,
            content: <div>执行计划</div>,
          },
          {
            key: 'ask-collapsed',
            priority: DOCKED_RIM_PRIORITY.ASK_FLOATING,
            presentation: 'floating-glass',
            collapsed: true,
            collapsedContent: <div>已收起问答</div>,
            content: <div>完整问答</div>,
          },
        ]}
      />,
    );
    expect(html).not.toContain('data-slot="composer-work-rim-slot"');
    expect(html).toContain('data-slot="composer-floating-rim-slot"');
    expect(html).toContain('data-slot="composer-unified-rim"');
    expect(html).toContain('data-rim-section-count="2"');
    expect(html.match(/rounded-t-xl border border-b-0/g)?.length).toBe(1);
    expect(html.match(/<hr[^>]*data-slot="docked-rim-divider"/g)?.length).toBe(1);
    expect(html).not.toContain('mb-6');

    const mount = mountPhasedComponent(ComposerDockedRim, {
      motionMode: 'full',
      layer: 'floating-glass',
      config: [
        {
          key: 'docked-plan',
          priority: DOCKED_RIM_PRIORITY.PLAN,
          presentation: 'floating-glass',
          floatingAnchor: 'stack-top',
          compact: true,
          content: <div>执行计划</div>,
        },
      ],
    });
    const floatingLayerEl = findElement(
      mount.getTree(),
      (el) => typeof el.type === 'function' && (el.type as { name?: string }).name === 'FloatingRimLayer',
    );
    expect(floatingLayerEl).toBeTruthy();
    const innerMount = mountPhasedComponent(
      floatingLayerEl!.type as React.ComponentType<Record<string, unknown>>,
      floatingLayerEl!.props as Record<string, unknown>,
    );
    const floatingMotionNode = findElement(
      innerMount.getTree(),
      (el) => el.props['data-rim-priority'] === String(DOCKED_RIM_PRIORITY.PLAN),
    );
    expect(floatingMotionNode).toBeTruthy();
    expect(floatingMotionNode!.props['data-rim-surface']).toBe('default');
    expect(floatingMotionNode!.props['data-rim-compact']).toBe('true');
    const variants = floatingMotionNode!.props.variants as {
      initial: Record<string, unknown>;
      animate: Record<string, unknown>;
      exit: Record<string, unknown>;
    };
    expect(variants.initial).toEqual({ y: '100%' });
    expect(variants.animate).toMatchObject({ y: '0%' });
    expect(variants.exit).toMatchObject({ y: '100%' });
    innerMount.unmount();
    mount.unmount();
  });
});

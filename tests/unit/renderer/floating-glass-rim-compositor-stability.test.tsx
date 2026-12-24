import fs from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LazyMotion, domMax } from 'motion/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';

interface PhaseAwareBridge extends HookDispatcher {
  useLayoutEffect: typeof React.useLayoutEffect;
  useImperativeHandle: typeof React.useImperativeHandle;
}

const hookBridge = vi.hoisted(() => ({ current: null as PhaseAwareBridge | null }));

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') {
      return (innerInitializer: unknown) => createLive(innerInitializer as never);
    }
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return typeof selector === 'function' ? selector(state) : state;
    };
    Object.assign(useLiveStore, store);
    return useLiveStore;
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useSyncExternalStore: (subscribe, getSnapshot) =>
      hookBridge.current
        ? getSnapshot()
        : actual.useSyncExternalStore(subscribe, getSnapshot, getSnapshot),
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
    'useImperativeHandle',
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

import {
  FlowTimelineViewport,
  type FlowTimelineViewportProps,
} from '@/features/chat-timeline/FlowTimelineViewport';
import { ComposerBar } from '@/features/composer/ComposerBar';
import {
  ComposerDockedRim,
  DOCKED_RIM_PRIORITY,
  isFloatingRimGlassSurfaceActive,
  shouldMeasureOnFloatingRimTransitionEnd,
} from '@/features/composer/ComposerDockedRim';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { findElement } from './helpers/settings-test-harness';

interface EffectSlot {
  kind: 'state' | 'memo' | 'callback' | 'ref' | 'layoutEffect' | 'effect';
  value: unknown;
  deps?: readonly unknown[];
  cleanup?: (() => void) | void;
}

function depsChanged(prev?: readonly unknown[], next?: readonly unknown[]): boolean {
  return !prev || !next || prev.length !== next.length || prev.some((v, i) => !Object.is(v, next[i]));
}

function mountPhasedComponent<P extends object>(component: React.ComponentType<P>, initialProps: P) {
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
    const wrapMemo = (kind: 'memo' | 'callback', compute: (fn: unknown) => unknown) =>
      ((fn: unknown, deps?: readonly unknown[]) => {
        const slot = assertSlot(kind);
        if (!mounted || depsChanged(slot.deps, deps)) {
          slot.value = compute(fn);
          slot.deps = deps;
        }
        return slot.value as never;
      });
    const wrapEffect = (
      kind: 'layoutEffect' | 'effect',
      queue: Array<{ idx: number; effect: () => void | (() => void) }>,
    ) =>
      ((effect: () => void | (() => void), deps?: readonly unknown[]) => {
        const idx = cursor;
        const slot = assertSlot(kind);
        if (!mounted || depsChanged(slot.deps, deps)) {
          slot.deps = deps;
          queue.push({ idx, effect });
        }
      });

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
      useMemo: wrapMemo('memo', (fn) => (fn as () => unknown)()) as typeof React.useMemo,
      useCallback: wrapMemo('callback', (fn) => fn) as typeof React.useCallback,
      useRef: ((init?: unknown) => {
        const slot = assertSlot('ref');
        if (!mounted) slot.value = { current: init };
        return slot.value as never;
      }) as typeof React.useRef,
      useLayoutEffect: wrapEffect('layoutEffect', pendingLayout) as typeof React.useLayoutEffect,
      useEffect: wrapEffect('effect', pendingPassive) as typeof React.useEffect,
      useImperativeHandle: ((ref: React.Ref<unknown> | undefined, create: () => unknown) => {
        if (ref && typeof ref === 'object' && 'current' in ref) {
          (ref as { current: unknown }).current = create();
        }
      }) as typeof React.useImperativeHandle,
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

afterEach(() => {
  hookBridge.current = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('悬浮毛玻璃 Rim 合成稳态与 macOS 防闪切回归测试', () => {
  it('isFloatingRimGlassSurfaceActive 精准区分展开毛玻璃态与单行实底收起态', () => {
    const base = {
      key: 'ask-1',
      priority: DOCKED_RIM_PRIORITY.ASK_FLOATING,
      presentation: 'floating-glass' as const,
      collapsedContent: <div>收起条</div>,
      content: <div>展开问答</div>,
    };
    expect(isFloatingRimGlassSurfaceActive([])).toBe(false);
    expect(isFloatingRimGlassSurfaceActive([{ ...base, collapsed: false }])).toBe(true);
    expect(isFloatingRimGlassSurfaceActive([{ ...base, collapsed: true }])).toBe(false);
  });

  it('FloatingRimLayer 展开毛玻璃时同步挂载 data-floating-glass-rim 与 3D GPU 锁层，收起或卸载后干净回收', () => {
    const dataset: Record<string, string | undefined> = {};
    vi.stubGlobal('window', {});
    vi.stubGlobal('document', { documentElement: { dataset } });

    const expandedConfig = {
      key: 'ask-1',
      priority: DOCKED_RIM_PRIORITY.ASK_FLOATING,
      presentation: 'floating-glass' as const,
      collapsed: false,
      collapsedContent: <div>已收起</div>,
      content: <div>完整问答</div>,
    };

    const outer = mountPhasedComponent(ComposerDockedRim, {
      motionMode: 'full',
      layer: 'floating-glass',
      config: [expandedConfig],
    });
    const floatingLayerEl = findElement(
      outer.getTree(),
      (el) => typeof el.type === 'function' && (el.type as { name?: string }).name === 'FloatingRimLayer',
    );
    expect(floatingLayerEl).toBeTruthy();

    const floatingMount = mountPhasedComponent(
      floatingLayerEl!.type as React.ComponentType<Record<string, unknown>>,
      floatingLayerEl!.props as Record<string, unknown>,
    );
    expect(dataset.floatingGlassRim).toBe('true');

    const glassMotionNode = findElement(
      floatingMount.getTree(),
      (el) => el.props['data-rim-surface'] === 'glass',
    );
    expect(glassMotionNode).toBeTruthy();
    const transformTemplate = glassMotionNode!.props.transformTemplate as
      | ((transform: unknown, generated: string) => string)
      | undefined;
    expect(transformTemplate).toBeTypeOf('function');
    expect(transformTemplate!({}, 'none')).toBe('translate3d(0, 0, 0)');
    expect(transformTemplate!({}, 'translateY(12px)')).toBe('translateY(12px) translateZ(0)');

    floatingMount.rerender({
      ...(floatingLayerEl!.props as Record<string, unknown>),
      floatingItems: [{ ...expandedConfig, collapsed: true }],
    });
    expect(dataset.floatingGlassRim).toBeUndefined();

    floatingMount.rerender({
      ...(floatingLayerEl!.props as Record<string, unknown>),
      floatingItems: [expandedConfig],
    });
    expect(dataset.floatingGlassRim).toBe('true');
    floatingMount.unmount();
    outer.unmount();
    expect(dataset.floatingGlassRim).toBeUndefined();
  });

  it('ComposerBar 在悬浮毛玻璃 Rim 激活时暂歇背面呼吸光晕，收起或无毛玻璃时恢复运行态光晕', () => {
    useSessionStore.setState({
      activeSessionId: 'sess-glass-aura',
      sendingCommand: false,
      activeBootstrapHeader: null,
      view: { ...useSessionStore.getState().view, turnStatus: 'TURN_STATUS_RUNNING' },
    });
    useUiStore.setState({
      resolvedMotionMode: 'full',
      renderFrameRateMode: 'native',
      isWindowVisible: true,
      ambientBackgroundMode: 'dynamic',
    });

    const queueRim = {
      key: 'queue:sess-glass-aura',
      priority: DOCKED_RIM_PRIORITY.QUEUE,
      presentation: 'floating-glass' as const,
      collapsedContent: <div>收起队列</div>,
      content: <div>展开队列</div>,
    };

    const expandedGlassHtml = renderToStaticMarkup(
      <LazyMotion features={domMax} strict>
        <ComposerBar
          mode="chat"
          sessionId="sess-glass-aura"
          draftKey="glass-aura:expanded"
          showContextStrip={false}
          dockedRim={{ ...queueRim, collapsed: false }}
        />
      </LazyMotion>,
    );
    expect(expandedGlassHtml).toContain('data-slot="composer-ambient-aura"');
    expect(expandedGlassHtml).toContain('data-active="true"');
    expect(expandedGlassHtml).toContain('data-glass-suspended="true"');
    expect(expandedGlassHtml).not.toContain('verdor-ambient-composer-aura-running');

    const collapsedHtml = renderToStaticMarkup(
      <LazyMotion features={domMax} strict>
        <ComposerBar
          mode="chat"
          sessionId="sess-glass-aura"
          draftKey="glass-aura:collapsed"
          showContextStrip={false}
          dockedRim={{ ...queueRim, collapsed: true }}
        />
      </LazyMotion>,
    );
    expect(collapsedHtml).toContain('data-active="true"');
    expect(collapsedHtml).toContain('verdor-ambient-composer-aura-running');
    expect(collapsedHtml).not.toContain('data-glass-suspended="true"');
  });

  it('shouldMeasureOnFloatingRimTransitionEnd 仅放行 .verdor-sheet-section 的 grid-template-rows 结束事件，过滤按钮 Hover 冒泡', () => {
    const sheetTarget = {
      classList: { contains: (cls: string) => cls === 'verdor-sheet-section' },
    } as unknown as EventTarget;
    const buttonTarget = {
      classList: { contains: (cls: string) => cls === 'tx-fast' },
    } as unknown as EventTarget;

    expect(shouldMeasureOnFloatingRimTransitionEnd({ propertyName: 'grid-template-rows', target: sheetTarget })).toBe(true);
    expect(shouldMeasureOnFloatingRimTransitionEnd({ propertyName: 'opacity', target: sheetTarget })).toBe(false);
    expect(shouldMeasureOnFloatingRimTransitionEnd({ propertyName: 'background-color', target: buttonTarget })).toBe(false);
    expect(shouldMeasureOnFloatingRimTransitionEnd({ propertyName: 'grid-template-rows', target: buttonTarget })).toBe(false);
  });

  it('FlowTimelineViewport 在 scrollLocked=true 时保持 overflow-y-auto 实体槽位并锁死 scrollTop 不偏移', () => {
    const onScrollSpy = vi.fn();
    const StringFlowViewport = FlowTimelineViewport as React.FC<FlowTimelineViewportProps<string>>;
    const mount = mountPhasedComponent(StringFlowViewport, {
      blocks: ['a', 'b'],
      getKey: (item: string) => item,
      estimateHeight: () => 40,
      renderBlock: (item: string) => <div>{item}</div>,
      scrollLocked: true,
      onScroll: onScrollSpy,
    });

    const viewportEl = findElement(
      mount.getTree(),
      (el) => el.props['data-slot'] === 'flow-timeline-viewport',
    );
    expect(viewportEl).toBeTruthy();
    expect(String(viewportEl!.props.className)).toContain('overflow-y-auto');
    expect(String(viewportEl!.props.className)).toContain('overscroll-none');
    expect(String(viewportEl!.props.className)).not.toContain('overflow-y-hidden');

    const fakeScrollEl = { scrollTop: 320, scrollHeight: 1200, clientHeight: 600 };
    const scrollRef = (viewportEl!.props.ref ??
      (viewportEl as unknown as { ref?: React.MutableRefObject<unknown> }).ref) as React.MutableRefObject<unknown>;
    scrollRef.current = fakeScrollEl;

    const onScrollHandler = viewportEl!.props.onScroll as () => void;
    onScrollHandler();
    fakeScrollEl.scrollTop = 180;
    onScrollHandler();
    expect(fakeScrollEl.scrollTop).toBe(320);
    expect(onScrollSpy).not.toHaveBeenCalled();

    mount.unmount();
  });

  it('globals.css 固化悬浮毛玻璃合成稳态规则（暂停环境漂移、暂停嵌套 mask-image、GPU 锁层与锁滚静默滑块）', () => {
    const css = fs.readFileSync(
      path.resolve(process.cwd(), 'src/renderer/styles/globals.css'),
      'utf8',
    );
    expect(css).toMatch(/html\[data-floating-glass-rim="true"\]\s+\[data-scroll-edge-viewport\]\s*\{[^}]*mask-image:\s*none/);
    expect(css).toMatch(/html\[data-floating-glass-rim="true"\]\s+\.verdor-ambient-orb-primary-ambient[\s\S]*?animation-play-state:\s*paused\s*!important/);
    expect(css).toMatch(/\[data-timeline-scroll\]\[data-scroll-locked="true"\]::-webkit-scrollbar-thumb\s*\{[^}]*background:\s*transparent/);
    const glassRuleMatch = /\.docked-rim-glass,\s*\.ask-question-glass\s*\{([^}]+)\}/.exec(css);
    expect(glassRuleMatch).not.toBeNull();
    expect(glassRuleMatch![1]).toContain('transform: translate3d(0, 0, 0)');
    expect(glassRuleMatch![1]).toContain('backface-visibility: hidden');
  });
});

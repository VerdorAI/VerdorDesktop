/**
 * 右侧协作面板（RSide）整体原地高斯模糊切换动效回归测试（零位移、三档降级）。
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

import { RightSideCard } from '@/features/right-side/RightSideCard';
import {
  MAX_TRANSIENT_BLUR_PX,
  VIEW_SWITCH_ENTER_DURATION_MS,
  VIEW_SWITCH_EXIT_DURATION_MS,
  VIEW_SWITCH_EXIT_REDUCED_MS,
  createBlurViewSwitchMotionPreset,
} from '@/lib/motion';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

function installFakeRaf() {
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
    cancelAnimationFrame: (id: number) => queue.delete(id),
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
    flush: () => {
      const batch = Array.from(queue.entries());
      queue.clear();
      for (const [, cb] of batch) cb(performance.now());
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

let raf: ReturnType<typeof installFakeRaf> | null = null;

afterEach(() => {
  raf?.restore();
  raf = null;
  vi.useRealTimers();
  useSessionStore.getState().reset();
  useUiStore.getState().reset();
  vi.restoreAllMocks();
});

describe('RSide 原地高斯模糊切换（零位移）', () => {
  it('createBlurViewSwitchMotionPreset：full 档使用 <=3.5px 原地模糊且零 y 位移，reduced 仅纯淡入淡出，off 瞬切', () => {
    const full = createBlurViewSwitchMotionPreset('full');
    expect(full.exit.animate).toEqual({ opacity: 0, filter: 'blur(3px)' });
    expect(full.enter.initial).toEqual({ opacity: 0, filter: `blur(${MAX_TRANSIENT_BLUR_PX}px)` });
    expect(full.enter.animate).toEqual({ opacity: 1, filter: 'blur(0px)' });
    expect(full.exit.animate).not.toHaveProperty('y');
    expect(full.enter.initial).not.toHaveProperty('y');
    expect(full.enter.animate).not.toHaveProperty('y');
    expect(full.skeleton.initial).not.toHaveProperty('y');
    expect(full.skeleton.animate).not.toHaveProperty('y');

    const reduced = createBlurViewSwitchMotionPreset('reduced');
    expect(reduced.exitDurationMs).toBe(VIEW_SWITCH_EXIT_REDUCED_MS);
    expect(reduced.exit.animate).toEqual({ opacity: 0 });
    expect(reduced.enter.initial).toEqual({ opacity: 0 });
    expect(reduced.enter.animate).toEqual({ opacity: 1 });

    const off = createBlurViewSwitchMotionPreset('off');
    expect(off.exitDurationMs).toBe(0);
    expect(off.enterDurationMs).toBe(0);
    expect(off.enter.initial).toBe(false);
    expect(off.enabled).toBe(false);
  });

  it('RightSideCard 非保活 Tab 切换（git -> files）驱动原地高斯模糊退场与入场，绝不使用纵向位移', () => {
    vi.useFakeTimers();
    raf = installFakeRaf();

    useSessionStore.setState({ activeSessionId: 'sess-1' });
    const ui = useUiStore.getState();
    ui.setRightOpen(true);
    ui.openModuleInPane(0, 'git');

    const card = mountHookHarness(bridge, RightSideCard, { paneIdx: 0, viewportWidth: 1440 });
    raf.flush();
    card.rerender();
    vi.advanceTimersByTime(VIEW_SWITCH_ENTER_DURATION_MS);
    card.rerender();

    // 切向 files：退场阶段应使用 blur(3px) 且不包含 y 位移
    useUiStore.getState().openModuleInPane(0, 'files');
    const exitTree = card.rerender();
    const exitStage = findElement(
      exitTree,
      (el) => el.props?.['data-slot'] === 'right-pane-stage-motion',
    );
    expect(exitStage?.props['data-stage']).toBe('exiting');
    expect(exitStage?.props.animate).toEqual({ opacity: 0, filter: 'blur(3px)' });

    // 退场结束后 files 原地高斯模糊入场，不包含 y 位移
    raf.flush();
    vi.advanceTimersByTime(VIEW_SWITCH_EXIT_DURATION_MS);
    const enterTree = card.rerender();
    const enterStage = findElement(
      enterTree,
      (el) => el.props?.['data-slot'] === 'right-pane-stage-motion',
    );
    expect(enterStage?.props['data-stage']).toBe('entering');
    expect(enterStage?.props.initial).toEqual({ opacity: 0, filter: 'blur(3.5px)' });
    expect(enterStage?.props.animate).toEqual({ opacity: 1, filter: 'blur(0px)' });

    // 落稳 idle 后不保留内联 filter: blur(0px)
    vi.advanceTimersByTime(VIEW_SWITCH_ENTER_DURATION_MS);
    const idleTree = card.rerender();
    const idleStage = findElement(
      idleTree,
      (el) => el.props?.['data-slot'] === 'right-pane-stage-motion',
    );
    expect(idleStage?.props['data-stage']).toBe('idle');
    expect(idleStage?.props.animate).toEqual({ opacity: 1 });
    card.unmount();
  });
});

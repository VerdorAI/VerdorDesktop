import type * as React from 'react';

export interface HookDispatcher {
  useState: typeof React.useState;
  useReducer?: typeof React.useReducer;
  useMemo: typeof React.useMemo;
  useCallback: typeof React.useCallback;
  useRef: typeof React.useRef;
  useEffect: typeof React.useEffect;
  useContext: typeof React.useContext;
}

interface HookSlot {
  readonly kind: 'state' | 'memo' | 'callback' | 'ref' | 'effect';
  value: unknown;
  deps?: readonly unknown[];
  cleanup?: (() => void) | void;
}

function depsChanged(prev?: readonly unknown[], next?: readonly unknown[]): boolean {
  if (!prev || !next || prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i++) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

export function findElement(
  node: React.ReactNode,
  predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
): React.ReactElement<Record<string, unknown>> | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findElement(child, predicate);
      if (hit) return hit;
    }
    return null;
  }
  const el = node as React.ReactElement<Record<string, unknown>>;
  if (predicate(el)) return el;
  return findElement(el.props?.children as React.ReactNode, predicate);
}

export function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export function mountHookHarness<P extends object>(
  hookBridge: { current: HookDispatcher | null },
  component: React.ComponentType<P>,
  initialProps: P,
) {
  const renderFn = (
    typeof component === 'function'
      ? component
      : (component as unknown as { type?: React.FC<P> })?.type
  ) as React.FC<P>;
  if (typeof renderFn !== 'function') {
    throw new TypeError('mountHookHarness requires a function or React.memo component');
  }
  const slots: HookSlot[] = [];
  let mounted = false;
  let currentProps = initialProps;
  let lastTree: React.ReactNode = null;
  const pendingEffects: Array<{ idx: number; effect: () => void | (() => void) }> = [];

  const render = (nextProps?: P) => {
    if (nextProps !== undefined) currentProps = nextProps;
    let cursor = 0;
    pendingEffects.length = 0;

    const assertSlot = (kind: HookSlot['kind']): HookSlot => {
      const idx = cursor++;
      if (!mounted) {
        const slot: HookSlot = { kind, value: undefined };
        slots.push(slot);
        return slot;
      }
      const existing = slots[idx];
      if (!existing || existing.kind !== kind) throw new Error(`Hook order mismatch at ${idx}`);
      return existing;
    };

    hookBridge.current = {
      useState: ((init?: unknown) => {
        const slot = assertSlot('state');
        if (!mounted) slot.value = typeof init === 'function' ? (init as () => unknown)() : init;
        const setState = (updater: unknown) => {
          slot.value =
            typeof updater === 'function'
              ? (updater as (prev: unknown) => unknown)(slot.value)
              : updater;
        };
        return [slot.value, setState] as never;
      }) as typeof React.useState,
      useReducer: ((reducer: (state: unknown, action: unknown) => unknown, initialArg: unknown, init?: (arg: unknown) => unknown) => {
        const slot = assertSlot('state');
        if (!mounted) slot.value = typeof init === 'function' ? init(initialArg) : initialArg;
        const dispatch = (action: unknown) => {
          slot.value = reducer(slot.value, action);
        };
        return [slot.value, dispatch] as never;
      }) as typeof React.useReducer,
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
      useEffect: ((effect: () => void | (() => void), deps?: readonly unknown[]) => {
        const idx = cursor;
        const slot = assertSlot('effect');
        if (!mounted || depsChanged(slot.deps, deps)) {
          slot.deps = deps;
          pendingEffects.push({ idx, effect });
        }
      }) as typeof React.useEffect,
      useContext: ((context: React.Context<unknown>) =>
        (context as unknown as { _currentValue?: unknown })?._currentValue ??
        null) as typeof React.useContext,
    };

    try {
      lastTree = renderFn(currentProps) as React.ReactNode;
      mounted = true;
    } finally {
      hookBridge.current = null;
    }

    for (const item of pendingEffects) {
      const slot = slots[item.idx];
      if (typeof slot.cleanup === 'function') slot.cleanup();
      slot.cleanup = item.effect();
    }
    return lastTree;
  };

  const unmount = () => {
    for (const slot of slots) {
      if (slot.kind === 'effect' && typeof slot.cleanup === 'function') {
        slot.cleanup();
        slot.cleanup = undefined;
      }
    }
  };

  render(initialProps);
  return { getTree: () => lastTree, rerender: render, unmount };
}

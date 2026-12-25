/**
 * @vitest-environment node
 */
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildProviderCatalog,
  type NamedProviderEntry,
  type PartialSessionConfigPatch,
  type SessionConfigOption,
} from '@/features/composer/providerCatalog';
import { useUiStore } from '@/stores/ui.store';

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
  return {
    ...actual,
    create: createLive,
  };
});

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/**
 * 纯 Node 轻量 React Hooks 测试驱动（遵循 spec/0003，无 jsdom/happy-dom）。
 */
const hookHarness = vi.hoisted(() => {
  let active = false;
  let states: unknown[] = [];
  let refs: Array<{ current: unknown }> = [];
  let effects: Array<{ deps?: unknown[]; cleanup?: () => void }> = [];
  let pendingEffects: Array<() => void> = [];
  let stateIdx = 0;
  let refIdx = 0;
  let effectIdx = 0;
  let onStateChange: (() => void) | null = null;

  const depsChanged = (prev?: unknown[], next?: unknown[]) => {
    if (!prev || !next || prev.length !== next.length) return true;
    for (let i = 0; i < prev.length; i += 1) {
      if (!Object.is(prev[i], next[i])) return true;
    }
    return false;
  };

  return {
    isActive: () => active,
    beginMount(rerender: () => void) {
      active = true;
      states = [];
      refs = [];
      effects = [];
      pendingEffects = [];
      onStateChange = rerender;
    },
    beginRender() {
      stateIdx = 0;
      refIdx = 0;
      effectIdx = 0;
      pendingEffects = [];
    },
    flushEffects() {
      const queue = pendingEffects.splice(0);
      for (const fn of queue) fn();
    },
    unmount() {
      for (const entry of effects) {
        entry.cleanup?.();
      }
      active = false;
      states = [];
      refs = [];
      effects = [];
      pendingEffects = [];
      onStateChange = null;
    },
    useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
      const idx = stateIdx++;
      if (!(idx in states)) {
        states[idx] = typeof initial === 'function' ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const prevVal = states[idx] as T;
        const resolved = typeof next === 'function' ? (next as (p: T) => T)(prevVal) : next;
        if (!Object.is(prevVal, resolved)) {
          states[idx] = resolved;
          onStateChange?.();
        }
      };
      return [states[idx] as T, setState];
    },
    useRef<T>(initial: T): { current: T } {
      const idx = refIdx++;
      if (!refs[idx]) {
        refs[idx] = { current: initial };
      }
      return refs[idx] as { current: T };
    },
    useEffect(fn: () => void | (() => void), deps?: unknown[]) {
      const idx = effectIdx++;
      const prev = effects[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        pendingEffects.push(() => {
          prev?.cleanup?.();
          const cleanup = fn();
          effects[idx] = {
            deps: deps ? [...deps] : undefined,
            cleanup: typeof cleanup === 'function' ? cleanup : undefined,
          };
        });
      }
    },
    useMemo<T>(factory: () => T): T {
      return factory();
    },
    useCallback<T extends (...args: never[]) => unknown>(fn: T): T {
      return fn;
    },
  };
});

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useState: ((init: unknown) =>
      hookHarness.isActive() ? hookHarness.useState(init) : actual.useState(init)) as typeof actual.useState,
    useRef: ((init: unknown) =>
      hookHarness.isActive() ? hookHarness.useRef(init) : actual.useRef(init)) as typeof actual.useRef,
    useEffect: ((fn: React.EffectCallback, deps?: React.DependencyList) =>
      hookHarness.isActive()
        ? hookHarness.useEffect(fn, deps ? [...deps] : undefined)
        : actual.useEffect(fn, deps)) as typeof actual.useEffect,
    useMemo: ((factory: () => unknown, deps: React.DependencyList) =>
      hookHarness.isActive() ? hookHarness.useMemo(factory) : actual.useMemo(factory, deps)) as typeof actual.useMemo,
    useCallback: ((fn: (...args: never[]) => unknown, deps: React.DependencyList) =>
      hookHarness.isActive() ? hookHarness.useCallback(fn) : actual.useCallback(fn, deps)) as typeof actual.useCallback,
  };
});

import {
  ModelConfigPopover,
  type ModelConfigPopoverProps,
} from '@/features/composer/ModelConfigPopover';
import { useAsyncOptionSwitch } from '@/features/composer/useAsyncOptionSwitch';

type AnyEl = React.ReactElement<Record<string, unknown>>;

function findElement(
  node: React.ReactNode,
  predicate: (el: AnyEl) => boolean,
): AnyEl | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, predicate);
      if (found) return found;
    }
    return null;
  }
  if (React.isValidElement(node)) {
    const el = node as AnyEl;
    if (predicate(el)) return el;
    return findElement(el.props.children as React.ReactNode, predicate);
  }
  return null;
}

function collectText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join('');
  if (React.isValidElement(node)) {
    return collectText((node as AnyEl).props.children as React.ReactNode);
  }
  return '';
}

const PROVIDER: NamedProviderEntry = {
  ...buildProviderCatalog([])[0]!,
  providerId: 'antigravity',
  harnessKind: 'HARNESS_KIND_ANTIGRAVITY',
  displayName: 'Antigravity',
  available: true,
  authStatus: 'ready',
  usesCoreModelCatalog: false,
  configOptions: [],
};

const CHAT_OPTIONS: SessionConfigOption[] = [
  {
    id: 'model',
    name: '模型',
    category: 'model',
    kind: 'select',
    currentValue: 'gemini-neon',
    choices: [{ value: 'gemini-neon', label: 'Gemini Neon' }],
  },
  {
    id: 'thought_level',
    name: '思考深度',
    category: 'thought_level',
    kind: 'select',
    currentValue: 'medium',
    choices: [
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium' },
      { value: 'high', label: 'High' },
      { value: 'xhigh', label: 'Extra' },
    ],
  },
];

function mountModelPopover(initialProps: ModelConfigPopoverProps) {
  let props = initialProps;
  let tree: React.ReactNode = null;
  const renderNow = () => {
    hookHarness.beginRender();
    tree = ModelConfigPopover(props) as React.ReactNode;
    hookHarness.flushEffects();
  };
  hookHarness.beginMount(renderNow);
  renderNow();
  return {
    getTree: () => tree,
    update: (nextProps: ModelConfigPopoverProps) => {
      props = nextProps;
      renderNow();
    },
    unmount: () => hookHarness.unmount(),
  };
}

describe('ModelConfigPopover silent async effort switching (reusing useAsyncOptionSwitch)', () => {
  beforeEach(() => {
    useUiStore.setState({ toasts: [], popoverOpenCount: 0 });
  });

  afterEach(() => {
    hookHarness.unmount();
    useUiStore.setState({ toasts: [], popoverOpenCount: 0 });
  });

  it('renders silent effort switching spinner on trigger when backend is reopening for effort', () => {
    const html = renderToStaticMarkup(
      <ModelConfigPopover
        mode="chat"
        sessionId="sess-effort-1"
        provider={PROVIDER}
        configOptions={CHAT_OPTIONS}
        effortSwitching
      />,
    );
    expect(html).toContain('data-effort-switching="true"');
    expect(html).toContain('data-slot="model-config-effort-spinner"');
    expect(html).not.toContain('disabled=""');
  });

  it('optimistically updates effort pill & segmented control without disabling or pushing Toast', async () => {
    const deferred = createDeferred<void>();
    const patches: PartialSessionConfigPatch[] = [];
    const onChangeOption = vi.fn((patch: PartialSessionConfigPatch) => {
      patches.push(patch);
      return deferred.promise;
    });

    const mounted = mountModelPopover({
      mode: 'chat',
      sessionId: 'sess-effort-opt',
      provider: PROVIDER,
      configOptions: CHAT_OPTIONS,
      defaultOpen: true,
      onChangeOption,
    });

    const effortPanel = findElement(
      mounted.getTree(),
      (el) => el.props.dataSlot === 'effort-choices-panel',
    );
    expect(effortPanel).not.toBeNull();
    expect(effortPanel!.props.value).toBe('medium');

    // 触发切换到 xhigh：立刻乐观更新分段值与触发胶囊微标，不锁死分段控件且零 Toast
    (effortPanel!.props.onChange as (next: string) => void)('xhigh');

    const panelWhilePending = findElement(
      mounted.getTree(),
      (el) => el.props.dataSlot === 'effort-choices-panel',
    );
    expect(panelWhilePending!.props.value).toBe('xhigh');
    expect(panelWhilePending!.props.disabled).toBe(false);
    expect((panelWhilePending!.props.dataAttributes as Record<string, string>)['data-switching']).toBe('true');

    const triggerWhilePending = findElement(
      mounted.getTree(),
      (el) => el.props['data-slot'] === 'model-config-trigger',
    );
    expect(triggerWhilePending!.props['data-effort-switching']).toBe('true');
    expect(collectText(triggerWhilePending)).toContain('Extra');
    expect(useUiStore.getState().toasts).toHaveLength(0);

    await Promise.resolve();
    expect(patches).toHaveLength(1);
    expect(patches[0]).toMatchObject({ category: 'thought_level', value: 'xhigh' });

    deferred.resolve(undefined);
    await deferred.promise;
    await new Promise((r) => setTimeout(r, 0));

    const triggerDone = findElement(
      mounted.getTree(),
      (el) => el.props['data-slot'] === 'model-config-trigger',
    );
    expect(triggerDone!.props['data-effort-switching']).toBe('false');
    expect(useUiStore.getState().toasts).toHaveLength(0);
  });

  it('handles superseded rapid effort switches and rolls back silently with zero Toast on error', async () => {
    const firstReq = createDeferred<void>();
    const secondReq = createDeferred<void>();
    let latestState: ReturnType<typeof useAsyncOptionSwitch> | null = null;

    function Harness({ sessionKey }: { sessionKey: string }) {
      latestState = useAsyncOptionSwitch({
        sessionKey,
        fallbackErrorMessage: '切换失败',
      });
      return null;
    }

    let key = 'sess-1::antigravity';
    const renderHook = () => {
      hookHarness.beginRender();
      Harness({ sessionKey: key });
      hookHarness.flushEffects();
    };
    hookHarness.beginMount(renderHook);
    renderHook();

    latestState!.triggerSwitch('high', () => firstReq.promise);
    expect(latestState!.pendingValue).toBe('high');
    expect(latestState!.switching).toBe(true);

    // 二次点击覆盖第一次请求
    latestState!.triggerSwitch('xhigh', () => secondReq.promise);
    expect(latestState!.pendingValue).toBe('xhigh');

    // 第一次迟到失败被代次守卫静默忽略
    firstReq.reject(new Error('stale high error'));
    await firstReq.promise.catch(() => {});
    await Promise.resolve();
    await Promise.resolve();
    expect(latestState!.pendingValue).toBe('xhigh');
    expect(latestState!.switching).toBe(true);
    expect(latestState!.errorText).toBeNull();
    expect(useUiStore.getState().toasts).toHaveLength(0);

    // 最新请求失败：静默回滚，仅保留组件内 errorText，绝不弹 Toast
    secondReq.reject(new Error('后端切换失败'));
    await secondReq.promise.catch(() => {});
    await Promise.resolve();
    await Promise.resolve();
    expect(latestState!.pendingValue).toBeNull();
    expect(latestState!.switching).toBe(false);
    expect(latestState!.errorText).toBe('后端切换失败');
    expect(useUiStore.getState().toasts).toHaveLength(0);

    // 切会话时清空残留状态（incidents/0008）
    key = 'sess-2::antigravity';
    renderHook();
    expect(latestState!.errorText).toBeNull();
    expect(latestState!.pendingValue).toBeNull();
    expect(latestState!.switching).toBe(false);
  });
});

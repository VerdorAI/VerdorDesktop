/**
 * @vitest-environment node
 */
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DOCKED_RIM_PRIORITY,
  isFloatingRimGlassSurfaceActive,
  resolveDockedRimLayers,
  type ComposerDockedRimConfig,
} from '@/features/composer/ComposerDockedRim';
import {
  ModelSwitchRimContent,
  type ModelSwitchRimState,
} from '@/features/composer/ModelSwitchRimContent';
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
    id: 'model', name: '模型', category: 'model', kind: 'select', currentValue: 'gemini-neon',
    choices: [
      { value: 'gemini-neon', label: 'Gemini Neon' },
      { value: 'gemini-carbon', label: 'Gemini Carbon' },
    ],
  },
  {
    id: 'thought_level', name: '思考深度', category: 'thought_level', kind: 'select', currentValue: 'medium',
    choices: [
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium' },
      { value: 'high', label: 'High' },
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
    unmount: () => hookHarness.unmount(),
  };
}

describe('Model & Effort unified switch Rim and non-blocking ModelConfigPopover switching', () => {
  beforeEach(() => {
    useUiStore.setState({ toasts: [], popoverOpenCount: 0 });
  });

  afterEach(() => {
    hookHarness.unmount();
    useUiStore.setState({ toasts: [], popoverOpenCount: 0 });
  });

  it('renders all 4 unified ModelSwitchRimContent phases for both model and effort switches', () => {
    const switchingHtml = renderToStaticMarkup(
      <ModelSwitchRimContent state={{ sessionId: 's1', kind: 'model', phase: 'switching', targetLabel: 'Gemini Carbon', modelId: 'gemini-carbon' }} />,
    );
    expect(switchingHtml).toContain('data-slot="model-switch-rim-spinner"');
    expect(switchingHtml).toContain('正在切换模型至 Gemini Carbon…');

    const pendingHtml = renderToStaticMarkup(
      <ModelSwitchRimContent state={{ sessionId: 's1', kind: 'effort', phase: 'pending', targetLabel: 'Extra', modelId: 'gemini-neon' }} />,
    );
    expect(pendingHtml).toContain('data-slot="model-switch-rim-pulse"');
    expect(pendingHtml).toContain('将在当前步骤完成后将思考深度切换至 Extra');
    expect(pendingHtml).toContain('自动继续');

    const appliedHtml = renderToStaticMarkup(
      <ModelSwitchRimContent
        state={{ sessionId: 's1', kind: 'model', phase: 'applied', targetLabel: 'Gemini Carbon', modelId: 'gemini-carbon', appliesNext: true }}
        onDismiss={() => {}}
      />,
    );
    expect(appliedHtml).toContain('data-slot="model-switch-rim-check"');
    expect(appliedHtml).toContain('已切换模型至 Gemini Carbon');
    expect(appliedHtml).toContain('后续回复生效');
    expect(appliedHtml).toContain('data-slot="model-switch-rim-dismiss-btn"');

    const errorHtml = renderToStaticMarkup(
      <ModelSwitchRimContent
        state={{ sessionId: 's1', kind: 'effort', phase: 'error', targetLabel: 'Extra', errorMessage: '思考深度暂不可用' }}
        onDismiss={() => {}}
      />,
    );
    expect(errorHtml).toContain('data-slot="model-switch-rim-error-icon"');
    expect(errorHtml).toContain('思考深度暂不可用');
  });

  it('integrates MODEL_SWITCH Rim cleanly into single-shell ComposerDockedRim alongside QUEUE', () => {
    const modelSwitchRim: ComposerDockedRimConfig = {
      key: 'model-switch:s1',
      priority: DOCKED_RIM_PRIORITY.MODEL_SWITCH,
      presentation: 'floating-glass',
      floatingAnchor: 'stack-top',
      compact: true,
      content: <span>switch</span>,
    };
    const queueRim: ComposerDockedRimConfig = {
      key: 'queued-messages:s1',
      priority: DOCKED_RIM_PRIORITY.QUEUE,
      presentation: 'floating-glass',
      floatingAnchor: 'stack-top',
      compact: true,
      content: <span>queue</span>,
    };

    // 单独展示单行切换模型 Rim 时保持低噪实底（不激活毛玻璃屏障）
    const solo = resolveDockedRimLayers([modelSwitchRim]);
    expect(solo.floatingItems).toHaveLength(1);
    expect(isFloatingRimGlassSurfaceActive(solo.floatingItems)).toBe(false);

    // 与插入消息队列并发时共享唯一 Rim 壳体，按 priority 升序（QUEUE 20 在上，MODEL_SWITCH 22 在下贴近输入框）
    const stacked = resolveDockedRimLayers([modelSwitchRim, queueRim]);
    expect(stacked.floatingItems.map((i) => i.key)).toEqual([
      'queued-messages:s1',
      'model-switch:s1',
    ]);
    expect(isFloatingRimGlassSurfaceActive(stacked.floatingItems)).toBe(true);
  });

  it('optimistically switches model in ModelConfigPopover without locking rows or pushing Toast', async () => {
    const deferred = createDeferred<void>();
    const patches: PartialSessionConfigPatch[] = [];
    const onChangeOption = vi.fn((patch: PartialSessionConfigPatch) => {
      patches.push(patch);
      return deferred.promise;
    });

    const mounted = mountModelPopover({
      mode: 'chat',
      sessionId: 'sess-model-opt',
      provider: PROVIDER,
      configOptions: CHAT_OPTIONS,
      defaultOpen: true,
      onChangeOption,
    });

    const carbonBtn = findElement(
      mounted.getTree(),
      (el) => el.props['data-slot'] === 'model-choice-row' && collectText(el).includes('Gemini Carbon'),
    );
    expect(carbonBtn).not.toBeNull();
    expect(carbonBtn!.props['data-selected']).toBe('false');

    (carbonBtn!.props.onClick as () => void)();

    const triggerWhilePending = findElement(
      mounted.getTree(),
      (el) => el.props['data-slot'] === 'model-config-trigger',
    );
    expect(triggerWhilePending!.props['data-model-switching']).toBe('true');
    expect(collectText(triggerWhilePending)).toContain('Gemini Carbon');

    const carbonWhilePending = findElement(
      mounted.getTree(),
      (el) => el.props['data-slot'] === 'model-choice-row' && collectText(el).includes('Gemini Carbon'),
    );
    expect(carbonWhilePending!.props['data-selected']).toBe('true');
    expect(carbonWhilePending!.props.disabled).toBe(false);
    expect(useUiStore.getState().toasts).toHaveLength(0);

    await Promise.resolve();
    expect(patches).toHaveLength(1);
    expect(patches[0]).toMatchObject({ category: 'model', value: 'gemini-carbon' });

    deferred.resolve(undefined);
    await deferred.promise;
    await new Promise((r) => setTimeout(r, 0));

    const triggerDone = findElement(
      mounted.getTree(),
      (el) => el.props['data-slot'] === 'model-config-trigger',
    );
    expect(triggerDone!.props['data-model-switching']).toBe('false');
    expect(useUiStore.getState().toasts).toHaveLength(0);
  });
});

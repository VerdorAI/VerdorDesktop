/**
 * @vitest-environment node
 */
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyPartialConfigOptionChange,
  resolvePermissionModeOption,
  type PartialSessionConfigPatch,
  type SessionConfigOption,
} from '@/features/composer/providerCatalog';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { getVerdorClient, resetVerdorClientForTests, setVerdorClientForTests } from '@/platform';

type VerdorClient = ReturnType<typeof getVerdorClient>;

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
 * 纯 Node 轻量 React Hooks 测试驱动（遵循 spec/0003，无 jsdom/happy-dom）：
 * 直接执行函数组件并驱动真实 useState / useRef / useEffect / useMemo / useCallback 周期。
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
  PermissionModePopover,
  type PermissionModePopoverProps,
} from '@/features/composer/PermissionModePopover';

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
    const el = node as AnyEl;
    return collectText(el.props.children as React.ReactNode);
  }
  return '';
}

function mountPopover(initialProps: PermissionModePopoverProps) {
  let props = initialProps;
  let tree: React.ReactNode = null;
  const renderNow = () => {
    hookHarness.beginRender();
    tree = PermissionModePopover(props) as React.ReactNode;
    hookHarness.flushEffects();
  };
  hookHarness.beginMount(renderNow);
  renderNow();
  return {
    getTree: () => tree,
    update: (nextProps: PermissionModePopoverProps) => {
      props = nextProps;
      renderNow();
    },
    unmount: () => hookHarness.unmount(),
  };
}

const MODE_OPTIONS: SessionConfigOption[] = [
  {
    id: 'mode',
    name: '执行权限',
    category: 'mode',
    kind: 'select',
    currentValue: 'default',
    choices: [
      { value: 'default', label: 'Default' },
      { value: 'acceptEdits', label: 'Accept Edits' },
      { value: 'auto', label: 'Auto' },
      { value: 'plan', label: 'Plan' },
      // 模拟旧版后端或外部引擎下发带括号 (YOLO) 的标签
      { value: 'yolo', label: '全自动 (YOLO)' },
    ],
  },
];

describe('PermissionModePopover async switching and 完全权限 label normalization', () => {
  beforeEach(() => {
    useUiStore.setState({ toasts: [], popoverOpenCount: 0 });
    useSessionStore.getState().reset();
    resetVerdorClientForTests();
  });

  afterEach(() => {
    hookHarness.unmount();
    resetVerdorClientForTests();
    useUiStore.setState({ toasts: [], popoverOpenCount: 0 });
    useSessionStore.getState().reset();
  });

  it('displays 完全权限 without (YOLO) across catalog defaults, popover trigger, reopening state, and segmented mode', () => {
    const resolved = resolvePermissionModeOption([]);
    expect(resolved.choices?.find((c) => c.value === 'yolo')?.label).toBe('完全权限');

    const patched = applyPartialConfigOptionChange([], 'mode', 'yolo');
    expect(patched[0]?.choices?.find((c) => c.value === 'yolo')?.label).toBe('完全权限');

    // 即使后端传入历史 "全自动 (YOLO)" / "完全托管 (YOLO)"，渲染层统一显示 "完全权限"
    const legacyYoloOpts: SessionConfigOption[] = [
      {
        id: 'mode',
        name: '执行权限',
        category: 'mode',
        kind: 'select',
        currentValue: 'bypassPermissions',
        choices: [
          { value: 'default', label: 'Default' },
          { value: 'bypassPermissions', label: '完全托管 (YOLO)' },
        ],
      },
    ];
    const triggerHtml = renderToStaticMarkup(
      <PermissionModePopover
        mode="chat"
        sessionId="sess-label-1"
        providerId="claude-code"
        configOptions={legacyYoloOpts}
        reopening
      />,
    );
    expect(triggerHtml).toContain('完全权限');
    expect(triggerHtml).not.toContain('YOLO');
    expect(triggerHtml).toContain('data-switching="true"');
    expect(triggerHtml).not.toContain('disabled=""');

    const segmentedHtml = renderToStaticMarkup(
      <PermissionModePopover
        mode="chat"
        variant="segmented"
        sessionId="sess-label-1"
        providerId="claude-code"
        configOptions={legacyYoloOpts}
      />,
    );
    expect(segmentedHtml).toContain('完全权限');
    expect(segmentedHtml).not.toContain('YOLO');
  });

  it('closes popover immediately and switches asynchronously without locking trigger when harness restarts', async () => {
    const deferred = createDeferred<void>();
    const patches: PartialSessionConfigPatch[] = [];
    const onChangeOption = vi.fn((patch: PartialSessionConfigPatch) => {
      patches.push(patch);
      return deferred.promise;
    });

    const mounted = mountPopover({
      mode: 'chat',
      sessionId: 'sess-async-1',
      providerId: 'claude-code',
      configOptions: MODE_OPTIONS,
      onChangeOption,
    });

    const rootElBefore = mounted.getTree() as AnyEl;
    expect(rootElBefore.props.open).toBe(false);

    // 模拟打开弹窗
    (rootElBefore.props.onOpenChange as (v: boolean) => void)(true);
    const rootElOpen = mounted.getTree() as AnyEl;
    expect(rootElOpen.props.open).toBe(true);

    const yoloBtn = findElement(
      rootElOpen,
      (el) => el.props['data-slot'] === 'permission-mode-btn' && el.props['data-mode-value'] === 'yolo',
    );
    expect(yoloBtn).not.toBeNull();
    expect(collectText(yoloBtn)).toContain('完全权限');
    expect(collectText(yoloBtn)).not.toContain('YOLO');

    // 点击完全权限：即使 onChangeOption 挂起（模拟底层重启），弹窗必须立刻关闭且触发按钮不禁用
    (yoloBtn!.props.onClick as () => void)();

    const rootElAfterClick = mounted.getTree() as AnyEl;
    expect(rootElAfterClick.props.open).toBe(false);

    const triggerAfterClick = findElement(
      rootElAfterClick,
      (el) => el.props['data-slot'] === 'composer-permission-trigger',
    );
    expect(triggerAfterClick).not.toBeNull();
    expect(triggerAfterClick!.props.disabled).toBe(false);
    expect(triggerAfterClick!.props['data-permission-mode']).toBe('yolo');
    expect(triggerAfterClick!.props['data-switching']).toBe('true');
    expect(collectText(triggerAfterClick)).toContain('完全权限');
    expect(collectText(triggerAfterClick)).not.toContain('YOLO');

    // 等微任务派发 onChangeOption
    await Promise.resolve();
    expect(patches).toHaveLength(1);
    expect(patches[0]?.value).toBe('yolo');

    // 异步完成
    deferred.resolve(undefined);
    await deferred.promise;
    await new Promise((r) => setTimeout(r, 0));

    const triggerAfterDone = findElement(
      mounted.getTree(),
      (el) => el.props['data-slot'] === 'composer-permission-trigger',
    );
    expect(triggerAfterDone!.props['data-switching']).toBe('false');
  });

  it('rolls back optimistic state and pushes toast on async switch error, while ignoring stale superseded errors', async () => {
    const firstReq = createDeferred<void>();
    const secondReq = createDeferred<void>();
    let callIdx = 0;
    const onChangeOption = vi.fn(() => {
      callIdx += 1;
      return callIdx === 1 ? firstReq.promise : secondReq.promise;
    });

    const mounted = mountPopover({
      mode: 'chat',
      variant: 'segmented',
      sessionId: 'sess-race-1',
      providerId: 'claude-code',
      configOptions: [
        {
          id: 'mode',
          name: '执行权限',
          category: 'mode',
          kind: 'select',
          currentValue: 'default',
          choices: [
            { value: 'default', label: 'Default' },
            { value: 'plan', label: 'Plan' },
            { value: 'yolo', label: '完全权限' },
          ],
        },
      ],
      onChangeOption,
    });

    const yoloBtn = findElement(
      mounted.getTree(),
      (el) => el.props['data-slot'] === 'permission-mode-btn' && el.props['data-mode-value'] === 'yolo',
    );
    const planBtn = findElement(
      mounted.getTree(),
      (el) => el.props['data-slot'] === 'permission-mode-btn' && el.props['data-mode-value'] === 'plan',
    );

    // 连续切换：第二次覆盖第一次
    (yoloBtn!.props.onClick as () => void)();
    await Promise.resolve();
    (planBtn!.props.onClick as () => void)();
    await Promise.resolve();

    // 第一次迟到失败应被代数守卫忽略，不弹错误 toast
    firstReq.reject(new Error('stale yolo failure'));
    await firstReq.promise.catch(() => {});
    await Promise.resolve();
    await Promise.resolve();
    expect(useUiStore.getState().toasts).toHaveLength(0);

    // 第二次失败才回滚并弹 toast
    secondReq.reject(new Error('切换权限超时'));
    await secondReq.promise.catch(() => {});
    await Promise.resolve();
    await Promise.resolve();
    expect(useUiStore.getState().toasts.some((t) => t.message.includes('切换权限超时'))).toBe(true);

    const segGroup = mounted.getTree() as AnyEl;
    expect(segGroup.props['data-permission-mode']).toBe('default');
    expect(segGroup.props['data-switching']).toBe('false');
  });

  it('does not block session sendingCommand while setConfigOption RPC is in flight', async () => {
    const cfgDeferred = createDeferred<{ status: string; clientCmdId: string; message: string }>();
    const fakeClient = {
      sendSessionCommand: vi.fn(() => cfgDeferred.promise),
    } as unknown as VerdorClient;

    setVerdorClientForTests(fakeClient);
    useSessionStore.setState({ activeSessionId: 'sess-nonblock-1' });

    const pending = useSessionStore.getState().sendCommand({
      sessionId: 'sess-nonblock-1',
      setConfigOption: {
        optionId: 'mode',
        value: 'yolo',
        isBool: false,
        boolValue: false,
      },
    });

    // 配置热切 / 权限切换在途时绝不得置位 sendingCommand 或阻塞输入发送
    expect(useSessionStore.getState().sendingCommand).toBe(false);
    expect(useSessionStore.getState().inFlightCommandsBySession['sess-nonblock-1']).toBeUndefined();

    cfgDeferred.resolve({
      status: 'COMMAND_ACK_STATUS_ACCEPTED',
      clientCmdId: 'cmd-cfg-1',
      message: 'permission mode switch scheduled',
    });
    const ack = await pending;
    expect(ack.status).toBe('COMMAND_ACK_STATUS_ACCEPTED');
    expect(useSessionStore.getState().sendingCommand).toBe(false);
  });
});

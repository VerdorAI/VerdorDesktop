import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

type HookDispatcher = {
  useState: typeof React.useState;
  useMemo: typeof React.useMemo;
  useCallback: typeof React.useCallback;
  useRef: typeof React.useRef;
  useEffect: typeof React.useEffect;
};

const hookBridge = vi.hoisted(() => ({
  current: null as HookDispatcher | null,
}));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useState: ((...args: Parameters<typeof actual.useState>) =>
      hookBridge.current
        ? hookBridge.current.useState(...args)
        : actual.useState(...args)) as typeof actual.useState,
    useMemo: ((...args: Parameters<typeof actual.useMemo>) =>
      hookBridge.current
        ? hookBridge.current.useMemo(...args)
        : actual.useMemo(...args)) as typeof actual.useMemo,
    useCallback: ((...args: Parameters<typeof actual.useCallback>) =>
      hookBridge.current
        ? hookBridge.current.useCallback(...args)
        : actual.useCallback(...args)) as typeof actual.useCallback,
    useRef: ((...args: Parameters<typeof actual.useRef>) =>
      hookBridge.current
        ? hookBridge.current.useRef(...args)
        : actual.useRef(...args)) as typeof actual.useRef,
    useEffect: ((...args: Parameters<typeof actual.useEffect>) =>
      hookBridge.current
        ? hookBridge.current.useEffect(...args)
        : actual.useEffect(...args)) as typeof actual.useEffect,
  };
  return {
    ...wrapped,
    default: wrapped,
  };
});

// Node 环境下直接读取最新 Zustand store 状态，避免 useSyncExternalStore 依赖真实 Fiber 调度器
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

import type { VerdorClient } from '@shared/contracts/desktop-api';
import type { SkillInfo__Output } from '@shared/types/index';
import {
  SessionSkillsPopover,
  applyActiveSkillsSnapshot,
  isSessionSkillsUnimplemented,
  resolveSkillScopeMeta,
  type SessionSkillsPopoverProps,
} from '@/components/layout/SessionSkillsPopover';
import {
  SessionContextStrip,
  type SessionContextStripProps,
} from '@/features/composer/SessionContextStrip';
import { applyDraftSkillSelection } from '@/features/composer/useComposerSubmit';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

// ==============================
// 轻量严格 Hook 顺序验证器（捕获 React error #300 回归）
// ==============================

interface HookSlot {
  readonly kind: 'state' | 'memo' | 'callback' | 'ref' | 'effect';
  value: unknown;
  deps?: readonly unknown[];
  cleanup?: (() => void) | void;
}

function depsChanged(prev?: readonly unknown[], next?: readonly unknown[]): boolean {
  if (!prev || !next) return true;
  if (prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i++) {
    if (!Object.is(prev[i], next[i])) return true;
  }
  return false;
}

function findElement(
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
  const children = el.props?.children as React.ReactNode;
  return findElement(children, predicate);
}

function findAllElements(
  node: React.ReactNode,
  predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
  acc: Array<React.ReactElement<Record<string, unknown>>> = [],
): Array<React.ReactElement<Record<string, unknown>>> {
  if (!node || typeof node !== 'object') return acc;
  if (Array.isArray(node)) {
    for (const child of node) {
      findAllElements(child, predicate, acc);
    }
    return acc;
  }
  const el = node as React.ReactElement<Record<string, unknown>>;
  if (predicate(el)) acc.push(el);
  const children = el.props?.children as React.ReactNode;
  findAllElements(children, predicate, acc);
  return acc;
}

/**
 * 模拟 React Fiber 的严格 Hook 顺序校验渲染器：
 * - 任一重渲染若 Hook 数量或类型序列变化，立即抛错（等价于 React error #300）；
 * - 真实执行 `useEffect` 与清理函数，以验证浮层遮挡广播等副作用闭环。
 */
function mountStrictHookHarness<P extends object>(
  component: React.FC<P>,
  initialProps: P,
) {
  const slots: HookSlot[] = [];
  let mounted = false;
  let currentProps = initialProps;
  let lastTree: React.ReactNode = null;
  const pendingEffects: Array<{ idx: number; effect: () => void | (() => void) }> = [];

  const render = (nextProps?: P) => {
    if (nextProps !== undefined) {
      currentProps = nextProps;
    }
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
      if (!existing || existing.kind !== kind) {
        throw new Error(
          `React Hook order violation at index ${idx}: expected ${existing?.kind ?? 'none'}, got ${kind}`,
        );
      }
      return existing;
    };

    hookBridge.current = {
      useState: ((init?: unknown) => {
        const slot = assertSlot('state');
        if (!mounted) {
          slot.value = typeof init === 'function' ? (init as () => unknown)() : init;
        }
        const setState = (updater: unknown) => {
          slot.value =
            typeof updater === 'function'
              ? (updater as (prev: unknown) => unknown)(slot.value)
              : updater;
        };
        return [slot.value, setState] as never;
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
        if (!mounted) {
          slot.value = { current: init };
        }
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
    };

    try {
      lastTree = component(currentProps) as React.ReactNode;
      if (mounted && cursor !== slots.length) {
        throw new Error(
          `React Hook count mismatch: rendered ${cursor} hooks, expected ${slots.length}`,
        );
      }
      mounted = true;
    } finally {
      hookBridge.current = null;
    }

    for (const item of pendingEffects) {
      const slot = slots[item.idx];
      if (typeof slot.cleanup === 'function') {
        slot.cleanup();
      }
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
  return {
    getTree: () => lastTree,
    rerender: (nextProps?: P) => render(nextProps),
    unmount,
    hookCount: () => slots.length,
  };
}

// ==============================
// 测试样本与清理
// ==============================

const SAMPLE_SKILLS: SkillInfo__Output[] = [
  {
    name: 'go-doc',
    description: '编写与核验 Verdor GoDoc 中文注释规范',
    scope: 'project',
    path: '/repo/.agents/skills/go-doc/SKILL.md',
    enabled: true,
    hasReferences: true,
    sourcePluginId: '',
    sourceMarketId: '',
  },
  {
    name: 'ui-ux-pro-max',
    description: '高保真界面排版与交互细节优化指南',
    scope: 'user',
    path: '/home/.verdor/daemon/skills/ui-ux-pro-max/SKILL.md',
    enabled: false,
    hasReferences: false,
    sourcePluginId: '',
    sourceMarketId: '',
  },
  {
    name: 'apifox-cli',
    description: '通过 Apifox CLI 管理接口与测试套件',
    scope: 'plugin',
    path: '/home/.verdor/plugins/apifox/skills/apifox-cli/SKILL.md',
    enabled: true,
    hasReferences: false,
    sourcePluginId: 'apifox',
    sourceMarketId: '',
  },
];

function mockClient(methods: Partial<VerdorClient>) {
  setVerdorClientForTests(methods as VerdorClient);
}

afterEach(() => {
  hookBridge.current = null;
  vi.restoreAllMocks();
  setVerdorClientForTests(null);
  useSessionStore.getState().reset();
  useUiStore.getState().reset();
  useWorkspaceStore.getState().reset();
});

describe('SessionSkillsPopover (Wave 2A)', () => {
  it('无活跃会话与有活跃会话之间切换严格保持 React Hook 顺序不变（incidents/0004）', () => {
    mockClient({
      listSkills: vi.fn(async () => SAMPLE_SKILLS),
      updateSessionSkills: vi.fn(async () => ({ activeSkills: [] })),
    });

    const harness = mountStrictHookHarness<SessionSkillsPopoverProps>(SessionSkillsPopover, {
      sessionId: null,
      initialSkills: SAMPLE_SKILLS,
    });
    expect(harness.getTree()).toBeNull();
    const initialHookCount = harness.hookCount();
    expect(initialHookCount).toBeGreaterThan(0);

    // 切换为活跃会话，Hook 数量与顺序必须完全一致
    harness.rerender({
      sessionId: 'sess-01',
      projectId: 'proj-01',
      workspacePath: '/repo',
      initialSkills: SAMPLE_SKILLS,
    });
    expect(harness.getTree()).not.toBeNull();
    expect(harness.hookCount()).toBe(initialHookCount);

    // 再切回无活跃会话，依然零 Hook 顺序违规
    harness.rerender({
      sessionId: null,
      initialSkills: SAMPLE_SKILLS,
    });
    expect(harness.getTree()).toBeNull();
    expect(harness.hookCount()).toBe(initialHookCount);

    harness.unmount();
  });

  it('正确渲染来源徽标（项目/全局/插件）、参考提示、Z-30 浮层与启用计数', () => {
    expect(resolveSkillScopeMeta('project').label).toBe('项目');
    expect(resolveSkillScopeMeta('user').label).toBe('全局');
    expect(resolveSkillScopeMeta('global').label).toBe('全局');
    expect(resolveSkillScopeMeta('plugin').label).toBe('插件');

    const html = renderToStaticMarkup(
      React.createElement(SessionSkillsPopover, {
        sessionId: 'sess-ssr',
        defaultOpen: true,
        initialSkills: SAMPLE_SKILLS,
      }),
    );

    expect(html).toContain('data-slot="session-skills-popover"');
    expect(html).toContain('data-slot="session-skills-trigger"');
    expect(html).toContain('data-slot="session-skills-dialog"');
    expect(html).toContain('z-[var(--z-popover)]');
    expect(html).toContain('go-doc');
    expect(html).toContain('ui-ux-pro-max');
    expect(html).toContain('apifox-cli');
    expect(html).toContain('项目');
    expect(html).toContain('全局');
    expect(html).toContain('插件');
    expect(html).toContain('data-slot="skill-references-badge"');
    expect(html).toContain('2/3');
  });

  it('展开 Popover 时按活跃会话拉取 listSkills 并广播浮层遮挡信号，关闭时恢复', async () => {
    const listSkills = vi.fn(async () => SAMPLE_SKILLS);
    mockClient({
      listSkills,
      updateSessionSkills: vi.fn(async () => ({ activeSkills: [] })),
    });

    const harness = mountStrictHookHarness<SessionSkillsPopoverProps>(SessionSkillsPopover, {
      sessionId: 'sess-open',
      projectId: 'proj-open',
      workspacePath: '/work/demo',
      initialSkills: SAMPLE_SKILLS,
    });

    expect(useUiStore.getState().popoverOpenCount).toBe(0);

    // 点击触发按钮展开弹层
    const trigger = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'session-skills-trigger',
    );
    expect(trigger).not.toBeNull();
    (trigger!.props.onClick as () => void)();
    harness.rerender();

    expect(useUiStore.getState().popoverOpenCount).toBe(1);
    expect(listSkills).toHaveBeenCalledWith({
      sessionId: 'sess-open',
      projectId: 'proj-open',
      workspacePath: '/work/demo',
    });

    // 关闭或卸载后必须释放遮挡计数
    harness.unmount();
    expect(useUiStore.getState().popoverOpenCount).toBe(0);
  });

  it('点击 Skill 开关仅增量发送单条变更名称，并按 activeSkills 快照回填最新启停态', async () => {
    const updatedAfterEnable: SkillInfo__Output[] = [
      SAMPLE_SKILLS[0],
      { ...SAMPLE_SKILLS[1], enabled: true },
      SAMPLE_SKILLS[2],
    ];
    const updatedAfterDisable: SkillInfo__Output[] = [
      { ...SAMPLE_SKILLS[1], enabled: true },
      SAMPLE_SKILLS[2],
    ];
    const updateSessionSkills = vi
      .fn()
      .mockResolvedValueOnce({ activeSkills: updatedAfterEnable })
      .mockResolvedValueOnce({ activeSkills: updatedAfterDisable });
    mockClient({
      listSkills: vi.fn(async () => SAMPLE_SKILLS),
      updateSessionSkills,
    });

    const harness = mountStrictHookHarness<SessionSkillsPopoverProps>(SessionSkillsPopover, {
      sessionId: 'sess-toggle',
      defaultOpen: true,
      initialSkills: SAMPLE_SKILLS,
    });

    const enableBtn = findElement(
      harness.getTree(),
      (el) =>
        el.props['data-slot'] === 'session-skill-toggle' &&
        el.props['data-skill-name'] === 'ui-ux-pro-max',
    );
    expect(enableBtn).not.toBeNull();
    expect(enableBtn!.props['aria-checked']).toBe(false);

    await (enableBtn!.props.onClick as () => Promise<void>)();
    harness.rerender();

    // 启用单个 Skill：绝不发送整份旧快照，仅发送本次启用的 1 条名称
    expect(updateSessionSkills).toHaveBeenCalledTimes(1);
    expect(updateSessionSkills).toHaveBeenNthCalledWith(1, {
      sessionId: 'sess-toggle',
      enabledSkillNames: ['ui-ux-pro-max'],
      disabledSkillNames: [],
    });

    const afterEnable = findElement(
      harness.getTree(),
      (el) =>
        el.props['data-slot'] === 'session-skill-toggle' &&
        el.props['data-skill-name'] === 'ui-ux-pro-max',
    );
    expect(afterEnable?.props['aria-checked']).toBe(true);
    expect(useUiStore.getState().toasts.some((t) => t.message.includes('ui-ux-pro-max'))).toBe(
      true,
    );

    // 停用单个 Skill：仅发送本次停用的 1 条名称
    const disableBtn = findElement(
      harness.getTree(),
      (el) =>
        el.props['data-slot'] === 'session-skill-toggle' &&
        el.props['data-skill-name'] === 'go-doc',
    );
    expect(disableBtn).not.toBeNull();
    expect(disableBtn!.props['aria-checked']).toBe(true);

    await (disableBtn!.props.onClick as () => Promise<void>)();
    harness.rerender();

    expect(updateSessionSkills).toHaveBeenCalledTimes(2);
    expect(updateSessionSkills).toHaveBeenNthCalledWith(2, {
      sessionId: 'sess-toggle',
      enabledSkillNames: [],
      disabledSkillNames: ['go-doc'],
    });

    const afterDisable = findElement(
      harness.getTree(),
      (el) =>
        el.props['data-slot'] === 'session-skill-toggle' &&
        el.props['data-skill-name'] === 'go-doc',
    );
    expect(afterDisable?.props['aria-checked']).toBe(false);

    // 验证纯函数快照回填逻辑
    const merged = applyActiveSkillsSnapshot(SAMPLE_SKILLS, [SAMPLE_SKILLS[0]]);
    expect(merged.map((s) => [s.name, s.enabled])).toEqual([
      ['go-doc', true],
      ['ui-ux-pro-max', false],
      ['apifox-cli', false],
    ]);

    harness.unmount();
  });

  it('快速切换会话时，旧会话迟到的加载与切换回包（成功或失败）不污染新会话列表与 busy 锁', async () => {
    const createDeferred = <T,>() => {
      let resolve!: (value: T) => void;
      let reject!: (reason?: unknown) => void;
      const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    };

    const skillsA: SkillInfo__Output[] = [
      {
        name: 'skill-a',
        description: 'A',
        scope: 'project',
        path: '/a/SKILL.md',
        enabled: false,
        hasReferences: false,
        sourcePluginId: '',
        sourceMarketId: '',
      },
    ];
    const skillsB: SkillInfo__Output[] = [
      {
        name: 'skill-b1',
        description: 'B1',
        scope: 'user',
        path: '/b1/SKILL.md',
        enabled: false,
        hasReferences: false,
        sourcePluginId: '',
        sourceMarketId: '',
      },
      {
        name: 'skill-b2',
        description: 'B2',
        scope: 'user',
        path: '/b2/SKILL.md',
        enabled: true,
        hasReferences: false,
        sourcePluginId: '',
        sourceMarketId: '',
      },
    ];

    const listADeferred = createDeferred<SkillInfo__Output[]>();
    const listBDeferred = createDeferred<SkillInfo__Output[]>();
    const toggleADeferred = createDeferred<{ activeSkills: SkillInfo__Output[] }>();
    const toggleBDeferred = createDeferred<{ activeSkills: SkillInfo__Output[] }>();

    const listSkills = vi.fn((input: { sessionId?: string }) =>
      input.sessionId === 'sess-a' ? listADeferred.promise : listBDeferred.promise,
    );
    const updateSessionSkills = vi.fn((input: { sessionId: string }) =>
      input.sessionId === 'sess-a' ? toggleADeferred.promise : toggleBDeferred.promise,
    );

    mockClient({ listSkills, updateSessionSkills });

    // 1. 测试 listSkills 跨会话竞态：sess-a 请求较慢，切到 sess-b 并先返回后，sess-a 迟到回包不得覆盖 sess-b
    const loadHarness = mountStrictHookHarness<SessionSkillsPopoverProps>(SessionSkillsPopover, {
      sessionId: 'sess-a',
      defaultOpen: true,
    });
    loadHarness.rerender({ sessionId: 'sess-b', defaultOpen: true });

    listBDeferred.resolve(skillsB);
    await Promise.resolve();
    await Promise.resolve();
    loadHarness.rerender();

    listADeferred.resolve(skillsA);
    await Promise.resolve();
    await Promise.resolve();
    loadHarness.rerender();

    const itemsAfterStaleLoad = findAllElements(
      loadHarness.getTree(),
      (el) => el.props['data-slot'] === 'session-skill-item',
    );
    expect(itemsAfterStaleLoad.map((el) => el.props['data-skill-name'])).toEqual([
      'skill-b1',
      'skill-b2',
    ]);
    loadHarness.unmount();

    // 2. 测试 updateSessionSkills 跨会话竞态：sess-a 迟到失败/finally 不得污染 sess-b 列表或释放 sess-b 的 busy 锁
    const toggleHarness = mountStrictHookHarness<SessionSkillsPopoverProps>(SessionSkillsPopover, {
      sessionId: 'sess-a',
      defaultOpen: true,
      initialSkills: skillsA,
    });
    const toggleA = findElement(
      toggleHarness.getTree(),
      (el) =>
        el.props['data-slot'] === 'session-skill-toggle' &&
        el.props['data-skill-name'] === 'skill-a',
    );
    const pendingToggleA = (toggleA!.props.onClick as () => Promise<void>)();

    // 切换到 sess-b 并立刻发起 skill-b1 切换（再 rerender 一次以刷出 useEffect 同步后的新会话列表）
    toggleHarness.rerender({
      sessionId: 'sess-b',
      defaultOpen: true,
      initialSkills: skillsB,
    });
    toggleHarness.rerender();
    const toggleB1 = findElement(
      toggleHarness.getTree(),
      (el) =>
        el.props['data-slot'] === 'session-skill-toggle' &&
        el.props['data-skill-name'] === 'skill-b1',
    );
    const pendingToggleB1 = (toggleB1!.props.onClick as () => Promise<void>)();
    toggleHarness.rerender();

    // 此时 sess-a 的旧请求延迟失败并触发 finally
    toggleADeferred.reject(new Error('[gRPC UNIMPLEMENTED] stale error from sess-a'));
    await pendingToggleA;
    toggleHarness.rerender();

    // 验证：sess-b 未被污染（未回滚为 skillsA、未进入只读降级、且 busy 锁仍有效）
    expect(
      findElement(
        toggleHarness.getTree(),
        (el) => el.props['data-slot'] === 'session-skills-readonly-banner',
      ),
    ).toBeNull();
    const toggleB2WhileBusy = findElement(
      toggleHarness.getTree(),
      (el) =>
        el.props['data-slot'] === 'session-skill-toggle' &&
        el.props['data-skill-name'] === 'skill-b2',
    );
    expect(toggleB2WhileBusy?.props.disabled).toBe(true);
    await (toggleB2WhileBusy!.props.onClick as () => Promise<void>)();
    // 若 busyRef 被旧会话提前释放，这里会触发第 3 次 updateSessionSkills 调用
    expect(updateSessionSkills).toHaveBeenCalledTimes(2);

    // sess-b 的请求正常完成后更新列表并释放锁
    toggleBDeferred.resolve({
      activeSkills: [{ ...skillsB[0], enabled: true }, skillsB[1]],
    });
    await pendingToggleB1;
    toggleHarness.rerender();

    const toggleB1After = findElement(
      toggleHarness.getTree(),
      (el) =>
        el.props['data-slot'] === 'session-skill-toggle' &&
        el.props['data-skill-name'] === 'skill-b1',
    );
    expect(toggleB1After?.props['aria-checked']).toBe(true);
    expect(toggleB1After?.props.disabled).toBe(false);

    toggleHarness.unmount();
  });

  it('仅匹配结构化 UNIMPLEMENTED（普通 HTTP 404 不误判只读降级），且切会话或刷新成功后重置只读态', async () => {
    expect(isSessionSkillsUnimplemented(new Error('[gRPC UNIMPLEMENTED] unknown method'))).toBe(
      true,
    );
    expect(isSessionSkillsUnimplemented(Object.assign(new Error('rpc failed'), { grpcCode: 12 }))).toBe(
      true,
    );
    expect(isSessionSkillsUnimplemented(Object.assign(new Error('rpc failed'), { code: 12 }))).toBe(
      true,
    );
    expect(
      isSessionSkillsUnimplemented(
        Object.assign(new Error('rpc failed'), { code: 'unimplemented' }),
      ),
    ).toBe(true);
    expect(
      isSessionSkillsUnimplemented(
        new Error(
          'Connect RPC verdor.core.v1.WorkspaceService/UpdateSessionSkills 失败 (HTTP 404): {"code":"unimplemented","message":"unknown method"}',
        ),
      ),
    ).toBe(true);
    expect(
      isSessionSkillsUnimplemented(new Error('unknown service verdor.core.v1.WorkspaceService')),
    ).toBe(true);

    // 普通 HTTP 404（例如会话不存在 not_found）与普通网络错误绝不误判为旧版 Daemon
    expect(
      isSessionSkillsUnimplemented(
        new Error(
          'Connect RPC verdor.core.v1.WorkspaceService/ListSkills 失败 (HTTP 404): {"code":"not_found","message":"session not found"}',
        ),
      ),
    ).toBe(false);
    expect(
      isSessionSkillsUnimplemented(
        new Error('Connect RPC verdor.core.v1.WorkspaceService/UpdateSessionSkills 失败 (HTTP 404)'),
      ),
    ).toBe(false);
    expect(isSessionSkillsUnimplemented(new Error('network timeout'))).toBe(false);

    // 1. 普通 HTTP 404 错误：保留热开关并展示错误提示，绝不进入持续只读降级
    const updateSessionSkills = vi
      .fn()
      .mockRejectedValueOnce(
        new Error(
          'Connect RPC verdor.core.v1.WorkspaceService/UpdateSessionSkills 失败 (HTTP 404): {"code":"not_found","message":"session not found"}',
        ),
      )
      .mockRejectedValueOnce(
        new Error('[gRPC UNIMPLEMENTED] UpdateSessionSkills not implemented'),
      );
    const listSkills = vi.fn(async () => SAMPLE_SKILLS);
    mockClient({ listSkills, updateSessionSkills });

    const harness = mountStrictHookHarness<SessionSkillsPopoverProps>(SessionSkillsPopover, {
      sessionId: 'sess-404',
      defaultOpen: true,
      initialSkills: SAMPLE_SKILLS,
    });

    const firstToggle = findAllElements(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'session-skill-toggle',
    )[0];
    await (firstToggle.props.onClick as () => Promise<void>)();
    harness.rerender();

    expect(
      findElement(
        harness.getTree(),
        (el) => el.props['data-slot'] === 'session-skills-readonly-banner',
      ),
    ).toBeNull();
    expect(
      findElement(harness.getTree(), (el) => el.props['data-slot'] === 'session-skills-error'),
    ).not.toBeNull();
    expect(
      findAllElements(
        harness.getTree(),
        (el) => el.props['data-slot'] === 'session-skill-toggle',
      ),
    ).toHaveLength(3);

    // 2. 真实 UNIMPLEMENTED：进入只读降级，隐藏热开关并展示只读横幅
    const toggleAgain = findAllElements(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'session-skill-toggle',
    )[0];
    await (toggleAgain.props.onClick as () => Promise<void>)();
    harness.rerender();

    expect(
      findAllElements(
        harness.getTree(),
        (el) => el.props['data-slot'] === 'session-skill-toggle',
      ),
    ).toHaveLength(0);
    expect(
      findElement(
        harness.getTree(),
        (el) => el.props['data-slot'] === 'session-skills-readonly-banner',
      ),
    ).not.toBeNull();

    // 3. 重新成功加载（点击刷新）时自动重置只读降级
    const refreshBtn = findElement(
      harness.getTree(),
      (el) => el.props['aria-label'] === '刷新技能列表',
    );
    expect(refreshBtn).not.toBeNull();
    await (refreshBtn!.props.onClick as () => Promise<void>)();
    harness.rerender();

    expect(
      findElement(
        harness.getTree(),
        (el) => el.props['data-slot'] === 'session-skills-readonly-banner',
      ),
    ).toBeNull();
    expect(
      findAllElements(
        harness.getTree(),
        (el) => el.props['data-slot'] === 'session-skill-toggle',
      ),
    ).toHaveLength(3);

    // 4. 再次进入只读降级后切换会话（effectiveSessionId 变化），自动重置只读降级
    updateSessionSkills.mockRejectedValueOnce(
      new Error('[gRPC UNIMPLEMENTED] UpdateSessionSkills not implemented'),
    );
    const toggleThird = findAllElements(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'session-skill-toggle',
    )[0];
    await (toggleThird.props.onClick as () => Promise<void>)();
    harness.rerender();
    expect(
      findElement(
        harness.getTree(),
        (el) => el.props['data-slot'] === 'session-skills-readonly-banner',
      ),
    ).not.toBeNull();

    harness.rerender({
      sessionId: 'sess-fresh',
      defaultOpen: true,
      initialSkills: SAMPLE_SKILLS,
    });
    harness.rerender();
    expect(
      findElement(
        harness.getTree(),
        (el) => el.props['data-slot'] === 'session-skills-readonly-banner',
      ),
    ).toBeNull();
    expect(
      findAllElements(
        harness.getTree(),
        (el) => el.props['data-slot'] === 'session-skill-toggle',
      ),
    ).toHaveLength(3);

    harness.unmount();
  });

  it('SessionContextStrip 对话态在虚拟项目与旧版 worktree 会话下不向 SessionSkillsPopover 透传冲突挂载路径', () => {
    const baseSession = {
      sessionId: 'sess-proj-1',
      title: '虚拟项目会话',
      workspaceRoot: '',
      effectiveCwd: '/Users/demo/.verdor/daemon/p/hash-1',
      worktreePath: '',
      worktreeBranch: '',
      harnessKind: 'HARNESS_KIND_BAMBOO' as const,
      harnessCapabilities: null,
      externalSessionId: '',
      instructionMeta: null,
      latestSeq: '1',
      activeTurnId: '',
      turnStatus: 'TURN_STATUS_COMPLETED' as const,
      createdUnixMs: '0',
      updatedUnixMs: '0',
      modelProvider: '',
      modelId: '',
      undoCount: 0,
      redoCount: 0,
      projectId: 'proj-virtual-1',
      projectHash: 'hash-1',
      mountedRepos: [],
      parentSessionId: '',
      subsessionDepth: 0,
      subsessionState: '',
      spawnPurpose: '',
      configOptions: [],
      tags: [],
      lastReadSeq: '0',
      pendingContextDeltaCount: 0,
      pinned: false,
      archivedUnixMs: '0',
      hasArchiveSnapshot: false,
      archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED' as const,
      forkedFromSessionId: '',
      providerId: 'bamboo',
      controlMode: 'SESSION_CONTROL_MODE_USER_STANDARD' as const,
      spawnedBySessionId: '',
      controlUpdatedUnixMs: '0',
      activeSegmentId: '0',
      segmentCount: 0,
      pendingContinuationId: '',
      continuationState: 'CONTINUATION_PHASE_UNSPECIFIED' as const,
    };

    // 1. 虚拟项目会话：即便 ComposerBar 传入了当前聚焦挂载仓路径，也不得作为 workspacePath 传给 SessionSkillsPopover
    useSessionStore.setState({
      activeSessionId: 'sess-proj-1',
      view: {
        ...useSessionStore.getState().view,
        session: baseSession,
      },
    });
    const stripHarness = mountStrictHookHarness<SessionContextStripProps>(SessionContextStrip, {
      mode: 'chat',
      sessionId: 'sess-proj-1',
      workspaceRoot: '/Users/demo/repos/VerdorDesktop',
    });
    const projectPopover = findElement(
      stripHarness.getTree(),
      (el) => el.type === SessionSkillsPopover,
    );
    expect(projectPopover).not.toBeNull();
    expect(projectPopover!.props.sessionId).toBe('sess-proj-1');
    expect(projectPopover!.props.projectId).toBe('proj-virtual-1');
    expect(projectPopover!.props.workspacePath).toBeUndefined();

    // 2. 旧版非虚拟项目会话（含 worktree）：必须回传 session.workspaceRoot，而非 worktree effectiveCwd
    useSessionStore.setState({
      activeSessionId: 'sess-legacy-wt',
      view: {
        ...useSessionStore.getState().view,
        session: {
          ...baseSession,
          sessionId: 'sess-legacy-wt',
          projectId: '',
          projectHash: '',
          workspaceRoot: '/Users/demo/repos/legacy-main',
          effectiveCwd: '/Users/demo/repos/legacy-main/.verdor/worktrees/feat-x',
          worktreePath: '/Users/demo/repos/legacy-main/.verdor/worktrees/feat-x',
          worktreeBranch: 'feat-x',
        },
      },
    });
    stripHarness.rerender({
      mode: 'chat',
      sessionId: 'sess-legacy-wt',
      workspaceRoot: '/Users/demo/repos/legacy-main/.verdor/worktrees/feat-x',
    });
    const legacyPopover = findElement(
      stripHarness.getTree(),
      (el) => el.type === SessionSkillsPopover,
    );
    expect(legacyPopover).not.toBeNull();
    expect(legacyPopover!.props.sessionId).toBe('sess-legacy-wt');
    expect(legacyPopover!.props.projectId).toBeUndefined();
    expect(legacyPopover!.props.workspacePath).toBe('/Users/demo/repos/legacy-main');

    // 3. storeSession 尚未同步切换到新 sessionId 时，绝不泄露旧会话的 projectId 或 workspacePath
    stripHarness.rerender({
      mode: 'chat',
      sessionId: 'sess-other',
      workspaceRoot: '/Users/demo/repos/stale-focus',
    });
    const mismatchPopover = findElement(
      stripHarness.getTree(),
      (el) => el.type === SessionSkillsPopover,
    );
    expect(mismatchPopover).not.toBeNull();
    expect(mismatchPopover!.props.sessionId).toBe('sess-other');
    expect(mismatchPopover!.props.projectId).toBeUndefined();
    expect(mismatchPopover!.props.workspacePath).toBeUndefined();

    stripHarness.unmount();
  });

  it('SessionSkillsPopover 在 propSessionId 与 storeSession.sessionId 不一致时不读取旧会话元数据', async () => {
    const listSkills = vi.fn(async () => SAMPLE_SKILLS);
    mockClient({
      listSkills,
      updateSessionSkills: vi.fn(async () => ({ activeSkills: [] })),
    });

    useSessionStore.setState({
      activeSessionId: 'sess-old',
      view: {
        ...useSessionStore.getState().view,
        session: {
          sessionId: 'sess-old',
          title: '旧会话',
          workspaceRoot: '/stale/workspace',
          effectiveCwd: '/stale/workspace',
          worktreePath: '',
          worktreeBranch: '',
          harnessKind: 'HARNESS_KIND_BAMBOO',
          harnessCapabilities: null,
          externalSessionId: '',
          instructionMeta: null,
          latestSeq: '1',
          activeTurnId: '',
          turnStatus: 'TURN_STATUS_COMPLETED',
          createdUnixMs: '0',
          updatedUnixMs: '0',
          modelProvider: '',
          modelId: '',
          undoCount: 0,
          redoCount: 0,
          projectId: 'proj-old',
          projectHash: '',
          mountedRepos: [],
          parentSessionId: '',
          subsessionDepth: 0,
          subsessionState: '',
          spawnPurpose: '',
          configOptions: [],
          tags: [],
          lastReadSeq: '0',
          pendingContextDeltaCount: 0,
          pinned: false,
          archivedUnixMs: '0',
          hasArchiveSnapshot: false,
          archiveWorktreeState: 'ARCHIVE_WORKTREE_STATE_UNSPECIFIED',
          forkedFromSessionId: '',
          providerId: 'bamboo',
          controlMode: 'SESSION_CONTROL_MODE_USER_STANDARD',
          spawnedBySessionId: '',
          controlUpdatedUnixMs: '0',
          activeSegmentId: '0',
          segmentCount: 0,
          pendingContinuationId: '',
          continuationState: 'CONTINUATION_PHASE_UNSPECIFIED',
        },
      },
    });

    const harness = mountStrictHookHarness<SessionSkillsPopoverProps>(SessionSkillsPopover, {
      sessionId: 'sess-new',
      defaultOpen: true,
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(listSkills).toHaveBeenCalledWith({
      sessionId: 'sess-new',
      projectId: undefined,
      workspacePath: undefined,
    });

    harness.unmount();
  });

  it('useWorkspaceStore 支持 0 仓库欢迎态与多仓预选汇聚加载可用技能，并支持建会后应用预选技能', async () => {
    const listSkills = vi.fn(async (input: string | { sessionId?: string }) => {
      if (input === '') {
        return [SAMPLE_SKILLS[1], SAMPLE_SKILLS[2]];
      }
      if (input === '/repo-a') {
        return [SAMPLE_SKILLS[0], SAMPLE_SKILLS[1]];
      }
      if (input === '/repo-b') {
        return [
          {
            name: 'rust-doc',
            description: 'Rust 文档规范',
            scope: 'project',
            path: '/repo-b/.agents/skills/rust-doc/SKILL.md',
            enabled: true,
            hasReferences: false,
            sourcePluginId: '',
            sourceMarketId: '',
          },
          SAMPLE_SKILLS[0],
        ];
      }
      return SAMPLE_SKILLS;
    });
    const updateSessionSkills = vi.fn(async () => ({ activeSkills: [SAMPLE_SKILLS[0]] }));
    mockClient({ listSkills, updateSessionSkills });

    // 1. 0 挂载欢迎态：空工作区依然拉取全局与插件技能
    const globalList = await useWorkspaceStore.getState().loadSkills('');
    expect(listSkills).toHaveBeenCalledWith('');
    expect(globalList.map((s) => s.name)).toEqual(['ui-ux-pro-max', 'apifox-cli']);
    expect(useWorkspaceStore.getState().skills.map((s) => s.name)).toEqual([
      'ui-ux-pro-max',
      'apifox-cli',
    ]);

    // 2. 多仓预选欢迎态：跨仓库汇聚去重并按名称排序
    const draftMerged = await useWorkspaceStore
      .getState()
      .loadDraftSkills(['/repo-a', '/repo-b', '/repo-a']);
    expect(draftMerged.map((s) => s.name)).toEqual(['go-doc', 'rust-doc', 'ui-ux-pro-max']);
    expect(useWorkspaceStore.getState().skillsLoading).toBe(false);

    // 3. 建会后应用欢迎态预选技能：仅启用选中项并禁用其余已知技能
    await applyDraftSkillSelection(
      'sess-created',
      ['go-doc'],
      ['go-doc', 'rust-doc', 'ui-ux-pro-max'],
    );
    expect(updateSessionSkills).toHaveBeenCalledWith({
      sessionId: 'sess-created',
      enabledSkillNames: ['go-doc'],
      disabledSkillNames: ['rust-doc', 'ui-ux-pro-max'],
    });
  });
});

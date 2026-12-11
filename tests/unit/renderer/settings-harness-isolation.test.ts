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
import {
  normalizeHarnessInfo,
  type HarnessConfigSummary__Output,
  type HarnessInfo__Output,
} from '@shared/types/index';
import {
  HarnessIsolationPanel,
  isHarnessConfigUpdateUnimplemented,
  type HarnessIsolationPanelProps,
} from '@/features/harness-config';
import { HarnessesModelsSection } from '@/features/settings';
import { setVerdorClientForTests } from '@/platform/runtime';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 轻量渲染与交互测试辅助
// ==============================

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
  return findElement(el.props?.children as React.ReactNode, predicate);
}

function mountPanelHarness(props: HarnessIsolationPanelProps) {
  const slots: HookSlot[] = [];
  let mounted = false;
  let currentProps = props;
  let lastTree: React.ReactNode = null;
  const pendingEffects: Array<{ idx: number; effect: () => void | (() => void) }> = [];

  const render = (nextProps?: HarnessIsolationPanelProps) => {
    if (nextProps) currentProps = nextProps;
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
        throw new Error(`Hook order mismatch at ${idx}`);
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
    };

    try {
      lastTree = HarnessIsolationPanel(currentProps) as React.ReactNode;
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

  render(props);
  return {
    getTree: () => lastTree,
    rerender: (nextProps?: HarnessIsolationPanelProps) => render(nextProps),
    unmount: () => {
      for (const slot of slots) {
        if (slot.kind === 'effect' && typeof slot.cleanup === 'function') {
          slot.cleanup();
        }
      }
    },
  };
}

// ==============================
// 样本数据
// ==============================

const SAMPLE_HARNESSES: HarnessInfo__Output[] = [
  normalizeHarnessInfo({
    kind: 'HARNESS_KIND_BAMBOO',
    id: 'bamboo',
    displayName: 'Bamboo (幽篁原生)',
    available: true,
    version: '0.2.0',
    unavailableReason: '',
    protocol: 'native',
    capabilities: {
      supportsSteer: true,
      supportsFollowUp: true,
      supportsApprovalRewrite: true,
      supportsCheckpointUndo: true,
      usesCoreModelCatalog: true,
      supportsSessionResume: true,
      supportsStreaming: true,
      supportsToolApproval: true,
      supportsSkillIsolation: true,
      supportsMcpOverride: true,
      supportsSessionFork: true,
      supportsQueueControl: true,
      supportsStructuredUiPrompt: true,
      supportsConversationRollback: false,
    },
  }),
  normalizeHarnessInfo({
    kind: 'HARNESS_KIND_ANTIGRAVITY',
    id: 'antigravity',
    displayName: 'Antigravity',
    available: true,
    version: '1.2.0',
    unavailableReason: '',
    protocol: 'acp',
    capabilities: {
      supportsSteer: false,
      supportsFollowUp: true,
      supportsApprovalRewrite: false,
      supportsCheckpointUndo: false,
      usesCoreModelCatalog: false,
      supportsSessionResume: true,
      supportsStreaming: true,
      supportsToolApproval: true,
      supportsSkillIsolation: true,
      supportsMcpOverride: true,
      supportsSessionFork: false,
      supportsQueueControl: false,
      supportsStructuredUiPrompt: false,
      supportsConversationRollback: false,
    },
  }),
  normalizeHarnessInfo({
    kind: 'HARNESS_KIND_ACP',
    id: 'acp-custom',
    displayName: 'Generic ACP',
    available: true,
    version: '0.9.0',
    unavailableReason: '',
    protocol: 'acp',
    capabilities: {
      supportsSteer: false,
      supportsFollowUp: false,
      supportsApprovalRewrite: false,
      supportsCheckpointUndo: false,
      usesCoreModelCatalog: false,
      supportsSessionResume: false,
      supportsStreaming: true,
      supportsToolApproval: true,
      supportsSkillIsolation: false,
      supportsMcpOverride: true,
      supportsSessionFork: false,
      supportsQueueControl: false,
      supportsStructuredUiPrompt: false,
      supportsConversationRollback: false,
    },
  }),
];

const INITIAL_CONFIGS: HarnessConfigSummary__Output[] = [
  {
    kind: 'HARNESS_KIND_ANTIGRAVITY',
    enabled: true,
    binaryPath: '',
    defaultPermissionMode: '',
    injectVerdorApi: false,
    options: {},
    isolationMode: 'HARNESS_ISOLATION_MODE_VERDOR_MANAGED',
    providerId: 'antigravity',
  },
];

afterEach(() => {
  hookBridge.current = null;
  vi.restoreAllMocks();
  setVerdorClientForTests(null);
  useUiStore.getState().reset();
  useConnectionStore.setState((prev) => ({
    ...prev,
    connection: {
      ...prev.connection,
      harnesses: [],
    },
  }));
});

describe('HarnessesModelsSection & HarnessIsolationPanel (Wave 2A)', () => {
  it('HarnessesModelsSection 诚实标注 supportsSkillIsolation / supportsMcpOverride 与配置模式选项', () => {
    useConnectionStore.setState((prev) => ({
      ...prev,
      connection: {
        ...prev.connection,
        harnesses: SAMPLE_HARNESSES,
      },
    }));

    const html = renderToStaticMarkup(React.createElement(HarnessesModelsSection));

    expect(html).toContain('data-slot="harness-isolation-panel"');
    expect(html).toContain('Verdor 托管接管（默认）');
    expect(html).toContain('透传引擎原有配置');
    expect(html).toContain('屏蔽引擎自带全局 Skill/MCP，统一使用 Verdor 托管能力，保留原登录认证');
    expect(html).toContain('支持 Skill 隔离');
    expect(html).toContain('暂不支持完整 Skill 隔离');
    expect(html).toContain('支持 MCP 聚合接管');
    expect(html).toContain('幽篁原生 · 默认托管');
  });

  it('切换外部 Harness 配置模式时调用 updateHarnessConfig 持久化并反馈已保存与 Toast', async () => {
    const updateHarnessConfig = vi.fn(async () => ({
      kind: 'HARNESS_KIND_ANTIGRAVITY' as const,
      enabled: true,
      binaryPath: '',
      defaultPermissionMode: '',
      injectVerdorApi: false,
      options: {},
      isolationMode: 'HARNESS_ISOLATION_MODE_PASSTHROUGH' as const,
    }));
    setVerdorClientForTests({ updateHarnessConfig } as unknown as VerdorClient);

    const harness = mountPanelHarness({
      harnesses: SAMPLE_HARNESSES,
      initialHarnessConfigs: INITIAL_CONFIGS,
    });

    const agyRow = findElement(
      harness.getTree(),
      (el) =>
        el.props['data-slot'] === 'harness-isolation-row' &&
        el.props['data-harness-kind'] === 'HARNESS_KIND_ANTIGRAVITY',
    );
    expect(agyRow).not.toBeNull();

    const passthroughBtn = findElement(
      agyRow,
      (el) =>
        el.props['data-slot'] === 'isolation-mode-option' &&
        el.props['data-mode'] === 'passthrough',
    );
    expect(passthroughBtn).not.toBeNull();
    expect(passthroughBtn!.props['aria-checked']).toBe(false);

    await (passthroughBtn!.props.onClick as () => Promise<void>)();
    harness.rerender();

    expect(updateHarnessConfig).toHaveBeenCalledTimes(1);
    expect(updateHarnessConfig).toHaveBeenCalledWith({
      kind: 'HARNESS_KIND_ANTIGRAVITY',
      isolationMode: 'passthrough',
    });

    const updatedRow = findElement(
      harness.getTree(),
      (el) =>
        el.props['data-slot'] === 'harness-isolation-row' &&
        el.props['data-harness-kind'] === 'HARNESS_KIND_ANTIGRAVITY',
    );
    const passthroughAfter = findElement(
      updatedRow,
      (el) =>
        el.props['data-slot'] === 'isolation-mode-option' &&
        el.props['data-mode'] === 'passthrough',
    );
    expect(passthroughAfter?.props['aria-checked']).toBe(true);
    expect(
      findElement(updatedRow, (el) => el.props['data-slot'] === 'harness-isolation-saved'),
    ).not.toBeNull();
    expect(
      useUiStore.getState().toasts.some((t) => t.message.includes('透传引擎原有配置')),
    ).toBe(true);

    harness.unmount();
  });

  it('旧版守护进程返回 UNIMPLEMENTED 时回滚配置模式并展示只读提示', async () => {
    expect(
      isHarnessConfigUpdateUnimplemented(new Error('[gRPC UNIMPLEMENTED] UpdateHarnessConfig')),
    ).toBe(true);

    const updateHarnessConfig = vi.fn(async () => {
      throw new Error('UNIMPLEMENTED: ConfigService.UpdateHarnessConfig');
    });
    setVerdorClientForTests({ updateHarnessConfig } as unknown as VerdorClient);

    const harness = mountPanelHarness({
      harnesses: SAMPLE_HARNESSES,
      initialHarnessConfigs: INITIAL_CONFIGS,
    });

    const agyRow = findElement(
      harness.getTree(),
      (el) =>
        el.props['data-slot'] === 'harness-isolation-row' &&
        el.props['data-harness-kind'] === 'HARNESS_KIND_ANTIGRAVITY',
    );
    const passthroughBtn = findElement(
      agyRow,
      (el) =>
        el.props['data-slot'] === 'isolation-mode-option' &&
        el.props['data-mode'] === 'passthrough',
    );
    await (passthroughBtn!.props.onClick as () => Promise<void>)();
    harness.rerender();

    // 应回滚回 verdor_managed 并显示只读降级提示
    const updatedRow = findElement(
      harness.getTree(),
      (el) =>
        el.props['data-slot'] === 'harness-isolation-row' &&
        el.props['data-harness-kind'] === 'HARNESS_KIND_ANTIGRAVITY',
    );
    const managedAfter = findElement(
      updatedRow,
      (el) =>
        el.props['data-slot'] === 'isolation-mode-option' &&
        el.props['data-mode'] === 'verdor_managed',
    );
    expect(managedAfter?.props['aria-checked']).toBe(true);
    expect(
      findElement(
        harness.getTree(),
        (el) => el.props['data-slot'] === 'harness-isolation-unsupported',
      ),
    ).not.toBeNull();

    harness.unmount();
  });

  it('旧版 Daemon 忽略 isolationMode（返回 UNSPECIFIED 或空）时不误报已保存，给出降级提示并回滚展示态', async () => {
    const updateHarnessConfig = vi.fn(async () => ({
      kind: 'HARNESS_KIND_ANTIGRAVITY' as const,
      enabled: true,
      binaryPath: '',
      defaultPermissionMode: '',
      injectVerdorApi: false,
      options: {},
      isolationMode: 'HARNESS_ISOLATION_MODE_UNSPECIFIED' as const,
    }));
    setVerdorClientForTests({ updateHarnessConfig } as unknown as VerdorClient);

    const harness = mountPanelHarness({
      harnesses: SAMPLE_HARNESSES,
      initialHarnessConfigs: INITIAL_CONFIGS,
    });

    const agyRow = findElement(
      harness.getTree(),
      (el) =>
        el.props['data-slot'] === 'harness-isolation-row' &&
        el.props['data-harness-kind'] === 'HARNESS_KIND_ANTIGRAVITY',
    );
    const passthroughBtn = findElement(
      agyRow,
      (el) =>
        el.props['data-slot'] === 'isolation-mode-option' &&
        el.props['data-mode'] === 'passthrough',
    );
    await (passthroughBtn!.props.onClick as () => Promise<void>)();
    harness.rerender();

    // 1. 展示态回滚回 verdor_managed
    const updatedRow = findElement(
      harness.getTree(),
      (el) =>
        el.props['data-slot'] === 'harness-isolation-row' &&
        el.props['data-harness-kind'] === 'HARNESS_KIND_ANTIGRAVITY',
    );
    const managedAfter = findElement(
      updatedRow,
      (el) =>
        el.props['data-slot'] === 'isolation-mode-option' &&
        el.props['data-mode'] === 'verdor_managed',
    );
    expect(managedAfter?.props['aria-checked']).toBe(true);

    // 2. 绝不误报「已保存」且绝不弹出切换成功 Toast
    expect(
      findElement(updatedRow, (el) => el.props['data-slot'] === 'harness-isolation-saved'),
    ).toBeNull();
    expect(useUiStore.getState().toasts).toHaveLength(0);

    // 3. 展示清晰降级提示「当前 Daemon 版本不支持保存隔离模式配置」
    const unsupportedBanner = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'harness-isolation-unsupported',
    );
    expect(unsupportedBanner).not.toBeNull();
    expect(String(unsupportedBanner?.props.children)).toContain(
      '当前 Daemon 版本不支持保存隔离模式配置',
    );

    harness.unmount();
  });
});

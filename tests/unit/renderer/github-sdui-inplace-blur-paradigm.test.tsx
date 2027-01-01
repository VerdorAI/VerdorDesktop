// @vitest-environment node
/**
 * GitHub 插件 / SDUI 全链路纯原地高斯模糊切换范式回归测试：
 * - 验证 `SduiFilePreviewNode`、`SduiDeviceAuthCardNode`、`SduiTableNode`、`SduiNode`（`collapsible` / `tabs`）
 *   在路径/模式/认证状态/排序/展开切换时均触发纯原地 WAAPI 高斯模糊（`yPx = 0` 零 `transform`、`<= 3.5px`、`filter: 'none'` 末帧清理）；
 * - 核验插件 SDUI 层与槽位壳层不存在残余非零 `yPx` 位移过渡参数，守住默认原地高斯模糊标准范式（`spec/0008` / `spec/0020`）。
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PluginViewNodeDto } from '@shared/types/index';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useId: (() => (hookBridge.current ? ':test-inplace-blur-id:' : actual.useId())) as typeof actual.useId,
    useState: ((...a: Parameters<typeof actual.useState>) =>
      hookBridge.current ? hookBridge.current.useState(...a) : actual.useState(...a)) as typeof actual.useState,
    useMemo: ((...a: Parameters<typeof actual.useMemo>) =>
      hookBridge.current ? hookBridge.current.useMemo(...a) : actual.useMemo(...a)) as typeof actual.useMemo,
    useCallback: ((...a: Parameters<typeof actual.useCallback>) =>
      hookBridge.current ? hookBridge.current.useCallback(...a) : actual.useCallback(...a)) as typeof actual.useCallback,
    useRef: ((...a: Parameters<typeof actual.useRef>) =>
      hookBridge.current ? hookBridge.current.useRef(...a) : actual.useRef(...a)) as typeof actual.useRef,
    useEffect: ((...a: Parameters<typeof actual.useEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useEffect(...a)) as typeof actual.useEffect,
    useLayoutEffect: ((...a: Parameters<typeof actual.useLayoutEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...a) : actual.useLayoutEffect(...a)) as typeof actual.useLayoutEffect,
    useContext: ((...a: Parameters<typeof actual.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...a) : actual.useContext(...a)) as typeof actual.useContext,
    useSyncExternalStore: ((
      sub: Parameters<typeof actual.useSyncExternalStore>[0],
      getSnap: () => unknown,
      getServer?: () => unknown,
    ) =>
      hookBridge.current ? getSnap() : actual.useSyncExternalStore(sub, getSnap, getServer)) as typeof actual.useSyncExternalStore,
  };
  return { ...wrapped, default: wrapped };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (s: unknown) => unknown) =>
      selector ? selector(store.getState()) : store.getState();
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import { SduiDeviceAuthCardNode } from '@/features/plugins/sdui/primitives/SduiDeviceAuthCardNode';
import { SduiFilePreviewNode } from '@/features/plugins/sdui/primitives/SduiFilePreviewNode';
import { SduiBlurReveal } from '@/features/plugins/sdui/primitives/SduiBlurTransition';
import { SduiNode } from '@/features/plugins/sdui/SduiNode';
import { SduiTableNode } from '@/features/plugins/sdui/SduiTableNode';
import { useUiStore } from '@/stores/ui.store';

interface AnimateCall {
  readonly keyframes: Keyframe[];
  readonly options: KeyframeAnimationOptions;
}

function attachAnimateToElement(el: React.ReactElement | null) {
  const calls: AnimateCall[] = [];
  const cancel = vi.fn();
  const fakeNode = {
    animate: (keyframes: Keyframe[], options: KeyframeAnimationOptions) => {
      calls.push({ keyframes, options });
      return { cancel };
    },
  };
  const propsRef = (el as React.ReactElement<{ ref?: React.RefObject<unknown> }> | null)?.props?.ref;
  if (propsRef && typeof propsRef === 'object' && 'current' in propsRef) {
    (propsRef as { current: unknown }).current = fakeNode;
  }
  return { calls, cancel };
}

function expectInPlaceBlur(call: AnimateCall | undefined) {
  expect(call).toBeDefined();
  const [startFrame, endFrame] = call!.keyframes;
  expect(startFrame?.filter).toMatch(/^blur\((?:[0-2](?:\.\d+)?|3(?:\.[0-5])?)px\)$/);
  expect(endFrame?.filter).toBe('none');
  expect(startFrame?.transform).toBeUndefined();
  expect(endFrame?.transform).toBeUndefined();
  expect(Number(call!.options.duration)).toBeLessThanOrEqual(300);
  expect(call!.options.fill).toBeUndefined();
}

function makeNode(partial: Partial<PluginViewNodeDto> & { id: string; kind: string }): PluginViewNodeDto {
  return {
    id: partial.id,
    kind: partial.kind,
    label: partial.label ?? '',
    text: partial.text ?? '',
    tone: partial.tone ?? 'default',
    surface: partial.surface ?? 'base',
    visibleWhen: partial.visibleWhen ?? '',
    disabledWhen: partial.disabledWhen ?? '',
    stateKey: partial.stateKey ?? '',
    actionId: partial.actionId ?? '',
    actionKind: partial.actionKind ?? '',
    actionPayloadJson: partial.actionPayloadJson ?? '',
    propsJson: partial.propsJson ?? '{}',
    clientOnly: partial.clientOnly ?? false,
    linkTargetId: partial.linkTargetId ?? '',
    optimisticSheetJson: partial.optimisticSheetJson ?? '',
    dataKey: partial.dataKey ?? '',
    children: partial.children ?? [],
  };
}

function collectTsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectTsxFiles(full));
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      out.push(full);
    }
  }
  return out;
}

describe('GitHub 插件 / SDUI 纯原地高斯模糊切换标准范式', () => {
  beforeEach(() => {
    useUiStore.setState({ resolvedMotionMode: 'full', isWindowVisible: true });
  });

  afterEach(() => {
    hookBridge.current = null;
    vi.restoreAllMocks();
  });

  it('SduiFilePreviewNode：切换预览文件或 Markdown 渲染模式触发纯原地高斯模糊（零位移）', () => {
    const node = makeNode({ id: 'preview-1', kind: 'file_preview' });
    const initialProps: Record<string, unknown> = {
      path: 'src/a.ts',
      language: 'ts',
      content: 'const a = 1;',
    };
    const harness = mountHookHarness(hookBridge, SduiFilePreviewNode, {
      node,
      props: initialProps,
      state: {},
      onStateChange: vi.fn(),
      onAction: vi.fn(),
    });
    const scrollEl = findElement(
      harness.getTree(),
      (e) => e.type === 'div' && typeof e.props.className === 'string' && e.props.className.includes('overflow-auto'),
    );
    const { calls } = attachAnimateToElement(scrollEl);
    expect(calls).toHaveLength(0);

    harness.rerender({
      node,
      props: { path: 'README.md', language: 'markdown', content: '# Title', renderAs: 'markdown' },
      state: {},
      onStateChange: vi.fn(),
      onAction: vi.fn(),
    });
    expect(calls).toHaveLength(1);
    expectInPlaceBlur(calls[0]);
    harness.unmount();
  });

  it('SduiDeviceAuthCardNode：设备码授权状态流转走纯原地模糊，展开令牌面板使用 yPx=0 柔焦入场', () => {
    const node = makeNode({ id: 'auth-1', kind: 'device_auth_card', label: 'GitHub' });
    const baseProps: Record<string, unknown> = {
      status: 'idle',
      savePatActionId: 'save_pat',
      startActionId: 'start_auth',
    };
    const harness = mountHookHarness(hookBridge, SduiDeviceAuthCardNode, {
      node,
      props: baseProps,
      state: {},
      onStateChange: vi.fn(),
      onAction: vi.fn(),
    });
    const bodyEl = findElement(
      harness.getTree(),
      (e) => e.props['data-slot'] === 'sdui-device-auth-body',
    );
    const { calls } = attachAnimateToElement(bodyEl);
    expect(calls).toHaveLength(0);

    harness.rerender({
      node,
      props: { ...baseProps, status: 'pending', userCode: 'ABCD-1234', verificationUri: 'https://github.com/login/device' },
      state: {},
      onStateChange: vi.fn(),
      onAction: vi.fn(),
    });
    expect(calls).toHaveLength(1);
    expectInPlaceBlur(calls[0]);

    const patToggle = findElement(
      harness.getTree(),
      (e) => e.props['data-sdui-pat-toggle'] === 'true',
    );
    expect(patToggle).not.toBeNull();
    (patToggle!.props.onClick as () => void)();
    harness.rerender();

    const patReveal = findElement(
      harness.getTree(),
      (e) => e.type === SduiBlurReveal && e.props.animateOnMount === true,
    );
    expect(patReveal).not.toBeNull();
    expect(patReveal!.props.yPx).toBe(0);
    harness.unmount();
  });

  it('SduiTableNode 与 SduiNode(collapsible)：排序与折叠展开均采用纯原地高斯模糊', () => {
    const tableNode = makeNode({ id: 'tbl-1', kind: 'table' });
    const tableHarness = mountHookHarness(hookBridge, SduiTableNode, {
      node: tableNode,
      props: {
        columns: [{ key: 'name', label: '名称' }],
        rows: [{ id: '1', name: 'Beta' }, { id: '2', name: 'Alpha' }],
      },
      state: {},
      onStateChange: vi.fn(),
      onAction: vi.fn(),
    });
    const tableWrap = findElement(
      tableHarness.getTree(),
      (e) => e.type === 'div' && typeof e.props.className === 'string' && e.props.className.includes('overflow-x-auto'),
    );
    const { calls } = attachAnimateToElement(tableWrap);
    const sortBtn = findElement(tableHarness.getTree(), (e) => e.type === 'button');
    (sortBtn!.props.onClick as () => void)();
    tableHarness.rerender();
    expect(calls).toHaveLength(1);
    expectInPlaceBlur(calls[0]);
    tableHarness.unmount();

    const collapsibleNode = makeNode({
      id: 'col-1',
      kind: 'collapsible',
      label: '详情',
      children: [makeNode({ id: 'txt-1', kind: 'text', text: '展开内容' })],
    });
    const colHarness = mountHookHarness(hookBridge, SduiNode, {
      node: collapsibleNode,
      state: {},
      onStateChange: vi.fn(),
      onAction: vi.fn(),
    });
    const reveal = findElement(colHarness.getTree(), (e) => e.type === SduiBlurReveal);
    expect(reveal).not.toBeNull();
    expect(reveal!.props.animateOnMount).toBe(true);
    expect(reveal!.props.yPx).toBe(0);
    colHarness.unmount();
  });

  it('插件 SDUI 层与右侧插件槽位全量守住纯原地高斯模糊契约（零非零 yPx 位移残余）', () => {
    const repoRoot = path.resolve(__dirname, '../../..');
    const files = [
      ...collectTsxFiles(path.join(repoRoot, 'src/renderer/features/plugins')),
      path.join(repoRoot, 'src/renderer/features/right-side/RightPluginSlotPane.tsx'),
    ];
    const violations: string[] = [];
    const nonZeroYPxRe = /\byPx\s*(?::|=|\{)\s*\{?\s*-?[1-9]\d*(?:\.\d+)?/;
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf-8');
      const lines = content.split('\n');
      lines.forEach((line, idx) => {
        if (nonZeroYPxRe.test(line)) {
          violations.push(`${path.relative(repoRoot, file)}:${idx + 1}: ${line.trim()}`);
        }
      });
    }
    expect(violations).toEqual([]);
  });
});

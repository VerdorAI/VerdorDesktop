// @vitest-environment node
/**
 * `SegmentedControl` 平铺自适应态（`tone="flat"` + `layout="adaptive"`）与 SDUI 适配单元测试。
 *
 * @remarks
 * 验证无外层包裹（避免盒内套盒）、保持同源连贯 Hover 滑板与 `SPRING_VELVET_CARD` 弹簧动效，
 * 以及 `SduiSegmentedNode` / `SduiNode(tabs)` / `PluginWindowSduiRenderer(segmented)` 适配契约。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PluginViewDocumentDto, PluginViewNodeDto } from '@shared/types/index';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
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

import { SegmentedControl } from '@/components/ui/segmented-control';
import { SduiNode } from '@/features/plugins/sdui/SduiNode';
import { SPRING_VELVET_CARD, TRANSITION_INSTANT } from '@/lib/motion';
import { PluginWindowSduiRenderer } from '@/plugin-window-host/PluginWindowSduiRenderer';
import { resolvePluginWindowStrings } from '@/plugin-window-host/strings';
import { useUiStore } from '@/stores/ui.store';

function makeNode(overrides: Partial<PluginViewNodeDto> = {}): PluginViewNodeDto {
  return {
    id: 'n1',
    kind: 'segmented',
    label: '',
    text: '',
    stateKey: 'tab',
    clientOnly: true,
    actionId: '',
    actionKind: '',
    actionPayloadJson: '',
    tone: 'default',
    surface: 'base',
    visibleWhen: '',
    disabledWhen: '',
    propsJson: '{}',
    linkTargetId: '',
    optimisticSheetJson: '',
    dataKey: '',
    children: [],
    ...overrides,
  };
}

describe('SegmentedControl 平铺自适应态与 SDUI 适配', () => {
  afterEach(() => {
    hookBridge.current = null;
    vi.unstubAllGlobals();
  });

  it('tone="flat" + layout="adaptive" 去除外框包裹、平铺自适应并保留滑板与弹簧动效', () => {
    vi.stubGlobal('window', new EventTarget());
    useUiStore.setState({ resolvedMotionMode: 'full', isWindowVisible: true });

    const options = [
      { value: 'overview', label: '概览', dataSlot: 'opt-overview' },
      { value: 'changes', label: '变更', dataSlot: 'opt-changes' },
      { value: 'checks', label: '检查', dataSlot: 'opt-checks' },
    ] as const;

    const html = renderToStaticMarkup(
      React.createElement(SegmentedControl, {
        tone: 'flat',
        layout: 'adaptive',
        value: 'overview',
        options,
        onChange: () => {},
        ariaLabel: '详情页签',
      }),
    );

    expect(html).toContain('data-tone="flat"');
    expect(html).toContain('data-layout="adaptive"');
    expect(html).toContain('bg-transparent p-0');
    expect(html).toContain('flex w-full min-w-0 flex-wrap items-center');
    expect(html).toContain('flex-auto min-w-0');
    expect(html).not.toContain('bg-muted/75');
    expect(html).toContain('data-slot="segmented-hover-plate"');

    // 验证内部丝绒弹簧 Active 滑块动效与包裹态完全一致
    const rects: Record<string, { left: number; width: number }> = {
      overview: { left: 0, width: 64 },
      changes: { left: 66, width: 64 },
      checks: { left: 132, width: 64 },
    };
    const mounted = mountHookHarness(hookBridge, SegmentedControl, {
      tone: 'flat',
      layout: 'adaptive',
      value: 'overview',
      options,
      onChange: () => {},
      ariaLabel: '详情页签',
    });

    const attachRefs = () => {
      const tree = mounted.getTree();
      for (const opt of options) {
        const btn = findElement(tree, (el) => el.props['data-slot'] === opt.dataSlot);
        const refFn = btn?.props.ref as ((node: unknown) => void) | undefined;
        refFn?.({
          offsetLeft: rects[opt.value].left,
          offsetTop: 0,
          offsetWidth: rects[opt.value].width,
          offsetHeight: 26,
        });
      }
    };

    try {
      attachRefs();
      mounted.rerender({
        tone: 'flat',
        layout: 'adaptive',
        value: 'overview',
        options: [...options],
        onChange: () => {},
        ariaLabel: '详情页签',
      });
      mounted.rerender({
        tone: 'flat',
        layout: 'adaptive',
        value: 'overview',
        options: [...options],
        onChange: () => {},
        ariaLabel: '详情页签',
      });
      const firstInd = findElement(
        mounted.getTree(),
        (el) => el.props['data-slot'] === 'segmented-active-indicator',
      );
      expect(firstInd?.props.transition).toEqual(TRANSITION_INSTANT);

      mounted.rerender({
        tone: 'flat',
        layout: 'adaptive',
        value: 'changes',
        options: [...options],
        onChange: () => {},
        ariaLabel: '详情页签',
      });
      mounted.rerender({
        tone: 'flat',
        layout: 'adaptive',
        value: 'changes',
        options: [...options],
        onChange: () => {},
        ariaLabel: '详情页签',
      });
      const movedInd = findElement(
        mounted.getTree(),
        (el) => el.props['data-slot'] === 'segmented-active-indicator',
      );
      expect(movedInd?.props.animate).toEqual({ x: 66, y: 0, width: 64, height: 26 });
      expect(movedInd?.props.transition).toEqual(SPRING_VELVET_CARD);
    } finally {
      mounted.unmount();
    }
  });

  it('SDUI segmented 与 tabs 默认平铺自适应，顶栏内自动贴边紧凑，支持显式 boxed/grid 覆写', () => {
    useUiStore.setState({ resolvedMotionMode: 'full', isWindowVisible: true });
    const noop = () => {};

    const defaultSegHtml = renderToStaticMarkup(
      React.createElement(SduiNode, {
        node: makeNode({
          id: 'gh-root-tabs',
          propsJson: JSON.stringify({
            options: [
              { value: 'prs', label: 'PR' },
              { value: 'issues', label: 'Issue' },
            ],
          }),
        }),
        state: { tab: 'prs' },
        onStateChange: noop,
        onAction: noop,
      }),
    );
    expect(defaultSegHtml).toContain('data-tone="flat"');
    expect(defaultSegHtml).toContain('data-layout="adaptive"');
    expect(defaultSegHtml).toContain('bg-transparent p-0');
    expect(defaultSegHtml).not.toContain('bg-muted/75');

    // 置于 toolbar 内时自动退回 inline + flush，不强占整行也不加冗余内边距
    const toolbarSegHtml = renderToStaticMarkup(
      React.createElement(SduiNode, {
        node: makeNode({
          id: 'tb',
          kind: 'toolbar',
          children: [
            makeNode({
              id: 'tb-seg',
              propsJson: JSON.stringify({
                options: [
                  { value: 'a', label: '视图一' },
                  { value: 'b', label: '视图二' },
                ],
              }),
            }),
          ],
        }),
        state: { tab: 'a' },
        onStateChange: noop,
        onAction: noop,
      }),
    );
    expect(toolbarSegHtml).toContain('data-tone="flat"');
    expect(toolbarSegHtml).toContain('data-layout="inline"');
    expect(toolbarSegHtml).not.toContain('px-2.5 py-1.5');

    // 显式指定 variant="boxed" + layout="grid" 仍可启用等宽包裹态
    const boxedGridHtml = renderToStaticMarkup(
      React.createElement(SduiNode, {
        node: makeNode({
          id: 'boxed-seg',
          propsJson: JSON.stringify({
            variant: 'boxed',
            layout: 'grid',
            options: [
              { value: 'a', label: 'A' },
              { value: 'b', label: 'B' },
            ],
          }),
        }),
        state: { tab: 'a' },
        onStateChange: noop,
        onAction: noop,
      }),
    );
    expect(boxedGridHtml).toContain('data-tone="default"');
    expect(boxedGridHtml).toContain('data-layout="grid"');
    expect(boxedGridHtml).toContain('bg-muted/75');

    // SDUI tabs 原语同样接入平铺自适应 SegmentedControl
    const tabsHtml = renderToStaticMarkup(
      React.createElement(SduiNode, {
        node: makeNode({
          id: 'legacy-tabs',
          kind: 'tabs',
          children: [
            makeNode({ id: 't1', kind: 'text', label: '常规' }),
            makeNode({ id: 't2', kind: 'text', label: '高级' }),
          ],
        }),
        state: { tab: 't1' },
        onStateChange: noop,
        onAction: noop,
      }),
    );
    expect(tabsHtml).toContain('data-sdui-kind="tabs"');
    expect(tabsHtml).toContain('data-tone="flat"');
    expect(tabsHtml).toContain('data-layout="adaptive"');
    expect(tabsHtml).toContain('data-sdui-tab="t1"');

    // 轻壳独立窗口 SDUI 渲染器同步默认平铺自适应
    const lightDoc: PluginViewDocumentDto = {
      viewId: 'win',
      layoutHash: 'h1',
      dataRev: 1,
      title: '独立窗口',
      subtitle: '',
      stateJson: '{}',
      footerActions: [],
      root: makeNode({
        id: 'win-seg',
        propsJson: JSON.stringify({
          options: [
            { value: 'a', label: '概览' },
            { value: 'b', label: '详情' },
          ],
        }),
      }),
    };
    const lightHtml = renderToStaticMarkup(
      React.createElement(PluginWindowSduiRenderer, {
        document: lightDoc,
        state: { tab: 'a' },
        hostActivity: {
          activityState: 'idle',
          pendingApprovalCount: 0,
          runningSessionCount: 0,
          reducedMotion: false,
        },
        strings: resolvePluginWindowStrings('zh-CN'),
        onStateChange: noop,
        onAction: noop,
      }),
    );
    expect(lightHtml).toContain('data-tone="flat"');
    expect(lightHtml).toContain('data-layout="adaptive"');
    expect(lightHtml).toContain('bg-transparent p-0');
    expect(lightHtml).not.toContain('border-border bg-muted/45');
  });
});

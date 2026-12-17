import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';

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

vi.mock('@tanstack/react-router', async () => {
  const actual = await vi.importActual<typeof import('@tanstack/react-router')>(
    '@tanstack/react-router',
  );
  return {
    ...actual,
    useLocation: () => ({ pathname: '/nodes/node-1', search: {} }),
    useNavigate: () => vi.fn(async () => {}),
    useRouter: () => null,
  };
});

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
  return { ...actual, create: createLive };
});

import { SegmentedControl } from '@/components/ui/segmented-control';
import { SettingsModal, SettingsNav, SettingsNumberStepper } from '@/features/settings';
import { ActivityBar } from '@/features/sidebar';
import { SPRING_VELVET_CARD, TRANSITION_INSTANT } from '@/lib/motion';
import { useUiStore } from '@/stores/ui.store';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

afterEach(() => {
  hookBridge.current = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useUiStore.getState().reset();
});

describe('设置导航滑板悬停与分页丝绒切换动效', () => {
  it('SettingsNav 与 ActivityBar 挂载同款滑板，并在动效关闭档退化为 transition-none', () => {
    useUiStore.setState({ resolvedMotionMode: 'full' });
    const navHtml = renderToStaticMarkup(
      React.createElement(SettingsNav, {
        activeSection: 'appearance',
        onSelectSection: () => {},
        searchQuery: '',
        onSearchQueryChange: () => {},
      }),
    );
    expect(navHtml).toContain('data-slot="settings-nav-hover-plate"');
    expect(navHtml).toContain('bg-sidebar-accent/70');
    expect(navHtml).toContain('transition-[transform,height,width,opacity]');

    const barHtml = renderToStaticMarkup(React.createElement(ActivityBar, { settings: true }));
    expect(barHtml).toContain('data-slot="activity-nav-hover-plate"');
    expect(barHtml).toContain('data-slot="activity-footer-hover-plate"');
    expect(barHtml).toContain('transition-[transform,height,width,opacity]');

    useUiStore.setState({ resolvedMotionMode: 'off' });
    const navOffHtml = renderToStaticMarkup(
      React.createElement(SettingsNav, {
        activeSection: 'appearance',
        onSelectSection: () => {},
        searchQuery: '',
        onSearchQueryChange: () => {},
      }),
    );
    expect(navOffHtml).toContain('data-slot="settings-nav-hover-plate"');
    expect(navOffHtml).toContain('transition-none');
  });

  it('SettingsModal 切换分类时整页包裹标题与正文，并按视觉顺序传递上下方向与三档降级', () => {
    vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 1440 }));
    useUiStore.setState({
      settingsModalOpen: true,
      settingsActiveSection: 'appearance',
      resolvedMotionMode: 'full',
      isWindowVisible: true,
    });

    const modal = mountHookHarness(hookBridge, SettingsModal, {
      activityBar: React.createElement('div', { 'data-slot': 'stub-bar' }),
    });
    const getStage = () =>
      findElement(modal.getTree(), (el) => el.props['data-slot'] === 'settings-section-stage');

    try {
      // 1. 初始打开：外层整页过渡接管，settings-section-stage 包含页头 <h1>
      let stage = getStage();
      expect(stage).not.toBeNull();
      expect(stage?.key).toBe('appearance');
      expect(findElement(stage, (el) => el.type === 'h1')?.props.children).toBe('外观与布局');

      // 2. 向下切换至浏览器（index 0 -> 9）：custom 方向为 +1，使用方向位移 variants
      useUiStore.setState({ settingsActiveSection: 'browser' });
      modal.rerender();
      stage = getStage();
      expect(stage?.key).toBe('browser');
      expect(stage?.props.custom).toBe(1);
      expect(findElement(stage, (el) => el.type === 'h1')?.props.children).toBe('浏览器');
      const fullVariants = stage?.props.variants as {
        enter: (dir: number) => Record<string, unknown>;
        exit: (dir: number) => Record<string, unknown>;
      };
      expect(fullVariants.enter(1)).toEqual({ opacity: 0, y: 12 });
      expect(fullVariants.exit(1)).toMatchObject({ opacity: 0, y: -8 });

      // 3. 向上切回字体与排版（index 9 -> 1）：custom 方向反转为 -1
      useUiStore.setState({ settingsActiveSection: 'typography' });
      modal.rerender();
      stage = getStage();
      expect(stage?.key).toBe('typography');
      expect(stage?.props.custom).toBe(-1);
      expect(fullVariants.enter(-1)).toEqual({ opacity: 0, y: -12 });
      expect(fullVariants.exit(-1)).toMatchObject({ opacity: 0, y: 8 });

      // 4. reduced 档退化为纯透明度过渡（零 y 位移）
      useUiStore.setState({ resolvedMotionMode: 'reduced' });
      modal.rerender();
      stage = getStage();
      const reducedVariants = stage?.props.variants as {
        enter: Record<string, unknown>;
        exit: Record<string, unknown>;
      };
      expect(reducedVariants.enter).toEqual({ opacity: 0 });
      expect(reducedVariants.exit).toMatchObject({ opacity: 0 });
      expect(reducedVariants.exit).not.toHaveProperty('y');

      // 5. off 档直接跳过入场过渡（initial = false）
      useUiStore.setState({ resolvedMotionMode: 'off' });
      modal.rerender();
      stage = getStage();
      expect(stage?.props.initial).toBe(false);
    } finally {
      modal.unmount();
    }
  });
});

describe('SegmentedControl 统一丝绒分段选择器', () => {
  const options = [
    { value: 'a', label: '全部', dataSlot: 'seg-a' },
    { value: 'b', label: '自由对话', dataSlot: 'seg-b' },
    { value: 'c', label: '项目', dataSlot: 'seg-c' },
  ] as const;

  it('挂载连贯 Hover 滑板、支持 group / tablist / radiogroup 与原生 radio，并在 off 档降级', () => {
    useUiStore.setState({ resolvedMotionMode: 'full' });
    const groupHtml = renderToStaticMarkup(
      React.createElement(SegmentedControl, {
        value: 'a',
        options,
        onChange: () => {},
        ariaLabel: '测试分段',
      }),
    );
    expect(groupHtml).toContain('role="group"');
    expect(groupHtml).toContain('data-slot="segmented-hover-plate"');
    expect(groupHtml).toContain('aria-pressed="true"');
    expect(groupHtml).toContain('transition-[transform,height,width,opacity]');

    const radioHtml = renderToStaticMarkup(
      React.createElement(SegmentedControl, {
        role: 'radiogroup',
        radioName: 'demo-radio',
        value: 'b',
        options,
        onChange: () => {},
        ariaLabel: '单选分段',
      }),
    );
    expect(radioHtml).toContain('role="radiogroup"');
    expect(radioHtml).toContain('type="radio"');
    expect(radioHtml).toContain('name="demo-radio" checked="" value="b"');

    useUiStore.setState({ resolvedMotionMode: 'off' });
    const offHtml = renderToStaticMarkup(
      React.createElement(SegmentedControl, {
        role: 'tablist',
        value: 'c',
        options,
        onChange: () => {},
        ariaLabel: '页签分段',
      }),
    );
    expect(offHtml).toContain('role="tablist"');
    expect(offHtml).toContain('aria-selected="true"');
    expect(offHtml).toContain('transition-none');
  });

  it('选中项变更时在 full 档启用 SPRING_VELVET_CARD 滑块过渡，reduced / off 档瞬时落位', () => {
    vi.stubGlobal('window', new EventTarget());
    useUiStore.setState({ resolvedMotionMode: 'full', isWindowVisible: true });

    const rects: Record<string, { left: number; width: number }> = {
      a: { left: 2, width: 48 },
      b: { left: 50, width: 72 },
      c: { left: 122, width: 48 },
    };

    const mounted = mountHookHarness(hookBridge, SegmentedControl, {
      value: 'a',
      options,
      onChange: () => {},
      ariaLabel: '滑块测试',
    });

    const attachFakeRefs = () => {
      const tree = mounted.getTree();
      for (const opt of options) {
        const btn = findElement(tree, (el) => el.props['data-slot'] === opt.dataSlot);
        const refFn = btn?.props.ref as ((node: unknown) => void) | undefined;
        refFn?.({
          offsetLeft: rects[opt.value].left,
          offsetTop: 2,
          offsetWidth: rects[opt.value].width,
          offsetHeight: 26,
        });
      }
    };

    try {
      attachFakeRefs();
      // 传入新 options 引用以模拟首次测量触发 useLayoutEffect，然后再次 rerender 消费 indicator 状态
      mounted.rerender({ value: 'a', options: [...options], onChange: () => {}, ariaLabel: '滑块测试' });
      mounted.rerender({ value: 'a', options: [...options], onChange: () => {}, ariaLabel: '滑块测试' });
      const initialInd = findElement(
        mounted.getTree(),
        (el) => el.props['data-slot'] === 'segmented-active-indicator',
      );
      expect(initialInd?.props.animate).toEqual({ x: 2, y: 2, width: 48, height: 26 });
      // 首次测量落位不产生首帧飞跃
      expect(initialInd?.props.transition).toBe(TRANSITION_INSTANT);

      // 切换选项 a -> b：full 档启用 SPRING_VELVET_CARD
      mounted.rerender({ value: 'b', options, onChange: () => {}, ariaLabel: '滑块测试' });
      mounted.rerender({ value: 'b', options, onChange: () => {}, ariaLabel: '滑块测试' });
      const movedInd = findElement(
        mounted.getTree(),
        (el) => el.props['data-slot'] === 'segmented-active-indicator',
      );
      expect(movedInd?.props.animate).toEqual({ x: 50, y: 2, width: 72, height: 26 });
      expect(movedInd?.props.transition).toBe(SPRING_VELVET_CARD);

      // 切至 reduced 档后切换 b -> c：退化为 TRANSITION_INSTANT
      useUiStore.setState({ resolvedMotionMode: 'reduced' });
      mounted.rerender({ value: 'c', options, onChange: () => {}, ariaLabel: '滑块测试' });
      mounted.rerender({ value: 'c', options, onChange: () => {}, ariaLabel: '滑块测试' });
      const reducedInd = findElement(
        mounted.getTree(),
        (el) => el.props['data-slot'] === 'segmented-active-indicator',
      );
      expect(reducedInd?.props.animate).toEqual({ x: 122, y: 2, width: 48, height: 26 });
      expect(reducedInd?.props.transition).toBe(TRANSITION_INSTANT);
    } finally {
      mounted.unmount();
    }
  });

  it('SettingsNumberStepper 支持加减步进、边界禁用、越界钳位提交与 Esc 撤销草稿', () => {
    const onChange = vi.fn();
    const baseProps = {
      value: 13,
      min: 11,
      max: 16,
      unit: 'px',
      ariaLabel: '软件界面字号',
      dataSlot: 'stepper-root',
      inputDataSlot: 'stepper-input',
      decrementDataSlot: 'stepper-dec',
      incrementDataSlot: 'stepper-inc',
      onChange,
    };

    const mounted = mountHookHarness(hookBridge, SettingsNumberStepper, baseProps);
    const getInput = () =>
      findElement(mounted.getTree(), (el) => el.props['data-slot'] === 'stepper-input');
    const getDec = () =>
      findElement(mounted.getTree(), (el) => el.props['data-slot'] === 'stepper-dec');
    const getInc = () =>
      findElement(mounted.getTree(), (el) => el.props['data-slot'] === 'stepper-inc');

    const fireKeyDown = (key: string) => {
      (
        getInput()?.props.onKeyDown as (e: {
          key: string;
          nativeEvent: { isComposing: boolean };
          preventDefault: () => void;
          stopPropagation: () => void;
          currentTarget: { blur: () => void };
        }) => void
      )({
        key,
        nativeEvent: { isComposing: false },
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        currentTarget: { blur: vi.fn() },
      });
    };

    try {
      // 点击 + / - 步进
      (getInc()?.props.onClick as () => void)();
      expect(onChange).toHaveBeenLastCalledWith(14);
      (getDec()?.props.onClick as () => void)();
      expect(onChange).toHaveBeenLastCalledWith(12);

      // 手动键入越界值按 Enter 钳位至上限 16
      (getInput()?.props.onChange as (e: { currentTarget: { value: string } }) => void)({
        currentTarget: { value: '99' },
      });
      mounted.rerender(baseProps);
      expect(getInput()?.props.value).toBe('99');
      fireKeyDown('Enter');
      expect(onChange).toHaveBeenLastCalledWith(16);

      // ArrowUp / ArrowDown 键盘步进
      mounted.rerender(baseProps);
      fireKeyDown('ArrowUp');
      expect(onChange).toHaveBeenLastCalledWith(14);
      fireKeyDown('ArrowDown');
      expect(onChange).toHaveBeenLastCalledWith(12);

      // 键入草稿后按 Escape 放弃草稿且不触发 onChange
      const callsBeforeEsc = onChange.mock.calls.length;
      (getInput()?.props.onChange as (e: { currentTarget: { value: string } }) => void)({
        currentTarget: { value: '12' },
      });
      mounted.rerender(baseProps);
      fireKeyDown('Escape');
      mounted.rerender(baseProps);
      expect(getInput()?.props.value).toBe('13');
      expect(onChange).toHaveBeenCalledTimes(callsBeforeEsc);

      // 抵达下界 11 时减号按钮禁用
      mounted.rerender({ ...baseProps, value: 11 });
      expect(getDec()?.props.disabled).toBe(true);
      expect(getInc()?.props.disabled).toBe(false);
    } finally {
      mounted.unmount();
    }
  });
});

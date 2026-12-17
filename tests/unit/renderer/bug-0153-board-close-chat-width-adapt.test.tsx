import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
const routerState = vi.hoisted(() => ({
  pathname: '/nodes/node-1/sessions/sess-1',
  search: {} as Record<string, unknown>,
  navigate: vi.fn(async () => {}),
}));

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
    useLocation: () => ({ pathname: routerState.pathname, search: routerState.search }),
    useNavigate: () => routerState.navigate,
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

import { WorkbenchCorridorContext } from '@/app/layout/corridorContext';
import { WorkbenchShell } from '@/app/layout/WorkbenchShell';
import { RightSideStack } from '@/features/right-side/RightSideStack';
import { FLOATING_BOARD_RIGHT_GUTTER_PX } from '@/features/right-side/board/boardPlacement';
import {
  computeRightBaseMaxWidth,
  resolveEffectiveChatContentWidth,
  useUiStore,
} from '@/stores/ui.store';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

afterEach(() => {
  hookBridge.current = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  routerState.pathname = '/nodes/node-1/sessions/sess-1';
  routerState.search = {};
  routerState.navigate.mockReset();
  useUiStore.getState().reset();
});

function readCorridorValue(tree: React.ReactNode) {
  const provider = findElement(
    tree,
    (el) => el.type === WorkbenchCorridorContext.Provider,
  );
  return provider?.props.value as {
    chatAvailWidth: number;
    rightSideRouteVisible: boolean;
    floatingBoardColumnReservePx: number;
  };
}

describe('BUG 0153: 看板调至最大宽度后关闭右侧面板或隐藏悬浮看板，主会话窗口恢复自适应宽度', () => {
  it('内嵌看板拉至最大宽度后关闭右侧面板：退场期保宽平移，完成后释放占位且恢复主会话宽幅自适应', () => {
    const win = Object.assign(new EventTarget(), { innerWidth: 1440 });
    vi.stubGlobal('window', win);

    const maxBase = computeRightBaseMaxWidth(1440, true, 240);
    expect(maxBase).toBe(718);

    const ui = useUiStore.getState();
    ui.openModuleInPane(0, 'board');
    ui.setRightBaseWidth(maxBase);
    useUiStore.setState({
      sidebarOpen: true,
      sidebarWidth: 240,
      boardPlacement: 'embedded',
      startupIntroPending: false,
      resolvedMotionMode: 'full',
      isWindowVisible: true,
    });

    const shell = mountHookHarness(hookBridge, WorkbenchShell, {});
    const slot = (name: string) =>
      findElement(shell.getTree(), (el) => el.props['data-slot'] === name);
    const findRightStack = () =>
      findElement(shell.getTree(), (el) => el.type === RightSideStack);

    try {
      // 1. 打开态：右侧面板占满最大允许宽 718 + 10 = 728，主会话走廊压至最小留白 420（内容 372px 且禁用拖宽）
      expect(slot('content-corridor')?.props.style).toEqual({ marginInline: 510 });
      expect(slot('content-corridor')?.props.animate).toEqual({ x: -218 });
      expect(slot('chat-board-stage')?.props.animate).toEqual({ x: 0 });
      expect(readCorridorValue(shell.getTree()).chatAvailWidth).toBe(420);
      expect(
        resolveEffectiveChatContentWidth({
          persistedWidthPx: null,
          chatAvailWidth: readCorridorValue(shell.getTree()).chatAvailWidth,
        }),
      ).toMatchObject({ effectiveWidthPx: 372, canResize: false });

      // 2. 关闭右侧面板（仍停留在 board 活动标签）：退场期间先按原宽度平移到目标中心 x=146，避免逐帧重排
      useUiStore.getState().setRightOpen(false);
      shell.rerender();
      expect(useUiStore.getState().panes[0].activeTab).toBe('board');
      expect(slot('content-corridor')?.props.animate).toEqual({ x: 146 });
      expect(slot('content-corridor')?.props.style).toEqual({ marginInline: 510 });
      expect(slot('chat-board-stage')?.props.animate).toEqual({ x: 0 });

      // 3. 快速反向展开后，迟到的旧退场完成回调不得清除占位
      useUiStore.getState().setRightOpen(true);
      shell.rerender();
      (findRightStack()!.props.onCloseAnimationComplete as () => void)();
      shell.rerender();
      expect(slot('content-corridor')?.props.style).toEqual({ marginInline: 510 });
      expect(slot('content-corridor')?.props.animate).toEqual({ x: -218 });

      // 4. 真正关闭且退场动画完成：立即释放右侧占位，中心保持 x=146 零跳动，主会话恢复 1148px 走廊与 740px/自定义宽度
      useUiStore.getState().setRightOpen(false);
      shell.rerender();
      (findRightStack()!.props.onCloseAnimationComplete as () => void)();
      shell.rerender();

      expect(slot('content-corridor')?.props.animate).toEqual({ x: 146 });
      expect(slot('content-corridor')?.props.style).toEqual({ marginInline: 146 });
      expect(slot('chat-board-stage')?.props.animate).toEqual({ x: 0 });

      const releasedCorridor = readCorridorValue(shell.getTree());
      expect(releasedCorridor.chatAvailWidth).toBe(1148);
      expect(releasedCorridor.floatingBoardColumnReservePx).toBe(0);
      expect(
        resolveEffectiveChatContentWidth({
          persistedWidthPx: null,
          chatAvailWidth: releasedCorridor.chatAvailWidth,
        }),
      ).toMatchObject({ effectiveWidthPx: 740, maxWidthPx: 1100, canResize: true });
      expect(
        resolveEffectiveChatContentWidth({
          persistedWidthPx: 1020,
          chatAvailWidth: releasedCorridor.chatAvailWidth,
        }),
      ).toMatchObject({ effectiveWidthPx: 1020, maxWidthPx: 1100, canResize: true });

      // 5. 低动效档（reduced）与窄屏下关闭无需等待退场回调即刻释放宽度
      useUiStore.getState().setRightOpen(true);
      shell.rerender();
      useUiStore.setState({ resolvedMotionMode: 'reduced' });
      useUiStore.getState().setRightOpen(false);
      shell.rerender();
      expect(slot('content-corridor')?.props.style).toEqual({ marginInline: 146 });
      expect(readCorridorValue(shell.getTree()).chatAvailWidth).toBe(1148);
    } finally {
      shell.unmount();
    }
  });

  it('初始已关闭右侧面板但残留宽 rightBaseWidth 与 board 标签时，主会话直接满宽自适应', () => {
    vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 1920 }));
    const ui = useUiStore.getState();
    ui.openModuleInPane(0, 'board');
    ui.setRightBaseWidth(1200);
    ui.setRightOpen(false);
    useUiStore.setState({
      sidebarOpen: true,
      sidebarWidth: 240,
      boardPlacement: 'embedded',
      startupIntroPending: false,
      resolvedMotionMode: 'full',
      isWindowVisible: true,
    });

    const shell = mountHookHarness(hookBridge, WorkbenchShell, {});
    try {
      const corridor = findElement(
        shell.getTree(),
        (el) => el.props['data-slot'] === 'content-corridor',
      );
      expect(corridor?.props.style).toEqual({ marginInline: 146 });
      expect(corridor?.props.animate).toEqual({ x: 146 });
      expect(readCorridorValue(shell.getTree()).chatAvailWidth).toBe(1628);
    } finally {
      shell.unmount();
    }
  });

  it('RightSideStack 仅在关闭态动画完成时派发 onCloseAnimationComplete，打开态不误触发', () => {
    vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 1440 }));
    const onClose = vi.fn();
    useUiStore.setState({ rightOpen: true, resolvedMotionMode: 'full', isWindowVisible: true });

    const stack = mountHookHarness(hookBridge, RightSideStack, {
      visible: true,
      viewportWidth: 1440,
      onCloseAnimationComplete: onClose,
    });
    const getMotionRoot = () =>
      findElement(stack.getTree(), (el) => el.props['data-slot'] === 'right-side-stack')!;

    try {
      (getMotionRoot().props.onAnimationComplete as () => void)();
      expect(onClose).not.toHaveBeenCalled();

      useUiStore.setState({ rightOpen: false });
      stack.rerender();
      (getMotionRoot().props.onAnimationComplete as () => void)();
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      stack.unmount();
    }
  });

  it('悬浮看板占列模式拖至最大宽 520px 后隐藏：退场期保宽平移，完成后释放占列留白并支持平滑重开', () => {
    vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 1440 }));
    useUiStore.setState({
      sidebarOpen: true,
      sidebarWidth: 240,
      rightOpen: false,
      boardPlacement: 'floating',
      floatingBoardVisible: true,
      floatingBoardWidthPx: 520,
      startupIntroPending: false,
      resolvedMotionMode: 'full',
      isWindowVisible: true,
    });

    const shell = mountHookHarness(hookBridge, WorkbenchShell, {});
    const stage = () =>
      findElement(shell.getTree(), (el) => el.props['data-slot'] === 'chat-board-stage')!;
    const expectedReserve = 520 + FLOATING_BOARD_RIGHT_GUTTER_PX; // 544

    try {
      // 1. 悬浮占列展开态：保留 544px 列宽，主会话最大内容宽 1148 - 544 - 48 = 556px
      expect(readCorridorValue(shell.getTree()).floatingBoardColumnReservePx).toBe(expectedReserve);
      expect(stage().props.animate).toEqual({ x: 0 });
      expect(
        resolveEffectiveChatContentWidth({
          persistedWidthPx: null,
          chatAvailWidth: readCorridorValue(shell.getTree()).chatAvailWidth,
          floatingBoardColumnReservePx: readCorridorValue(shell.getTree()).floatingBoardColumnReservePx,
        }),
      ).toMatchObject({ effectiveWidthPx: 556, maxWidthPx: 556 });

      // 2. 隐藏悬浮看板：退场动画期间维持 544px 占位，同时平移半宽 x = 272 居中
      useUiStore.setState({ floatingBoardVisible: false });
      shell.rerender();
      expect(readCorridorValue(shell.getTree()).floatingBoardColumnReservePx).toBe(expectedReserve);
      expect(stage().props.animate).toEqual({ x: expectedReserve / 2 });

      // 3. 退场动画完成后释放占列留白，x 同步零耗时归零（视觉中心不变），对话宽恢复 740px
      (stage().props.onAnimationComplete as () => void)();
      shell.rerender();
      expect(readCorridorValue(shell.getTree()).floatingBoardColumnReservePx).toBe(0);
      expect(stage().props.animate).toEqual({ x: 0 });
      expect(stage().props.transition).toEqual({ duration: 0 });
      expect(
        resolveEffectiveChatContentWidth({
          persistedWidthPx: null,
          chatAvailWidth: readCorridorValue(shell.getTree()).chatAvailWidth,
          floatingBoardColumnReservePx: readCorridorValue(shell.getTree()).floatingBoardColumnReservePx,
        }),
      ).toMatchObject({ effectiveWidthPx: 740, maxWidthPx: 1100, canResize: true });

      // 4. 重新展开悬浮看板：首帧零耗时预置 x = 272 保持视觉中心不动，随后下一帧弹簧左滑至 x = 0
      useUiStore.setState({ floatingBoardVisible: true });
      shell.rerender();
      expect(readCorridorValue(shell.getTree()).floatingBoardColumnReservePx).toBe(expectedReserve);
      expect(stage().props.animate).toEqual({ x: expectedReserve / 2 });
      expect(stage().props.transition).toEqual({ duration: 0 });

      shell.rerender();
      expect(stage().props.animate).toEqual({ x: 0 });
      expect(stage().props.transition).not.toEqual({ duration: 0 });

      // 5. reduced 动效下隐藏立即释放占列留白
      useUiStore.setState({ resolvedMotionMode: 'reduced', floatingBoardVisible: false });
      shell.rerender();
      expect(readCorridorValue(shell.getTree()).floatingBoardColumnReservePx).toBe(0);
      expect(stage().props.animate).toEqual({ x: 0 });
    } finally {
      shell.unmount();
    }
  });
});

import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
const route = vi.hoisted(() => ({ pathname: '/nodes/node-1/sessions/sess-1', navigate: vi.fn() }));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  const wrapped: typeof actual = {
    ...actual,
    useSyncExternalStore: (subscribe, getSnapshot, getServerSnapshot) =>
      hookBridge.current ? getSnapshot() : actual.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot),
  };
  for (const key of ['useState', 'useMemo', 'useCallback', 'useRef', 'useEffect', 'useContext'] as const) {
    Object.assign(wrapped, {
      [key]: (...args: unknown[]) => {
        const dispatcher = hookBridge.current ?? actual;
        return Reflect.apply(dispatcher[key], dispatcher, args);
      },
    });
  }
  return { ...wrapped, default: wrapped };
});

vi.mock('@tanstack/react-router', async () => ({
  ...await vi.importActual<typeof import('@tanstack/react-router')>('@tanstack/react-router'),
  useLocation: () => ({ pathname: route.pathname, search: {} }),
  useNavigate: () => route.navigate,
}));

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

import { CorridorMotion } from '@/app/layout/CorridorMotion';
import { WorkbenchCorridorContext, type WorkbenchCorridorValue } from '@/app/layout/corridorContext';
import { WorkbenchShell } from '@/app/layout/WorkbenchShell';
import { RightSideStack } from '@/features/right-side/RightSideStack';
import { computeRightBaseMaxWidth, resolveEffectiveChatContentWidth, useUiStore } from '@/stores/ui.store';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

afterEach(() => {
  hookBridge.current = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  route.pathname = '/nodes/node-1/sessions/sess-1';
  route.navigate.mockReset();
  useUiStore.getState().reset();
});

function mountWorkbench(width: number, initial: Partial<ReturnType<typeof useUiStore.getState>>) {
  const win = Object.assign(new EventTarget(), { innerWidth: width, setTimeout, clearTimeout });
  vi.stubGlobal('window', win);
  useUiStore.setState({
    sidebarOpen: true, sidebarWidth: 240, startupIntroPending: false,
    resolvedMotionMode: 'full', isWindowVisible: true, ...initial,
  });
  const shell = mountHookHarness(hookBridge, WorkbenchShell, {});
  const slot = (name: string) => findElement(shell.getTree(), el => el.props['data-slot'] === name)!;
  const geometry = (left: number, right: number, reserve = 0) => {
    shell.rerender();
    const tree = shell.getTree();
    const context = findElement(tree, el => el.type === WorkbenchCorridorContext.Provider)!
      .props.value as WorkbenchCorridorValue;
    expect(slot('content-corridor').props.style).toEqual({ marginLeft: left, marginRight: right });
    expect(slot('content-corridor').props.animate).toBeUndefined();
    expect(slot('chat-board-stage').props.animate).toBeUndefined();
    expect(context.chatAvailWidth).toBe(win.innerWidth - left - right);
    expect(context.floatingBoardColumnReservePx).toBe(reserve);
    expect(findElement(tree, el => el.type === CorridorMotion)!.props).toMatchObject({
      viewportWidth: win.innerWidth, left, right: right + reserve, rightInset: right,
    });
    return (persistedWidthPx: number | null = null) => resolveEffectiveChatContentWidth({
      persistedWidthPx,
      chatAvailWidth: context.chatAvailWidth,
      floatingBoardColumnReservePx: reserve,
    });
  };
  const resize = (innerWidth: number) => {
    win.innerWidth = innerWidth;
    win.dispatchEvent(new Event('resize'));
  };
  return { geometry, resize, unmount: shell.unmount };
}

describe('BUG 0153：关闭最大宽度看板后恢复主会话宽度', () => {
  it('内嵌看板关闭、快速反向及低动效均无需退场回调', () => {
    const ui = useUiStore.getState();
    ui.openModuleInPane(0, 'board');
    const rightBaseWidth = computeRightBaseMaxWidth(1440, true, 240);
    expect(rightBaseWidth).toBe(718);
    const shell = mountWorkbench(1440, { boardPlacement: 'embedded', rightBaseWidth });
    try {
      expect(shell.geometry(292, 728)()).toMatchObject({ effectiveWidthPx: 372, canResize: false });
      ui.setRightOpen(false);
      expect(useUiStore.getState().panes[0].activeTab).toBe('board');
      const released = shell.geometry(292, 0);
      expect(released()).toMatchObject({ effectiveWidthPx: 740, maxWidthPx: 1100, canResize: true });
      expect(released(1020).effectiveWidthPx).toBe(1020);
      ui.setRightOpen(true);
      shell.geometry(292, 728);
      useUiStore.setState({ resolvedMotionMode: 'reduced', rightOpen: false });
      shell.geometry(292, 0);
    } finally {
      shell.unmount();
    }
  });

  it('初始已关闭时忽略残留的看板标签和宽度', () => {
    useUiStore.getState().openModuleInPane(0, 'board');
    const shell = mountWorkbench(1920, { boardPlacement: 'embedded', rightOpen: false, rightBaseWidth: 1200 });
    try {
      shell.geometry(292, 0);
    } finally {
      shell.unmount();
    }
  });

  it('RightSideStack 只在退出完成时通知调用方', () => {
    vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 1440 }));
    const onClose = vi.fn();
    useUiStore.setState({ rightOpen: true, resolvedMotionMode: 'full', isWindowVisible: true });
    const stack = mountHookHarness(hookBridge, RightSideStack, {
      visible: true, viewportWidth: 1440, onCloseAnimationComplete: onClose,
    });
    const complete = () => {
      const root = findElement(stack.getTree(), el => el.props['data-slot'] === 'right-side-stack')!;
      (root.props.onAnimationComplete as () => void)();
    };
    try {
      complete();
      expect(onClose).not.toHaveBeenCalled();
      useUiStore.setState({ rightOpen: false });
      stack.rerender();
      complete();
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      stack.unmount();
    }
  });

  it('悬浮看板 520px 占列隐藏、重开时不平移滚动舞台', () => {
    const shell = mountWorkbench(1440, {
      rightOpen: false, boardPlacement: 'floating', floatingBoardVisible: true, floatingBoardWidthPx: 520,
    });
    try {
      expect(shell.geometry(292, 0, 544)()).toMatchObject({ effectiveWidthPx: 556, maxWidthPx: 556 });
      useUiStore.setState({ floatingBoardVisible: false });
      expect(shell.geometry(292, 0)()).toMatchObject({ effectiveWidthPx: 740, maxWidthPx: 1100 });
      useUiStore.setState({ floatingBoardVisible: true });
      shell.geometry(292, 0, 544);
      useUiStore.setState({ resolvedMotionMode: 'reduced', floatingBoardVisible: false });
      shell.geometry(292, 0);
    } finally {
      shell.unmount();
    }
  });
});

describe('BUG 0154：走廊与两侧边界同步', () => {
  it('侧栏开关保持右缘 1450，跨 960px 占列断点同帧归中，缩放立即钳制面板', () => {
    const shell = mountWorkbench(1800, {
      sidebarWidth: 280, rightOpen: true, rightBaseWidth: 340,
      boardPlacement: 'floating', floatingBoardVisible: true, floatingBoardWidthPx: 356,
    });
    try {
      shell.geometry(332, 350, 380);
      useUiStore.setState({ sidebarOpen: false });
      expect(shell.geometry(52, 350, 380)().effectiveWidthPx).toBe(740);
      useUiStore.setState({ sidebarOpen: true });
      shell.geometry(332, 350, 380);
      shell.resize(1440);
      shell.geometry(332, 350);
      useUiStore.setState({ sidebarOpen: false });
      shell.geometry(52, 350, 380);
      useUiStore.setState({ rightBaseWidth: 800 });
      for (const width of [1100, 1024, 1100, 1440, 1800]) {
        shell.resize(width);
        shell.geometry(52, Math.min(810, width - 52 - 420));
      }
      expect(useUiStore.getState().rightBaseWidth).toBe(800);
    } finally {
      shell.unmount();
    }
  });

  it('冷启动前 560ms 会话切回欢迎页，导航卸载不遗留旧宽度', () => {
    vi.useFakeTimers();
    const shell = mountWorkbench(1440, { startupIntroPending: true, rightOpen: false });
    try {
      shell.geometry(292, 0);
      route.pathname = '/nodes/node-1';
      shell.geometry(0, 0);
      useUiStore.setState({ sidebarOpen: false });
      vi.advanceTimersByTime(560);
      shell.geometry(52, 0);
    } finally {
      shell.unmount();
    }
  });
});

import fs from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));
const routerState = vi.hoisted(() => ({
  pathname: '/nodes/node-1',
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
    useSyncExternalStore: (subscribe, getSnapshot, getServerSnapshot) =>
      hookBridge.current ? getSnapshot() : actual.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot),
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
    useLocation: (opts?: {
      select?: (loc: { pathname: string; search: Record<string, unknown> }) => unknown;
    }) => {
      const loc = { pathname: routerState.pathname, search: routerState.search };
      return opts?.select ? opts.select(loc) : loc;
    },
    useNavigate: () => routerState.navigate,
  };
});

// Node SSR 渲染环境下直读最新 Zustand 状态快照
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

import type { RegisteredRepo__Output } from '@shared/types/index';
import { TitleBar } from '@/app/layout/TitleBar';
import { WorkbenchShell } from '@/app/layout/WorkbenchShell';
import { validateSettingsSearch } from '@/app/routes';
import { SettingsPage } from '@/features/harness-config';
import { LiveAtelierDeskPreview, searchSettingsItems } from '@/features/settings';
import { SettingsNav } from '@/features/settings/SettingsNav';
import { ActivityBar } from '@/features/sidebar/ActivityBar';
import { setSimulatedRuntimeOverride } from '@/platform/runtime';
import { isMacPlatform } from '@/lib/keybindings';
import { createPlatformCapabilities } from '@/platform/capabilities';
import { useConnectionStore } from '@/stores/connection.store';
import { useProjectStore } from '@/stores/project.store';
import { useSessionStore } from '@/stores/session.store';
import { selectGlobalOverlayOccluded, useUiStore } from '@/stores/ui.store';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

function makeKeyboardEvent(init: {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  target?: unknown;
}) {
  const event = new Event('keydown', { cancelable: true }) as Event & {
    key: string;
    metaKey: boolean;
    ctrlKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
    isComposing: boolean;
  };
  event.key = init.key;
  event.metaKey = Boolean(init.metaKey);
  event.ctrlKey = Boolean(init.ctrlKey);
  event.altKey = false;
  event.shiftKey = false;
  event.isComposing = false;
  if (init.target !== undefined) {
    Object.defineProperty(event, 'target', {
      get: () => init.target,
      configurable: true,
    });
  }
  return event;
}

afterEach(() => {
  hookBridge.current = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  routerState.pathname = '/nodes/node-1';
  routerState.search = {};
  routerState.navigate.mockReset();
  useUiStore.getState().reset();
  useConnectionStore.getState().reset();
  useProjectStore.getState().reset();
  useSessionStore.getState().reset();
});

describe('Settings Modal 状态流转、快捷键与跨 7 域搜索', () => {
  it('useUiStore 管理设置悬浮大卡片状态迁移、遗留深链归一化、扩展子页签联动及 reset 还原', () => {
    const ui = useUiStore.getState();
    expect(selectGlobalOverlayOccluded(useUiStore.getState())).toBe(false);

    // 遗留别名 'fonts' 自动归一化为 'typography'
    ui.openSettingsModal('fonts', 'settings-row-code-scale');
    let snap = useUiStore.getState();
    expect(snap.settingsModalOpen).toBe(true);
    expect(snap.settingsActiveSection).toBe('typography');
    expect(snap.settingsFocusRowId).toBe('settings-row-code-scale');
    expect(selectGlobalOverlayOccluded(snap)).toBe(true);

    // 遗留别名 'harnesses' 自动归一化：服务商行落 'models'，Bamboo/隔离落 'advanced'，其余落 'agents'
    ui.openSettingsModal('harnesses', 'settings-row-model-providers');
    expect(useUiStore.getState().settingsActiveSection).toBe('models');
    ui.openSettingsModal('harnesses', 'settings-row-harnesses-isolation');
    expect(useUiStore.getState().settingsActiveSection).toBe('advanced');
    ui.openSettingsModal('harnesses', 'settings-row-bamboo-control');
    expect(useUiStore.getState().settingsActiveSection).toBe('advanced');
    ui.openSettingsModal('harnesses');
    expect(useUiStore.getState().settingsActiveSection).toBe('agents');

    // 历史 extensions 深链自动归一化至「应用市场」，同时保留子页签推导兼容
    ui.openSettingsModal('extensions', 'settings-row-mcp');
    expect(useUiStore.getState().settingsActiveSection).toBe('marketplace');
    expect(useUiStore.getState().settingsExtensionsTab).toBe('mcp');

    // 历史 projects 分类已收口至独立「项目」板块，设置内归一化至「对话、回退与隐私」
    ui.setSettingsSection('projects');
    snap = useUiStore.getState();
    expect(snap.settingsActiveSection).toBe('conversations');
    expect(snap.settingsFocusRowId).toBeNull();

    ui.closeSettingsModal();
    snap = useUiStore.getState();
    expect(snap.settingsModalOpen).toBe(false);
    expect(snap.settingsFocusRowId).toBeNull();
    expect(selectGlobalOverlayOccluded(snap)).toBe(false);

    ui.openSettingsModal('devices', 'settings-row-verdorhub');
    ui.reset();
    snap = useUiStore.getState();
    expect(snap.settingsModalOpen).toBe(false);
    expect(snap.settingsActiveSection).toBe('appearance');
    expect(snap.settingsExtensionsTab).toBe('plugins');
    expect(snap.settingsFocusRowId).toBeNull();
  });

  it.each([
    ['full', 560, true, 292],
    ['full', 560, false, 52],
    ['reduced', 90, true, 292],
    ['off', 0, true, 292],
  ] as const)('冷启动 %s：延后 %i ms 同步推入导航与圆角补片，侧栏展开=%s', (mode, delay, sidebarOpen, width) => {
    vi.useFakeTimers();
    vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 1528, setTimeout, clearTimeout }));
    useUiStore.setState({ startupIntroPending: true, resolvedMotionMode: mode, isWindowVisible: true, sidebarOpen, sidebarWidth: 240 });
    const shell = mountHookHarness(hookBridge, WorkbenchShell, {});
    const slot = (name: string) => findElement(shell.getTree(), el => el.props['data-slot'] === name);
    try {
      if (delay) {
        vi.advanceTimersByTime(delay - 1);
        shell.rerender();
        expect(slot('workbench-navigation')).toBeNull();
        expect(slot('navigation-corners')).toBeNull();
        expect(slot('content-corridor')?.props.style).toEqual({ marginLeft: 0, marginRight: 0 });
        vi.advanceTimersByTime(1);
        shell.rerender();
      }
      expect(slot('left-side')?.props.animate).toBeUndefined();
      expect(slot('content-corridor')?.props.animate).toBeUndefined();
      expect(slot('content-corridor')?.props.style).toEqual({ marginLeft: width, marginRight: 0 });
      expect(slot('workbench-navigation')?.props.initial).toEqual(
        mode === 'off' ? false : { x: mode === 'full' ? -width : 0, opacity: 0 },
      );
      expect(slot('navigation-corners')?.props.initial).toEqual(
        mode === 'off' ? false : mode === 'full' ? { x: 0, opacity: 0 } : { opacity: 0 },
      );
      expect(slot('navigation-corners')?.props.animate).toEqual({ x: width, opacity: 1 });
    } finally {
      shell.unmount();
      vi.useRealTimers();
    }
  });

  it('macOS 收放会话栏时保持顶栏与正文圆角，折叠键固定、标题跟随正文', () => {
    vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 1440 }));
    vi.stubGlobal('navigator', { platform: 'MacIntel' });
    setSimulatedRuntimeOverride('electron');
    useUiStore.setState({ sidebarOpen: false, startupIntroPending: false });
    const shell = mountHookHarness(hookBridge, WorkbenchShell, {});
    const slot = (name: string) => findElement(shell.getTree(), el => el.props['data-slot'] === name);
    try {
      const toggle = slot('workbench-sidebar-toggle');
      expect(toggle?.props['aria-expanded']).toBe(false);
      expect(slot('workbench-shell')?.props['data-mac-workbench']).toBe(true);
      expect(slot('left-side')?.props.className).toContain('w-full');
      expect(slot('navigation-corners')?.props.animate).toEqual({ x: 52, opacity: 1 });
      expect(slot('content-corridor')?.props.style).toEqual({ marginLeft: 52, marginRight: 0 });
      (toggle!.props.onClick as () => void)();
      shell.rerender();
      expect(slot('workbench-shell')?.props['data-mac-workbench']).toBe(true);
      expect(slot('navigation-corners')?.props.animate).toEqual({ x: 292, opacity: 1 });
      expect(slot('workbench-sidebar-toggle')?.props['aria-expanded']).toBe(true);
      expect(slot('content-corridor')?.props.style).toEqual({ marginLeft: 292, marginRight: 0 });
      // full 动效档外层侧栏壳体必须保持不透明实底（bg-sidebar），禁止退场降透明透出底层主画布与圆角补片断层
      const sidebarMotion = slot('floating-sidebar-motion');
      expect(sidebarMotion?.props.className).toContain('bg-sidebar');
      expect(sidebarMotion?.props.exit).not.toHaveProperty('opacity');
      expect(sidebarMotion?.props.initial).not.toHaveProperty('opacity');
    } finally {
      shell.unmount();
      setSimulatedRuntimeOverride(null);
    }
  });

  it('macOS 全屏与 Windows / Linux 下折叠键居左与 ActivityBar 竖线居中对齐且不再预留红绿灯位', () => {
    vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 1440 }));
    setSimulatedRuntimeOverride('electron');
    const scenarios = [
      { label: 'macOS 非全屏', platform: 'MacIntel', fullscreen: false, expectLeft: 'left-[92px]', expectPlacement: 'after-traffic-lights', expectTitleX: 116 },
      { label: 'macOS 全屏', platform: 'MacIntel', fullscreen: true, expectLeft: 'left-[10px]', expectPlacement: 'activity-bar', expectTitleX: 52 },
      { label: 'Windows', platform: 'Win32', fullscreen: false, expectLeft: 'left-[10px]', expectPlacement: 'activity-bar', expectTitleX: 52 },
      { label: 'Linux', platform: 'Linux x86_64', fullscreen: false, expectLeft: 'left-[10px]', expectPlacement: 'activity-bar', expectTitleX: 52 },
    ] as const;

    try {
      for (const s of scenarios) {
        vi.stubGlobal('navigator', { platform: s.platform });
        useUiStore.setState({
          sidebarOpen: false,
          startupIntroPending: false,
          isWindowFullscreen: s.fullscreen,
        });
        const shell = mountHookHarness(hookBridge, WorkbenchShell, {});
        const titleBar = mountHookHarness(hookBridge, TitleBar, {
          navigation: { width: 52, transition: { duration: 0 } },
        });
        const slot = (name: string) =>
          findElement(shell.getTree(), (el) => el.props['data-slot'] === name);
        const titleSlot = (name: string) =>
          findElement(titleBar.getTree(), (el) => el.props['data-slot'] === name);
        try {
          const toggle = slot('workbench-sidebar-toggle');
          expect(toggle, `${s.label} 应渲染固定折叠键`).toBeTruthy();
          expect(toggle?.props['data-placement'], s.label).toBe(s.expectPlacement);
          expect(toggle?.props.className, s.label).toContain(s.expectLeft);
          expect(toggle?.props.className, s.label).toContain('top-[10px]');
          const leading = titleSlot('title-bar-leading');
          expect(leading?.props.animate, s.label).toEqual({ x: s.expectTitleX });
          // 宽屏下顶栏内不应重复渲染第二个展开侧边栏按钮
          expect(
            findElement(titleBar.getTree(), (el) => el.props['aria-label'] === '展开侧边栏'),
            s.label,
          ).toBeNull();
        } finally {
          titleBar.unmount();
          shell.unmount();
        }
      }
    } finally {
      useUiStore.setState({ isWindowFullscreen: false });
      setSimulatedRuntimeOverride(null);
    }
  });

  it('工作台与设置页的 ActivityBar 与 SettingsNav 顶部占位基线在 Electron（52px）与 Web（48px）下完全一致', () => {
    const globalsCss = fs.readFileSync(
      path.resolve(process.cwd(), 'src/renderer/styles/globals.css'),
      'utf8',
    );
    expect(globalsCss).not.toMatch(
      /\[data-mac-workbench\]\s+\[data-slot="activity-bar"\]\s*>\s*\.verdor-drag-region/,
    );

    const cases = [
      { runtime: 'electron' as const, barClass: 'h-[52px]', navClass: 'pt-[52px]' },
      { runtime: 'web' as const, barClass: 'h-12', navClass: 'pt-12' },
    ];

    try {
      for (const c of cases) {
        setSimulatedRuntimeOverride(c.runtime);
        const workbenchBarHtml = renderToStaticMarkup(
          React.createElement(ActivityBar, { settings: false }),
        );
        const settingsBarHtml = renderToStaticMarkup(
          React.createElement(ActivityBar, { settings: true }),
        );
        const settingsNavHtml = renderToStaticMarkup(
          React.createElement(SettingsNav, {
            activeSection: 'appearance',
            onSelectSection: () => {},
            searchQuery: '',
            onSearchQueryChange: () => {},
          }),
        );

        expect(workbenchBarHtml, `${c.runtime} 工作台活动栏占位`).toContain(
          `verdor-drag-region w-full shrink-0 ${c.barClass}`,
        );
        expect(settingsBarHtml, `${c.runtime} 设置页活动栏占位`).toContain(
          `verdor-drag-region w-full shrink-0 ${c.barClass}`,
        );
        expect(settingsNavHtml, `${c.runtime} 设置侧栏顶部内边距`).toContain(c.navClass);
      }
    } finally {
      setSimulatedRuntimeOverride(null);
    }
  });

  it('Windows / Linux 下窗口控制三键随 RSide 展开动态移入 RSide 卡片，macOS 与 Web 不渲染', () => {
    vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 1440 }));
    const prevPath = routerState.pathname;
    routerState.pathname = '/nodes/node-1/sessions/sess-1';
    try {
      // 1. Windows Electron + RSide 关闭：TitleBar 展示窗口三键
      setSimulatedRuntimeOverride('electron');
      vi.stubGlobal('navigator', { platform: 'Win32' });
      useUiStore.setState({ rightOpen: false, startupIntroPending: false });
      const winCollapsedShell = mountHookHarness(hookBridge, WorkbenchShell, {});
      try {
        const titleBarEl = findElement(winCollapsedShell.getTree(), (el) => el.type === TitleBar);
        expect(titleBarEl?.props.showWindowControls).toBe(true);
      } finally {
        winCollapsedShell.unmount();
      }
      const winTitleBar = mountHookHarness(hookBridge, TitleBar, { showWindowControls: true });
      try {
        const wcEl = findElement(
          winTitleBar.getTree(),
          (el) => typeof el.type === 'function' && (el.type as { displayName?: string }).displayName === 'WindowControls',
        );
        expect(wcEl).not.toBeNull();
      } finally {
        winTitleBar.unmount();
      }

      // 2. Linux Electron + RSide 展开：TitleBar 隐藏窗口三键，移交 RSide 卡片顶栏承接
      vi.stubGlobal('navigator', { platform: 'Linux x86_64' });
      useUiStore.setState({ rightOpen: true, startupIntroPending: false });
      const linuxExpandedShell = mountHookHarness(hookBridge, WorkbenchShell, {});
      try {
        const titleBarEl = findElement(linuxExpandedShell.getTree(), (el) => el.type === TitleBar);
        expect(titleBarEl?.props.showWindowControls).toBe(false);
      } finally {
        linuxExpandedShell.unmount();
      }
      const linuxTitleBarHidden = mountHookHarness(hookBridge, TitleBar, {
        showWindowControls: false,
      });
      try {
        const wcEl = findElement(
          linuxTitleBarHidden.getTree(),
          (el) => typeof el.type === 'function' && (el.type as { displayName?: string }).displayName === 'WindowControls',
        );
        expect(wcEl).toBeNull();
      } finally {
        linuxTitleBarHidden.unmount();
      }

      // 3. macOS Electron 与纯 Web：均不渲染自绘窗口三键
      vi.stubGlobal('navigator', { platform: 'MacIntel' });
      const macTitleBar = mountHookHarness(hookBridge, TitleBar, { showWindowControls: true });
      try {
        const wcEl = findElement(
          macTitleBar.getTree(),
          (el) => typeof el.type === 'function' && (el.type as { displayName?: string }).displayName === 'WindowControls',
        );
        expect(wcEl).toBeNull();
      } finally {
        macTitleBar.unmount();
      }

      setSimulatedRuntimeOverride('web');
      vi.stubGlobal('navigator', { platform: 'Win32' });
      const webTitleBar = mountHookHarness(hookBridge, TitleBar, { showWindowControls: true });
      try {
        const wcEl = findElement(
          webTitleBar.getTree(),
          (el) => typeof el.type === 'function' && (el.type as { displayName?: string }).displayName === 'WindowControls',
        );
        expect(wcEl).toBeNull();
      } finally {
        webTitleBar.unmount();
      }
    } finally {
      routerState.pathname = prevPath;
      useUiStore.setState({ rightOpen: false });
      setSimulatedRuntimeOverride(null);
    }
  });

  it('收起立即释放；快速反向、低动效和窄屏不残留占位', () => {
    const win = Object.assign(new EventTarget(), { innerWidth: 1440 });
    vi.stubGlobal('window', win);
    useUiStore.setState({ sidebarOpen: true, sidebarWidth: 240, startupIntroPending: false, resolvedMotionMode: 'full', isWindowVisible: true });
    const shell = mountHookHarness(hookBridge, WorkbenchShell, {});
    const corridor = () => findElement(shell.getTree(), el => el.props['data-slot'] === 'content-corridor')!.props;
    const toggle = (sidebarOpen: boolean) => {
      useUiStore.setState({ sidebarOpen });
      shell.rerender();
    };
    try {
      toggle(false);
      expect(corridor().animate).toBeUndefined();
      expect(corridor().style).toMatchObject({ marginLeft: 52 });
      toggle(true);
      expect(corridor().style).toMatchObject({ marginLeft: 292 });
      toggle(false);
      expect(corridor().style).toMatchObject({ marginLeft: 52 });
      toggle(true);
      useUiStore.setState({ resolvedMotionMode: 'reduced' });
      toggle(false);
      expect(corridor().style).toMatchObject({ marginLeft: 52 });
      win.innerWidth = 900;
      win.dispatchEvent(new Event('resize'));
      shell.rerender();
      expect(corridor().style).toEqual({ marginLeft: 0, marginRight: 0 });
    } finally {
      shell.unmount();
    }
  });

  it('WorkbenchShell 注册 mod+, 打开设置并按单层 Escape 优先级逐层退出', () => {
    const fakeWindow = Object.assign(new EventTarget(), { innerWidth: 1440 });
    vi.stubGlobal('window', fakeWindow);

    const shell = mountHookHarness(hookBridge, WorkbenchShell, {});
    const mac = isMacPlatform();

    fakeWindow.dispatchEvent(makeKeyboardEvent({ key: ',', metaKey: mac, ctrlKey: !mac }));
    expect(useUiStore.getState().settingsModalOpen).toBe(true);

    // 四层同时激活时按 diagnostics-modal > settings-modal > command-palette > right-side-sheet 逐层退出
    useUiStore.setState((prev) => ({
      ...prev,
      diagnosticsModalOpen: true,
      settingsModalOpen: true,
      commandPaletteOpen: true,
      panes: [{ ...prev.panes[0], sheetOpen: true }, prev.panes[1]],
    }));

    fakeWindow.dispatchEvent(makeKeyboardEvent({ key: 'Escape' }));
    expect(useUiStore.getState().diagnosticsModalOpen).toBe(false);
    expect(useUiStore.getState().settingsModalOpen).toBe(true);
    expect(useUiStore.getState().commandPaletteOpen).toBe(true);
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(true);

    fakeWindow.dispatchEvent(makeKeyboardEvent({ key: 'Escape' }));
    expect(useUiStore.getState().settingsModalOpen).toBe(false);
    expect(useUiStore.getState().commandPaletteOpen).toBe(true);
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(true);

    fakeWindow.dispatchEvent(makeKeyboardEvent({ key: 'Escape' }));
    expect(useUiStore.getState().commandPaletteOpen).toBe(false);
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(true);

    fakeWindow.dispatchEvent(makeKeyboardEvent({ key: 'Escape' }));
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);

    shell.unmount();
    fakeWindow.dispatchEvent(makeKeyboardEvent({ key: ',', metaKey: mac, ctrlKey: !mac }));
    expect(useUiStore.getState().settingsModalOpen).toBe(false);
  });

  it('WorkbenchShell 支持在输入框内按 mod+n 新建对话，并将对话输入框内已输入的文本与引用芯片转移至新对话准备页', () => {
    const fakeWindow = Object.assign(new EventTarget(), { innerWidth: 1440 });
    vi.stubGlobal('window', fakeWindow);

    routerState.pathname = '/nodes/node-1/sessions/sess-1';
    useConnectionStore.setState((prev) => ({ ...prev, activeNodeId: 'node-1' }));
    useSessionStore.setState({ activeSessionId: 'sess-1', welcomeDraftMarkup: '' });
    useProjectStore.getState().setDraftRepoIds(['repo-old']);

    const shell = mountHookHarness(hookBridge, WorkbenchShell, {});
    const mac = isMacPlatform();

    // 1. 焦点位于会话对话输入框（InlineRichEditor）中且已输入内容：触发 mod+n 后转移草稿并切往新对话准备页。
    const fakeChatEditor = {
      tagName: 'DIV',
      isContentEditable: true,
      dataset: { composerMode: 'chat' },
      closest: (selector: string) =>
        selector === '[data-slot="composer-inline-editor"]' ? fakeChatEditor : null,
      childNodes: [
        { nodeType: 3, textContent: '帮我重构 ' },
        {
          nodeType: 1,
          tagName: 'SPAN',
          dataset: { refKey: 'file:src/App.tsx', refLabel: 'App.tsx' },
          childNodes: [],
        },
      ],
      focus: vi.fn(),
    };

    fakeWindow.dispatchEvent(
      makeKeyboardEvent({
        key: 'n',
        metaKey: mac,
        ctrlKey: !mac,
        target: fakeChatEditor,
      }),
    );

    expect(useSessionStore.getState().activeSessionId).toBeNull();
    expect(useSessionStore.getState().welcomeDraftMarkup).toBe(
      '帮我重构 {{ref:file:src/App.tsx|App.tsx}}',
    );
    expect(useProjectStore.getState().draftRepoIds).toEqual([]);
    expect(routerState.navigate).toHaveBeenCalledWith({
      to: '/nodes/$nodeId',
      params: { nodeId: 'node-1' },
    });

    // 2. 已处于欢迎态新对话准备页且焦点仍在欢迎态输入框时：保留已输入的草稿与预选项目，不清空重置。
    routerState.pathname = '/nodes/node-1';
    shell.rerender({});
    routerState.navigate.mockClear();
    useProjectStore.getState().setDraftRepoIds(['repo-keep']);
    const fakeWelcomeEditor = {
      tagName: 'DIV',
      isContentEditable: true,
      dataset: { composerMode: 'welcome' },
      closest: (selector: string) =>
        selector === '[data-slot="composer-inline-editor"]' ? fakeWelcomeEditor : null,
      childNodes: [{ nodeType: 3, textContent: '帮我重构 {{ref:file:src/App.tsx|App.tsx}}' }],
      focus: vi.fn(),
    };

    fakeWindow.dispatchEvent(
      makeKeyboardEvent({
        key: 'n',
        metaKey: mac,
        ctrlKey: !mac,
        target: fakeWelcomeEditor,
      }),
    );
    expect(useSessionStore.getState().welcomeDraftMarkup).toBe(
      '帮我重构 {{ref:file:src/App.tsx|App.tsx}}',
    );
    expect(useProjectStore.getState().draftRepoIds).toEqual(['repo-keep']);
    expect(fakeWelcomeEditor.focus).toHaveBeenCalledTimes(1);

    // 3. 焦点位于侧边栏等非对话输入控件（如搜索 <input>）时：mod+n 依然生效，且绝不把搜索词误注入欢迎态草稿。
    routerState.pathname = '/nodes/node-1/sessions/sess-2';
    shell.rerender({});
    useSessionStore.setState({ activeSessionId: 'sess-2', welcomeDraftMarkup: '' });
    const fakeSearchInput = {
      tagName: 'INPUT',
      isContentEditable: false,
      value: 'sidebar-search-query',
      closest: () => null,
    };

    fakeWindow.dispatchEvent(
      makeKeyboardEvent({
        key: 'n',
        metaKey: mac,
        ctrlKey: !mac,
        target: fakeSearchInput,
      }),
    );
    expect(useSessionStore.getState().activeSessionId).toBeNull();
    expect(useSessionStore.getState().welcomeDraftMarkup).toBe('');
    expect(routerState.navigate).toHaveBeenCalledWith({
      to: '/nodes/$nodeId',
      params: { nodeId: 'node-1' },
    });

    shell.unmount();
  });

  it.each([
    { query: '连字', expectedId: 'fonts-code-ligatures', expectedSection: 'typography' },
    { query: 'SSH', expectedId: 'devices-add-ssh', expectedSection: 'devices' },
    { query: '主题', expectedId: 'appearance-theme', expectedSection: 'appearance' },
    { query: '快捷键', expectedId: 'about-shortcuts', expectedSection: 'shortcuts' },
    { query: '版本', expectedId: 'about-version', expectedSection: 'about' },
    { query: '服务商', expectedId: 'harnesses-model-providers', expectedSection: 'models' },
    { query: '高阶能力', expectedId: 'harnesses-bamboo-control', expectedSection: 'advanced' },
    { query: '隔离', expectedId: 'harnesses-isolation', expectedSection: 'advanced' },
    { query: '标准文件夹', expectedId: 'marketplace-ecosystems', expectedSection: 'marketplace' },
    { query: '其他助手', expectedId: 'harnesses-agents-others', expectedSection: 'agents' },
    { query: '回退', expectedId: 'harnesses-rollback-retention', expectedSection: 'conversations' },
    { query: '隔离工作区', expectedId: 'projects-worktree-retention', expectedSection: 'conversations' },
  ])(
    'searchSettingsItems 支持跨 13 域检索词「$query」命中 $expectedId',
    ({ query, expectedId, expectedSection }) => {
      const electronCaps = createPlatformCapabilities('electron');
      const hits = searchSettingsItems(query, electronCaps);
      expect(hits.some((item) => item.id === expectedId && item.sectionId === expectedSection)).toBe(
        true,
      );
    },
  );

  it('searchSettingsItems 中项目与虚拟工作区检索项指向独立「项目」板块 projectsTarget', () => {
    const electronCaps = createPlatformCapabilities('electron');
    const addHits = searchSettingsItems('添加项目', electronCaps);
    expect(addHits.some((item) => item.id === 'projects-add' && item.projectsTarget?.view === 'library' && item.projectsTarget?.add === true)).toBe(true);
    const libHits = searchSettingsItems('项目库', electronCaps);
    expect(libHits.some((item) => item.id === 'projects-library' && item.projectsTarget?.view === 'library')).toBe(true);
    const wsHits = searchSettingsItems('虚拟工作区', electronCaps);
    expect(wsHits.some((item) => item.id === 'projects-workspaces' && item.projectsTarget?.view === 'workspace')).toBe(true);
  });

  it('searchSettingsItems 在纯 Web 能力下自动剔除 localDaemonControl / sshTunnel 条目', () => {
    const electronCaps = createPlatformCapabilities('electron');
    const webCaps = createPlatformCapabilities('web');

    expect(searchSettingsItems('本机服务启动方式', electronCaps).map((i) => i.id)).toContain(
      'devices-local-launch-mode',
    );
    expect(searchSettingsItems('本机服务启动方式', webCaps)).toEqual([]);

    expect(searchSettingsItems('SSH', electronCaps).map((i) => i.id)).toContain('devices-add-ssh');
    expect(searchSettingsItems('SSH', webCaps)).toEqual([]);
  });

  it('LiveAtelierDeskPreview 同步响应主题、排版预设、阅读字号、链接预览、流式风格与项目数', () => {
    const repos: RegisteredRepo__Output[] = [
      {
        revision: '1',
        repoId: 'repo-1',
        displayName: 'VerdorDesktop',
        originRootPath: '/work/VerdorDesktop',
        description: '',
        tags: [],
        createdUnixMs: '100',
        updatedUnixMs: '100',
      },
      {
        revision: '1',
        repoId: 'repo-2',
        displayName: 'VerdorDaemon',
        originRootPath: '/work/VerdorDaemon',
        description: '',
        tags: [],
        createdUnixMs: '200',
        updatedUnixMs: '200',
      },
    ];
    useProjectStore.setState({ registeredRepos: repos });

    useUiStore.setState({
      theme: 'light',
      resolvedTheme: 'light',
      webPreviewEnabled: true,
    });
    useUiStore.getState().setUiFontSizePx(14);
    useUiStore.getState().setProseFontSizePx(17);
    useUiStore.getState().setCodeFontSizePx(14);
    const largeHtml = renderToStaticMarkup(
      React.createElement(LiveAtelierDeskPreview, { host: 'appearance' }),
    );
    expect(largeHtml).toContain('data-md-scale="lg"');
    expect(largeHtml).toContain('data-ui-font-size="14"');
    expect(largeHtml).toContain('data-prose-font-size="17"');
    expect(largeHtml).toContain('界面 14px · 阅读 17px · 代码 14px');
    expect(largeHtml).toContain('data-slot="atelier-link-preview-card"');
    expect(largeHtml).toContain('柔和流式回放');
    expect(largeHtml).toMatch(/data-slot="atelier-project-count"[^>]*>2<\/span>/);

    useUiStore.setState({
      theme: 'dark',
      resolvedTheme: 'dark',
      webPreviewEnabled: false,
    });
    useUiStore.getState().setUiFontSizePx(12);
    useUiStore.getState().setProseFontSizePx(13);
    useUiStore.getState().setCodeFontSizePx(11);
    const smallHtml = renderToStaticMarkup(
      React.createElement(LiveAtelierDeskPreview, { host: 'fonts' }),
    );
    expect(smallHtml).toContain('data-md-scale="sm"');
    expect(smallHtml).toContain('界面 12px · 阅读 13px · 代码 11px');
    expect(smallHtml).toContain('data-slot="atelier-link-preview-minimal"');
    expect(smallHtml).toContain('柔和流式回放');

    useUiStore.getState().resetFontSizes();
    const standardHtml = renderToStaticMarkup(
      React.createElement(LiveAtelierDeskPreview, { host: 'appearance' }),
    );
    expect(standardHtml).toContain('data-md-scale="md"');
    expect(standardHtml).toContain('界面 13px · 阅读 15px · 代码 12px');
  });

  it('validateSettingsSearch 白名单与 SettingsPage 挂载深链映射至对应弹窗与分类', () => {
    expect(validateSettingsSearch({ section: 'projects' })).toEqual({ section: 'projects' });
    expect(validateSettingsSearch({ section: 'models' })).toEqual({ section: 'models' });
    expect(validateSettingsSearch({ section: 'diagnostics' })).toEqual({ section: 'diagnostics' });
    expect(validateSettingsSearch({ section: 'invalid-tab' })).toEqual({});

    useConnectionStore.setState({ activeNodeId: 'node-alpha' });
    routerState.pathname = '/nodes/node-alpha/settings';

    // 历史 ?section=projects 深链不打开设置弹窗，直接兼容重定向至 /nodes/$nodeId/projects?view=library
    routerState.search = { section: 'projects' };
    const projectsMount = mountHookHarness(hookBridge, SettingsPage, {});
    expect(useUiStore.getState().settingsModalOpen).toBe(false);
    expect(routerState.navigate).toHaveBeenCalledWith({
      to: '/nodes/$nodeId/projects',
      params: { nodeId: 'node-alpha' },
      search: { view: 'library' },
      replace: true,
    });
    projectsMount.unmount();

    useUiStore.getState().reset();
    routerState.search = { section: 'models' };
    const modelsMount = mountHookHarness(hookBridge, SettingsPage, {});
    expect(useUiStore.getState().settingsModalOpen).toBe(true);
    expect(useUiStore.getState().settingsActiveSection).toBe('models');
    modelsMount.unmount();

    useUiStore.getState().reset();
    routerState.search = { section: 'diagnostics' };
    const diagMount = mountHookHarness(hookBridge, SettingsPage, {});
    expect(useUiStore.getState().diagnosticsModalOpen).toBe(true);
    expect(useUiStore.getState().settingsModalOpen).toBe(false);
    diagMount.unmount();
  });
});

// @vitest-environment node
/**
 * `[Test]` 右侧 Git 变更列表、FileTree 文件树与文件搜索列表 Hover 滑板连贯性回归测试。
 *
 * @remarks
 * 严守 `spec/0003`（`<= 400` 行）与 `spec/0008`：
 * - 验证三处右侧 `sticky right-0` 固定栏均保持 `bg-transparent`（绝不独立铺实色背景或 `:hover` 切色截断底层 `useHoverPlate` 滑板）；
 * - 验证未水平溢出与已水平溢出两态下，左侧文字分别启用末端安全羽化（`verdor-rail-left-clip`）与横向滚距联动 Alpha 羽化（`verdor-hscroll-left-mask`）；
 * - 验证 `useHorizontalRailFade` 仅在 `scrollLeft` 真实变化时写入 `--verdor-hscroll-left`（垂直滚动零 DOM 写入），并在滚到最右端时提供精确 `maxScrollLeft`。
 */

import fs from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { DirectoryEntry__Output } from '@shared/types';
import { FileTree } from '@/components/ui/file-tree';
import { useHorizontalRailFade } from '@/components/ui/useHorizontalRailFade';
import { GitChangeRow } from '@/features/right-side/git/GitChangeRow';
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
    useId: (() => (hookBridge.current ? 'rail-fade-id' : actual.useId())) as typeof actual.useId,
  };
  return { ...wrapped, default: wrapped };
});

vi.mock('@headless-tree/react', async () => {
  const { createTree } = await vi.importActual<typeof import('@headless-tree/core')>('@headless-tree/core');
  return {
    useTree: <T,>(config: Parameters<typeof createTree<T>>[0]) => {
      const [holder] = React.useState(() => {
        const instance = createTree<T>(config);
        instance.setMounted(true);
        return { current: instance };
      });
      const [state, setState] = React.useState(() => holder.current.getState());
      holder.current.setConfig((prev) => ({
        ...prev,
        ...config,
        state: { ...state, ...config.state },
        setState: (nextState) => {
          setState(nextState as never);
          config.setState?.(nextState);
        },
      }));
      holder.current.rebuildTree();
      return holder.current;
    },
  };
});

vi.mock('@tanstack/react-virtual', async () => {
  const actual = await vi.importActual<typeof import('@tanstack/react-virtual')>('@tanstack/react-virtual');
  return {
    ...actual,
    useVirtualizer: (options: { count: number; estimateSize: () => number }) => {
      const size = options.estimateSize();
      return {
        getTotalSize: () => options.count * size,
        getVirtualItems: () =>
          Array.from({ length: options.count }, (_, index) => ({
            index,
            start: index * size,
            size,
            key: index,
          })),
        measure: () => {},
        scrollToIndex: () => {},
      };
    },
  };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((initializer?: unknown) => {
    if (typeof initializer !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(initializer as never);
    const useLiveStore = (selector?: (state: unknown) => unknown) => {
      const state = store.getState();
      return selector ? selector(state) : state;
    };
    return Object.assign(useLiveStore, store);
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

describe('右侧列表 Hover 滑板连贯性：透明右栏 + 左侧 Alpha 羽化裁切', () => {
  it('GitChangeRow 右侧栏恒透明且在溢出/未溢出两态分别启用左侧羽化裁切与真实宽度内层', () => {
    const idleHtml = renderToStaticMarkup(
      React.createElement(
        GitChangeRow,
        {
          file: { path: 'src/runtime-isolation.ts', status: 'M', staged: false, added: 3, removed: 2 },
          active: false,
          rowHeight: 28,
          horizontallyOverflowing: false,
          hasHoverActions: true,
          onSelect: vi.fn(),
        },
        React.createElement('span', null, '+3 -2'),
      ),
    );
    expect(idleHtml).toContain('data-has-hover-actions="true"');
    expect(idleHtml).toContain('data-slot="git-file-select-inner"');
    expect(idleHtml).toMatch(/data-slot="git-file-select-btn"[^>]*verdor-rail-left-clip/);
    expect(idleHtml).toMatch(/data-slot="git-file-right-rail"[^>]*verdor-git-rail-fade sticky right-0[^>]*bg-transparent/);
    expect(idleHtml).not.toContain('group-hover:bg-');

    const overflowHtml = renderToStaticMarkup(
      React.createElement(GitChangeRow, {
        file: { path: 'src/very-long-git-change-row-filename.ts', status: 'M', staged: false },
        active: true,
        rowHeight: 28,
        horizontallyOverflowing: true,
        onSelect: vi.fn(),
      }),
    );
    expect(overflowHtml).toMatch(/data-slot="git-file-select-btn"[^>]*verdor-hscroll-left-mask/);
    expect(overflowHtml).toMatch(/data-slot="git-file-right-rail"[^>]*bg-transparent/);
  });

  it('FileTree 右侧固定栏移除实色 bg-card 与独立 hover 切色，左侧轨道挂接羽化裁切', () => {
    const entries: DirectoryEntry__Output[] = [
      {
        name: 'connection-dialers.ts',
        path: 'src/main/connection-dialers.ts',
        isDir: false,
        sizeBytes: '256',
        modTimeUnixMs: '0',
        isIgnored: false,
        gitStatus: 'M',
      },
    ];
    const harness = mountHookHarness(hookBridge, FileTree, {
      directories: { '': entries },
      expanded: [],
      onExpandedChange: vi.fn(),
      onOpen: vi.fn(),
      renderActions: () => React.createElement('button', { type: 'button' }, '@'),
    });
    try {
      const tree = harness.getTree();
      const leftTrack = findElement(tree, (el) => el.props['data-slot'] === 'file-tree-row-left-track');
      const rightRail = findElement(tree, (el) => el.props['data-slot'] === 'file-tree-row-right-rail');
      expect(leftTrack).not.toBeNull();
      expect(String(leftTrack!.props.className)).toContain('verdor-rail-left-clip');
      expect(rightRail).not.toBeNull();
      const rightClass = String(rightRail!.props.className);
      expect(rightClass).toContain('sticky right-0');
      expect(rightClass).toContain('bg-transparent');
      expect(rightClass).not.toContain('bg-card');
      expect(rightClass).not.toContain('group-hover:bg-');
      expect(rightClass).not.toContain('shadow-[-10px_0_10px_-6px_var(--card)]');
    } finally {
      harness.unmount();
    }
  });

  it('globals.css 与 RightFilesPane 搜索行均严守右栏纯透明与左侧 mask-image 契约', () => {
    const globalsCss = fs.readFileSync(
      path.resolve(process.cwd(), 'src/renderer/styles/globals.css'),
      'utf8',
    );
    expect(globalsCss).toContain('.verdor-git-rail-fade {\n  background-color: transparent;');
    expect(globalsCss).not.toContain('.verdor-git-rail-fade::before');
    expect(globalsCss).toContain("[data-horizontal-overflow='true'] .verdor-hscroll-left-mask");
    expect(globalsCss).toContain('.verdor-rail-left-clip');

    const filesPaneSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/renderer/features/right-side/RightFilesPane.tsx'),
      'utf8',
    );
    expect(filesPaneSrc).toContain('data-slot="file-search-scroll"');
    expect(filesPaneSrc).toContain('rowSelector: \'[data-slot="right-files-search-row"]\'');
    expect(filesPaneSrc).toContain('data-slot="file-tree-row-actions-reveal"');
    expect(filesPaneSrc).toContain(
      'className="sticky right-0 z-[1] flex h-full shrink-0 items-center rounded-r-md bg-transparent pl-1.5 pr-2"',
    );
    expect(filesPaneSrc).toContain('enabled: Boolean(flat && !isSearchTreeMode)');
    expect(filesPaneSrc).not.toContain('group-hover:bg-[color-mix(in_srgb,var(--accent)_60%,var(--card))]');
    expect(globalsCss).toContain("[data-scrolling='true'] .group:hover [data-slot='file-tree-row-actions-reveal']");
    expect(globalsCss).toContain("[data-slot='file-tree-row-actions-reveal']:not(:last-child)");
  });

  it('useHorizontalRailFade 同步几何 CSS 变量且垂直滚动（scrollLeft 不变）期间零 DOM 写入', () => {
    const listeners = new Map<string, Set<() => void>>();
    const cssProps = new Map<string, string>();
    const setProperty = vi.fn((name: string, value: string) => {
      cssProps.set(name, value);
    });
    const fakeEl = {
      scrollLeft: 0,
      clientWidth: 280,
      scrollWidth: 444,
      dataset: {} as Record<string, string>,
      style: { setProperty },
      addEventListener: (type: string, fn: () => void) => {
        (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(fn);
      },
      removeEventListener: (type: string, fn: () => void) => {
        listeners.get(type)?.delete(fn);
      },
    };
    const scrollRef = { current: fakeEl as unknown as HTMLElement };

    function Probe() {
      useHorizontalRailFade({ scrollRef, enabled: true, defaultRailWidthPx: 76 });
      return null;
    }

    const harness = mountHookHarness(hookBridge, Probe, {});
    try {
      expect(cssProps.get('--verdor-hscroll-left')).toBe('0px');
      expect(cssProps.get('--verdor-hscroll-vp')).toBe('280px');
      expect(cssProps.get('--verdor-hscroll-max')).toBe('164px');
      expect(cssProps.get('--verdor-hscroll-rail-w')).toBe('76px');
      expect(fakeEl.dataset.horizontalOverflow).toBe('true');

      setProperty.mockClear();
      // 模拟纯垂直滚动：scrollLeft 仍为 0，应零次调用 setProperty
      for (const fn of listeners.get('scroll') ?? []) fn();
      expect(setProperty).not.toHaveBeenCalled();

      // 模拟横向滚动至 92px：仅写入 --verdor-hscroll-left
      fakeEl.scrollLeft = 92;
      for (const fn of listeners.get('scroll') ?? []) fn();
      expect(setProperty).toHaveBeenCalledTimes(1);
      expect(setProperty).toHaveBeenCalledWith('--verdor-hscroll-left', '92px');
    } finally {
      harness.unmount();
    }
  });
});

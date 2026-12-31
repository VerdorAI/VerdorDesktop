// @vitest-environment node
/**
 * GitHub / 插件详情居中讨论流对称拖拽调宽与右侧语境轨宽度持久化单元测试
 * （严守 `spec/0003` 单文件 <= 400 行、零跳过、零模拟假数据）。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HookDispatcher } from './helpers/settings-test-harness';
import { findElement, mountHookHarness } from './helpers/settings-test-harness';

const hookBridge = vi.hoisted(() => ({ current: null as HookDispatcher | null }));

vi.mock('react', async () => {
  const a = await vi.importActual<typeof import('react')>('react');
  const w: typeof a = {
    ...a,
    useState: ((...x: Parameters<typeof a.useState>) =>
      hookBridge.current ? hookBridge.current.useState(...x) : a.useState(...x)) as typeof a.useState,
    useMemo: ((...x: Parameters<typeof a.useMemo>) =>
      hookBridge.current ? hookBridge.current.useMemo(...x) : a.useMemo(...x)) as typeof a.useMemo,
    useCallback: ((...x: Parameters<typeof a.useCallback>) =>
      hookBridge.current ? hookBridge.current.useCallback(...x) : a.useCallback(...x)) as typeof a.useCallback,
    useRef: ((...x: Parameters<typeof a.useRef>) =>
      hookBridge.current ? hookBridge.current.useRef(...x) : a.useRef(...x)) as typeof a.useRef,
    useEffect: ((...x: Parameters<typeof a.useEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...x) : a.useEffect(...x)) as typeof a.useEffect,
    useLayoutEffect: ((...x: Parameters<typeof a.useLayoutEffect>) =>
      hookBridge.current ? hookBridge.current.useEffect(...x) : a.useLayoutEffect(...x)) as typeof a.useLayoutEffect,
    useContext: ((...x: Parameters<typeof a.useContext>) =>
      hookBridge.current ? hookBridge.current.useContext(...x) : a.useContext(...x)) as typeof a.useContext,
    useSyncExternalStore: ((...x: Parameters<typeof a.useSyncExternalStore>) =>
      hookBridge.current ? x[1]() : a.useSyncExternalStore(...x)) as typeof a.useSyncExternalStore,
  };
  return { ...w, default: w };
});

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const createLive: typeof actual.create = ((init?: unknown) => {
    if (typeof init !== 'function') return (inner: unknown) => createLive(inner as never);
    const store = actual.create(init as never);
    return Object.assign(
      (sel?: (s: unknown) => unknown) => (sel ? sel(store.getState()) : store.getState()),
      store,
    );
  }) as typeof actual.create;
  return { ...actual, create: createLive };
});

import { changeRendererLanguage, rendererI18n } from '@/i18n';
import {
  PLUGIN_DETAIL_CONTENT_WIDTH_DEFAULT,
  PLUGIN_DETAIL_CONTENT_WIDTH_MIN,
  PLUGIN_RAIL_WIDTH_DEFAULT,
  PLUGIN_RAIL_WIDTH_MAX,
  PLUGIN_RAIL_WIDTH_MIN,
  useUiStore,
} from '@/stores/ui.store';
import {
  PLUGIN_DETAIL_COMPOSER_EXTRA_WIDTH_PX,
  resolveEffectivePluginDetailWidth,
  SduiThreadWidthResizeHandles,
  type PluginDetailStageWidthState,
} from '@/features/plugins/sdui/primitives/SduiThreadWidthResize';

describe('SduiThreadWidthResizeHandles & plugin detail custom width', () => {
  beforeEach(async () => {
    await changeRendererLanguage('zh-CN');
    useUiStore.getState().resetPluginDetailContentMaxWidthPx();
    useUiStore.getState().resetPluginRailWidthPx();
  });

  afterEach(() => {
    hookBridge.current = null;
  });

  it('resolves default 840px, clamps to container bounds, and disables handles on narrow canvases', () => {
    const wideDefault = resolveEffectivePluginDetailWidth({
      persistedWidthPx: null,
      draftWidthPx: null,
      containerWidthPx: 1200,
    });
    expect(wideDefault).toMatchObject({
      defaultWidthPx: PLUGIN_DETAIL_CONTENT_WIDTH_DEFAULT,
      effectiveWidthPx: 840,
      minWidthPx: PLUGIN_DETAIL_CONTENT_WIDTH_MIN,
      maxWidthPx: 1152,
      canResize: true,
      isDragging: false,
    });

    const clamped = resolveEffectivePluginDetailWidth({
      persistedWidthPx: 1400,
      draftWidthPx: null,
      containerWidthPx: 948,
    });
    expect(clamped.maxWidthPx).toBe(900);
    expect(clamped.effectiveWidthPx).toBe(900);
    expect(clamped.canResize).toBe(true);

    const narrow = resolveEffectivePluginDetailWidth({
      persistedWidthPx: null,
      draftWidthPx: null,
      containerWidthPx: 600,
    });
    expect(narrow.canResize).toBe(false);
  });

  it('supports symmetric drag, live px chip only while dragging, double-click reset, and keyboard steps', () => {
    const InnerHandles = (
      SduiThreadWidthResizeHandles as unknown as {
        type: React.FC<React.ComponentProps<typeof SduiThreadWidthResizeHandles>>;
      }
    ).type;

    const makeState = (): PluginDetailStageWidthState => {
      const ui = useUiStore.getState();
      const resolved = resolveEffectivePluginDetailWidth({
        persistedWidthPx: ui.pluginDetailContentMaxWidthPx,
        draftWidthPx: ui.pluginDetailContentWidthDraftPx,
        containerWidthPx: 1248,
      });
      return {
        ...resolved,
        maxWidthStyle: { maxWidth: `${resolved.effectiveWidthPx}px` },
        composerMaxWidthStyle: {
          maxWidth: `${resolved.effectiveWidthPx + PLUGIN_DETAIL_COMPOSER_EXTRA_WIDTH_PX}px`,
        },
      };
    };

    const harness = mountHookHarness(hookBridge, InnerHandles, {
      widthState: makeState(),
      desktop: true,
    });

    // 非拖拽态不显示 px 实时气泡
    expect(
      findElement(harness.getTree(), (el) => el.props['data-slot'] === 'sdui-thread-width-chip'),
    ).toBeNull();

    const rightHandle = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'sdui-thread-width-handle-right',
    );
    expect(rightHandle).toBeTruthy();

    // 右侧手柄向右拖 50px -> 居中对称 2x 放大至 940px
    (rightHandle!.props.onPointerDown as (e: unknown) => void)({
      button: 0,
      pointerId: 1,
      clientX: 900,
      preventDefault: () => {},
      currentTarget: { setPointerCapture: () => {} },
    });
    (rightHandle!.props.onPointerMove as (e: unknown) => void)({
      pointerId: 1,
      clientX: 950,
    });
    expect(useUiStore.getState().pluginDetailContentWidthDraftPx).toBe(940);

    harness.rerender({ widthState: makeState(), desktop: true });
    const liveChip = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'sdui-thread-width-chip',
    );
    expect(liveChip).toBeTruthy();
    expect(liveChip?.props.children).toEqual([940, 'px']);

    // 松手后固化持久化偏好并隐藏气泡
    (rightHandle!.props.onPointerUp as (e: unknown) => void)({
      pointerId: 1,
      clientX: 950,
    });
    expect(useUiStore.getState().pluginDetailContentMaxWidthPx).toBe(940);
    expect(useUiStore.getState().pluginDetailContentWidthDraftPx).toBeNull();

    harness.rerender({ widthState: makeState(), desktop: true });
    expect(
      findElement(harness.getTree(), (el) => el.props['data-slot'] === 'sdui-thread-width-chip'),
    ).toBeNull();

    // 键盘右键步进 +20px；Home / 双击复位默认 840px
    const updatedRight = findElement(
      harness.getTree(),
      (el) => el.props['data-slot'] === 'sdui-thread-width-handle-right',
    );
    (updatedRight!.props.onKeyDown as (e: unknown) => void)({
      key: 'ArrowRight',
      preventDefault: () => {},
    });
    expect(useUiStore.getState().pluginDetailContentMaxWidthPx).toBe(960);

    (updatedRight!.props.onDoubleClick as () => void)();
    expect(useUiStore.getState().pluginDetailContentMaxWidthPx).toBeNull();
    harness.unmount();
  });

  it('clamps pluginRailWidthPx preference bounds and renders localized handle labels without raw i18n keys', async () => {
    const ui = useUiStore.getState();
    ui.setPluginRailWidthPx(999, { persist: false });
    expect(useUiStore.getState().pluginRailWidthPx).toBe(PLUGIN_RAIL_WIDTH_MAX);
    ui.setPluginRailWidthPx(100, { persist: false });
    expect(useUiStore.getState().pluginRailWidthPx).toBe(PLUGIN_RAIL_WIDTH_MIN);
    ui.resetPluginRailWidthPx();
    expect(useUiStore.getState().pluginRailWidthPx).toBe(PLUGIN_RAIL_WIDTH_DEFAULT);

    const widthState: PluginDetailStageWidthState = {
      ...resolveEffectivePluginDetailWidth({
        persistedWidthPx: 920,
        draftWidthPx: null,
        containerWidthPx: 1248,
      }),
      maxWidthStyle: { maxWidth: '920px' },
      composerMaxWidthStyle: {
        maxWidth: `${920 + PLUGIN_DETAIL_COMPOSER_EXTRA_WIDTH_PX}px`,
      },
    };
    const zhHtml = renderToStaticMarkup(
      React.createElement(
        I18nextProvider,
        { i18n: rendererI18n },
        React.createElement(SduiThreadWidthResizeHandles, { widthState, desktop: true }),
      ),
    );
    expect(zhHtml).toContain('data-slot="sdui-thread-width-handle-left"');
    expect(zhHtml).toContain('data-slot="sdui-thread-width-handle-right"');
    expect(zhHtml).not.toContain('sdui.thread.widthHandle');

    await changeRendererLanguage('en-US');
    const enHtml = renderToStaticMarkup(
      React.createElement(
        I18nextProvider,
        { i18n: rendererI18n },
        React.createElement(SduiThreadWidthResizeHandles, { widthState, desktop: true }),
      ),
    );
    expect(enHtml).toContain('840px');
    expect(enHtml).not.toContain('sdui.thread.widthHandle');
  });
});

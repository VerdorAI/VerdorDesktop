// @vitest-environment node
/**
 * `plan/0087` Stage 4.3（Part 3 · `design/0084` / `design/0099`）：对话顶部居中悬浮拖拽回收坞（`LabelTrashDropDock`）、
 * 只读源 100% 静默保护、可移除源（`.composer-chip` / 附件 / 看板状态行）拖入移除与 6.5s 统一撤回 Toast、
 * 以及原容器内部松手自源重投豁免（Self-Drop Exemption）单元测试。
 */

import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

import {
  LabelDragOverlay,
  LabelTrashDropDock,
  buildFileLabelDragDescriptor,
  getActiveLabelDiscardUndoSnapshot,
  getActiveLabelDragSnapshot,
  registerLabelDropZone,
  resetLabelDragManagerForTests,
  shouldSuppressLabelDragClick,
  startPendingLabelDrag,
  triggerActiveLabelDiscardUndo,
} from '@/components/label-drag';
import { ComposerAttachments } from '@/features/composer/ComposerAttachments';
import { createInlineLabelPresentation } from '@/features/link-preview/resolveLabelPresentation';
import { isCompatibleBoardStatusDrag } from '@/features/right-side/board/PluginStatusCard';
import { MotionFeatureBoundary } from '@/lib/motion';
import { useUiStore } from '@/stores/ui.store';

function installFakeWindow() {
  const handlers = new Map<string, Set<EventListener>>();
  const win = {
    innerWidth: 1440,
    innerHeight: 900,
    getSelection: () => ({ removeAllRanges: () => {} }),
    addEventListener: (type: string, fn: EventListener) => {
      if (!handlers.has(type)) handlers.set(type, new Set());
      handlers.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: EventListener) => {
      handlers.get(type)?.delete(fn);
    },
    dispatch: (type: string, init: Record<string, unknown>) => {
      const ev = { type, preventDefault: () => {}, stopPropagation: () => {}, ...init };
      for (const fn of handlers.get(type) ?? []) fn(ev as unknown as Event);
    },
    setTimeout,
    clearTimeout,
  };
  vi.stubGlobal('window', win);
  return win;
}

const fakeOriginEl = {
  getBoundingClientRect: () => ({ left: 260, top: 720, width: 130, height: 24 }),
} as unknown as HTMLElement;

function makePointerDownEvent(x = 280, y = 730) {
  return {
    button: 0, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false,
    pointerId: 7, clientX: x, clientY: y, currentTarget: fakeOriginEl, preventDefault: () => {},
  } as unknown as React.PointerEvent<HTMLElement>;
}

describe('Stage 2B.7 & design/0084 · LabelTrashDropDock 顶部悬浮拖拽回收坞与双源防自吞闭环', () => {
  beforeEach(() => {
    hookBridge.current = null;
    resetLabelDragManagerForTests();
    useUiStore.getState().reset();
  });

  afterEach(() => {
    hookBridge.current = null;
    resetLabelDragManagerForTests();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('常态及拎起只读历史消息 InlineLabel / 真实磁盘源码文件时，LabelTrashDropDock 100% 隐藏零 DOM', () => {
    const win = installFakeWindow();
    expect(
      renderToStaticMarkup(
        <MotionFeatureBoundary>
          <LabelTrashDropDock />
        </MotionFeatureBoundary>,
      ),
    ).toBe('');

    // 拎起只读物理磁盘文件（无 discard 契约）：垃圾桶必须保持 100% 隐藏
    const fileDesc = buildFileLabelDragDescriptor({
      sourceId: 'right-files:src/App.tsx',
      filePath: 'src/App.tsx',
      workspaceRoot: '/ws/repo',
    });
    startPendingLabelDrag(makePointerDownEvent(), fileDesc);
    win.dispatch('pointermove', { pointerId: 7, clientX: 340, clientY: 500 });
    expect(getActiveLabelDragSnapshot()?.phase).toBe('dragging');
    expect(getActiveLabelDragSnapshot()?.source.discard).toBeUndefined();
    expect(
      renderToStaticMarkup(
        <MotionFeatureBoundary>
          <LabelTrashDropDock />
        </MotionFeatureBoundary>,
      ),
    ).toBe('');
    win.dispatch('pointerup', { pointerId: 7, clientX: 340, clientY: 500 });
  });

  it('拎起含 discard 契约源时唤醒柔光幕与宽幅虚线坞，悬停锁定 Armed、松手向心移除并支持一键撤回，按 Esc 安全取消', async () => {
    const win = installFakeWindow();
    let draftChips = ['src/App.tsx', 'README.md'];
    const onDiscardSpy = vi.fn(() => {
      const prev = [...draftChips];
      draftChips = draftChips.filter((c) => c !== 'src/App.tsx');
      return () => {
        draftChips = prev;
      };
    });

    const trashDockEl = {
      isConnected: true,
      getBoundingClientRect: () => ({ left: 420, top: 14, width: 420, height: 62 }),
      querySelector: () => ({
        getBoundingClientRect: () => ({ left: 434, top: 26, width: 38, height: 38 }),
      }),
    } as unknown as HTMLElement;

    const dockHarness = mountHookHarness(hookBridge, LabelTrashDropDock, {});
    expect(dockHarness.getTree()).toBeNull();

    startPendingLabelDrag(makePointerDownEvent(), {
      sourceId: 'composer-chip:zone-1:0:file:src/App.tsx',
      presentation: createInlineLabelPresentation({
        kind: 'file',
        displayName: 'App.tsx',
        targetKey: 'file:src/App.tsx',
      }),
      chipPayload: { targetKey: 'file:src/App.tsx', displayName: 'App.tsx' },
      compact: true,
      discard: {
        kind: 'composer-chip',
        originContainerId: 'composer-drop-zone-1',
        itemLabel: 'App.tsx',
        confirmHint: '松手立即从草稿移除',
        onDiscard: onDiscardSpy,
      },
    });

    win.dispatch('pointermove', { pointerId: 7, clientX: 520, clientY: 420 });
    const readyHtml = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <LabelTrashDropDock />
      </MotionFeatureBoundary>,
    );
    expect(readyHtml).toContain('data-slot="label-trash-wake-aura"');
    expect(readyHtml).toContain('data-slot="label-trash-dock"');
    expect(readyHtml).toContain('拖到此处移除');
    expect(readyHtml).toContain('App.tsx');

    dockHarness.rerender({});
    const dockMotionEl = findElement(
      dockHarness.getTree(),
      (el) => el.props?.['data-slot'] === 'label-trash-dock',
    );
    expect(dockMotionEl).not.toBeNull();
    (dockMotionEl as unknown as { ref: { current: unknown } }).ref.current = trashDockEl;

    win.dispatch('pointermove', { pointerId: 7, clientX: 610, clientY: 42 });
    expect(getActiveLabelDragSnapshot()?.hoveredZoneKind).toBe('trash');

    const ghostHtml = renderToStaticMarkup(
      <MotionFeatureBoundary>
        <LabelDragOverlay />
      </MotionFeatureBoundary>,
    );
    expect(ghostHtml).toContain('data-over-trash="true"');

    // 松手释放 -> 结算为 outcome='discarded'、向图标座圆心 (453, 45) 收缩、执行移除并推送统一撤回 Toast（零野生撤回栏）
    win.dispatch('pointerup', { pointerId: 7, clientX: 610, clientY: 42 });
    expect(onDiscardSpy).toHaveBeenCalledTimes(1);
    expect(draftChips).toEqual(['README.md']);
    expect(getActiveLabelDragSnapshot()).toMatchObject({
      phase: 'settling',
      outcome: 'discarded',
      dropPoint: { x: 453, y: 45 },
    });
    expect(getActiveLabelDiscardUndoSnapshot()?.itemLabel).toBe('App.tsx');

    const discardToast = useUiStore.getState().toasts.at(-1);
    expect(discardToast).toMatchObject({
      level: 'info', durationMs: 6500, message: expect.stringContaining('App.tsx'),
      action: expect.objectContaining({ label: '撤回', onClick: expect.any(Function) }),
    });
    expect(renderToStaticMarkup(<MotionFeatureBoundary><LabelTrashDropDock /></MotionFeatureBoundary>)).not.toContain('label-trash-undo-bar');
    await discardToast!.action!.onClick();
    expect(draftChips).toEqual(['src/App.tsx', 'README.md']);
    expect(getActiveLabelDiscardUndoSnapshot()).toBeNull();
    expect(useUiStore.getState().toasts).toHaveLength(0);

    // 二次起拖按 Escape 中断 -> 绝不误触发 onDiscard
    startPendingLabelDrag(makePointerDownEvent(), {
      sourceId: 'composer-chip:zone-1:1:file:README.md',
      presentation: createInlineLabelPresentation({ kind: 'file', displayName: 'README.md', targetKey: 'file:README.md' }),
      chipPayload: { targetKey: 'file:README.md', displayName: 'README.md' },
      discard: { kind: 'composer-chip', originContainerId: 'composer-drop-zone-1', itemLabel: 'README.md', confirmHint: '松手立即从草稿移除', onDiscard: onDiscardSpy },
    });
    win.dispatch('pointermove', { pointerId: 7, clientX: 610, clientY: 42 });
    win.dispatch('keydown', { key: 'Escape' });
    expect(onDiscardSpy).toHaveBeenCalledTimes(1);
    expect(getActiveLabelDragSnapshot()?.outcome).toBe('cancelled');
  });

  it('短按 < 5px 保留芯片点击；原容器内松手（ComposerBar & PluginStatusCard）自源重投豁免零重复；附件拖入移除可撤回', async () => {
    const win = installFakeWindow();
    const composerZoneId = 'composer-drop-zone-main';
    const composerDrops: string[] = [];

    registerLabelDropZone({
      id: composerZoneId,
      kind: 'composer',
      priority: 0,
      getElement: () =>
        ({
          isConnected: true,
          getBoundingClientRect: () => ({ left: 200, top: 680, width: 680, height: 110 }),
        }) as unknown as HTMLElement,
      accepts: (payload, source) =>
        source?.discard?.originContainerId !== composerZoneId && Boolean(payload.targetKey),
      onDrop: (payload) => {
        composerDrops.push(payload.targetKey);
        return true;
      },
    });

    // 1. 短按移动 < 5px 松手：不抑制 click，onChipClick 照常执行
    const chipPresentation = createInlineLabelPresentation({
      kind: 'file', displayName: 'App.tsx', targetKey: 'file:src/App.tsx',
    });
    const chipDesc = {
      sourceId: 'composer-chip:0',
      presentation: chipPresentation,
      chipPayload: { targetKey: 'file:src/App.tsx', displayName: 'App.tsx' },
      discard: {
        kind: 'composer-chip' as const,
        originContainerId: composerZoneId,
        confirmHint: '松手立即从草稿移除',
        onDiscard: () => {},
      },
    };
    startPendingLabelDrag(makePointerDownEvent(280, 730), chipDesc);
    win.dispatch('pointermove', { pointerId: 7, clientX: 282, clientY: 731 });
    win.dispatch('pointerup', { pointerId: 7, clientX: 282, clientY: 731 });
    expect(shouldSuppressLabelDragClick()).toBe(false);
    expect(composerDrops).toHaveLength(0);

    // 2. 拖拽 >= 5px 但在原输入舱内部松手：自源豁免，绝不重复插入同一枚芯片
    startPendingLabelDrag(makePointerDownEvent(280, 730), chipDesc);
    win.dispatch('pointermove', { pointerId: 7, clientX: 350, clientY: 735 });
    expect(getActiveLabelDragSnapshot()?.hoveredZoneId).toBeNull();
    win.dispatch('pointerup', { pointerId: 7, clientX: 350, clientY: 735 });
    expect(composerDrops).toHaveLength(0);
    expect(getActiveLabelDragSnapshot()?.outcome).toBe('cancelled');

    // 3. 看板状态行同样具备自源重投豁免
    const boardZoneId = 'board-status-zone-1';
    expect(
      isCompatibleBoardStatusDrag(
        {
          id: 'board-status:verdor-github:pr:251',
          presentation: createInlineLabelPresentation({
            kind: 'plugin',
            displayName: '#251 PR',
            targetKey: 'https://github.com/VerdorAI/VerdorDaemon/pull/251',
            tone: 'plugin',
            trailing: null,
          }),
          chipPayload: {
            targetKey: 'https://github.com/VerdorAI/VerdorDaemon/pull/251',
            displayName: '#251 PR',
            pluginEntity: {
              pluginId: 'verdor-github',
              canonicalUrl: 'https://github.com/VerdorAI/VerdorDaemon/pull/251',
              targetKey: 'pr:251',
            },
          },
          sourceRect: { left: 1000, top: 200, width: 240, height: 48 },
          pointerStart: { x: 1050, y: 220 },
          grabOffset: { x: 50, y: 20 },
          discard: {
            kind: 'board-status',
            originContainerId: boardZoneId,
            confirmHint: '松手立即移出看板状态',
            onDiscard: () => {},
          },
        },
        [],
        {
          'plugin:verdor-github': {
            tabId: 'plugin:verdor-github',
            pluginId: 'verdor-github',
            register: true,
            title: 'GitHub',
            sheet: { enabled: true, policy: 'sheet-on-select', defaultWidthRatio: 0.72 },
            supportsBoardTracking: true,
          },
        },
        boardZoneId,
      ),
    ).toBe(false);

    // 4. ComposerAttachments 单附件可拖拽拎出丢入回收坞移除并撤回
    const removedAttIds: string[] = [];
    const restoredAttIds: string[] = [];
    registerLabelDropZone({
      id: 'trash-zone-att',
      kind: 'trash',
      priority: 60,
      getElement: () =>
        ({
          isConnected: true,
          getBoundingClientRect: () => ({ left: 420, top: 14, width: 420, height: 62 }),
        }) as unknown as HTMLElement,
      accepts: (_p, s) => Boolean(s?.discard),
      onDrop: () => true,
    });
    const attHarness = mountHookHarness(hookBridge, ComposerAttachments, {
      externalFiles: [{ id: 'att-1', kind: 'image', name: 'sketch.png', sizeLabel: '128 KB' }],
      originContainerId: composerZoneId,
      onRemoveExternalFile: (id) => removedAttIds.push(id),
      onRestoreExternalFile: (att) => restoredAttIds.push(att.id),
    });
    const stackTrigger = findElement(
      attHarness.getTree(),
      (el) => el.props?.['data-slot'] === 'composer-attachment-stack',
    );
    expect(stackTrigger).not.toBeNull();
    (stackTrigger!.props.onPointerDown as (e: unknown) => void)(makePointerDownEvent(780, 720));
    win.dispatch('pointermove', { pointerId: 7, clientX: 600, clientY: 40 });
    win.dispatch('pointerup', { pointerId: 7, clientX: 600, clientY: 40 });
    expect(removedAttIds).toEqual(['att-1']);
    await triggerActiveLabelDiscardUndo();
    expect(restoredAttIds).toEqual(['att-1']);
  });
});

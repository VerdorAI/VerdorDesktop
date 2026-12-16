import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { activeLabelDragRef, capturedBackdropPropsRef } = vi.hoisted(() => ({
  activeLabelDragRef: {
    current: null as null | { readonly phase: 'dragging' | 'settling'; readonly sessionId: number },
  },
  capturedBackdropPropsRef: {
    current: null as null | Record<string, unknown>,
  },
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

vi.mock('motion/react', async () => {
  const actual = await vi.importActual<typeof import('motion/react')>('motion/react');
  const WrappedMDiv = React.forwardRef<HTMLDivElement, Record<string, unknown>>((props, ref) => {
    if (props['data-slot'] === 'right-sheet-backdrop') {
      capturedBackdropPropsRef.current = props;
    }
    const {
      initial: _i,
      animate: _a,
      exit: _e,
      transition: _t,
      onAnimationComplete: _oac,
      ...domProps
    } = props;
    return React.createElement('div', { ...domProps, ref });
  });
  return {
    ...actual,
    AnimatePresence: ({ children }: { children?: React.ReactNode }) => React.createElement(React.Fragment, null, children),
    m: new Proxy(actual.m, {
      get(target, prop) {
        if (prop === 'div') return WrappedMDiv;
        return Reflect.get(target, prop);
      },
    }),
  };
});

vi.mock('@/components/label-drag', async () => {
  const actual = await vi.importActual<typeof import('@/components/label-drag')>('@/components/label-drag');
  return {
    ...actual,
    useActiveLabelDrag: () => activeLabelDragRef.current,
  };
});

vi.mock('@/features/right-side/RightSideCard', () => ({
  RightSideCard: ({ paneIdx }: { paneIdx: 0 | 1 }) =>
    React.createElement('aside', { 'data-slot': `mock-right-card-${paneIdx}` }),
}));

import { RightSideStack } from '@/features/right-side/RightSideStack';
import { handleOutsideSheetMouseDown } from '@/features/right-side/useOutsideSheetCollapse';
import { useUiStore } from '@/stores/ui.store';

function renderStack(props: Partial<React.ComponentProps<typeof RightSideStack>> = {}): string {
  capturedBackdropPropsRef.current = null;
  return renderToStaticMarkup(
    React.createElement(RightSideStack, {
      visible: true,
      viewportWidth: 1440,
      isNarrowViewport: false,
      isMobileViewport: false,
      ...props,
    }),
  );
}

describe('BUG 0137 · 覆盖式 Sheet 遮罩拦截点击穿透与一键关闭协同', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
    activeLabelDragRef.current = null;
    capturedBackdropPropsRef.current = null;
  });

  afterEach(() => {
    activeLabelDragRef.current = null;
    capturedBackdropPropsRef.current = null;
    vi.restoreAllMocks();
  });

  it('覆盖式 Sheet 展开时在 right-side-stack 前挂载全屏遮罩，收起后卸载；宽屏内嵌与移动全屏不挂载遮罩', () => {
    const store = useUiStore.getState();
    store.setRightOpen(true);
    store.setRightBaseWidth(380);
    store.openModuleInPane(0, 'files');

    // 1. 未展开 Sheet：无遮罩，stack 层级为 --z-side-float
    const closedHtml = renderStack();
    expect(closedHtml).not.toContain('data-slot="right-sheet-backdrop"');
    expect(closedHtml).toContain('z-[var(--z-side-float)]');

    // 2. 展开覆盖式 Sheet：遮罩位于 right-side-stack 之前且同处 --z-sheet-float，全屏拦截指针事件
    store.selectItemForSheet(0, 'AGENTS.md');
    const openHtml = renderStack();
    const backdropIdx = openHtml.indexOf('data-slot="right-sheet-backdrop"');
    const stackIdx = openHtml.indexOf('data-slot="right-side-stack"');
    expect(backdropIdx).toBeGreaterThan(-1);
    expect(stackIdx).toBeGreaterThan(backdropIdx);
    expect(openHtml).toContain('fixed inset-0 z-[var(--z-sheet-float)]');
    expect(openHtml).toContain('pointer-events-auto');
    expect(openHtml).toContain('data-dragging-passthrough="false"');
    expect(openHtml).toContain('aria-label="关闭详情面板"');

    // 3. 物理标签拖拽期间（BUG 0126）：遮罩切换为 pointer-events-none 放行底层投放目标
    activeLabelDragRef.current = { phase: 'dragging', sessionId: 7 };
    const draggingHtml = renderStack();
    expect(draggingHtml).toContain('data-dragging-passthrough="true"');
    expect(draggingHtml).toContain('pointer-events-none');
    activeLabelDragRef.current = null;

    // 4. 宽屏内嵌直显双栏态（isInlineDetail）：并列布局不覆盖主画布，不挂载遮罩
    store.setRightBaseWidth(980);
    const inlineHtml = renderStack({ viewportWidth: 1920 });
    expect(inlineHtml).not.toContain('data-slot="right-sheet-backdrop"');

    // 5. 移动全屏态（isMobileViewport）：不挂载背后遮罩
    store.setRightBaseWidth(380);
    const mobileHtml = renderStack({ viewportWidth: 640, isMobileViewport: true });
    expect(mobileHtml).not.toContain('data-slot="right-sheet-backdrop"');

    // 6. 收起 Sheet 后遮罩卸载，恢复底层交互
    store.collapseAllSheets();
    const collapsedHtml = renderStack();
    expect(collapsedHtml).not.toContain('data-slot="right-sheet-backdrop"');
  });

  it('点击遮罩层完整阻断 pointerdown/mousedown/wheel/click 穿透并调用 collapseAllSheets', () => {
    const store = useUiStore.getState();
    store.setRightOpen(true);
    store.setRightBaseWidth(380);
    store.openModuleInPane(0, 'git');
    store.selectItemForSheet(0, 'src/main.ts');
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(true);

    renderStack();
    const props = capturedBackdropPropsRef.current as {
      onPointerDown: (e: { preventDefault: () => void; stopPropagation: () => void }) => void;
      onMouseDown: (e: { preventDefault: () => void; stopPropagation: () => void }) => void;
      onClick: (e: { preventDefault: () => void; stopPropagation: () => void }) => void;
      onContextMenu: (e: { preventDefault: () => void; stopPropagation: () => void }) => void;
      onWheel: (e: { stopPropagation: () => void }) => void;
    } | null;
    expect(props).not.toBeNull();

    // pointerdown / mousedown 必须吞掉事件且不提前卸载遮罩
    const pd = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
    props!.onPointerDown(pd);
    expect(pd.preventDefault).toHaveBeenCalledOnce();
    expect(pd.stopPropagation).toHaveBeenCalledOnce();
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(true);

    const md = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
    props!.onMouseDown(md);
    expect(md.preventDefault).toHaveBeenCalledOnce();
    expect(md.stopPropagation).toHaveBeenCalledOnce();
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(true);

    // wheel 阻断向底层滚动传播
    const wh = { stopPropagation: vi.fn() };
    props!.onWheel(wh);
    expect(wh.stopPropagation).toHaveBeenCalledOnce();

    // click 彻底吞掉穿透并安全关闭 Sheet
    const ck = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
    props!.onClick(ck);
    expect(ck.preventDefault).toHaveBeenCalledOnce();
    expect(ck.stopPropagation).toHaveBeenCalledOnce();
    expect(useUiStore.getState().panes[0].sheetOpen).toBe(false);
  });

  it('handleOutsideSheetMouseDown 遇到遮罩不抢跑，无遮罩兜底外部点击时阻断穿透再收起', () => {
    const onCollapse = vi.fn();
    const cardEl = { contains: vi.fn(() => false) };

    const makeTarget = (matchedSelector?: string) =>
      ({
        closest: (selector: string) => (selector === matchedSelector ? {} : null),
      }) as unknown as EventTarget;

    // 1. 命中遮罩层：交由遮罩层自身完整消化点击周期，绝不抢跑卸载遮罩
    const backdropEv = {
      target: makeTarget('[data-slot="right-sheet-backdrop"]'),
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    };
    expect(handleOutsideSheetMouseDown(backdropEv, cardEl, onCollapse)).toBe('backdrop');
    expect(onCollapse).not.toHaveBeenCalled();

    // 2. 命中全局浮层豁免选择器（如弹窗）：保持 Sheet 打开不拦截
    const dialogEv = {
      target: makeTarget('[role="dialog"]'),
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    };
    expect(handleOutsideSheetMouseDown(dialogEv, cardEl, onCollapse)).toBe('exempt');
    expect(onCollapse).not.toHaveBeenCalled();

    // 3. 无遮罩兜底外部点击：必须 preventDefault + stopPropagation 阻止穿透后再收起
    const outsideEv = {
      target: makeTarget(),
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    };
    expect(handleOutsideSheetMouseDown(outsideEv, cardEl, onCollapse)).toBe('collapsed');
    expect(outsideEv.preventDefault).toHaveBeenCalledOnce();
    expect(outsideEv.stopPropagation).toHaveBeenCalledOnce();
    expect(onCollapse).toHaveBeenCalledOnce();
  });
});

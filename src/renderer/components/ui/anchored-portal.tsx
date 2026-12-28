/**
 * `[Renderer]` 跨叠层上下文的锚点 Portal 定位辅助原语。
 *
 * @remarks
 * - 解决位于 `TitleBar` / `ComposerBar`（`z-[var(--z-local-float)]`）及 `contain-panel`（`contain: layout`）
 *   容器内的自绘 Popover 被 `Sidebar`（`--z-side-float`）与 `RightSideStack`（`--z-side-float` / `--z-sheet-float`）
 *   层叠上下文覆盖或 `overflow-hidden` 裁剪的问题；
 * - 在浏览器/Electron 运行时将浮层经 `createPortal(..., document.body)` 提升至根层叠上下文，
 *   配合 `position: fixed` 与 `z-[var(--z-popover)]` 确保严格高于侧边栏与右侧栏；
 * - 在 SSR / Node 无 DOM 单测环境（如 `renderToStaticMarkup`）自动回退为原地内联渲染，保持测试同构；
 * - 仅依赖 `useState` / `useRef` / `useEffect` / `useCallback`，严格兼容 Hook 顺序校验测试与 `incidents/0004`。
 */

import * as React from 'react';
import { createPortal } from 'react-dom';

// ==============================
// 导出定位方位、Hook 选项与结果契约
// ==============================

/** 锚定 Portal 浮层支持的首选弹出方位。 */
export type AnchoredPortalPlacement = 'bottom-start' | 'bottom-end' | 'top-start';

/** {@link useAnchoredPortalPosition} Hook 的输入配置项。 */
export interface UseAnchoredPortalPositionOptions {
  /** 浮层是否处于展开态。 */
  readonly open: boolean;
  /** 锚点元素引用；未传入时可借助 `beaconRef` 的父节点作为锚点。 */
  readonly anchorRef?: React.RefObject<HTMLElement | null>;
  /** 当组件自身不渲染包裹容器时，用于定位父容器（如 `composer-floating-card`）的哨兵引用。 */
  readonly beaconRef?: React.RefObject<HTMLElement | null>;
  /** 已挂载至 Portal 的浮层节点引用。 */
  readonly popupRef: React.RefObject<HTMLElement | null>;
  /** 期望弹出方位，默认 `'bottom-start'`。 */
  readonly placement?: AnchoredPortalPlacement;
  /** 锚点与浮层之间的间距（像素），默认 `6`。 */
  readonly offset?: number;
  /** 距视口四边的最小安全内边距（像素），默认 `12`。 */
  readonly viewportPadding?: number;
}

/** {@link useAnchoredPortalPosition} 返回的 Portal 挂载态与固定定位样式。 */
export interface AnchoredPortalPositionResult {
  /** 当前是否通过 `document.body` Portal 渲染（无 DOM 环境时为 `false`）。 */
  readonly isPortaled: boolean;
  /** 当 `isPortaled` 为 `true` 时直接挂载到浮层根节点的定位样式；SSR 时为 `undefined`。 */
  readonly portalStyle: React.CSSProperties | undefined;
}

// ==============================
// 私有 DOM 环境探针
// ==============================

function hasDomBody(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined' && Boolean(document.body);
}

// ==============================
// 导出纯坐标计算输入契约与函数
// ==============================

/** {@link computeAnchoredPortalStyle} 的锚点矩形、浮层尺寸与视口约束入参。 */
export interface ComputeAnchoredPortalStyleInput {
  /** 锚点触发器相对视口的边界矩形；未测得时为 `null`。 */
  readonly anchorRect: {
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
  } | null;
  /** 待定位浮层的测量尺寸（宽、高）。 */
  readonly popupSize: { readonly width: number; readonly height: number };
  /** 当前浏览器视口尺寸（宽、高）。 */
  readonly viewport: { readonly width: number; readonly height: number };
  /** 首选弹出方位。 */
  readonly placement: AnchoredPortalPlacement;
  /** 锚点与浮层之间的垂直间距（像素）。 */
  readonly offset: number;
  /** 距离视口边缘的最小安全内边距（像素）。 */
  readonly viewportPadding: number;
}

/**
 * `[Renderer]` 纯坐标计算函数：根据锚点矩形、浮层尺寸与视口边界计算 `position: fixed` 定位样式。
 */
export function computeAnchoredPortalStyle({
  anchorRect,
  popupSize,
  viewport,
  placement,
  offset,
  viewportPadding,
}: ComputeAnchoredPortalStyleInput): React.CSSProperties {
  if (!anchorRect) {
    return placement === 'top-start'
      ? { position: 'fixed', bottom: viewportPadding, left: viewportPadding, margin: 0 }
      : placement === 'bottom-end'
        ? { position: 'fixed', top: viewportPadding, right: viewportPadding, margin: 0 }
        : { position: 'fixed', top: viewportPadding, left: viewportPadding, margin: 0 };
  }

  const vw = viewport.width;
  const vh = viewport.height;
  const popupWidth = popupSize.width;
  const popupHeight = popupSize.height;

  const nextStyle: React.CSSProperties = {
    position: 'fixed',
    margin: 0,
  };

  // 水平方向坐标与视口安全钳位
  if (placement === 'bottom-end') {
    if (popupWidth > 0) {
      const desiredLeft = anchorRect.right - popupWidth;
      const maxLeft = Math.max(viewportPadding, vw - popupWidth - viewportPadding);
      nextStyle.left = Math.max(viewportPadding, Math.min(desiredLeft, maxLeft));
    } else {
      nextStyle.right = Math.max(viewportPadding, vw - anchorRect.right);
    }
  } else if (popupWidth > 0) {
    const maxLeft = Math.max(viewportPadding, vw - popupWidth - viewportPadding);
    nextStyle.left = Math.max(viewportPadding, Math.min(anchorRect.left, maxLeft));
  } else {
    nextStyle.left = Math.max(viewportPadding, Math.min(anchorRect.left, vw - viewportPadding));
  }

  // 纵向坐标与空间不足时自动翻转
  if (placement === 'top-start') {
    const desiredBottom = vh - anchorRect.top + offset;
    const overflowsTop =
      popupHeight > 0 && anchorRect.top - offset - popupHeight < viewportPadding;
    const hasMoreSpaceBelow = vh - anchorRect.bottom > anchorRect.top;
    if (overflowsTop && hasMoreSpaceBelow) {
      nextStyle.top = Math.max(viewportPadding, anchorRect.bottom + offset);
    } else {
      nextStyle.bottom = Math.max(viewportPadding, desiredBottom);
    }
  } else {
    const desiredTop = anchorRect.bottom + offset;
    const overflowsBottom =
      popupHeight > 0 && desiredTop + popupHeight > vh - viewportPadding;
    const hasMoreSpaceAbove = anchorRect.top - offset > vh - anchorRect.bottom;
    if (overflowsBottom && hasMoreSpaceAbove) {
      nextStyle.bottom = Math.max(viewportPadding, vh - anchorRect.top + offset);
    } else {
      nextStyle.top = Math.max(viewportPadding, desiredTop);
    }
  }

  return nextStyle;
}

/**
 * `[Renderer]` 计算锚定浮层在 `document.body` 下的 `position: fixed` 视口坐标，并自动处理边界防溢出与窗口跟随。
 */
export function useAnchoredPortalPosition({
  open,
  anchorRef,
  beaconRef,
  popupRef,
  placement = 'bottom-start',
  offset = 6,
  viewportPadding = 12,
}: UseAnchoredPortalPositionOptions): AnchoredPortalPositionResult {
  const isPortaled = hasDomBody();
  const [coords, setCoords] = React.useState<React.CSSProperties | null>(null);
  const rafRef = React.useRef<number | null>(null);

  const updatePosition = React.useCallback(() => {
    if (!open || !hasDomBody()) return;

    const anchorEl = anchorRef?.current ?? beaconRef?.current?.parentElement ?? null;
    const popupEl = popupRef.current;
    const popupRect = popupEl?.getBoundingClientRect();

    setCoords(
      computeAnchoredPortalStyle({
        anchorRect: anchorEl ? anchorEl.getBoundingClientRect() : null,
        popupSize: {
          width: popupEl?.offsetWidth || popupRect?.width || 0,
          height: popupEl?.offsetHeight || popupRect?.height || 0,
        },
        viewport: {
          width: window.innerWidth,
          height: window.innerHeight,
        },
        placement,
        offset,
        viewportPadding,
      }),
    );
  }, [anchorRef, beaconRef, offset, open, placement, popupRef, viewportPadding]);

  React.useEffect(() => {
    if (!open || !hasDomBody()) {
      setCoords(null);
      return;
    }

    updatePosition();
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      updatePosition();
    });

    const handleReposition = () => {
      updatePosition();
    };

    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);

    const anchorEl = anchorRef?.current ?? beaconRef?.current?.parentElement ?? null;
    const popupEl = popupRef.current;
    const observer =
      typeof ResizeObserver === 'function'
        ? new ResizeObserver(() => {
            updatePosition();
          })
        : null;

    if (observer) {
      if (anchorEl) observer.observe(anchorEl);
      if (popupEl) observer.observe(popupEl);
    }

    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
      observer?.disconnect();
    };
  }, [anchorRef, beaconRef, open, popupRef, updatePosition]);

  if (!isPortaled) {
    return {
      isPortaled: false,
      portalStyle: undefined,
    };
  }

  return {
    isPortaled: true,
    portalStyle: coords ?? {
      position: 'fixed',
      top: 0,
      left: 0,
      visibility: 'hidden',
    },
  };
}

/**
 * `[Renderer]` 在存在 `document.body` 时将浮层传送至根层，无 DOM 测试环境回退为直接返回节点。
 */
export function renderAnchoredPortal(node: React.ReactElement): React.ReactNode {
  if (hasDomBody()) {
    return createPortal(node, document.body);
  }
  return node;
}

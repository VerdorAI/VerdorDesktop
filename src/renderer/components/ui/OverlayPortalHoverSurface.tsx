/**
 * `[Renderer]` HoverCard 几何避让与同进程透明子窗口 Overlay Portal 统一承载原语（`bugs/0156`）。
 *
 * @remarks
 * - **90%+ 非重叠态零开销**：结合右侧活跃原生浏览器视口矩形动态收紧 `collisionPadding` 优先在对话走廊落位；
 *   当浮层矩形与活跃原生浏览器不相交时直接留在主窗口 DOM 渲染，100% 保留原有毛玻璃与动效；
 * - **重叠态零截图提升**：当浮层矩形确实与活跃原生浏览器相交（AABB 容差 4px）时，自动经 `ReactDOM.createPortal`
 *   将同一份 React 子树无缝提升至预热的同进程透明子窗口（`verdor-overlay-portal`），直接浮于活浏览器之上，
 *   底层 `WebContentsView` 全程零截图、零隐藏、零闪烁；
 * - **跨文档悬停保活**：桥接主窗口 Trigger 与透明子窗口 Popup 之间的指针进出事件，鼠标滑入透明子窗口绝不误关，
 *   移出后严格按 `closeDelay` 平滑关闭。
 */

import * as React from 'react';
import { createPortal } from 'react-dom';
import {
  BROWSER_AABB_TOLERANCE_PX,
  computeBrowserAvoidanceCollisionPadding,
  intersectsAnyRect,
  useActiveNativeBrowserRects,
  type ClientRectBox,
  type CollisionPaddingBox,
} from '@/features/right-side/browser/browserViewportRegistry';
import {
  acquireOverlayPortalHost,
  isElectronOverlayPortalAvailable,
  releaseOverlayPortalHost,
  syncOverlayPortalBounds,
  type OverlayPortalSlotHandle,
} from '@/lib/electronOverlayPortal';
import { cn } from '@/lib/utils';

// ==============================
// 导出跨文档悬停保活状态机（纯逻辑，便于单测）
// ==============================

/** 创建跨文档 Hover 保活状态机的参数配置。 */
export interface CrossDocHoverGuardOptions {
  /** 鼠标从透明子窗口浮卡移出后的延迟关闭时间（毫秒）。 */
  readonly getCloseDelayMs: () => number;
  /** 查询当前卡片是否仍处于打开态。 */
  readonly isOpen: () => boolean;
  /** 延迟关闭到期后通知调用方关闭卡片的回调。 */
  readonly onRequestClose: () => void;
}

/** 跨文档 Hover 保活状态机操作句柄。 */
export interface CrossDocHoverGuard {
  /** 主窗口触发元素指针移入时调用。 */
  onTriggerEnter(): void;
  /** 主窗口触发元素指针移出时调用。 */
  onTriggerLeave(): void;
  /** 透明子窗口卡片本体指针移入或聚焦时调用。 */
  onPortalEnter(): void;
  /** 透明子窗口卡片本体指针移出或失焦时调用。 */
  onPortalLeave(): void;
  /**
   * 当主窗口 Base UI `PreviewCard` 通知关闭时判定是否应拦截此次误关。
   *
   * @param reason - Base UI `eventDetails?.reason` 关闭原因
   * @returns 仅当指针当前位于透明子窗口卡片本体上且关闭原因为悬停离开时返回 `true`
   */
  shouldSuppressClose(reason?: string): boolean;
  /** 查询当前指针是否停留在透明子窗口卡片本体内。 */
  isPortalHovered(): boolean;
  /** 复位所有悬停标志并清理延迟关闭定时器。 */
  reset(): void;
}

/**
 * 构造无 DOM 依赖的跨文档 Hover 保活状态机，桥接主窗口 Trigger 与透明子窗口 Popup 的悬停生命周期。
 */
export function createCrossDocHoverGuard(
  options: CrossDocHoverGuardOptions,
): CrossDocHoverGuard {
  let triggerHovered = false;
  let portalHovered = false;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;

  const cancelCloseTimer = () => {
    if (closeTimer !== null) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
  };

  return {
    onTriggerEnter() {
      triggerHovered = true;
      cancelCloseTimer();
    },
    onTriggerLeave() {
      triggerHovered = false;
    },
    onPortalEnter() {
      portalHovered = true;
      cancelCloseTimer();
    },
    onPortalLeave() {
      portalHovered = false;
      cancelCloseTimer();
      if (triggerHovered || !options.isOpen()) {
        return;
      }
      const delay = Math.max(0, Math.round(options.getCloseDelayMs()));
      closeTimer = setTimeout(() => {
        closeTimer = null;
        if (!portalHovered && !triggerHovered && options.isOpen()) {
          options.onRequestClose();
        }
      }, delay);
    },
    shouldSuppressClose(reason?: string) {
      if (!portalHovered) return false;
      return !reason || reason === 'trigger-hover';
    },
    isPortalHovered() {
      return portalHovered;
    },
    reset() {
      triggerHovered = false;
      portalHovered = false;
      cancelCloseTimer();
    },
  };
}

// ==============================
// 导出 HoverCard 几何避让与跨文档保活 Hook
// ==============================

/** {@link useHoverCardOverlayBridge} 参数。 */
export interface UseHoverCardOverlayBridgeOptions {
  /** 当前 HoverCard 是否处于打开态。 */
  readonly open: boolean;
  /** 鼠标移出透明子窗口卡片本体后的关闭延迟（毫秒）。 */
  readonly closeDelayMs: number;
  /** 读取触发锚点元素（用于判断触发点是否位于右侧活跃浏览器左侧）。 */
  readonly getTriggerElement: () => Element | null;
  /** 当跨文档关闭延迟到期或在透明子窗口中按 Escape / 点击透明阴影区时调用的关闭函数。 */
  readonly onRequestClose: () => void;
  /** 可选自定义基础碰撞边距（像素，默认 `12`）。 */
  readonly basePadding?: number;
  /** 可选避让右侧浏览器所需的最小左侧走廊宽度（像素，默认 `380`）。 */
  readonly minCorridorWidthPx?: number;
  /** 若由外部悬停意图控制器托管（如侧边栏 `SessionHoverLayer`），透传其 `hold` / `leave` 回调。 */
  readonly externalHover?: {
    readonly hold: () => void;
    readonly leave: () => void;
  };
}

/** {@link useHoverCardOverlayBridge} 返回值。 */
export interface HoverCardOverlayBridgeResult {
  /** 当前所有活跃可见原生浏览器的客户区矩形快照。 */
  readonly activeBrowserRects: readonly ClientRectBox[];
  /** 动态避让右侧活跃浏览器后的 `PreviewCard.Positioner` 碰撞边距。 */
  readonly collisionPadding: CollisionPaddingBox;
  /** 当前浮卡是否已提升至同进程透明子窗口 Portal。 */
  readonly isElevated: boolean;
  /** 透传给 {@link HoverCardOverlayContent} 更新提升态的回调。 */
  readonly setElevated: (elevated: boolean) => void;
  /** 拦截跨文档移入子窗口时的误关（传入 Base UI `onOpenChange` 的 `eventDetails`）。 */
  readonly shouldSuppressClose: (eventDetails?: { readonly reason?: string; cancel?: () => void }) => boolean;
  /** 主窗口 Trigger `onMouseEnter` 联动回调。 */
  readonly onTriggerEnter: () => void;
  /** 主窗口 Trigger `onMouseLeave` 联动回调。 */
  readonly onTriggerLeave: () => void;
  /** 透明子窗口卡片本体指针移入/聚焦回调。 */
  readonly onPortalEnter: () => void;
  /** 透明子窗口卡片本体指针移出/失焦回调。 */
  readonly onPortalLeave: () => void;
  /** 主动关闭当前浮卡的稳定回调。 */
  readonly requestClose: () => void;
}

/**
 * `[Renderer]` 为任意基于 Base UI `PreviewCard` 的 HoverCard 统一接入浏览器几何避让与跨文档悬停保活。
 */
export function useHoverCardOverlayBridge({
  open,
  closeDelayMs,
  getTriggerElement,
  onRequestClose,
  basePadding = 12,
  minCorridorWidthPx,
  externalHover,
}: UseHoverCardOverlayBridgeOptions): HoverCardOverlayBridgeResult {
  const activeBrowserRects = useActiveNativeBrowserRects();
  const [isElevated, setIsElevated] = React.useState(false);

  const openRef = React.useRef(open);
  openRef.current = open;
  const closeDelayRef = React.useRef(closeDelayMs);
  closeDelayRef.current = closeDelayMs;
  const onRequestCloseRef = React.useRef(onRequestClose);
  onRequestCloseRef.current = onRequestClose;
  const externalHoverRef = React.useRef(externalHover);
  externalHoverRef.current = externalHover;

  const guardRef = React.useRef<CrossDocHoverGuard | null>(null);
  if (!guardRef.current) {
    guardRef.current = createCrossDocHoverGuard({
      getCloseDelayMs: () => closeDelayRef.current,
      isOpen: () => openRef.current,
      onRequestClose: () => onRequestCloseRef.current(),
    });
  }

  React.useEffect(() => {
    if (!open) {
      guardRef.current?.reset();
      setIsElevated(false);
    }
  }, [open]);

  React.useEffect(() => {
    return () => {
      guardRef.current?.reset();
    };
  }, []);

  // 计算动态碰撞边距：仅当存在活跃原生浏览器且当前触发点位于其左侧、且左侧走廊足够放下卡片时收紧右侧边距。
  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1440;
  const triggerEl = open || activeBrowserRects.length > 0 ? getTriggerElement() : null;
  const triggerRect =
    triggerEl && typeof triggerEl.getBoundingClientRect === 'function'
      ? triggerEl.getBoundingClientRect()
      : null;

  const collisionPadding = React.useMemo(
    () =>
      computeBrowserAvoidanceCollisionPadding({
        triggerRect,
        browserRects: activeBrowserRects,
        viewportWidth,
        basePadding,
        minCorridorWidthPx,
      }),
    [
      activeBrowserRects,
      basePadding,
      minCorridorWidthPx,
      triggerRect?.left,
      triggerRect?.right,
      viewportWidth,
    ],
  );

  const shouldSuppressClose = React.useCallback(
    (eventDetails?: { readonly reason?: string; cancel?: () => void }): boolean => {
      const suppress = guardRef.current?.shouldSuppressClose(eventDetails?.reason) ?? false;
      if (suppress) {
        eventDetails?.cancel?.();
      }
      return suppress;
    },
    [],
  );

  const onTriggerEnter = React.useCallback(() => {
    guardRef.current?.onTriggerEnter();
  }, []);

  const onTriggerLeave = React.useCallback(() => {
    guardRef.current?.onTriggerLeave();
  }, []);

  const onPortalEnter = React.useCallback(() => {
    externalHoverRef.current?.hold();
    guardRef.current?.onPortalEnter();
  }, []);

  const onPortalLeave = React.useCallback(() => {
    if (externalHoverRef.current) {
      externalHoverRef.current.leave();
      return;
    }
    guardRef.current?.onPortalLeave();
  }, []);

  const requestClose = React.useCallback(() => {
    guardRef.current?.reset();
    onRequestCloseRef.current();
  }, []);

  return {
    activeBrowserRects,
    collisionPadding,
    isElevated,
    setElevated: setIsElevated,
    shouldSuppressClose,
    onTriggerEnter,
    onTriggerLeave,
    onPortalEnter,
    onPortalLeave,
    requestClose,
  };
}

// ==============================
// 导出自适应分流渲染承载组件
// ==============================

/** {@link HoverCardOverlayContent} 组件属性。 */
export interface HoverCardOverlayContentProps {
  /** 当前 HoverCard 是否处于打开态。 */
  readonly open: boolean;
  /** 来自 {@link useHoverCardOverlayBridge} 的桥接句柄。 */
  readonly bridge: HoverCardOverlayBridgeResult;
  /** 卡片壳体 CSS 类名（主窗口与透明子窗口保持完全一致）。 */
  readonly className?: string;
  /** 卡片语义角色（如降级纯文本提示传 `'tooltip'`）。 */
  readonly role?: React.AriaRole;
  /** 可选附加 `data-*` 语义属性（同时应用于主窗口与透明子窗口壳体）。 */
  readonly dataAttributes?: Readonly<Record<string, string | undefined>>;
  /** 卡片主体 React 子树（单一实例，提升时自动迁移至透明子窗口，绝不双份挂载）。 */
  readonly children: React.ReactNode;
}

/**
 * `[Renderer]` HoverCard 内容分流宿主：非重叠态留在主窗口 DOM，与活跃原生浏览器 AABB 相交时无缝提升至同进程透明子窗口 Portal。
 */
export function HoverCardOverlayContent({
  open,
  bridge,
  className,
  role,
  dataAttributes,
  children,
}: HoverCardOverlayContentProps): React.ReactElement {
  const ownerId = React.useId();
  const measureRef = React.useRef<HTMLDivElement | null>(null);
  const portalContentRef = React.useRef<HTMLDivElement | null>(null);
  const [portalHandle, setPortalHandle] = React.useState<OverlayPortalSlotHandle | null>(null);
  const [placeholderSize, setPlaceholderSize] = React.useState<{
    readonly width: number;
    readonly height: number;
  } | null>(null);

  const activeBrowserRects = bridge.activeBrowserRects;
  const activeBrowserRectsRef = React.useRef(activeBrowserRects);
  activeBrowserRectsRef.current = activeBrowserRects;
  const bridgeRef = React.useRef(bridge);
  bridgeRef.current = bridge;

  const isElevated = Boolean(open && portalHandle);

  React.useLayoutEffect(() => {
    bridgeRef.current.setElevated(isElevated);
  }, [isElevated]);

  // 1. 监听关闭、卸载与活跃浏览器消失：立即释放透明子窗口租约
  React.useEffect(() => {
    if (!open || activeBrowserRects.length === 0) {
      setPortalHandle(null);
      setPlaceholderSize(null);
      releaseOverlayPortalHost(ownerId);
    }
  }, [open, activeBrowserRects.length, ownerId]);

  React.useEffect(() => {
    return () => {
      releaseOverlayPortalHost(ownerId);
    };
  }, [ownerId]);

  // 2. 在未提升态下测量主窗口卡片矩形并执行 AABB 碰撞判定；一旦与活跃浏览器相交立即提升至透明子窗口（paint 前同步）
  React.useLayoutEffect(() => {
    if (!open || portalHandle || activeBrowserRects.length === 0) {
      return;
    }
    if (!isElectronOverlayPortalAvailable()) {
      return;
    }
    const hostEl = measureRef.current;
    if (!hostEl) return;

    const evaluateOverlap = () => {
      const rects = activeBrowserRectsRef.current;
      if (rects.length === 0) return;
      const box = hostEl.getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0) return;
      if (!intersectsAnyRect(box, rects, BROWSER_AABB_TOLERANCE_PX)) {
        return;
      }
      const handle = acquireOverlayPortalHost(ownerId);
      if (!handle) return;
      setPlaceholderSize({
        width: Math.ceil(box.width),
        height: Math.ceil(box.height),
      });
      setPortalHandle(handle);
    };

    evaluateOverlap();

    // Base UI Positioner（Floating UI）首次定位常在微任务中写入 transform，监听 Positioner 样式与尺寸变动防漏检
    const positionerEl = hostEl.closest<HTMLElement>('[style]') ?? hostEl.parentElement;
    const mutationObserver =
      positionerEl && typeof MutationObserver === 'function'
        ? new MutationObserver(evaluateOverlap)
        : null;
    if (mutationObserver && positionerEl) {
      mutationObserver.observe(positionerEl, {
        attributes: true,
        attributeFilter: ['style', 'data-side', 'data-align'],
      });
    }

    const resizeObserver =
      typeof ResizeObserver === 'function' ? new ResizeObserver(evaluateOverlap) : null;
    resizeObserver?.observe(hostEl);

    const rafId =
      typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
        ? window.requestAnimationFrame(evaluateOverlap)
        : null;

    return () => {
      if (rafId !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(rafId);
      }
      mutationObserver?.disconnect();
      resizeObserver?.disconnect();
    };
  }, [open, portalHandle, activeBrowserRects, ownerId]);

  // 3. 提升态下持续同步主窗口锚定坐标与子窗口真实卡片尺寸，并绑定 Escape / 边距外部点击关闭
  React.useLayoutEffect(() => {
    if (!open || !portalHandle) {
      return;
    }
    const anchorEl = measureRef.current;
    const contentEl = portalContentRef.current;
    if (!anchorEl || !contentEl) {
      return;
    }

    const syncGeometry = () => {
      if (portalHandle.portalWindow.closed) {
        setPortalHandle(null);
        return;
      }
      const anchorBox = anchorEl.getBoundingClientRect();
      const contentBox = contentEl.getBoundingClientRect();
      const measuredW = Math.ceil(contentBox.width || anchorBox.width);
      const measuredH = Math.ceil(contentBox.height || anchorBox.height);
      if (measuredW <= 0 || measuredH <= 0) return;

      setPlaceholderSize((prev) =>
        prev && prev.width === measuredW && prev.height === measuredH
          ? prev
          : { width: measuredW, height: measuredH },
      );

      void syncOverlayPortalBounds(ownerId, {
        x: anchorBox.left,
        y: anchorBox.top,
        width: measuredW,
        height: measuredH,
      });
    };

    syncGeometry();
    const rafId =
      typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
        ? window.requestAnimationFrame(syncGeometry)
        : null;

    const positionerEl = anchorEl.closest<HTMLElement>('[style]') ?? anchorEl.parentElement;
    const mutationObserver =
      positionerEl && typeof MutationObserver === 'function'
        ? new MutationObserver(syncGeometry)
        : null;
    if (mutationObserver && positionerEl) {
      mutationObserver.observe(positionerEl, {
        attributes: true,
        attributeFilter: ['style', 'data-side', 'data-align'],
      });
    }

    const mainResizeObserver =
      typeof ResizeObserver === 'function' ? new ResizeObserver(syncGeometry) : null;
    mainResizeObserver?.observe(anchorEl);

    const portalResizeObserverCtor =
      (portalHandle.portalWindow as Window & { ResizeObserver?: typeof ResizeObserver })
        .ResizeObserver ?? (typeof ResizeObserver === 'function' ? ResizeObserver : null);
    const portalResizeObserver = portalResizeObserverCtor
      ? new portalResizeObserverCtor(syncGeometry)
      : null;
    portalResizeObserver?.observe(contentEl);

    const handleWindowReposition = () => syncGeometry();
    window.addEventListener('resize', handleWindowReposition);
    window.addEventListener('scroll', handleWindowReposition, true);

    const portalDoc = portalHandle.portalWindow.document;
    const handlePortalKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        bridgeRef.current.requestClose();
      }
    };
    const handlePortalPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !contentEl.contains(event.target)) {
        bridgeRef.current.requestClose();
      }
    };
    portalDoc.addEventListener('keydown', handlePortalKeyDown);
    portalDoc.addEventListener('pointerdown', handlePortalPointerDown);

    return () => {
      if (rafId !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(rafId);
      }
      mutationObserver?.disconnect();
      mainResizeObserver?.disconnect();
      portalResizeObserver?.disconnect();
      window.removeEventListener('resize', handleWindowReposition);
      window.removeEventListener('scroll', handleWindowReposition, true);
      portalDoc.removeEventListener('keydown', handlePortalKeyDown);
      portalDoc.removeEventListener('pointerdown', handlePortalPointerDown);
    };
  }, [open, portalHandle, ownerId]);

  const cardSurface = (
    <div
      ref={isElevated ? portalContentRef : undefined}
      role={role}
      data-overlay-portal={isElevated ? 'true' : undefined}
      {...dataAttributes}
      onPointerEnter={isElevated ? bridge.onPortalEnter : undefined}
      onPointerLeave={isElevated ? bridge.onPortalLeave : undefined}
      onFocus={isElevated ? bridge.onPortalEnter : undefined}
      onBlur={isElevated ? bridge.onPortalLeave : undefined}
      className={cn(className)}
    >
      {children}
    </div>
  );

  if (isElevated && portalHandle && !portalHandle.portalWindow.closed) {
    return (
      <>
        <div
          ref={measureRef}
          aria-hidden="true"
          data-overlay-portal-placeholder="true"
          style={
            placeholderSize
              ? {
                  width: placeholderSize.width,
                  height: placeholderSize.height,
                  visibility: 'hidden',
                  pointerEvents: 'none',
                }
              : { visibility: 'hidden', pointerEvents: 'none' }
          }
        />
        {createPortal(cardSurface, portalHandle.slotElement)}
      </>
    );
  }

  return <div ref={measureRef}>{cardSurface}</div>;
}

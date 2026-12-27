/**
 * `[Renderer]` 列表行间滑动高亮底板（Hover Plate）轻量控制器。
 *
 * @remarks
 * 复用与模型选择框（`ModelConfigPopover`）同源的 GPU 合成层滑板交互模型（遵循 `spec/0008`、`BUG 0167` 与 `BUG 0189`）：
 * - 鼠标从外部首次进入列表时，通过首帧 `transitionProperty = 'opacity'` 让几何坐标 0ms 瞬时锚定并柔和淡入，
 *   彻底消除 `void plate.getBoundingClientRect()` 强制同步回流，同时杜绝从 `(0, 0)` 飞入的突兀感；
 * - 保留 `getBoundingClientRect()` 测量以 100% 兼容采用 `top: 0` + `transform: translateY(...)` 定位的虚拟滚动列表
 *   （`file-tree.tsx`、`GitHistoryView.tsx`、`ProjectTree.tsx` 等，绝不回退 `offsetTop`）；
 * - 缓存上次写入的 `width` / `height`，恒高恒宽列表连续滑过期间跳过非合成层宽高写入，纯走 GPU `translate3d(...)`；
 * - 默认开启滚动期静默保护（`pauseOnScroll = true`）：容器或其祖先滚动期间收起滑板并忽略静止指针下掠过行诱发的合成 `mouseenter`，
 *   消除滚轮期滑板抽搐与同步测量；物理移动鼠标（`> 2px`）当帧即时恢复，或滚动停稳 `140ms` 后按指针命中单次恢复；
 * - 显隐期间按需挂载与回收 `will-change: transform, opacity`，离开列表淡出结束后及时释放合成层显存，全程零 React 重渲染。
 */

import * as React from 'react';

// ==============================
// 导出行间滑板 Hook 配置、返回契约与实现
// ==============================

/**
 * {@link useHoverPlate} 可选配置项。
 */
export interface UseHoverPlateOptions {
  /**
   * 是否在同一动画帧内合并多次 `moveTo` 测量（默认 `false`，`mouseenter` 当帧即刻启动以实现零帧滞后跟手）。
   *
   * @defaultValue false
   */
  readonly coalesce?: boolean;
  /**
   * 是否在滚动容器滚动期间静默隐藏滑板并暂停合成 `mouseenter` 追踪（默认 `true`，对齐 `BUG 0189` R4）。
   *
   * @defaultValue true
   */
  readonly pauseOnScroll?: boolean;
}

/**
 * {@link useHoverPlate} 返回的容器/滑板 Ref 与定位动作句柄。
 */
export interface HoverPlateHandle {
  /** 绑定至包含滑板与所有目标行的 `relative` 定位容器。 */
  readonly containerRef: React.RefObject<HTMLDivElement | null>;
  /** 绑定至绝对定位高亮滑板节点（`pointer-events-none absolute top-0 left-0`）。 */
  readonly plateRef: React.RefObject<HTMLDivElement | null>;
  /** 将高亮滑板平滑移动至指定目标行元素。 */
  readonly moveTo: (target: HTMLElement | null) => void;
  /** 柔和淡出隐藏高亮滑板。 */
  readonly hide: () => void;
}

// ==============================
// 私有常量
// ==============================

/** 宽高缓存容差（px），用于吸收子像素浮点抖动并避免恒高行重复写入 `width` / `height`。 */
const SIZE_EPSILON_PX = 0.25;
/** 滑板淡出后回收 `will-change` 的等待时长（ms，略大于 `150ms` 淡出时长）。 */
const WILL_CHANGE_RELEASE_DELAY_MS = 180;
/** 滚动停止后允许重新点亮悬停滑板的静默宽限时长（ms）。 */
const SCROLL_IDLE_RESUME_DELAY_MS = 140;
/** 判定用户主动物理移动鼠标以提前解除滚动静默的最小位移阈值（px）。 */
const POINTER_WAKE_DISTANCE_PX = 2;

/**
 * `[Renderer]` 驱动侧边栏导航、对话列表、文件树与归档列表的丝滑行间滑板 hover 动效。
 */
export function useHoverPlate({
  coalesce = false,
  pauseOnScroll = true,
}: UseHoverPlateOptions = {}): HoverPlateHandle {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const plateRef = React.useRef<HTMLDivElement | null>(null);
  const visibleRef = React.useRef(false);
  const lastWidthRef = React.useRef<number | null>(null);
  const lastHeightRef = React.useRef<number | null>(null);
  const pending = React.useRef<HTMLElement | null>(null);
  const frame = React.useRef<number | null>(null);
  const restoreTransitionFrameRef = React.useRef<number | null>(null);
  const releaseWillChangeTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollingRef = React.useRef(false);
  const scrollIdleTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSuppressedTargetRef = React.useRef<HTMLElement | null>(null);
  const lastPointerRef = React.useRef<{ x: number; y: number } | null>(null);
  const pauseOnScrollRef = React.useRef(pauseOnScroll);
  pauseOnScrollRef.current = pauseOnScroll;
  const boundDocRef = React.useRef<Document | null>(null);
  const scrollCleanupRef = React.useRef<(() => void) | null>(null);

  const cancelReleaseWillChange = React.useCallback(() => {
    if (releaseWillChangeTimerRef.current !== null) {
      clearTimeout(releaseWillChangeTimerRef.current);
      releaseWillChangeTimerRef.current = null;
    }
  }, []);

  const cancelRestoreTransition = React.useCallback(() => {
    if (restoreTransitionFrameRef.current !== null) {
      cancelAnimationFrame(restoreTransitionFrameRef.current);
      restoreTransitionFrameRef.current = null;
    }
  }, []);

  const cancelScrollIdle = React.useCallback(() => {
    if (scrollIdleTimerRef.current !== null) {
      clearTimeout(scrollIdleTimerRef.current);
      scrollIdleTimerRef.current = null;
    }
  }, []);

  const cancelPending = React.useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    pending.current = null;
  }, []);

  const hide = React.useCallback(() => {
    cancelPending();
    cancelRestoreTransition();
    cancelReleaseWillChange();
    lastSuppressedTargetRef.current = null;
    const plate = plateRef.current;
    visibleRef.current = false;
    if (!plate) return;
    if (plate.style.transitionProperty) {
      plate.style.transitionProperty = '';
    }
    plate.style.opacity = '0';
    releaseWillChangeTimerRef.current = setTimeout(() => {
      releaseWillChangeTimerRef.current = null;
      if (!visibleRef.current && plateRef.current) {
        plateRef.current.style.willChange = '';
      }
    }, WILL_CHANGE_RELEASE_DELAY_MS);
  }, [cancelPending, cancelReleaseWillChange, cancelRestoreTransition]);

  const position = React.useCallback(
    (target: HTMLElement | null) => {
      const container = containerRef.current;
      const plate = plateRef.current;
      if (!container || !plate || !target) {
        hide();
        return;
      }

      const containerRect = container.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      if (targetRect.width <= 0 || targetRect.height <= 0) {
        hide();
        return;
      }

      cancelReleaseWillChange();

      const x = targetRect.left - containerRect.left - container.clientLeft + container.scrollLeft;
      const y = targetRect.top - containerRect.top - container.clientTop + container.scrollTop;
      const width = targetRect.width;
      const height = targetRect.height;

      const applyGeometry = () => {
        if (
          lastWidthRef.current === null ||
          Math.abs(width - lastWidthRef.current) > SIZE_EPSILON_PX
        ) {
          plate.style.width = `${width}px`;
          lastWidthRef.current = width;
        }
        if (
          lastHeightRef.current === null ||
          Math.abs(height - lastHeightRef.current) > SIZE_EPSILON_PX
        ) {
          plate.style.height = `${height}px`;
          lastHeightRef.current = height;
        }
        plate.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      };

      if (plate.style.willChange !== 'transform, opacity') {
        plate.style.willChange = 'transform, opacity';
      }

      if (!visibleRef.current) {
        // 首次进入列表时仅对 opacity 启用过渡，transform/宽高 0ms 瞬时到位，避免强制同步回流与从 (0, 0) 飞入。
        cancelRestoreTransition();
        plate.style.transitionProperty = 'opacity';
        applyGeometry();
        if (typeof requestAnimationFrame === 'function') {
          restoreTransitionFrameRef.current = requestAnimationFrame(() => {
            restoreTransitionFrameRef.current = null;
            if (plateRef.current && plateRef.current.style.transitionProperty === 'opacity') {
              plateRef.current.style.transitionProperty = '';
            }
          });
        }
      } else {
        if (plate.style.transitionProperty) {
          cancelRestoreTransition();
          plate.style.transitionProperty = '';
        }
        applyGeometry();
      }

      visibleRef.current = true;
      plate.style.opacity = '1';
    },
    [cancelReleaseWillChange, cancelRestoreTransition, hide],
  );

  const ensureScrollListeners = React.useCallback(() => {
    if (!pauseOnScrollRef.current) return;
    const container = containerRef.current;
    if (!container || typeof container.addEventListener !== 'function') return;
    const doc = container.ownerDocument;
    if (!doc || typeof doc.addEventListener !== 'function') return;
    if (boundDocRef.current === doc) return;

    scrollCleanupRef.current?.();
    boundDocRef.current = doc;

    const onScroll = (event: Event) => {
      const currentContainer = containerRef.current;
      if (!currentContainer || !pauseOnScrollRef.current) return;
      const target = event.target as (Node & { contains?: (other: Node | null) => boolean }) | null;
      if (!target || typeof target.contains !== 'function') return;
      if (target !== currentContainer && !target.contains(currentContainer)) return;

      scrollingRef.current = true;
      if (visibleRef.current || pending.current) {
        hide();
      }
      cancelScrollIdle();
      scrollIdleTimerRef.current = setTimeout(() => {
        scrollIdleTimerRef.current = null;
        scrollingRef.current = false;
        const suppressed = lastSuppressedTargetRef.current;
        lastSuppressedTargetRef.current = null;
        const activeContainer = containerRef.current;
        const pointer = lastPointerRef.current;
        if (
          !suppressed ||
          !suppressed.isConnected ||
          !activeContainer ||
          !activeContainer.contains(suppressed) ||
          !pointer ||
          typeof doc.elementFromPoint !== 'function'
        ) {
          return;
        }
        const hit = doc.elementFromPoint(pointer.x, pointer.y);
        if (hit && suppressed.contains(hit)) {
          position(suppressed);
        }
      }, SCROLL_IDLE_RESUME_DELAY_MS);
    };

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      const prev = lastPointerRef.current;
      const next = { x: event.clientX, y: event.clientY };
      lastPointerRef.current = next;
      if (!scrollingRef.current) return;
      if (
        prev &&
        Math.hypot(next.x - prev.x, next.y - prev.y) < POINTER_WAKE_DISTANCE_PX
      ) {
        return;
      }
      scrollingRef.current = false;
      cancelScrollIdle();
      const suppressed = lastSuppressedTargetRef.current;
      lastSuppressedTargetRef.current = null;
      const activeContainer = containerRef.current;
      if (
        suppressed &&
        suppressed.isConnected &&
        activeContainer &&
        activeContainer.contains(suppressed) &&
        event.target &&
        typeof suppressed.contains === 'function' &&
        suppressed.contains(event.target as Node)
      ) {
        position(suppressed);
      }
    };

    doc.addEventListener('scroll', onScroll, { capture: true, passive: true });
    doc.addEventListener('pointermove', onPointerMove, { capture: true, passive: true });

    scrollCleanupRef.current = () => {
      doc.removeEventListener('scroll', onScroll, { capture: true });
      doc.removeEventListener('pointermove', onPointerMove, { capture: true });
      boundDocRef.current = null;
      scrollingRef.current = false;
      cancelScrollIdle();
    };
  }, [cancelScrollIdle, hide, position]);

  React.useEffect(() => {
    ensureScrollListeners();
    return () => {
      cancelPending();
      cancelRestoreTransition();
      cancelReleaseWillChange();
      scrollCleanupRef.current?.();
      scrollCleanupRef.current = null;
    };
  }, [cancelPending, cancelReleaseWillChange, cancelRestoreTransition, ensureScrollListeners]);

  const moveTo = React.useCallback(
    (target: HTMLElement | null) => {
      if (!target) return position(null);
      ensureScrollListeners();
      if (pauseOnScrollRef.current && scrollingRef.current) {
        lastSuppressedTargetRef.current = target;
        return;
      }
      if (!coalesce) return position(target);
      pending.current = target;
      if (frame.current !== null) return;
      frame.current = requestAnimationFrame(() => {
        const row = pending.current;
        frame.current = null;
        pending.current = null;
        if (pauseOnScrollRef.current && scrollingRef.current) {
          lastSuppressedTargetRef.current = row;
          return;
        }
        position(row && containerRef.current?.contains(row) ? row : null);
      });
    },
    [coalesce, ensureScrollListeners, position],
  );

  return { containerRef, plateRef, moveTo, hide };
}

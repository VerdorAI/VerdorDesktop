/**
 * `[Renderer]` 基于 `@tanstack/react-virtual` 的可变行高虚拟滚动列表与吸底判定封装（`spec/0011`）。
 */

import * as React from 'react';
import { useVirtualizer, type ScrollToOptions } from '@tanstack/react-virtual';
import {
  CHAT_TIMELINE_BOTTOM_THRESHOLD_PX,
  evaluateAtBottomTransition,
  readScrollViewportMetrics,
  type ScrollViewportMetrics,
} from '@/lib/autoScroll';
import { cn } from '@/lib/utils';

// ==============================
// 导出命令式句柄与 Props 类型定义
// ==============================

/**
 * `[Renderer]` {@link VirtualList} 通过 `listRef` 暴露的命令式滚动控制句柄。
 */
export interface VirtualListHandle {
  /**
   * 滚动列表容器至最底部并同步刷新吸底状态。
   *
   * @param behavior - 浏览器滚动行为（默认 `'auto'`）
   */
  scrollToBottom: (behavior?: ScrollBehavior) => void;

  /**
   * 滚动定位至指定数据行索引（自动钳制在合法索引范围内，列表为空时安全忽略）。
   *
   * @param index - 目标数据项索引
   * @param options - 透传给 `@tanstack/react-virtual` 的对齐与平滑参数
   */
  scrollToIndex: (index: number, options?: ScrollToOptions) => void;

  /** 获取底层滚动容器 `<div>` 元素；尚未挂载时返回 `null`。 */
  getScrollElement: () => HTMLDivElement | null;

  /** 即时探测当前滚动位置是否仍处于 `bottomThresholdPx` 吸底阈值之内。 */
  isAtBottom: () => boolean;
}

/**
 * `[Renderer]` {@link VirtualList} 通用虚拟滚动列表组件属性。
 *
 * @typeParam T - 列表数据源单条元素类型
 */
export interface VirtualListProps<T> {
  /** 要虚拟化渲染的只读数据列表。 */
  items: readonly T[];

  /** 渲染单条数据项内容的函数。 */
  renderItem: (item: T, index: number) => React.ReactNode;

  /** 可选提取每条数据稳定唯一键的函数；提供时可显着提升动态高度测量缓存稳定性。 */
  getItemKey?: (item: T, index: number) => string | number;

  /**
   * 行高预估函数（像素），用于首屏及尚未测量项的虚拟视口占位计算。
   *
   * @defaultValue `() => 72`
   */
  estimateSize?: (index: number) => number;

  /**
   * 视口上下额外预渲染的缓冲行数，用于减轻快速滚动白屏闪烁。
   *
   * @defaultValue 8
   */
  overscan?: number;

  /**
   * 是否启用 `ResizeObserver` 动态测量可变行高项的实际 DOM 高度。
   *
   * @defaultValue true
   */
  measureDynamic?: boolean;

  /**
   * 距离滚动容器底部小于等于该像素值时判定为“处于底部（吸底）”。
   *
   * @defaultValue 48
   */
  bottomThresholdPx?: number;

  /** 当“是否处于底部”状态翻转时触发（内置边缘去重，仅状态实际变化时回调）。 */
  onAtBottomChange?: (atBottom: boolean) => void;

  /** 底层滚动容器滚动时触发的可选回调（可用于向上滚顶懒加载等场景）。 */
  onScroll?: (scrollElement: HTMLDivElement) => void;
  /** 将本列表指定为内部时间线步骤窗口的共享视口。 */
  timelineScroll?: boolean;

  /** 是否临时锁定底层列表滚动（例如顶沿 Ask 提问浮层展开期间防止误滑与滚动穿透）。 */
  scrollLocked?: boolean;

  /** 可选渲染于同一滚动容器顶部、虚拟列表之前的前置节点。 */
  header?: React.ReactNode;

  /** 可选渲染于虚拟列表之后的尾随节点（例如实时流式输出的当前轮次尾部）。 */
  footer?: React.ReactNode;

  /** 接收 {@link VirtualListHandle} 命令式滚动方法的 Ref 对象或回调。 */
  listRef?: React.Ref<VirtualListHandle>;

  /** 覆盖外层滚动容器 `<div>` 的样式类名（容器须具备显式高度约束如 `h-full` 或 `flex-1`）。 */
  className?: string;

  /** 覆盖外层滚动容器 `<div>` 的内联样式（如动态预留右侧悬浮列安全内边距）。 */
  style?: React.CSSProperties;

  /** 覆盖内部全宽包装层的样式类名。 */
  innerClassName?: string;

  /** 覆盖内部全宽包装层的内联样式（如动态同步主对话容器最大宽度）。 */
  innerStyle?: React.CSSProperties;

  /** 覆盖每个绝对定位虚拟行包装层的样式类名。 */
  itemClassName?: string;

  /**
   * 虚拟列表核心容器的 ARIA 角色属性。
   *
   * @defaultValue 'list'
   */
  role?: React.AriaRole;

  /** 为虚拟列表区域提供的屏幕阅读器可读名称。 */
  'aria-label'?: string;
}

// ==============================
// 导出通用虚拟滚动列表组件
// ==============================

/**
 * `[Renderer]` 基于 `@tanstack/react-virtual` 的可变行高虚拟滚动列表容器。
 *
 * @remarks
 * - **布局前提**：外层容器应用 `contain-panel overflow-y-auto`，调用方必须通过父级 flex/grid
 *   或显式高度限定容器可视高度，否则所有行都会进入视口导致失去虚拟化收益；
 * - **动态高度与稳定键**：开启 `measureDynamic`（默认 `true`）时会自动绑定 `virtualizer.measureElement`，
 *   建议始终传入确定性的 `getItemKey` 避免列表前置插入或状态更新时错位；
 * - **吸底跟踪**：内置 `atBottomRef` 仅在跨越 `bottomThresholdPx` 边界时调用 `onAtBottomChange`，
 *   并在调用 `scrollToBottom` 时主动置位吸底状态。
 *
 * @typeParam T - 列表数据源单条元素类型
 * @defaultValue `estimateSize = () => 72`、`overscan = 8`、`measureDynamic = true`、`bottomThresholdPx = 48`、`role = 'list'`
 *
 * @example
 * ```tsx
 * const listRef = React.useRef<VirtualListHandle>(null);
 *
 * <VirtualList
 *   listRef={listRef}
 *   className="flex-1 min-h-0"
 *   items={turns}
 *   getItemKey={(turn) => turn.turnId}
 *   renderItem={(turn) => <TurnCard turn={turn} />}
 *   footer={activeTurn ? <StreamingTurnCard turn={activeTurn} /> : null}
 * />
 * ```
 */
export function VirtualList<T>({
  items,
  renderItem,
  getItemKey,
  estimateSize = () => 72,
  overscan = 8,
  measureDynamic = true,
  bottomThresholdPx = CHAT_TIMELINE_BOTTOM_THRESHOLD_PX,
  onAtBottomChange,
  timelineScroll,
  scrollLocked = false,
  onScroll,
  header,
  footer,
  listRef,
  className,
  style,
  innerClassName,
  innerStyle,
  itemClassName,
  role = 'list',
  'aria-label': ariaLabel,
}: VirtualListProps<T>) {
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const atBottomRef = React.useRef(true);
  const prevMetricsRef = React.useRef<ScrollViewportMetrics | null>(null);
  const userScrollUpUntilRef = React.useRef(0);
  const lastTouchYRef = React.useRef<number | null>(null);

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize,
    overscan,
    getItemKey: getItemKey
      ? (index) => {
          const item = items[index];
          return item !== undefined ? getItemKey(item, index) : index;
        }
      : undefined,
  });

  const checkIsAtBottom = React.useCallback((): boolean => {
    const el = scrollRef.current;
    if (!el) return true;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    return distance <= bottomThresholdPx;
  }, [bottomThresholdPx]);

  // 锁定态下通过非 passive 监听阻断滚轮与触摸手势滚动，避免触控板惯性或边缘滑动穿透。
  React.useEffect(() => {
    if (!scrollLocked) return;
    const el = scrollRef.current;
    if (!el) return;
    const preventScroll = (event: Event) => {
      event.preventDefault();
    };
    el.addEventListener('wheel', preventScroll, { passive: false });
    el.addEventListener('touchmove', preventScroll, { passive: false });
    return () => {
      el.removeEventListener('wheel', preventScroll);
      el.removeEventListener('touchmove', preventScroll);
    };
  }, [scrollLocked]);

  const handleWheel = React.useCallback((event: React.WheelEvent<HTMLDivElement>) => {
    if (scrollLocked) return;
    if (event.deltaY < 0) {
      userScrollUpUntilRef.current = performance.now() + 260;
    } else if (event.deltaY > 0) {
      userScrollUpUntilRef.current = 0;
    }
  }, [scrollLocked]);

  const handleTouchStart = React.useCallback((event: React.TouchEvent<HTMLDivElement>) => {
    if (scrollLocked) return;
    lastTouchYRef.current = event.touches[0]?.clientY ?? null;
  }, [scrollLocked]);

  const handleTouchMove = React.useCallback((event: React.TouchEvent<HTMLDivElement>) => {
    if (scrollLocked) return;
    const nextY = event.touches[0]?.clientY;
    if (nextY === undefined) return;
    if (lastTouchYRef.current !== null && nextY > lastTouchYRef.current + 2) {
      userScrollUpUntilRef.current = performance.now() + 260;
    }
    lastTouchYRef.current = nextY;
  }, [scrollLocked]);

  const handleScroll = React.useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const nextMetrics = readScrollViewportMetrics(el);
    const userScrollUpIntent = performance.now() <= userScrollUpUntilRef.current;
    const transition = evaluateAtBottomTransition({
      prevAtBottom: atBottomRef.current,
      prevMetrics: prevMetricsRef.current,
      nextMetrics,
      thresholdPx: bottomThresholdPx,
      userScrollUpIntent,
    });

    if (transition.shouldReassertBottom && !el.dataset.timelinePositioning) {
      el.scrollTop = el.scrollHeight;
      prevMetricsRef.current = readScrollViewportMetrics(el);
    } else {
      prevMetricsRef.current = nextMetrics;
    }

    if (transition.atBottom !== atBottomRef.current) {
      atBottomRef.current = transition.atBottom;
      onAtBottomChange?.(transition.atBottom);
    }
    onScroll?.(el);
  }, [bottomThresholdPx, onAtBottomChange, onScroll]);

  React.useImperativeHandle(
    listRef,
    () => ({
      scrollToBottom: (behavior: ScrollBehavior = 'auto') => {
        const el = scrollRef.current;
        if (!el) return;
        userScrollUpUntilRef.current = 0;
        if (behavior === 'smooth') {
          el.scrollTo({ top: el.scrollHeight, behavior });
        } else {
          el.scrollTop = el.scrollHeight;
        }
        prevMetricsRef.current = readScrollViewportMetrics(el);
        if (!atBottomRef.current) {
          atBottomRef.current = true;
          onAtBottomChange?.(true);
        }
      },
      scrollToIndex: (index: number, options?: ScrollToOptions) => {
        if (items.length === 0) return;
        const clamped = Math.max(0, Math.min(items.length - 1, index));
        virtualizer.scrollToIndex(clamped, options);
      },
      getScrollElement: () => scrollRef.current,
      isAtBottom: checkIsAtBottom,
    }),
    [items.length, virtualizer, checkIsAtBottom, onAtBottomChange],
  );

  const virtualItems = virtualizer.getVirtualItems();

  return (
    <div
      ref={scrollRef}
      data-slot="virtual-list"
      data-timeline-scroll={timelineScroll || undefined}
      data-scroll-locked={scrollLocked ? 'true' : undefined}
      onScroll={handleScroll}
      onWheel={handleWheel}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      style={style}
      className={cn(
        'contain-panel',
        scrollLocked ? 'overflow-y-hidden overscroll-none' : 'overflow-y-auto',
        className,
      )}
    >
      <div data-slot="virtual-list-content" className={cn('w-full', innerClassName)} style={innerStyle}>
        {header}
        <div
          role={role}
          aria-label={ariaLabel}
          className="relative w-full"
          style={{ height: `${virtualizer.getTotalSize()}px` }}
        >
          {virtualItems.map((virtualRow) => {
            const item = items[virtualRow.index];
            if (item === undefined) return null;
            return (
              <div
                key={virtualRow.key}
                data-index={virtualRow.index}
                ref={measureDynamic ? virtualizer.measureElement : undefined}
                className={cn('absolute top-0 left-0 w-full', itemClassName)}
                style={{ transform: `translateY(${virtualRow.start}px)` }}
              >
                {renderItem(item, virtualRow.index)}
              </div>
            );
          })}
        </div>
        {footer}
      </div>
    </div>
  );
}

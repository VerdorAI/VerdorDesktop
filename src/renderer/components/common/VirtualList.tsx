import * as React from 'react';
import { useVirtualizer, type ScrollToOptions } from '@tanstack/react-virtual';
import { cn } from '@/lib/utils';

export interface VirtualListHandle {
  scrollToBottom: (behavior?: ScrollBehavior) => void;
  scrollToIndex: (index: number, options?: ScrollToOptions) => void;
  getScrollElement: () => HTMLDivElement | null;
  isAtBottom: () => boolean;
}

export interface VirtualListProps<T> {
  items: readonly T[];
  renderItem: (item: T, index: number) => React.ReactNode;
  getItemKey?: (item: T, index: number) => string | number;
  estimateSize?: (index: number) => number;
  overscan?: number;
  /** Measure actual DOM heights dynamically for variable-height rows (default true). */
  measureDynamic?: boolean;
  /** Distance from scroll bottom in pixels still considered "at bottom" (default 48). */
  bottomThresholdPx?: number;
  /** Called whenever whether the scroll viewport is pinned near bottom changes. */
  onAtBottomChange?: (atBottom: boolean) => void;
  /** Optional content rendered before the virtualized items inside the same scroll container. */
  header?: React.ReactNode;
  /** Optional content rendered after the virtualized items (e.g. active streaming tail). */
  footer?: React.ReactNode;
  /** Imperative scroll handle ref. */
  listRef?: React.Ref<VirtualListHandle>;
  className?: string;
  innerClassName?: string;
  itemClassName?: string;
  role?: React.AriaRole;
  'aria-label'?: string;
}

export function VirtualList<T>({
  items,
  renderItem,
  getItemKey,
  estimateSize = () => 72,
  overscan = 8,
  measureDynamic = true,
  bottomThresholdPx = 48,
  onAtBottomChange,
  header,
  footer,
  listRef,
  className,
  innerClassName,
  itemClassName,
  role = 'list',
  'aria-label': ariaLabel,
}: VirtualListProps<T>) {
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const atBottomRef = React.useRef(true);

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

  const handleScroll = React.useCallback(() => {
    const nextAtBottom = checkIsAtBottom();
    if (nextAtBottom !== atBottomRef.current) {
      atBottomRef.current = nextAtBottom;
      onAtBottomChange?.(nextAtBottom);
    }
  }, [checkIsAtBottom, onAtBottomChange]);

  React.useImperativeHandle(
    listRef,
    () => ({
      scrollToBottom: (behavior: ScrollBehavior = 'auto') => {
        const el = scrollRef.current;
        if (!el) return;
        el.scrollTo({ top: el.scrollHeight, behavior });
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
      onScroll={handleScroll}
      className={cn('contain-panel overflow-y-auto', className)}
    >
      <div className={cn('w-full', innerClassName)}>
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

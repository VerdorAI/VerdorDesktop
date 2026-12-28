/**
 * `[Renderer]` 自定义样式滚动区域原语（封装 `@base-ui/react/scroll-area`，对应 `spec/0011`）。
 */

import * as React from 'react';
import { ScrollArea as ScrollAreaPrimitive } from '@base-ui/react/scroll-area';
import { cn } from '@/lib/utils';

// ==============================
// 导出滚动容器与滚动条组件
// ==============================

/**
 * `[Renderer]` 自定义样式滚动区域容器，封装 `@base-ui/react/scroll-area`。
 *
 * @remarks
 * 内部默认装配全尺寸 `Viewport`、`Content`、纵向 {@link ScrollBar} 与角落填充 `Corner`；
 * 当需要横向滚动条时可额外传入 `<ScrollBar orientation="horizontal" />` 作为子级（或配合内容超出容器使用）。
 * 外层通常须指定显式高度或最大高度（如 `h-72` 或 `flex-1 min-h-0`）以触发内部滚动；`ref` 透传至根节点。
 *
 * @example
 * ```tsx
 * <ScrollArea className="h-64 rounded-lg border border-border">
 *   <div className="p-3">长内容区域...</div>
 * </ScrollArea>
 * ```
 */
const ScrollArea = React.forwardRef<
  React.ComponentRef<typeof ScrollAreaPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof ScrollAreaPrimitive.Root>
>(({ className, children, ...props }, ref) => (
  <ScrollAreaPrimitive.Root
    ref={ref}
    data-slot="scroll-area"
    className={cn('relative overflow-hidden', className)}
    {...props}
  >
    <ScrollAreaPrimitive.Viewport
      data-slot="scroll-area-viewport"
      className="size-full rounded-[inherit] outline-none"
    >
      <ScrollAreaPrimitive.Content>{children}</ScrollAreaPrimitive.Content>
    </ScrollAreaPrimitive.Viewport>
    <ScrollBar />
    <ScrollAreaPrimitive.Corner />
  </ScrollAreaPrimitive.Root>
));
ScrollArea.displayName = 'ScrollArea';

/**
 * `[Renderer]` {@link ScrollArea} 的自定义主题色滑块滚动条组件。
 *
 * @defaultValue `orientation = 'vertical'`
 */
const ScrollBar = React.forwardRef<
  React.ComponentRef<typeof ScrollAreaPrimitive.Scrollbar>,
  React.ComponentPropsWithoutRef<typeof ScrollAreaPrimitive.Scrollbar>
>(({ className, orientation = 'vertical', ...props }, ref) => (
  <ScrollAreaPrimitive.Scrollbar
    ref={ref}
    data-slot="scroll-area-scrollbar"
    orientation={orientation}
    className={cn(
      'flex touch-none select-none p-px tx-fast',
      orientation === 'vertical' && 'h-full w-2 border-l border-l-transparent',
      orientation === 'horizontal' && 'h-2 flex-col border-t border-t-transparent',
      className,
    )}
    {...props}
  >
    <ScrollAreaPrimitive.Thumb
      data-slot="scroll-area-thumb"
      className="relative flex-1 rounded-full bg-border hover:bg-input"
    />
  </ScrollAreaPrimitive.Scrollbar>
));
ScrollBar.displayName = 'ScrollBar';

export { ScrollArea, ScrollBar };

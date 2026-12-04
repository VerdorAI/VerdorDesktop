import * as React from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { cn } from '@/lib/utils';
import { useIsInsideModal } from './modal-layer-context';

/**
 * `[Renderer]` 轻量浮层弹出框根容器，支持受控（`open` + `onOpenChange`）与非受控（`defaultOpen`）模式。
 *
 * @remarks
 * 基于 `@radix-ui/react-popover` 构建，点击外部区域或按 `Escape` 自动关闭；
 * 须搭配 {@link PopoverTrigger} 与 {@link PopoverContent} 使用，可选配合 {@link PopoverAnchor} 自定义定位锚点。
 *
 * @example
 * ```tsx
 * <Popover>
 *   <PopoverTrigger asChild>
 *     <Button variant="outline" size="sm">切换模型</Button>
 *   </PopoverTrigger>
 *   <PopoverContent align="start">
 *     <div className="p-2 text-[13px]">浮层列表内容</div>
 *   </PopoverContent>
 * </Popover>
 * ```
 */
const Popover = PopoverPrimitive.Root;

/**
 * `[Renderer]` 切换 {@link Popover} 展开状态的触发器组件。
 */
const PopoverTrigger = PopoverPrimitive.Trigger;

/**
 * `[Renderer]` 可选的浮层定位虚拟锚点组件，用于使弹出内容对齐到非触发器的元素位置。
 */
const PopoverAnchor = PopoverPrimitive.Anchor;

/**
 * `[Renderer]` {@link Popover} 浮层内容面板，默认通过 `PopoverPrimitive.Portal` 渲染至顶层。
 *
 * @remarks
 * 支持通过 `ref` 透传底层浮层 DOM，并自动适配窗口边界碰撞反转。
 *
 * @defaultValue `align = 'start'`、`sideOffset = 8`
 */
const PopoverContent = React.forwardRef<
  React.ComponentRef<typeof PopoverPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Content>
>(({ className, align = 'start', sideOffset = 8, ...props }, ref) => {
  const insideModal = useIsInsideModal();
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        ref={ref}
        data-slot="popover-content"
        align={align}
        sideOffset={sideOffset}
        className={cn(
          'verdor-popover-content w-72 rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-lg focus:outline-none',
          insideModal ? 'z-[calc(var(--z-modal)+1)]' : 'z-[var(--z-popover)]',
          className,
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  );
});
PopoverContent.displayName = PopoverPrimitive.Content.displayName;

export { Popover, PopoverTrigger, PopoverContent, PopoverAnchor };

import * as React from 'react';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cn } from '@/lib/utils';
import { useIsInsideModal } from './modal-layer-context';

/**
 * `[Renderer]` 工具提示全局或局部延时上下文提供者，封装 `@radix-ui/react-tooltip` 的 `Provider`。
 *
 * @remarks
 * 所有 {@link Tooltip} 组件都必须挂载在 `TooltipProvider` 子树内（应用顶层通常已在 `App.tsx` 包裹），
 * 缺失上下文时 Radix Tooltip 将在运行时抛出异常。
 *
 * @defaultValue `delayDuration = 280`
 */
const TooltipProvider = ({
  delayDuration = 280,
  ...props
}: React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Provider>) => (
  <TooltipPrimitive.Provider data-slot="tooltip-provider" delayDuration={delayDuration} {...props} />
);

/**
 * `[Renderer]` 悬停/聚焦提示框根控制器，必须位于 {@link TooltipProvider} 内部使用。
 *
 * @example
 * ```tsx
 * <TooltipProvider>
 *   <Tooltip>
 *     <TooltipTrigger asChild>
 *       <Button size="icon" variant="ghost" aria-label="刷新列表">
 *         <RefreshCw className="size-4" />
 *       </Button>
 *     </TooltipTrigger>
 *     <TooltipContent>刷新会话列表</TooltipContent>
 *   </Tooltip>
 * </TooltipProvider>
 * ```
 */
const Tooltip = TooltipPrimitive.Root;

/**
 * `[Renderer]` 触发显示 {@link TooltipContent} 的目标元素包装器（通常使用 `asChild` 包裹按钮或图标）。
 */
const TooltipTrigger = TooltipPrimitive.Trigger;

/**
 * `[Renderer]` {@link Tooltip} 提示气泡浮层内容，内置 `TooltipPrimitive.Portal` 传送至顶层。
 *
 * @defaultValue `sideOffset = 6`
 */
const TooltipContent = React.forwardRef<
  React.ComponentRef<typeof TooltipPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Content>
>(({ className, sideOffset = 6, ...props }, ref) => {
  const insideModal = useIsInsideModal();
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        ref={ref}
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        className={cn(
          'verdor-popover-content overflow-hidden rounded-lg border border-border bg-popover px-2.5 py-1 text-[12px] text-popover-foreground shadow-md',
          insideModal ? 'z-[calc(var(--z-modal)+1)]' : 'z-[var(--z-popover)]',
          className,
        )}
        {...props}
      />
    </TooltipPrimitive.Portal>
  );
});
TooltipContent.displayName = TooltipPrimitive.Content.displayName;

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider };

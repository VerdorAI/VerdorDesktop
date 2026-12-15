import * as React from 'react';
import { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip';
import { cn } from '@/lib/utils';
import {
  CustomHoverSurfaceProvider,
  useSuppressNativeTitleDomGuard,
} from './custom-hover-context';
import { useIsInsideModal } from './modal-layer-context';

// ==============================
// 导出属性类型与工具提示组件集合
// ==============================

/**
 * `[Renderer]` {@link TooltipProvider} 属性，继承 `@base-ui/react/tooltip` 的 `Provider` 并兼容 `delayDuration`。
 */
export interface TooltipProviderProps extends TooltipPrimitive.Provider.Props {
  /**
   * 兼容旧版命名：悬停延迟时间（毫秒），当未显式传入 `delay` 时映射为 `delay`。
   *
   * @defaultValue 280
   */
  delayDuration?: number;
}

/**
 * `[Renderer]` 工具提示全局或局部延时上下文提供者，封装 `@base-ui/react/tooltip` 的 `Provider`。
 *
 * @remarks
 * 将 `delayDuration` 平滑映射到 Base UI 的 `delay`（同时支持直接传入 `delay`），
 * 确保相邻多个 {@link Tooltip} 共享悬停分组延时策略。
 *
 * @defaultValue `delayDuration = 280`
 */
const TooltipProvider: React.FC<TooltipProviderProps> = ({
  delay,
  delayDuration = 280,
  ...props
}) => <TooltipPrimitive.Provider delay={delay ?? delayDuration} {...props} />;
TooltipProvider.displayName = 'TooltipProvider';

/**
 * `[Renderer]` 悬停/聚焦提示框根控制器，推荐位于 {@link TooltipProvider} 内部使用。
 *
 * @example
 * ```tsx
 * <TooltipProvider>
 *   <Tooltip>
 *     <TooltipTrigger render={<Button size="icon" variant="ghost" aria-label="刷新列表" />}>
 *       <RefreshCw className="size-4" />
 *     </TooltipTrigger>
 *     <TooltipContent>刷新会话列表</TooltipContent>
 *   </Tooltip>
 * </TooltipProvider>
 * ```
 */
const Tooltip = TooltipPrimitive.Root;

/**
 * `[Renderer]` {@link TooltipTrigger} 属性，同时支持 Base UI `render` 与向后兼容 `asChild`。
 */
export interface TooltipTriggerProps
  extends React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Trigger> {
  /**
   * 向后兼容标记：当为 `true` 且 `children` 为单个有效 React 元素（且未显式传入 `render`）时，
   * 自动转换为 Base UI `render={children}`，避免嵌套 `<button><button>`。
   *
   * @defaultValue false
   */
  asChild?: boolean;
}

/**
 * `[Renderer]` 触发显示 {@link TooltipContent} 的目标元素包装器（支持 `render` 与 `asChild`）。
 */
const TooltipTrigger = React.forwardRef<HTMLButtonElement, TooltipTriggerProps>(
  ({ asChild = false, render, children, title, onMouseEnter, onMouseLeave, ...props }, ref) => {
    const nativeTitleGuard = useSuppressNativeTitleDomGuard(true);
    const isAsChildElement = asChild && !render && React.isValidElement(children);
    const rawRender = isAsChildElement ? children : render;

    // 若触发元素自身携带了原生 title，自动剥离并保留 aria-description，杜绝与自定义 Tooltip 重叠（BUG 0121）。
    let sanitizedRender = rawRender;
    let fallbackAriaDescription = props['aria-description'] ?? title;
    if (React.isValidElement<Record<string, unknown>>(rawRender) && typeof rawRender.props?.title === 'string') {
      const renderTitle = rawRender.props.title;
      fallbackAriaDescription = fallbackAriaDescription ?? renderTitle;
      sanitizedRender = React.cloneElement(rawRender, {
        title: undefined,
        ...(rawRender.props['aria-label'] || rawRender.props['aria-description']
          ? {}
          : { 'aria-description': renderTitle }),
      });
    }

    const handleMouseEnter: TooltipTriggerProps['onMouseEnter'] = (event) => {
      nativeTitleGuard.handleMouseEnter(event);
      onMouseEnter?.(event);
    };
    const handleMouseLeave: TooltipTriggerProps['onMouseLeave'] = (event) => {
      nativeTitleGuard.handleMouseLeave(event);
      onMouseLeave?.(event);
    };

    return (
      <CustomHoverSurfaceProvider active>
        <TooltipPrimitive.Trigger
          ref={ref}
          render={sanitizedRender}
          aria-description={fallbackAriaDescription}
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
          {...props}
        >
          {isAsChildElement ? undefined : children}
        </TooltipPrimitive.Trigger>
      </CustomHoverSurfaceProvider>
    );
  },
);
TooltipTrigger.displayName = 'TooltipTrigger';

/**
 * `[Renderer]` {@link TooltipContent} 属性，透传定位参数至 `Tooltip.Positioner` 并将内容属性透传至 `Tooltip.Popup`。
 */
export interface TooltipContentProps
  extends React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Popup>,
    Pick<
      React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Positioner>,
      | 'anchor'
      | 'side'
      | 'align'
      | 'sideOffset'
      | 'alignOffset'
      | 'collisionBoundary'
      | 'collisionPadding'
      | 'collisionAvoidance'
      | 'sticky'
      | 'positionMethod'
    > {}

/**
 * `[Renderer]` {@link Tooltip} 提示气泡浮层内容，内置 `TooltipPrimitive.Portal` 与 `Positioner` 传送至顶层。
 *
 * @remarks
 * 将 `side` / `align` / `sideOffset` 与动态层级（`--z-popover` 或模态内 `calc(--z-modal + 1)`）
 * 统一挂载于 `Tooltip.Positioner`，`ref` 透传至 `Tooltip.Popup` DOM。
 *
 * @defaultValue `sideOffset = 6`
 */
const TooltipContent = React.forwardRef<
  React.ComponentRef<typeof TooltipPrimitive.Popup>,
  TooltipContentProps
>(
  (
    {
      className,
      anchor,
      side,
      align,
      sideOffset = 6,
      alignOffset,
      collisionBoundary,
      collisionPadding,
      collisionAvoidance,
      sticky,
      positionMethod,
      ...props
    },
    ref,
  ) => {
    const insideModal = useIsInsideModal();
    return (
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Positioner
          anchor={anchor}
          side={side}
          align={align}
          sideOffset={sideOffset}
          alignOffset={alignOffset}
          collisionBoundary={collisionBoundary}
          collisionPadding={collisionPadding}
          collisionAvoidance={collisionAvoidance}
          sticky={sticky}
          positionMethod={positionMethod}
          className={insideModal ? 'z-[calc(var(--z-modal)+1)]' : 'z-[var(--z-popover)]'}
        >
          <TooltipPrimitive.Popup
            ref={ref}
            data-slot="tooltip-content"
            className={cn(
              'verdor-baseui-popup overflow-hidden rounded-md border border-border bg-popover px-2.5 py-1 text-[12px] text-popover-foreground shadow-md',
              className,
            )}
            {...props}
          />
        </TooltipPrimitive.Positioner>
      </TooltipPrimitive.Portal>
    );
  },
);
TooltipContent.displayName = 'TooltipContent';

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider };

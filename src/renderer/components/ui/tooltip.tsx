/**
 * `[Renderer]` 轻量悬停提示原语（封装 `@base-ui/react/tooltip` 与模态层层级自适应，对应 `spec/0008`、`spec/0011`）。
 */

import * as React from 'react';
import { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip';
import { cn } from '@/lib/utils';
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
   * @defaultValue 240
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
 * @defaultValue `delayDuration = 240`
 */
const TooltipProvider: React.FC<TooltipProviderProps> = ({
  delay,
  delayDuration = 240,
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
  ({ asChild = false, render, children, ...props }, ref) => {
    const isAsChildElement = asChild && !render && React.isValidElement(children);
    const resolvedRender = isAsChildElement ? children : render;

    return (
      <TooltipPrimitive.Trigger ref={ref} render={resolvedRender} {...props}>
        {isAsChildElement ? undefined : children}
      </TooltipPrimitive.Trigger>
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
    > {
  /** 是否在气泡边缘渲染指向触发元素的尖角（消息气泡式指针），默认 `true`。 */
  showArrow?: boolean;
}

/** 指向触发目标的圆润消息气泡尖角 SVG（零硬编码色值，无缝衔接 `--popover` 与 `--popover-border`）。 */
const TooltipBubbleArrowSvg: React.FC = () => (
  <svg
    width="14"
    height="7"
    viewBox="0 0 14 7"
    fill="none"
    aria-hidden="true"
    className="block overflow-visible"
  >
    <path
      d="M 0.5 7.5 L 0.5 6.5 C 3.1 6.5 4.7 4.1 6.1 1.5 C 6.5 0.7 7.5 0.7 7.9 1.5 C 9.3 4.1 10.9 6.5 13.5 6.5 L 13.5 7.5 Z"
      className="fill-[var(--popover)]"
    />
    <path
      d="M 0.5 6.5 C 3.1 6.5 4.7 4.1 6.1 1.5 C 6.5 0.7 7.5 0.7 7.9 1.5 C 9.3 4.1 10.9 6.5 13.5 6.5"
      className="stroke-[var(--popover-border)]"
      strokeWidth="1"
      strokeLinecap="round"
    />
  </svg>
);

/**
 * `[Renderer]` {@link Tooltip} 提示气泡浮层内容，内置 `TooltipPrimitive.Portal`、`Positioner` 与消息气泡式指向尖角。
 *
 * @remarks
 * 将 `side` / `align` / `sideOffset` 与动态层级（`calc(--z-popover + 2)` 或模态内 `calc(--z-modal + 2)`）
 * 统一挂载于 `Tooltip.Positioner`，`ref` 透传至 `Tooltip.Popup` DOM。
 *
 * @defaultValue `sideOffset = 8`, `showArrow = true`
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
      sideOffset = 8,
      alignOffset,
      collisionBoundary,
      collisionPadding,
      collisionAvoidance,
      sticky,
      positionMethod,
      showArrow = true,
      children,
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
          arrowPadding={8}
          collisionBoundary={collisionBoundary}
          collisionPadding={collisionPadding}
          collisionAvoidance={collisionAvoidance}
          sticky={sticky}
          positionMethod={positionMethod}
          className={
            insideModal
              ? 'z-[calc(var(--z-modal)+2)]'
              : 'z-[calc(var(--z-popover)+2)]'
          }
        >
          <TooltipPrimitive.Popup
            ref={ref}
            data-slot="tooltip-content"
            className={cn(
              'verdor-baseui-popup relative pointer-events-none max-w-[280px] rounded-md border border-[var(--popover-border)] bg-popover px-2.5 py-1 text-[11.5px] leading-snug text-popover-foreground shadow-[var(--shadow-menu)] select-none',
              className,
            )}
            {...props}
          >
            {showArrow ? (
              <TooltipPrimitive.Arrow
                data-slot="tooltip-arrow"
                className={cn(
                  'flex items-center justify-center',
                  'data-[side=bottom]:-top-[7px]',
                  'data-[side=top]:-bottom-[7px] data-[side=top]:rotate-180',
                  'data-[side=left]:-right-[10.5px] data-[side=left]:rotate-90',
                  'data-[side=right]:-left-[10.5px] data-[side=right]:-rotate-90',
                )}
              >
                <TooltipBubbleArrowSvg />
              </TooltipPrimitive.Arrow>
            ) : null}
            {children}
          </TooltipPrimitive.Popup>
        </TooltipPrimitive.Positioner>
      </TooltipPrimitive.Portal>
    );
  },
);
TooltipContent.displayName = 'TooltipContent';

/**
 * `[Renderer]` {@link ActionTooltip} 快捷悬停提示封装属性。
 */
export interface ActionTooltipProps {
  /** 悬停提示内容；为空或布尔假值时通过 `Tooltip` 禁用态静默抑制，保持子树与锚点引用稳定。 */
  content?: React.ReactNode;
  /** 提示弹出方向，默认 `'top'`。 */
  side?: TooltipContentProps['side'];
  /** 提示对齐方式，默认 `'center'`。 */
  align?: TooltipContentProps['align'];
  /** 与触发元素的像素间距，默认 `8`。 */
  sideOffset?: number;
  /** 碰撞避让策略（如原生浏览器工具栏上方禁止向下翻转）。 */
  collisionAvoidance?: TooltipContentProps['collisionAvoidance'];
  /** 临时关闭提示（如按钮自身已展开下级菜单时）。 */
  disabled?: boolean;
  /** 追加至提示内容气泡的样式类。 */
  className?: string;
  /** 单个可接受触发事件的目标元素（如图标 `<button>`）。 */
  children: React.ReactElement;
}

/**
 * `[Renderer]` 图标按钮与紧凑操作控件的统一受控气泡提示封装，替代原生浏览器 `title` 属性。
 *
 * @remarks
 * 通过 Base UI `TooltipTrigger render={children}` 零冗余节点挂载，共享全局 {@link TooltipProvider} 延时分组；
 * 层级固定高于普通弹出层（`calc(var(--z-popover) + 2)`），在嵌套浮层与右栏工具条内均不被遮挡；
 * 禁用态透传至 Base UI `Tooltip` 的 `disabled` 属性，保持触发器子树与 DOM 引用稳定（严禁条件早退卸载 `Popover.Trigger` 导致浮层锚点丢失）；
 * 启用态向触发器注入 `title=""` 阻断祖先元素的原生 `title` 继承，避免双重提示叠压。
 */
const ActionTooltip: React.FC<ActionTooltipProps> = ({
  content,
  side = 'top',
  align = 'center',
  sideOffset = 8,
  collisionAvoidance,
  disabled = false,
  className,
  children,
}) => {
  const isDisabled =
    disabled ||
    content === undefined ||
    content === null ||
    content === '' ||
    typeof content === 'boolean';
  return (
    <Tooltip disabled={isDisabled} disableHoverablePopup>
      <TooltipTrigger title={isDisabled ? undefined : ''} render={children} />
      <TooltipContent
        side={side}
        align={align}
        sideOffset={sideOffset}
        collisionAvoidance={collisionAvoidance}
        className={className}
      >
        {content}
      </TooltipContent>
    </Tooltip>
  );
};
ActionTooltip.displayName = 'ActionTooltip';

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider, ActionTooltip };

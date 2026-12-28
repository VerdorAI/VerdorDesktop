/**
 * `[Renderer]` 无头悬浮弹出层原语（封装 `@base-ui/react/popover` 与遮挡计数联动，对应 `design/0057`、`spec/0011`）。
 */

import * as React from 'react';
import { Popover as PopoverPrimitive } from '@base-ui/react/popover';
import { useRender } from '@base-ui/react/use-render';
import { cn } from '@/lib/utils';
import { useIsInsideModal } from './modal-layer-context';

// ==============================
// 私有虚拟锚点上下文（兼容 PopoverAnchor）
// ==============================

interface PopoverAnchorContextValue {
  anchorElement: HTMLElement | null;
  setAnchorElement: (element: HTMLElement | null) => void;
}

const PopoverAnchorContext = React.createContext<PopoverAnchorContextValue | null>(null);

// ==============================
// 导出属性类型与弹出层组件集合
// ==============================

/**
 * `[Renderer]` 轻量浮层弹出框根容器，支持受控（`open` + `onOpenChange`）与非受控（`defaultOpen`）模式。
 *
 * @remarks
 * 基于 `@base-ui/react/popover` 构建，点击外部区域或按 `Escape` 自动关闭；
 * 须搭配 {@link PopoverTrigger} 与 {@link PopoverContent} 使用，可选配合 {@link PopoverAnchor} 自定义定位锚点。
 *
 * @example
 * ```tsx
 * <Popover>
 *   <PopoverTrigger render={<Button variant="outline" size="sm" />}>
 *     切换模型
 *   </PopoverTrigger>
 *   <PopoverContent align="start">
 *     <div className="p-2 text-[13px]">浮层列表内容</div>
 *   </PopoverContent>
 * </Popover>
 * ```
 */
function Popover<Payload = unknown>(props: PopoverPrimitive.Root.Props<Payload>) {
  const [anchorElement, setAnchorElement] = React.useState<HTMLElement | null>(null);
  const contextValue = React.useMemo<PopoverAnchorContextValue>(
    () => ({ anchorElement, setAnchorElement }),
    [anchorElement],
  );

  return (
    <PopoverAnchorContext.Provider value={contextValue}>
      <PopoverPrimitive.Root {...props} />
    </PopoverAnchorContext.Provider>
  );
}
Popover.displayName = 'Popover';

/**
 * `[Renderer]` {@link PopoverTrigger} 属性，同时支持 Base UI `render` 与向后兼容 `asChild`。
 */
export interface PopoverTriggerProps
  extends React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Trigger> {
  /**
   * 向后兼容标记：当为 `true` 且 `children` 为单个有效 React 元素（且未显式传入 `render`）时，
   * 自动转换为 Base UI `render={children}`，避免嵌套 `<button><button>`。
   *
   * @defaultValue false
   */
  asChild?: boolean;
}

/**
 * `[Renderer]` 切换 {@link Popover} 展开状态的触发器组件。
 */
const PopoverTrigger = React.forwardRef<HTMLButtonElement, PopoverTriggerProps>(
  ({ asChild = false, render, nativeButton, children, ...props }, ref) => {
  const isAsChildElement = asChild && !render && React.isValidElement(children);
  const resolvedRender = isAsChildElement ? children : render;
  const resolvedNativeButton =
    nativeButton ??
    (React.isValidElement(resolvedRender) &&
    typeof resolvedRender.type === 'string' &&
    resolvedRender.type !== 'button'
      ? false
      : undefined);

  return (
    <PopoverPrimitive.Trigger
      ref={ref}
      render={resolvedRender}
      nativeButton={resolvedNativeButton}
      {...props}
    >
      {isAsChildElement ? undefined : children}
    </PopoverPrimitive.Trigger>
  );
});
PopoverTrigger.displayName = 'PopoverTrigger';

/**
 * `[Renderer]` {@link PopoverAnchor} 属性，用于在 Base UI 中为 {@link PopoverContent} 提供自定义定位锚点。
 */
export interface PopoverAnchorProps extends React.HTMLAttributes<HTMLDivElement> {
  /** 自定义底层锚点元素。 */
  render?: useRender.RenderProp;
  /** 向后兼容标记，行为同 {@link PopoverTriggerProps.asChild}。 */
  asChild?: boolean;
}

/**
 * `[Renderer]` 可选的浮层定位虚拟锚点组件，用于使弹出内容对齐到非触发器的元素位置。
 */
const PopoverAnchor = React.forwardRef<HTMLDivElement, PopoverAnchorProps>(
  ({ asChild = false, render, children, ...props }, forwardedRef) => {
    const anchorCtx = React.useContext(PopoverAnchorContext);
    const setAnchorElement = anchorCtx?.setAnchorElement;

    const mergedRef = React.useCallback(
      (node: HTMLDivElement | null) => {
        setAnchorElement?.(node);
        if (typeof forwardedRef === 'function') {
          forwardedRef(node);
        } else if (forwardedRef) {
          forwardedRef.current = node;
        }
      },
      [forwardedRef, setAnchorElement],
    );

    const isAsChildElement = asChild && !render && React.isValidElement(children);
    const resolvedRender = isAsChildElement ? children : render;

    const elementProps: Record<string, unknown> = {
      'data-slot': 'popover-anchor',
      ...props,
    };
    if (!isAsChildElement && children !== undefined) {
      elementProps.children = children;
    }

    return useRender({
      defaultTagName: 'div',
      render: resolvedRender,
      ref: mergedRef,
      props: elementProps,
    });
  },
);
PopoverAnchor.displayName = 'PopoverAnchor';

/**
 * `[Renderer]` {@link PopoverContent} 属性，透传定位参数至 `Popover.Positioner` 并将内容属性透传至 `Popover.Popup`。
 */
export interface PopoverContentProps
  extends React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Popup>,
    Pick<
      React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Positioner>,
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
 * `[Renderer]` {@link Popover} 浮层内容面板，默认通过 `PopoverPrimitive.Portal` 与 `Positioner` 渲染至顶层。
 *
 * @remarks
 * 将 `side` / `align` / `sideOffset` 与动态层级（`--z-popover` 或模态内 `calc(--z-modal + 1)`）
 * 统一挂载于 `Popover.Positioner`，`ref` 透传至 `Popover.Popup` DOM。
 *
 * @defaultValue `align = 'start'`、`sideOffset = 8`
 */
const PopoverContent = React.forwardRef<
  React.ComponentRef<typeof PopoverPrimitive.Popup>,
  PopoverContentProps
>(
  (
    {
      className,
      anchor,
      side,
      align = 'start',
      sideOffset = 8,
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
    const anchorCtx = React.useContext(PopoverAnchorContext);
    const resolvedAnchor = anchor ?? anchorCtx?.anchorElement ?? undefined;

    return (
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner
          anchor={resolvedAnchor}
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
          <PopoverPrimitive.Popup
            ref={ref}
            data-slot="popover-content"
            className={cn(
              'verdor-baseui-popup w-72 rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-lg focus:outline-none',
              className,
            )}
            {...props}
          />
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    );
  },
);
PopoverContent.displayName = 'PopoverContent';

export { Popover, PopoverTrigger, PopoverContent, PopoverAnchor };

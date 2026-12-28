/**
 * `[Renderer]` 可折叠展开原语（封装 `@base-ui/react/collapsible`，对应 `spec/0011`）。
 */

import * as React from 'react';
import { Collapsible as CollapsiblePrimitive } from '@base-ui/react/collapsible';

// ==============================
// 导出属性类型与可折叠面板组件
// ==============================

/**
 * `[Renderer]` 可折叠面板根容器，基于 `@base-ui/react/collapsible` 的 `Root`。
 *
 * @remarks
 * 支持受控模式（`open` + `onOpenChange`）与非受控模式（`defaultOpen`），
 * 自动协调 {@link CollapsibleTrigger} 的 `aria-expanded` / `aria-controls` 状态与
 * {@link CollapsibleContent} 的展开可见性及 `data-open` / `data-closed` 属性。
 *
 * @example
 * ```tsx
 * <Collapsible defaultOpen={false}>
 *   <CollapsibleTrigger render={<Button variant="ghost" size="sm" />}>
 *     展开详情
 *   </CollapsibleTrigger>
 *   <CollapsibleContent>折叠内容区域</CollapsibleContent>
 * </Collapsible>
 * ```
 */
const Collapsible = CollapsiblePrimitive.Root;

/**
 * `[Renderer]` {@link CollapsibleTrigger} 属性，同时支持 Base UI `render` 与向后兼容 `asChild`。
 */
export interface CollapsibleTriggerProps
  extends React.ComponentPropsWithoutRef<typeof CollapsiblePrimitive.Trigger> {
  /**
   * 向后兼容标记：当为 `true` 且 `children` 为单个有效 React 元素（且未显式传入 `render`）时，
   * 自动转换为 Base UI `render={children}`，避免嵌套 `<button><button>`。
   *
   * @defaultValue false
   */
  asChild?: boolean;
}

/**
 * `[Renderer]` 触发 {@link Collapsible} 展开或收起的交互触发器（默认渲染 `<button>`，支持 `render` 与 `asChild`）。
 */
const CollapsibleTrigger = React.forwardRef<
  React.ComponentRef<typeof CollapsiblePrimitive.Trigger>,
  CollapsibleTriggerProps
>(({ asChild = false, render, nativeButton, children, ...props }, ref) => {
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
    <CollapsiblePrimitive.Trigger
      ref={ref}
      render={resolvedRender}
      nativeButton={resolvedNativeButton}
      {...props}
    >
      {isAsChildElement ? undefined : children}
    </CollapsiblePrimitive.Trigger>
  );
});
CollapsibleTrigger.displayName = 'CollapsibleTrigger';

/**
 * `[Renderer]` {@link Collapsible} 的可折叠内容容器，封装 `@base-ui/react/collapsible` 的 `Panel`。
 */
const CollapsibleContent = React.forwardRef<
  React.ComponentRef<typeof CollapsiblePrimitive.Panel>,
  React.ComponentPropsWithoutRef<typeof CollapsiblePrimitive.Panel>
>(({ ...props }, ref) => (
  <CollapsiblePrimitive.Panel ref={ref} {...props} />
));
CollapsibleContent.displayName = 'CollapsibleContent';

export { Collapsible, CollapsibleTrigger, CollapsibleContent };

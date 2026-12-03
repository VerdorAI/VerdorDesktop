import * as CollapsiblePrimitive from '@radix-ui/react-collapsible';

/**
 * `[Renderer]` 可折叠面板根容器，直接映射自 `@radix-ui/react-collapsible` 的 `Root`。
 *
 * @remarks
 * 支持受控模式（`open` + `onOpenChange`）与非受控模式（`defaultOpen`），
 * 自动协调 {@link CollapsibleTrigger} 的 `aria-expanded` / `aria-controls` 状态与
 * {@link CollapsibleContent} 的展开可见性及 `data-state` 属性。
 *
 * @example
 * ```tsx
 * <Collapsible defaultOpen={false}>
 *   <CollapsibleTrigger asChild>
 *     <Button variant="ghost" size="sm">展开详情</Button>
 *   </CollapsibleTrigger>
 *   <CollapsibleContent>折叠内容区域</CollapsibleContent>
 * </Collapsible>
 * ```
 */
const Collapsible = CollapsiblePrimitive.Root;

/**
 * `[Renderer]` 触发 {@link Collapsible} 展开或收起的交互触发器（默认渲染 `<button>`，支持 `asChild`）。
 */
const CollapsibleTrigger = CollapsiblePrimitive.CollapsibleTrigger;

/**
 * `[Renderer]` {@link Collapsible} 的可折叠内容容器，在收起时自动卸载或隐藏内部 DOM。
 */
const CollapsibleContent = CollapsiblePrimitive.CollapsibleContent;

export { Collapsible, CollapsibleTrigger, CollapsibleContent };

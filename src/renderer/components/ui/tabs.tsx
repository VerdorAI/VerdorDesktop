/**
 * `[Renderer]` 页签切换原语（封装 `@base-ui/react/tabs`，对应 `spec/0011`）。
 */

import * as React from 'react';
import { Tabs as TabsPrimitive } from '@base-ui/react/tabs';
import { cn } from '@/lib/utils';

// ==============================
// 导出选项卡复合组件集合
// ==============================

/**
 * `[Renderer]` 选项卡复合组件根容器，支持受控（`value` + `onValueChange`）与非受控（`defaultValue`）模式。
 *
 * @remarks
 * 基于 `@base-ui/react/tabs` 构建，支持键盘左右方向键在 {@link TabsTrigger} 间切换焦点与激活面板；
 * 须搭配 {@link TabsList}、{@link TabsTrigger} 与 {@link TabsContent} 使用并确保 `value` 一一对应。
 *
 * @example
 * ```tsx
 * <Tabs defaultValue="harnesses">
 *   <TabsList>
 *     <TabsTrigger value="harnesses">运行时矩阵</TabsTrigger>
 *     <TabsTrigger value="models">模型摘要</TabsTrigger>
 *   </TabsList>
 *   <TabsContent value="harnesses">矩阵内容</TabsContent>
 *   <TabsContent value="models">模型列表</TabsContent>
 * </Tabs>
 * ```
 */
const Tabs = React.forwardRef<
  React.ComponentRef<typeof TabsPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Root>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Root
    ref={ref}
    data-slot="tabs"
    className={cn(className)}
    {...props}
  />
));
Tabs.displayName = 'Tabs';

/**
 * `[Renderer]` {@link Tabs} 选项卡导航条容器（胶囊式浅色底槽），用于承载多个 {@link TabsTrigger}。
 */
const TabsList = React.forwardRef<
  React.ComponentRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>
>(({ className, activateOnFocus = true, ...props }, ref) => (
  <TabsPrimitive.List
    ref={ref}
    data-slot="tabs-list"
    activateOnFocus={activateOnFocus}
    className={cn(
      'inline-flex items-center rounded-lg bg-muted p-0.5 text-muted-foreground',
      className,
    )}
    {...props}
  />
));
TabsList.displayName = 'TabsList';

/**
 * `[Renderer]` 单个选项卡切换触发按钮，自动管理 `aria-selected` 与 `data-active` 高亮胶囊态。
 */
const TabsTrigger = React.forwardRef<
  React.ComponentRef<typeof TabsPrimitive.Tab>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Tab>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Tab
    ref={ref}
    data-slot="tabs-trigger"
    className={cn(
      'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 text-[12.5px] font-normal text-muted-foreground tx-fast cursor-pointer hover:text-foreground disabled:pointer-events-none disabled:opacity-50 data-[active]:bg-card data-[active]:font-medium data-[active]:text-foreground data-[active]:shadow-xs',
      className,
    )}
    {...props}
  />
));
TabsTrigger.displayName = 'TabsTrigger';

/**
 * `[Renderer]` 与对应 `value` 关联的选项卡内容面板，聚焦时隐藏默认轮廓线。
 */
const TabsContent = React.forwardRef<
  React.ComponentRef<typeof TabsPrimitive.Panel>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Panel>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Panel
    ref={ref}
    data-slot="tabs-content"
    className={cn('focus-visible:outline-none', className)}
    {...props}
  />
));
TabsContent.displayName = 'TabsContent';

export { Tabs, TabsList, TabsTrigger, TabsContent };

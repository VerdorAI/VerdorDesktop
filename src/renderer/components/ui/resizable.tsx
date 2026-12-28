/**
 * `[Renderer]` 分栏拖拽调宽容器与手柄原语（封装 `react-resizable-panels`，对应 `spec/0011`）。
 */

import * as React from 'react';
import { GripVertical } from 'lucide-react';
import {
  Group,
  Panel,
  Separator,
  type GroupProps,
  type PanelProps,
  type SeparatorProps,
} from 'react-resizable-panels';
import { cn } from '@/lib/utils';

// ==============================
// 导出 Props 类型定义
// ==============================

/**
 * `[Renderer]` {@link ResizablePanelGroup} 可拖拽分栏容器属性。
 */
export interface ResizablePanelGroupProps extends GroupProps {
  /**
   * 兼容 shadcn/ui 历史写法的布局方向别名；当同时传入原生 `orientation` 时以 `orientation` 为准。
   *
   * @defaultValue 'horizontal'
   */
  direction?: 'horizontal' | 'vertical';
}

/**
 * `[Renderer]` {@link ResizableHandle} 分栏拖动手柄属性。
 */
export interface ResizableHandleProps extends SeparatorProps {
  /**
   * 是否在分隔条中央渲染带抓手图标（`GripVertical`）的胶囊可视化手柄。
   *
   * @defaultValue false
   */
  withHandle?: boolean;
}

// ==============================
// 导出可调整分栏组件集合
// ==============================

/**
 * `[Renderer]` 基于 `react-resizable-panels` 的可拖拽分栏容器。
 *
 * @remarks
 * 父容器须具有明确尺寸（高度或宽度），否则内部弹性子面板可能无法正确计算百分比比例；
 * 推荐与 {@link ResizablePanel} 和 {@link ResizableHandle} 组合装配，并支持键盘方向键调整分隔条尺寸。
 *
 * @defaultValue `orientation = 'horizontal'`
 *
 * @example
 * ```tsx
 * <ResizablePanelGroup direction="horizontal" className="h-full">
 *   <ResizablePanel defaultSize="35%" minSize="20%">左侧面板</ResizablePanel>
 *   <ResizableHandle withHandle />
 *   <ResizablePanel defaultSize="65%">右侧主区域</ResizablePanel>
 * </ResizablePanelGroup>
 * ```
 */
const ResizablePanelGroup = ({
  className,
  direction,
  orientation,
  ...props
}: ResizablePanelGroupProps) => (
  <Group
    data-slot="resizable-panel-group"
    orientation={orientation ?? direction ?? 'horizontal'}
    className={cn('flex h-full w-full', className)}
    {...props}
  />
);

/**
 * `[Renderer]` {@link ResizablePanelGroup} 内的单个可调整大小面板单元。
 */
const ResizablePanel = (props: PanelProps) => (
  <Panel data-slot="resizable-panel" {...props} />
);

/**
 * `[Renderer]` {@link ResizablePanelGroup} 内用于拖拽与键盘微调面板比例的分隔句柄。
 *
 * @remarks
 * 内置隐藏的宽点击热区（`after:w-2`）并在交互激活态（`data-[separator="active"]`）高亮主色调。
 *
 * @defaultValue `withHandle = false`
 */
const ResizableHandle = ({ withHandle, className, ...props }: ResizableHandleProps) => (
  <Separator
    data-slot="resizable-handle"
    className={cn(
      'relative flex w-px items-center justify-center bg-border tx-fast after:absolute after:inset-y-0 after:left-1/2 after:w-2 after:-translate-x-1/2 hover:bg-primary/40 data-[separator="active"]:bg-primary/60 focus-visible:outline-none',
      className,
    )}
    {...props}
  >
    {withHandle ? (
      <div className="z-10 flex h-5 w-3 items-center justify-center rounded-xs border border-border bg-card text-muted-foreground">
        <GripVertical className="size-2.5" strokeWidth={1.75} />
      </div>
    ) : null}
  </Separator>
);

export { ResizablePanelGroup, ResizablePanel, ResizableHandle };

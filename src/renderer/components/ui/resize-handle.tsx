/**
 * `[Renderer]` 全工作台统一的面板尺寸调节拖拽手柄原语（复用 RSide 圆角药丸视觉）。
 *
 * @remarks
 * 统一收口 `RightSideCard`、`RightSideStack`、`SidebarPanel`、`ChatStageResizeHandles`、
 * 悬浮看板（`ProjectContextCard` / `FloatingBoardOverlay`）以及 `UsageCanvas` / `MarketCanvas`
 * 详情侧栏的拖拽调宽/调高手柄：
 * - **纵向（`'vertical'`）**：默认 `cursor-col-resize`，居中呈现 `4px × 56px`（`w-1 h-14`）圆角药丸；
 * - **横向（`'horizontal'`）**：默认 `cursor-row-resize`，居中呈现 `48px × 4px`（`w-12 h-1`）圆角药丸；
 * - 严格遵循 `spec/0008`：零 `transition-all`、零硬编码色值，仅使用语义 Token（`bg-border` / `bg-primary`）。
 */

import * as React from 'react';
import { cn } from '@/lib/utils';

// ==============================
// 导出拖拽手柄属性契约与组件
// ==============================

/**
 * {@link ResizeHandle} 的组件属性。
 */
export interface ResizeHandleProps extends React.HTMLAttributes<HTMLDivElement> {
  /**
   * 拖拽方向：
   * - `'vertical'`：竖向分隔条，左右拖拽调节宽度（默认）；
   * - `'horizontal'`：横向分隔条，上下拖拽调节高度。
   *
   * @defaultValue 'vertical'
   */
  readonly orientation?: 'vertical' | 'horizontal';
  /**
   * 静止（非悬停/非拖拽）状态下是否显示淡淡的药丸指示条。
   * - `false`（默认）：静止透明，悬停 / 聚焦 / 拖拽时柔和浮现主色药丸；
   * - `true`：静止呈现 `bg-border` 指示条，悬停 / 聚焦 / 拖拽时点亮为主色药丸（适合上下分栏与底部拉手）。
   *
   * @defaultValue false
   */
  readonly idleVisible?: boolean;
  /** 当前是否处于活跃拖拽中；为 `true` 时锁定主色药丸高亮。 */
  readonly active?: boolean;
  /** 可选追加至内部居中圆角药丸节点的自定义类名。 */
  readonly pillClassName?: string;
}

/**
 * `[Renderer]` 统一 RSide 药丸美学的面板调宽 / 调高拖拽手柄组件。
 */
export const ResizeHandle = React.forwardRef<HTMLDivElement, ResizeHandleProps>(
  function ResizeHandle(
    {
      orientation = 'vertical',
      idleVisible = false,
      active = false,
      role = 'separator',
      pillClassName,
      className,
      ...rest
    },
    ref,
  ) {
    const isVertical = orientation === 'vertical';

    return (
      <div
        ref={ref}
        role={role}
        aria-orientation={rest['aria-orientation'] ?? orientation}
        data-resize-active={active ? 'true' : undefined}
        className={cn(
          'group/resize flex touch-none items-center justify-center select-none focus-visible:outline-none',
          isVertical ? 'cursor-col-resize' : 'cursor-row-resize',
          className,
        )}
        {...rest}
      >
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none rounded-full tx-fast',
            isVertical ? 'h-14 w-1' : 'h-1 w-12',
            active
              ? 'bg-primary/80'
              : idleVisible
                ? 'bg-border group-hover/resize:bg-primary/60 group-focus-visible/resize:bg-primary/80'
                : 'bg-transparent group-hover/resize:bg-primary/60 group-focus-visible/resize:bg-primary/80',
            pillClassName,
          )}
        />
      </div>
    );
  },
);
ResizeHandle.displayName = 'ResizeHandle';

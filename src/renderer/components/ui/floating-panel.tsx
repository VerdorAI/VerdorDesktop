/**
 * `[Renderer]` 同心悬浮工作台壳体与浮层表面样式原语（`design/0007`、`spec/0008`、`spec/0015`）。
 */

import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

// ==============================
// 变体样式定义与导出类型
// ==============================

/**
 * `[Renderer]` 桌面三栏工作台同心悬浮壳体变体集合（统一锁定 `rounded-xl` / `12px` 外圆角契约）。
 *
 * @remarks
 * 由左侧导航栏（`SidebarPanel`）、右侧检查器悬浮卡（`RightSideCard`）与分栏拖放提示区
 * （`RightSideStack`）共享同一份圆角、边框与阴影令牌，确保三栏悬浮卡片与内部子圆角（`8px` / `6px`）
 * 严格保持同心视觉关系。
 */
const floatingShellVariants = cva('overflow-hidden rounded-xl border', {
  variants: {
    surface: {
      sidebar: 'border-sidebar-border bg-sidebar text-sidebar-foreground shadow-[var(--shadow-float-panel)]',
      card: 'border-border bg-card text-card-foreground',
      dropzone:
        'border-2 border-dashed border-emphasis/70 bg-emphasis/10 backdrop-blur-[2px]',
    },
  },
  defaultVariants: {
    surface: 'card',
  },
});

/**
 * `[Renderer]` {@link FloatingShell} 悬浮壳体容器属性。
 */
export interface FloatingShellProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof floatingShellVariants> {}

// ==============================
// 导出悬浮壳体原语组件
// ==============================

/**
 * `[Renderer]` 工作台桌面端同心圆角悬浮壳体容器（`rounded-xl`）。
 */
const FloatingShell = React.forwardRef<HTMLDivElement, FloatingShellProps>(
  ({ className, surface, ...props }, ref) => (
    <div
      ref={ref}
      data-slot="floating-shell"
      className={cn(floatingShellVariants({ surface }), className)}
      {...props}
    />
  ),
);
FloatingShell.displayName = 'FloatingShell';

export { FloatingShell, floatingShellVariants };

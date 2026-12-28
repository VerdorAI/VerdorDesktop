/**
 * `[Renderer]` 语义徽章原子原语（基于 `class-variance-authority` 与设计令牌，对应 `spec/0008`、`spec/0015`）。
 */

import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

// ==============================
// 变体样式定义与导出类型
// ==============================

/**
 * `[Renderer]` 徽章组件的 CVA 视觉变体集合。
 *
 * @remarks
 * 支持 `default`（主色调浅底）、`secondary`、`muted`、`outline`、`destructive` 与 `amber` 六种语义变体。
 *
 * @defaultValue `variant = 'secondary'`
 */
const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-sm border px-2 py-0.5 text-[11.5px] font-medium leading-tight tx-fast [&_svg]:pointer-events-none [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'border-transparent bg-emphasis/12 text-emphasis',
        secondary: 'border-transparent bg-secondary text-secondary-foreground',
        muted: 'border-transparent bg-muted text-muted-foreground',
        outline: 'border-border bg-transparent text-foreground',
        destructive: 'border-transparent bg-destructive/12 text-destructive',
        amber: 'border-transparent bg-amber/12 text-amber',
      },
    },
    defaultVariants: {
      variant: 'secondary',
    },
  },
);

/**
 * `[Renderer]` {@link Badge} 组件属性，继承原生 `<span>` 属性与 {@link badgeVariants} 变体。
 */
export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 轻量级胶囊/标签状态徽章。
 *
 * @remarks
 * 纯展示性行内容器，支持通过 `ref` 透传底层 `<span>` 元素，并附带 `data-slot="badge"`。
 *
 * @defaultValue `variant = 'secondary'`
 *
 * @example
 * ```tsx
 * <Badge variant="default">已连接</Badge>
 * <Badge variant="amber">需审批</Badge>
 * ```
 */
const Badge = React.forwardRef<HTMLSpanElement, BadgeProps>(
  ({ className, variant, ...props }, ref) => (
    <span
      ref={ref}
      data-slot="badge"
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  ),
);
Badge.displayName = 'Badge';

export { Badge, badgeVariants };

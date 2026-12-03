import * as React from 'react';
import * as SeparatorPrimitive from '@radix-ui/react-separator';
import { cn } from '@/lib/utils';

/**
 * `[Renderer]` 水平或垂直 1px 分隔线组件，封装 `@radix-ui/react-separator`。
 *
 * @remarks
 * 默认开启 `decorative = true`（对辅助技术不可见，仅作视觉分隔）；
 * 当分隔线承载语义区域边界时请传入 `decorative={false}`，以向屏幕阅读器暴露 `role="separator"` 与 `aria-orientation`。
 * 在横向布局容器内使用 `orientation="vertical"` 时，父容器需有明确高度或 `self-stretch`。
 *
 * @defaultValue `orientation = 'horizontal'`、`decorative = true`
 *
 * @example
 * ```tsx
 * <div className="flex h-5 items-center gap-2">
 *   <span>左侧信息</span>
 *   <Separator orientation="vertical" />
 *   <span>右侧信息</span>
 * </div>
 * ```
 */
const Separator = React.forwardRef<
  React.ComponentRef<typeof SeparatorPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof SeparatorPrimitive.Root>
>(({ className, orientation = 'horizontal', decorative = true, ...props }, ref) => (
  <SeparatorPrimitive.Root
    ref={ref}
    data-slot="separator"
    decorative={decorative}
    orientation={orientation}
    className={cn(
      'shrink-0 bg-border',
      orientation === 'horizontal' ? 'h-px w-full' : 'h-full w-px',
      className,
    )}
    {...props}
  />
));
Separator.displayName = SeparatorPrimitive.Root.displayName;

export { Separator };

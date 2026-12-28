/**
 * `[Renderer]` 语义分隔线原语（封装 `@base-ui/react/separator`，对应 `spec/0011`）。
 */

import * as React from 'react';
import { Separator as SeparatorPrimitive } from '@base-ui/react/separator';
import { cn } from '@/lib/utils';

// ==============================
// 导出属性接口与分隔线组件
// ==============================

/**
 * `[Renderer]` {@link Separator} 组件属性，继承 `@base-ui/react/separator` 并保留 `decorative` 向后兼容。
 */
export interface SeparatorProps
  extends React.ComponentPropsWithoutRef<typeof SeparatorPrimitive> {
  /**
   * 是否仅作视觉装饰分隔（对辅助技术隐藏）；为 `false` 时暴露标准 `role="separator"` 语义。
   *
   * @defaultValue true
   */
  decorative?: boolean;
}

/**
 * `[Renderer]` 水平或垂直 1px 分隔线组件，封装 `@base-ui/react/separator`。
 *
 * @remarks
 * 默认开启 `decorative = true`（设置 `role="none"` 与 `aria-hidden="true"`，仅作视觉分隔）；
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
  React.ComponentRef<typeof SeparatorPrimitive>,
  SeparatorProps
>(({ className, orientation = 'horizontal', decorative = true, role, ...props }, ref) => {
  const resolvedRole = role ?? (decorative ? 'none' : undefined);
  return (
    <SeparatorPrimitive
      ref={ref}
      data-slot="separator"
      orientation={orientation}
      {...(resolvedRole !== undefined ? { role: resolvedRole } : {})}
      aria-hidden={decorative ? true : props['aria-hidden']}
      className={cn(
        'shrink-0 bg-border',
        orientation === 'horizontal' ? 'h-px w-full' : 'h-full w-px',
        className,
      )}
      {...props}
    />
  );
});
Separator.displayName = 'Separator';

export { Separator };

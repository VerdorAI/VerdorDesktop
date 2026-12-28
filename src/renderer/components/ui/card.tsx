/**
 * `[Renderer]` 通用卡片容器及其头部、标题、描述、操作与页脚子原语（`spec/0008`、`spec/0015`）。
 */

import * as React from 'react';
import { cn } from '@/lib/utils';

// ==============================
// 导出卡片复合原语组件
// ==============================

/**
 * `[Renderer]` 卡片容器根组件，提供圆角边框、表面背景与轻微阴影。
 *
 * @remarks
 * 常与 {@link CardHeader}、{@link CardTitle}、{@link CardDescription}、
 * {@link CardAction}、{@link CardContent} 及 {@link CardFooter} 组合使用；
 * 支持通过 `ref` 透传底层 `<div>` 元素，带有 `data-slot="card"`。
 *
 * @example
 * ```tsx
 * <Card>
 *   <CardHeader>
 *     <CardTitle>本地守护进程</CardTitle>
 *     <CardDescription>管理本机 VerdorDaemon 连接与运行状态</CardDescription>
 *   </CardHeader>
 *   <CardContent>运行正常</CardContent>
 *   <CardFooter>
 *     <Button size="sm">重新检测</Button>
 *   </CardFooter>
 * </Card>
 * ```
 */
const Card = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      data-slot="card"
      className={cn(
        'rounded-lg border border-border bg-card text-card-foreground shadow-[0_1px_2px_rgba(0,0,0,0.03)]',
        className,
      )}
      {...props}
    />
  ),
);
Card.displayName = 'Card';

/**
 * `[Renderer]` {@link Card} 头部区块，纵向排布标题与副描述。
 */
const CardHeader = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      data-slot="card-header"
      className={cn('flex flex-col gap-1 p-4 pb-2', className)}
      {...props}
    />
  ),
);
CardHeader.displayName = 'CardHeader';

/**
 * `[Renderer]` {@link Card} 主标题元素，渲染为语义化 `<h3>`。
 */
const CardTitle = React.forwardRef<HTMLHeadingElement, React.HTMLAttributes<HTMLHeadingElement>>(
  ({ className, ...props }, ref) => (
    <h3
      ref={ref}
      data-slot="card-title"
      className={cn('text-[14px] font-medium leading-snug tracking-[-0.01em] text-foreground', className)}
      {...props}
    />
  ),
);
CardTitle.displayName = 'CardTitle';

/**
 * `[Renderer]` {@link Card} 辅助说明文本段落。
 */
const CardDescription = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => (
  <p
    ref={ref}
    data-slot="card-description"
    className={cn('text-[12.5px] leading-relaxed text-muted-foreground', className)}
    {...props}
  />
));
CardDescription.displayName = 'CardDescription';

/**
 * `[Renderer]` {@link Card} 右侧操作区容器，通过 `ml-auto` 自动推向行尾对齐。
 */
const CardAction = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      data-slot="card-action"
      className={cn('ml-auto flex items-center gap-1.5', className)}
      {...props}
    />
  ),
);
CardAction.displayName = 'CardAction';

/**
 * `[Renderer]` {@link Card} 主体内容容器。
 */
const CardContent = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} data-slot="card-content" className={cn('p-4 pt-2', className)} {...props} />
  ),
);
CardContent.displayName = 'CardContent';

/**
 * `[Renderer]` {@link Card} 底部操作栏容器，默认横向排列子元素。
 */
const CardFooter = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      data-slot="card-footer"
      className={cn('flex items-center gap-2 px-4 pb-4 pt-2', className)}
      {...props}
    />
  ),
);
CardFooter.displayName = 'CardFooter';

export { Card, CardHeader, CardTitle, CardDescription, CardAction, CardContent, CardFooter };

/**
 * `[Renderer]` 基础按钮原语（基于 `@base-ui/react/use-render` 与 `cva`，兼容 `asChild`，对应 `spec/0008`、`spec/0011`）。
 */

import * as React from 'react';
import { mergeProps } from '@base-ui/react/merge-props';
import { useRender } from '@base-ui/react/use-render';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

// ==============================
// 变体样式定义与导出类型
// ==============================

/**
 * `[Renderer]` 按钮组件的 CVA 尺寸与语义变体样式生成函数。
 *
 * @remarks
 * 提供 `variant`（`default` / `destructive` / `outline` / `secondary` / `ghost` / `link`）与
 * `size`（`default` / `sm` / `lg` / `icon` / `icon-sm`）组合。
 *
 * @defaultValue `variant = 'default'`、`size = 'default'`
 */
const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-[13px] font-medium tx-fast select-none disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 cursor-pointer',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:opacity-90 active:scale-[0.98]',
        destructive: 'bg-destructive text-destructive-foreground hover:opacity-90 active:scale-[0.98]',
        outline: 'border border-border bg-card text-foreground hover:bg-accent hover:text-accent-foreground',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-accent',
        ghost: 'text-muted-foreground hover:bg-accent hover:text-foreground',
        link: 'text-emphasis underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-9 px-3.5 py-2',
        sm: 'h-8 rounded-md px-3 text-[12.5px]',
        lg: 'h-10 rounded-lg px-5 text-[14px]',
        icon: 'size-8 rounded-md',
        'icon-sm': 'size-7 rounded-md',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

/**
 * `[Renderer]` {@link Button} 组件属性，继承原生 `<button>` 属性、{@link buttonVariants} 变体与 Base UI `render` 组合契约。
 */
export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  /**
   * 自定义底层渲染元素或渲染回调（基于 `@base-ui/react/use-render`），
   * 用于将按钮样式与交互属性无嵌套组合至链接（如 `<a />` / `<Link />`）等目标元素。
   */
  render?: useRender.RenderProp;

  /**
   * 向后兼容标记：当为 `true` 且 `children` 为单个有效 React 元素（且未显式传入 `render`）时，
   * 自动转换为 `render={children}`，不向非 `<button>` 元素注入默认 `type="button"`。
   *
   * @defaultValue false
   */
  asChild?: boolean;
}

// ==============================
// 导出组件实现
// ==============================

/**
 * `[Renderer]` 幽篁桌面端基础按钮基元组件。
 *
 * @remarks
 * 基于 `@base-ui/react/use-render` 与 `@base-ui/react/merge-props` 构建，支持 `render` prop 与
 * 存量 `asChild` 兼容桥，并透传 `ref` 至底层 `<button>` 或目标元素，避免产生嵌套 `<button><button>`。
 * 原生模式下默认将 `type` 设为 `'button'` 以避免在 `<form>` 内误触发提交；
 * 纯图标按钮（`size="icon"` / `size="icon-sm"`）调用方必须补充 `aria-label`。
 *
 * @defaultValue `variant = 'default'`、`size = 'default'`、`asChild = false`、`type = 'button'`
 *
 * @example
 * ```tsx
 * <Button variant="outline" size="sm" onClick={handleSave}>
 *   保存配置
 * </Button>
 * ```
 */
const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, render, asChild = false, type, children, ...props }, ref) => {
    const isAsChildElement = asChild && !render && React.isValidElement(children);
    const resolvedRender = isAsChildElement ? children : render;
    const isCustomRender = resolvedRender !== undefined;
    const isNativeButtonTarget =
      !isCustomRender ||
      (React.isValidElement(resolvedRender) && resolvedRender.type === 'button');

    const defaultProps: Record<string, unknown> = {
      'data-slot': 'button',
      className: cn(buttonVariants({ variant, size, className })),
    };

    if (!isCustomRender) {
      defaultProps.type = type ?? 'button';
    } else if (type !== undefined && isNativeButtonTarget) {
      defaultProps.type = type;
    }

    const externalProps: Record<string, unknown> = { ...props };
    if (!isAsChildElement && children !== undefined) {
      externalProps.children = children;
    }

    const mergedProps = mergeProps(
      defaultProps as React.ComponentPropsWithoutRef<'button'>,
      externalProps as React.ComponentPropsWithoutRef<'button'>,
    );

    return useRender({
      defaultTagName: 'button',
      render: resolvedRender,
      ref,
      props: mergedProps as Record<string, unknown>,
    });
  },
);
Button.displayName = 'Button';

export { Button, buttonVariants };

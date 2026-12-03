import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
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
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-[13px] font-medium tx-fast select-none disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 cursor-pointer',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:opacity-90 active:scale-[0.98]',
        destructive: 'bg-destructive text-destructive-foreground hover:opacity-90 active:scale-[0.98]',
        outline: 'border border-border bg-card text-foreground hover:bg-accent hover:text-accent-foreground',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-accent',
        ghost: 'text-muted-foreground hover:bg-accent hover:text-foreground',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-9 px-3.5 py-2',
        sm: 'h-8 rounded-lg px-3 text-[12.5px]',
        lg: 'h-10 rounded-xl px-5 text-[14px]',
        icon: 'size-8 rounded-lg',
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
 * `[Renderer]` {@link Button} 组件属性，继承原生 `<button>` 属性与 {@link buttonVariants} 变体。
 */
export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  /**
   * 是否使用 `@radix-ui/react-slot` 将样式与属性合并透传给单个子元素（如路由 `<Link>`）。
   * 为 `true` 时不会默认注入 `type="button"`，子元素需自身支持接收 `ref` 与交互属性。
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
 * 遵循 shadcn/ui 约定并支持 `ref` 透传至底层 `<button>`（或 `asChild` 指定的唯一子元素）。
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
  ({ className, variant, size, asChild = false, type = 'button', ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        ref={ref}
        data-slot="button"
        type={asChild ? undefined : type}
        className={cn(buttonVariants({ variant, size, className }))}
        {...props}
      />
    );
  },
);
Button.displayName = 'Button';

export { Button, buttonVariants };

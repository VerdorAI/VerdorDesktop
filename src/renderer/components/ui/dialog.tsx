import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ModalLayerContext, ModalOcclusionTracker } from './modal-layer-context';

// ==============================
// 对话框根原语与触发器透传
// ==============================

/**
 * `[Renderer]` 模态对话框根容器，支持受控（`open` + `onOpenChange`）与非受控（`defaultOpen`）模式。
 *
 * @remarks
 * 基于 `@radix-ui/react-dialog` 实现，打开时自动管理焦点陷阱、背景惰性锁定（`aria-hidden`）与
 * `Escape` 键关闭；为满足屏幕阅读器无障碍约束，{@link DialogContent} 内部应包含 {@link DialogTitle}。
 *
 * @example
 * ```tsx
 * <Dialog open={open} onOpenChange={setOpen}>
 *   <DialogTrigger asChild>
 *     <Button>重命名会话</Button>
 *   </DialogTrigger>
 *   <DialogContent>
 *     <DialogHeader>
 *       <DialogTitle>重命名会话</DialogTitle>
 *       <DialogDescription>输入新的本地显示名称。</DialogDescription>
 *     </DialogHeader>
 *     <DialogFooter>
 *       <DialogClose asChild>
 *         <Button variant="ghost">取消</Button>
 *       </DialogClose>
 *       <Button onClick={handleConfirm}>确认</Button>
 *     </DialogFooter>
 *   </DialogContent>
 * </Dialog>
 * ```
 */
const Dialog = DialogPrimitive.Root;

/**
 * `[Renderer]` 打开 {@link Dialog} 的触发器按钮或 `asChild` 包装节点。
 */
const DialogTrigger = DialogPrimitive.Trigger;

/**
 * `[Renderer]` 将弹窗内容挂载至 `document.body` 末端的 Portal 容器。
 */
const DialogPortal = DialogPrimitive.Portal;

/**
 * `[Renderer]` 点击后关闭当前 {@link Dialog} 的控制按钮或 `asChild` 包装节点。
 */
const DialogClose = DialogPrimitive.Close;

// ==============================
// 弹窗遮罩、内容面板与语义分区
// ==============================

/**
 * `[Renderer]` {@link Dialog} 半透明全屏遮罩层，自动附带 `verdor-overlay` 动效类名。
 */
const DialogOverlay = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    data-slot="dialog-overlay"
    className={cn(
      'verdor-overlay fixed inset-0 z-[var(--z-modal)] bg-black/40',
      className,
    )}
    {...props}
  />
));
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName;

/**
 * `[Renderer]` {@link DialogContent} 组件属性。
 */
export interface DialogContentProps
  extends React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> {
  /**
   * 是否在右上角渲染默认关闭图标按钮（`aria-label="关闭弹窗"`）。
   *
   * @defaultValue true
   */
  showCloseButton?: boolean;
}

/**
 * `[Renderer]` 居中模态对话框主体面板，内置 {@link DialogPortal} 与 {@link DialogOverlay}。
 *
 * @remarks
 * `ref` 透传至 Radix `DialogPrimitive.Content` 面板 DOM；内部默认要求存在
 * {@link DialogTitle}（视觉上需隐藏时可添加 `className="sr-only"`）。
 *
 * @defaultValue `showCloseButton = true`
 */
const DialogContent = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Content>,
  DialogContentProps
>(({ className, children, showCloseButton = true, ...props }, ref) => (
  <DialogPortal>
    <ModalOcclusionTracker />
    <DialogOverlay />
    <div className="fixed inset-0 z-[var(--z-modal)] flex items-center justify-center p-4 pointer-events-none">
      <DialogPrimitive.Content
        ref={ref}
        data-slot="dialog-content"
        className={cn(
          'verdor-dialog-content pointer-events-auto relative grid w-full max-w-lg gap-4 rounded-2xl border border-border bg-card p-5 text-card-foreground shadow-lg focus:outline-none',
          className,
        )}
        {...props}
      >
        <ModalLayerContext.Provider value={true}>
          {children}
        </ModalLayerContext.Provider>
        {showCloseButton ? (
          <DialogPrimitive.Close
            className="absolute right-3.5 top-3.5 flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
            aria-label="关闭弹窗"
          >
            <X className="size-4" strokeWidth={1.75} />
          </DialogPrimitive.Close>
        ) : null}
      </DialogPrimitive.Content>
    </div>
  </DialogPortal>
));
DialogContent.displayName = DialogPrimitive.Content.displayName;

/**
 * `[Renderer]` {@link Dialog} 顶部标题与描述纵向排版容器。
 */
const DialogHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    data-slot="dialog-header"
    className={cn('flex flex-col gap-1.5 text-left', className)}
    {...props}
  />
);
DialogHeader.displayName = 'DialogHeader';

/**
 * `[Renderer]` {@link Dialog} 底部操作按钮组容器，宽屏下自动右对齐排列。
 */
const DialogFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    data-slot="dialog-footer"
    className={cn('flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)}
    {...props}
  />
);
DialogFooter.displayName = 'DialogFooter';

/**
 * `[Renderer]` {@link Dialog} 无障碍主标题组件（关联 `aria-labelledby`）。
 */
const DialogTitle = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    data-slot="dialog-title"
    className={cn('text-[16px] font-medium leading-snug tracking-[-0.01em] text-foreground', className)}
    {...props}
  />
));
DialogTitle.displayName = DialogPrimitive.Title.displayName;

/**
 * `[Renderer]` {@link Dialog} 无障碍描述文本组件（关联 `aria-describedby`）。
 */
const DialogDescription = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    data-slot="dialog-description"
    className={cn('text-[13px] leading-relaxed text-muted-foreground', className)}
    {...props}
  />
));
DialogDescription.displayName = DialogPrimitive.Description.displayName;

export {
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogClose,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};

/**
 * `[Renderer]` 模态对话框原语（基于 `@base-ui/react/dialog`，协同 `ModalOcclusionTracker` 冻结原生浏览视图，对应 `spec/0008`、`spec/0011`）。
 */

import * as React from 'react';
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import { X } from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { ModalLayerContext, ModalOcclusionTracker } from './modal-layer-context';

// ==============================
// 私有 Escape 回调桥
// ==============================

type EscapeKeyDownHandler = (event: KeyboardEvent) => void;

const DialogEscapeHandlerContext = React.createContext<
  React.MutableRefObject<EscapeKeyDownHandler | undefined> | null
>(null);

// ==============================
// 对话框根原语与触发器透传
// ==============================

/**
 * `[Renderer]` {@link Dialog} 根容器属性，封装 `@base-ui/react/dialog` 的 `Root`。
 */
export type DialogProps<Payload = unknown> = DialogPrimitive.Root.Props<Payload>;

/**
 * `[Renderer]` 模态对话框根容器，支持受控（`open` + `onOpenChange`）与非受控（`defaultOpen`）模式。
 *
 * @remarks
 * 基于 `@base-ui/react/dialog` 实现，打开时自动管理焦点陷阱、背景惰性锁定与单层 `Escape` 键关闭；
 * 内部通过事件详情拦截 `escape-key` 并阻止继续冒泡，避免关闭弹窗时穿透误关下层抽屉/Sheet。
 * 为满足屏幕阅读器无障碍约束，{@link DialogContent} 内部应包含 {@link DialogTitle}。
 *
 * @example
 * ```tsx
 * <Dialog open={open} onOpenChange={setOpen}>
 *   <DialogTrigger render={<Button />}>重命名会话</DialogTrigger>
 *   <DialogContent>
 *     <DialogHeader>
 *       <DialogTitle>重命名会话</DialogTitle>
 *       <DialogDescription>输入新的本地显示名称。</DialogDescription>
 *     </DialogHeader>
 *     <DialogFooter>
 *       <DialogClose render={<Button variant="ghost" />}>取消</DialogClose>
 *       <Button onClick={handleConfirm}>确认</Button>
 *     </DialogFooter>
 *   </DialogContent>
 * </Dialog>
 * ```
 */
function Dialog<Payload = unknown>({ onOpenChange, ...props }: DialogProps<Payload>) {
  const escapeHandlerRef = React.useRef<EscapeKeyDownHandler | undefined>(undefined);

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean, eventDetails: DialogPrimitive.Root.ChangeEventDetails) => {
      if (!nextOpen && eventDetails.reason === 'escape-key') {
        const nativeEvent = eventDetails.event;
        nativeEvent.stopPropagation();
        if (escapeHandlerRef.current) {
          escapeHandlerRef.current(nativeEvent);
          if (nativeEvent.defaultPrevented) {
            eventDetails.cancel();
            return;
          }
        }
        nativeEvent.preventDefault();
      }
      onOpenChange?.(nextOpen, eventDetails);
    },
    [onOpenChange],
  );

  return (
    <DialogEscapeHandlerContext.Provider value={escapeHandlerRef}>
      <DialogPrimitive.Root onOpenChange={handleOpenChange} {...props} />
    </DialogEscapeHandlerContext.Provider>
  );
}
Dialog.displayName = 'Dialog';

/**
 * `[Renderer]` {@link DialogTrigger} 属性，同时支持 Base UI `render` 与向后兼容 `asChild`。
 */
export interface DialogTriggerProps
  extends React.ComponentPropsWithoutRef<typeof DialogPrimitive.Trigger> {
  /**
   * 向后兼容标记：当为 `true` 且 `children` 为单个有效 React 元素（且未显式传入 `render`）时，
   * 自动转换为 Base UI `render={children}`，避免嵌套 `<button><button>`。
   *
   * @defaultValue false
   */
  asChild?: boolean;
}

/**
 * `[Renderer]` 打开 {@link Dialog} 的触发器按钮，支持 `render` 与 `asChild`。
 */
const DialogTrigger = React.forwardRef<HTMLButtonElement, DialogTriggerProps>(
  ({ asChild = false, render, nativeButton, children, ...props }, ref) => {
  const isAsChildElement = asChild && !render && React.isValidElement(children);
  const resolvedRender = isAsChildElement ? children : render;
  const resolvedNativeButton =
    nativeButton ??
    (React.isValidElement(resolvedRender) &&
    typeof resolvedRender.type === 'string' &&
    resolvedRender.type !== 'button'
      ? false
      : undefined);

  return (
    <DialogPrimitive.Trigger
      ref={ref}
      render={resolvedRender}
      nativeButton={resolvedNativeButton}
      {...props}
    >
      {isAsChildElement ? undefined : children}
    </DialogPrimitive.Trigger>
  );
});
DialogTrigger.displayName = 'DialogTrigger';

/**
 * `[Renderer]` 将弹窗内容挂载至 `document.body` 末端的 Portal 容器。
 */
const DialogPortal = DialogPrimitive.Portal;

/**
 * `[Renderer]` {@link DialogClose} 属性，同时支持 Base UI `render` 与向后兼容 `asChild`。
 */
export interface DialogCloseProps
  extends React.ComponentPropsWithoutRef<typeof DialogPrimitive.Close> {
  /**
   * 向后兼容标记：当为 `true` 且 `children` 为单个有效 React 元素（且未显式传入 `render`）时，
   * 自动转换为 Base UI `render={children}`，避免嵌套 `<button><button>`。
   *
   * @defaultValue false
   */
  asChild?: boolean;
}

/**
 * `[Renderer]` 点击后关闭当前 {@link Dialog} 的控制按钮，支持 `render` 与 `asChild`。
 */
const DialogClose = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Close>,
  DialogCloseProps
>(({ asChild = false, render, nativeButton, children, ...props }, ref) => {
  const isAsChildElement = asChild && !render && React.isValidElement(children);
  const resolvedRender = isAsChildElement ? children : render;
  const resolvedNativeButton =
    nativeButton ??
    (React.isValidElement(resolvedRender) &&
    typeof resolvedRender.type === 'string' &&
    resolvedRender.type !== 'button'
      ? false
      : undefined);

  return (
    <DialogPrimitive.Close
      ref={ref}
      render={resolvedRender}
      nativeButton={resolvedNativeButton}
      {...props}
    >
      {isAsChildElement ? undefined : children}
    </DialogPrimitive.Close>
  );
});
DialogClose.displayName = 'DialogClose';

// ==============================
// 弹窗遮罩、内容面板与语义分区
// ==============================

/**
 * `[Renderer]` {@link Dialog} 半透明全屏遮罩层，通过 Base UI 原生进退场状态类实现淡入淡出。
 */
const DialogOverlay = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Backdrop>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Backdrop>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Backdrop
    ref={ref}
    data-slot="dialog-overlay"
    className={cn(
      'verdor-modal-backdrop fixed inset-0 z-[var(--z-modal)] bg-black/40',
      className,
    )}
    {...props}
  />
));
DialogOverlay.displayName = 'DialogOverlay';

/**
 * `[Renderer]` {@link DialogContent} 组件属性。
 */
export interface DialogContentProps
  extends React.ComponentPropsWithoutRef<typeof DialogPrimitive.Popup> {
  /**
   * 是否在右上角渲染默认关闭图标按钮（`aria-label="关闭弹窗"`）。
   *
   * @defaultValue true
   */
  showCloseButton?: boolean;

  /**
   * 按下 `Escape` 键尝试关闭弹窗时的兼容拦截回调。
   * 调用 `event.preventDefault()` 可阻止默认关闭行为，同时仍保证不穿透至外层全局 Escape 栈。
   */
  onEscapeKeyDown?: EscapeKeyDownHandler;
}

/**
 * `[Renderer]` 居中模态对话框主体面板，内置 {@link DialogPortal}、{@link ModalOcclusionTracker} 与 {@link DialogOverlay}。
 *
 * @remarks
 * `ref` 透传至 Base UI `DialogPrimitive.Popup` 面板 DOM；通过 `Dialog.Viewport`（`pointer-events-none`）
 * 居中承载弹窗，确保点击弹窗外区域稳定命中下层 `Dialog.Backdrop` 关闭弹窗；
 * 面板默认采用 `grid-cols-1 min-w-0`（`minmax(0, 1fr)`）锁定单列轨道宽度，防止内部长文本或 `truncate` 子项撑破弹窗边框；
 * 内部默认要求存在 {@link DialogTitle}（视觉上需隐藏时可添加 `className="sr-only"`）。
 *
 * @defaultValue `showCloseButton = true`
 */
const DialogContent = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Popup>,
  DialogContentProps
>(({ className, children, showCloseButton = true, onEscapeKeyDown, ...props }, ref) => {
  const { t } = useAppTranslation('common');
  const escapeHandlerRef = React.useContext(DialogEscapeHandlerContext);

  React.useEffect(() => {
    if (!escapeHandlerRef) return;
    escapeHandlerRef.current = onEscapeKeyDown;
    return () => {
      if (escapeHandlerRef.current === onEscapeKeyDown) {
        escapeHandlerRef.current = undefined;
      }
    };
  }, [escapeHandlerRef, onEscapeKeyDown]);

  return (
    <DialogPortal>
      <ModalOcclusionTracker />
      <DialogOverlay />
      <DialogPrimitive.Viewport className="pointer-events-none fixed inset-0 z-[var(--z-modal)] flex items-center justify-center p-4">
        <DialogPrimitive.Popup
          ref={ref}
          data-slot="dialog-content"
          className={cn(
            'verdor-modal-popup pointer-events-auto relative grid min-w-0 w-full max-w-lg grid-cols-1 gap-4 rounded-2xl border border-border bg-card p-5 text-card-foreground shadow-lg focus:outline-none',
            className,
          )}
          {...props}
        >
          <ModalLayerContext.Provider value={true}>
            {children}
          </ModalLayerContext.Provider>
          {showCloseButton ? (
            <DialogPrimitive.Close
              className="absolute right-3.5 top-3.5 flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
              aria-label={t('actions.closeDialog')}
            >
              <X className="size-4" strokeWidth={1.75} />
            </DialogPrimitive.Close>
          ) : null}
        </DialogPrimitive.Popup>
      </DialogPrimitive.Viewport>
    </DialogPortal>
  );
});
DialogContent.displayName = 'DialogContent';

/**
 * `[Renderer]` {@link Dialog} 顶部标题与描述纵向排版容器。
 */
const DialogHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    data-slot="dialog-header"
    className={cn('flex min-w-0 flex-col gap-1.5 text-left', className)}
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
    className={cn('flex min-w-0 flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)}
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
DialogTitle.displayName = 'DialogTitle';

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
DialogDescription.displayName = 'DialogDescription';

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

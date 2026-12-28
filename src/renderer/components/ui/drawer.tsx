/**
 * `[Renderer]` 侧滑抽屉原语（基于 `@base-ui/react/dialog` 与模态遮挡追踪，对应 `spec/0008`、`spec/0011`）。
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

const DrawerEscapeHandlerContext = React.createContext<
  React.MutableRefObject<EscapeKeyDownHandler | undefined> | null
>(null);

// ==============================
// 抽屉根原语与导出类型
// ==============================

/**
 * `[Renderer]` {@link Drawer} 根容器属性，封装 `@base-ui/react/dialog` 的 `Root`。
 */
export type DrawerProps<Payload = unknown> = DialogPrimitive.Root.Props<Payload>;

/**
 * `[Renderer]` 侧边/底部浮动抽屉根容器，基于 `@base-ui/react/dialog` 构建。
 *
 * @remarks
 * 支持受控与非受控打开状态，复用 Base UI Dialog 的焦点锁定、背景隔离与单层 `Escape` 关闭能力；
 * {@link DrawerContent} 通过 {@link DrawerSide} 控制滑出方向，内部须包含 {@link DrawerTitle} 以满足无障碍要求。
 *
 * @example
 * ```tsx
 * <Drawer open={open} onOpenChange={setOpen}>
 *   <DrawerContent side="right">
 *     <DrawerHeader>
 *       <DrawerTitle>Harness 能力矩阵</DrawerTitle>
 *       <DrawerDescription>查看当前节点已安装的运行时能力</DrawerDescription>
 *     </DrawerHeader>
 *     <div className="flex-1 overflow-y-auto p-4">抽屉正文</div>
 *   </DrawerContent>
 * </Drawer>
 * ```
 */
function Drawer<Payload = unknown>({ onOpenChange, ...props }: DrawerProps<Payload>) {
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
    <DrawerEscapeHandlerContext.Provider value={escapeHandlerRef}>
      <DialogPrimitive.Root onOpenChange={handleOpenChange} {...props} />
    </DrawerEscapeHandlerContext.Provider>
  );
}
Drawer.displayName = 'Drawer';

/**
 * `[Renderer]` {@link DrawerTrigger} 属性，同时支持 Base UI `render` 与向后兼容 `asChild`。
 */
export interface DrawerTriggerProps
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
 * `[Renderer]` 触发打开 {@link Drawer} 的交互按钮，支持 `render` 与 `asChild`。
 */
const DrawerTrigger = React.forwardRef<HTMLButtonElement, DrawerTriggerProps>(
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
DrawerTrigger.displayName = 'DrawerTrigger';

/**
 * `[Renderer]` {@link Drawer} 的 Portal 传送容器。
 */
const DrawerPortal = DialogPrimitive.Portal;

/**
 * `[Renderer]` {@link DrawerClose} 属性，同时支持 Base UI `render` 与向后兼容 `asChild`。
 */
export interface DrawerCloseProps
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
 * `[Renderer]` 关闭当前 {@link Drawer} 的交互按钮，支持 `render` 与 `asChild`。
 */
const DrawerClose = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Close>,
  DrawerCloseProps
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
DrawerClose.displayName = 'DrawerClose';

/**
 * `[Renderer]` {@link Drawer} 半透明背景遮罩层，接入统一 `createOverlayMotionPreset('backdrop')` 动效契约。
 */
const DrawerOverlay = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Backdrop>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Backdrop>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Backdrop
    ref={ref}
    data-slot="drawer-overlay"
    className={cn('verdor-modal-backdrop fixed inset-0 z-[var(--z-modal)] bg-black/35', className)}
    {...props}
  />
));
DrawerOverlay.displayName = 'DrawerOverlay';

/**
 * `[Renderer]` 抽屉滑出停靠方向枚举。
 */
export type DrawerSide = 'right' | 'left' | 'bottom';

/**
 * `[Renderer]` {@link DrawerContent} 组件属性。
 */
export interface DrawerContentProps
  extends React.ComponentPropsWithoutRef<typeof DialogPrimitive.Popup> {
  /**
   * 抽屉停靠与滑入边缘方向。
   *
   * @defaultValue 'right'
   */
  side?: DrawerSide;

  /**
   * 是否在右上角渲染默认关闭按钮（`aria-label="关闭抽屉"`）。
   *
   * @defaultValue true
   */
  showCloseButton?: boolean;

  /**
   * 按下 `Escape` 键尝试关闭抽屉时的兼容拦截回调。
   * 调用 `event.preventDefault()` 可阻止默认关闭行为，同时仍保证不穿透至外层全局 Escape 栈。
   */
  onEscapeKeyDown?: EscapeKeyDownHandler;
}

// ==============================
// 私有方向定位映射
// ==============================

// 三个停靠方向对应的悬浮边距与尺寸限制类名。
const sidePositionClass: Record<DrawerSide, string> = {
  right:
    'inset-y-2.5 right-2.5 h-[calc(100%-20px)] w-[min(460px,calc(100vw-20px))] rounded-2xl border border-border',  // 右侧详情抽屉
  left:
    'inset-y-2.5 left-2.5 h-[calc(100%-20px)] w-[min(280px,calc(100vw-20px))] rounded-2xl border border-border',    // 左侧导航抽屉
  bottom:
    'inset-x-2.5 bottom-2.5 max-h-[82vh] w-[calc(100%-20px)] rounded-2xl border border-border',                   // 底部自适应抽屉
};

// ==============================
// 抽屉内容面板与结构分区组件
// ==============================

/**
 * `[Renderer]` 抽屉浮动内容面板，内建 {@link DrawerPortal}、{@link ModalOcclusionTracker} 与 {@link DrawerOverlay}。
 *
 * @remarks
 * 应用 `contain-panel` 隔离重排边界并以 `data-side` 标记方向；`ref` 透传至 `DialogPrimitive.Popup` 节点，
 * 通过 Base UI 原生进退场状态类与 `html[data-motion]` 实现三档自适应滑入滑出。
 *
 * @defaultValue `side = 'right'`、`showCloseButton = true`
 */
const DrawerContent = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Popup>,
  DrawerContentProps
>(({ side = 'right', showCloseButton = true, onEscapeKeyDown, className, children, ...props }, ref) => {
  const { t } = useAppTranslation('common');
  const escapeHandlerRef = React.useContext(DrawerEscapeHandlerContext);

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
    <DrawerPortal>
      <ModalOcclusionTracker />
      <DrawerOverlay />
      <DialogPrimitive.Popup
        ref={ref}
        data-slot="drawer-content"
        data-side={side}
        className={cn(
          'verdor-drawer-popup contain-panel fixed z-[var(--z-modal)] flex flex-col overflow-hidden bg-card text-card-foreground shadow-lg focus:outline-none',
          sidePositionClass[side],
          className,
        )}
        {...props}
      >
        <ModalLayerContext.Provider value={true}>
          {children}
        </ModalLayerContext.Provider>
        {showCloseButton ? (
          <DialogPrimitive.Close
            className="absolute right-3 top-3 flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
            aria-label={t('actions.closeDrawer')}
          >
            <X className="size-4" strokeWidth={1.75} />
          </DialogPrimitive.Close>
        ) : null}
      </DialogPrimitive.Popup>
    </DrawerPortal>
  );
});
DrawerContent.displayName = 'DrawerContent';

/**
 * `[Renderer]` {@link Drawer} 固定顶部标题区（带底部边框与 `shrink-0` 防止滚动压缩）。
 */
const DrawerHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    data-slot="drawer-header"
    className={cn('flex shrink-0 flex-col gap-1 border-b border-border px-4 py-3', className)}
    {...props}
  />
);
DrawerHeader.displayName = 'DrawerHeader';

/**
 * `[Renderer]` {@link Drawer} 固定底部操作栏（自动 `mt-auto` 吸底与右对齐）。
 */
const DrawerFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    data-slot="drawer-footer"
    className={cn('mt-auto flex shrink-0 items-center justify-end gap-2 border-t border-border px-4 py-3', className)}
    {...props}
  />
);
DrawerFooter.displayName = 'DrawerFooter';

/**
 * `[Renderer]` {@link Drawer} 无障碍标题组件（关联面板 `aria-labelledby`）。
 */
const DrawerTitle = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    data-slot="drawer-title"
    className={cn('text-[14.5px] font-medium text-foreground', className)}
    {...props}
  />
));
DrawerTitle.displayName = 'DrawerTitle';

/**
 * `[Renderer]` {@link Drawer} 无障碍副描述组件（关联面板 `aria-describedby`）。
 */
const DrawerDescription = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    data-slot="drawer-description"
    className={cn('text-[12.5px] text-muted-foreground', className)}
    {...props}
  />
));
DrawerDescription.displayName = 'DrawerDescription';

export {
  Drawer,
  DrawerTrigger,
  DrawerPortal,
  DrawerClose,
  DrawerOverlay,
  DrawerContent,
  DrawerHeader,
  DrawerFooter,
  DrawerTitle,
  DrawerDescription,
};

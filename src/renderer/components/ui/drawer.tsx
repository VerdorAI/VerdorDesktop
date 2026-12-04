import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ModalLayerContext, ModalOcclusionTracker } from './modal-layer-context';

// ==============================
// 抽屉根原语与导出类型
// ==============================

/**
 * `[Renderer]` 侧边/底部浮动抽屉根容器，基于 `@radix-ui/react-dialog` 构建。
 *
 * @remarks
 * 支持受控与非受控打开状态，复用 Dialog 的焦点锁定、背景隔离与 `Escape` 关闭能力；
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
const Drawer = DialogPrimitive.Root;

/**
 * `[Renderer]` 触发打开 {@link Drawer} 的交互按钮或 `asChild` 包装元素。
 */
const DrawerTrigger = DialogPrimitive.Trigger;

/**
 * `[Renderer]` {@link Drawer} 的 Portal 传送容器。
 */
const DrawerPortal = DialogPrimitive.Portal;

/**
 * `[Renderer]` 关闭当前 {@link Drawer} 的交互按钮或 `asChild` 包装元素。
 */
const DrawerClose = DialogPrimitive.Close;

/**
 * `[Renderer]` {@link Drawer} 半透明背景遮罩层。
 */
const DrawerOverlay = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    data-slot="drawer-overlay"
    className={cn('verdor-overlay fixed inset-0 z-[var(--z-modal)] bg-black/35', className)}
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
  extends React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> {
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
}

// ==============================
// 私有方向定位映射
// ==============================

// 三个停靠方向对应的悬浮边距、尺寸限制与滑入动效类名。
const sidePositionClass: Record<DrawerSide, string> = {
  right:
    'verdor-drawer-right inset-y-2.5 right-2.5 h-[calc(100%-20px)] w-[min(460px,calc(100vw-20px))] rounded-2xl border border-border',  // 右侧详情抽屉
  left:
    'verdor-drawer-left inset-y-2.5 left-2.5 h-[calc(100%-20px)] w-[min(280px,calc(100vw-20px))] rounded-2xl border border-border',    // 左侧导航抽屉
  bottom:
    'verdor-drawer-bottom inset-x-2.5 bottom-2.5 max-h-[82vh] w-[calc(100%-20px)] rounded-2xl border border-border',                   // 底部自适应抽屉
};

// ==============================
// 抽屉内容面板与结构分区组件
// ==============================

/**
 * `[Renderer]` 抽屉浮动内容面板，内建 {@link DrawerPortal} 与 {@link DrawerOverlay}。
 *
 * @remarks
 * 应用 `contain-panel` 隔离重排边界并以 `data-side` 标记方向；`ref` 透传至 `DialogPrimitive.Content` 节点。
 *
 * @defaultValue `side = 'right'`、`showCloseButton = true`
 */
const DrawerContent = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Content>,
  DrawerContentProps
>(({ side = 'right', showCloseButton = true, className, children, ...props }, ref) => (
  <DrawerPortal>
    <ModalOcclusionTracker />
    <DrawerOverlay />
    <DialogPrimitive.Content
      ref={ref}
      data-slot="drawer-content"
      data-side={side}
      className={cn(
        'contain-panel fixed z-[var(--z-modal)] flex flex-col overflow-hidden bg-card text-card-foreground shadow-lg focus:outline-none',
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
          className="absolute right-3 top-3 flex size-7 items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
          aria-label="关闭抽屉"
        >
          <X className="size-4" strokeWidth={1.75} />
        </DialogPrimitive.Close>
      ) : null}
    </DialogPrimitive.Content>
  </DrawerPortal>
));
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

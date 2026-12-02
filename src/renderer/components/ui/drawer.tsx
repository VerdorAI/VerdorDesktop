import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

const Drawer = DialogPrimitive.Root;
const DrawerTrigger = DialogPrimitive.Trigger;
const DrawerPortal = DialogPrimitive.Portal;
const DrawerClose = DialogPrimitive.Close;

const DrawerOverlay = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    data-slot="drawer-overlay"
    className={cn('zephyr-overlay fixed inset-0 z-50 bg-black/35', className)}
    {...props}
  />
));
DrawerOverlay.displayName = 'DrawerOverlay';

export type DrawerSide = 'right' | 'left' | 'bottom';

export interface DrawerContentProps
  extends React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> {
  side?: DrawerSide;
  showCloseButton?: boolean;
}

const sidePositionClass: Record<DrawerSide, string> = {
  right:
    'zephyr-drawer-right inset-y-2.5 right-2.5 h-[calc(100%-20px)] w-[min(460px,calc(100vw-20px))] rounded-2xl border border-border',
  left:
    'zephyr-drawer-left inset-y-2.5 left-2.5 h-[calc(100%-20px)] w-[min(280px,calc(100vw-20px))] rounded-2xl border border-border',
  bottom:
    'zephyr-drawer-bottom inset-x-2.5 bottom-2.5 max-h-[82vh] w-[calc(100%-20px)] rounded-2xl border border-border',
};

const DrawerContent = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Content>,
  DrawerContentProps
>(({ side = 'right', showCloseButton = true, className, children, ...props }, ref) => (
  <DrawerPortal>
    <DrawerOverlay />
    <DialogPrimitive.Content
      ref={ref}
      data-slot="drawer-content"
      data-side={side}
      className={cn(
        'contain-panel fixed z-50 flex flex-col overflow-hidden bg-card text-card-foreground shadow-lg focus:outline-none',
        sidePositionClass[side],
        className,
      )}
      {...props}
    >
      {children}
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

const DrawerHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    data-slot="drawer-header"
    className={cn('flex shrink-0 flex-col gap-1 border-b border-border px-4 py-3', className)}
    {...props}
  />
);
DrawerHeader.displayName = 'DrawerHeader';

const DrawerFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    data-slot="drawer-footer"
    className={cn('mt-auto flex shrink-0 items-center justify-end gap-2 border-t border-border px-4 py-3', className)}
    {...props}
  />
);
DrawerFooter.displayName = 'DrawerFooter';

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

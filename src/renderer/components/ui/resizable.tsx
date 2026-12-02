import * as React from 'react';
import { GripVertical } from 'lucide-react';
import {
  Group,
  Panel,
  Separator,
  type GroupProps,
  type PanelProps,
  type SeparatorProps,
} from 'react-resizable-panels';
import { cn } from '@/lib/utils';

export interface ResizablePanelGroupProps extends GroupProps {
  /** Convenience alias for `orientation` matching shadcn/ui conventions. */
  direction?: 'horizontal' | 'vertical';
}

const ResizablePanelGroup = ({
  className,
  direction,
  orientation,
  ...props
}: ResizablePanelGroupProps) => (
  <Group
    data-slot="resizable-panel-group"
    orientation={orientation ?? direction ?? 'horizontal'}
    className={cn('flex h-full w-full', className)}
    {...props}
  />
);

const ResizablePanel = (props: PanelProps) => (
  <Panel data-slot="resizable-panel" {...props} />
);

export interface ResizableHandleProps extends SeparatorProps {
  withHandle?: boolean;
}

const ResizableHandle = ({ withHandle, className, ...props }: ResizableHandleProps) => (
  <Separator
    data-slot="resizable-handle"
    className={cn(
      'relative flex w-px items-center justify-center bg-border tx-fast after:absolute after:inset-y-0 after:left-1/2 after:w-2 after:-translate-x-1/2 hover:bg-primary/40 data-[separator="active"]:bg-primary/60 focus-visible:outline-none',
      className,
    )}
    {...props}
  >
    {withHandle ? (
      <div className="z-10 flex h-5 w-3 items-center justify-center rounded-sm border border-border bg-card text-muted-foreground">
        <GripVertical className="size-2.5" strokeWidth={1.75} />
      </div>
    ) : null}
  </Separator>
);

export { ResizablePanelGroup, ResizablePanel, ResizableHandle };

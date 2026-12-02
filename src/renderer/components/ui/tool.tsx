import * as React from 'react';
import { ChevronDown, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './collapsible';

export type ToolStatus = 'pending' | 'running' | 'completed' | 'error';

interface ToolContextValue {
  open: boolean;
  status: ToolStatus;
}

const ToolContext = React.createContext<ToolContextValue>({
  open: false,
  status: 'completed',
});

export interface ToolProps {
  status?: ToolStatus;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  children?: React.ReactNode;
}

const Tool = React.forwardRef<HTMLDivElement, ToolProps>(
  (
    {
      status = 'completed',
      open: controlledOpen,
      defaultOpen = false,
      onOpenChange,
      className,
      children,
    },
    ref,
  ) => {
    const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen);
    const open = controlledOpen !== undefined ? controlledOpen : uncontrolledOpen;

    const handleOpenChange = React.useCallback(
      (next: boolean) => {
        if (controlledOpen === undefined) {
          setUncontrolledOpen(next);
        }
        onOpenChange?.(next);
      },
      [controlledOpen, onOpenChange],
    );

    const ctx = React.useMemo<ToolContextValue>(() => ({ open, status }), [open, status]);

    return (
      <ToolContext.Provider value={ctx}>
        <Collapsible
          ref={ref}
          data-slot="tool"
          data-status={status}
          open={open}
          onOpenChange={handleOpenChange}
          className={cn('min-w-0', className)}
        >
          {children}
        </Collapsible>
      </ToolContext.Provider>
    );
  },
);
Tool.displayName = 'Tool';

export interface ToolTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: React.ReactNode;
  verb?: React.ReactNode;
  target?: React.ReactNode;
  meta?: React.ReactNode;
  hideChevron?: boolean;
}

const ToolTrigger = React.forwardRef<HTMLButtonElement, ToolTriggerProps>(
  ({ className, icon, verb, target, meta, hideChevron = false, children, ...props }, ref) => {
    const { open, status } = React.useContext(ToolContext);

    const verbColorClass =
      status === 'running'
        ? 'text-primary'
        : status === 'error'
          ? 'text-destructive'
          : 'text-foreground';

    return (
      <CollapsibleTrigger asChild>
        <button
          ref={ref}
          type="button"
          data-slot="tool-trigger"
          className={cn(
            'flex w-full min-w-0 items-center justify-between gap-2 rounded-md py-0.5 text-left text-[13.5px] tx-fast cursor-pointer hover:text-foreground',
            className,
          )}
          {...props}
        >
          <span className="flex min-w-0 flex-1 items-center gap-2">
            {status === 'running' && !icon ? (
              <Loader2 className="size-3.5 shrink-0 text-primary spin-slow" strokeWidth={1.75} />
            ) : icon ? (
              <span className="inline-flex shrink-0 items-center justify-center">{icon}</span>
            ) : null}
            {children ?? (
              <>
                {verb ? <span className={cn('shrink-0 font-medium', verbColorClass)}>{verb}</span> : null}
                {target ? (
                  <span className="truncate font-mono text-[12.5px] text-muted-foreground">
                    {target}
                  </span>
                ) : null}
              </>
            )}
          </span>
          <span className="flex shrink-0 items-center gap-1.5">
            {meta ? (
              <span className="font-mono text-[12px] text-muted-foreground/85 tabular">{meta}</span>
            ) : null}
            {!hideChevron ? (
              <ChevronDown
                className={cn(
                  'size-3.5 shrink-0 text-muted-foreground tx-fast',
                  open && 'rotate-180',
                )}
                strokeWidth={1.75}
              />
            ) : null}
          </span>
        </button>
      </CollapsibleTrigger>
    );
  },
);
ToolTrigger.displayName = 'ToolTrigger';

export interface ToolContentProps extends React.HTMLAttributes<HTMLDivElement> {}

const ToolContent = React.forwardRef<HTMLDivElement, ToolContentProps>(
  ({ className, children, ...props }, ref) => (
    <CollapsibleContent data-slot="tool-content">
      <div
        ref={ref}
        className={cn(
          'mt-2 overflow-x-auto rounded-lg bg-muted/60 px-3 py-2 font-mono text-[12px] leading-[1.6] text-foreground',
          className,
        )}
        {...props}
      >
        {children}
      </div>
    </CollapsibleContent>
  ),
);
ToolContent.displayName = 'ToolContent';

export { Tool, ToolTrigger, ToolContent };

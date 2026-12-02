import * as React from 'react';
import { ChevronDown, Lightbulb, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './collapsible';

interface ReasoningContextValue {
  open: boolean;
  isStreaming: boolean;
}

const ReasoningContext = React.createContext<ReasoningContextValue>({
  open: false,
  isStreaming: false,
});

export interface ReasoningProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  isStreaming?: boolean;
  className?: string;
  children?: React.ReactNode;
}

const Reasoning = React.forwardRef<HTMLDivElement, ReasoningProps>(
  (
    {
      open: controlledOpen,
      defaultOpen = false,
      onOpenChange,
      isStreaming = false,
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

    const ctx = React.useMemo<ReasoningContextValue>(
      () => ({ open, isStreaming }),
      [open, isStreaming],
    );

    return (
      <ReasoningContext.Provider value={ctx}>
        <Collapsible
          ref={ref}
          data-slot="reasoning"
          data-streaming={isStreaming ? 'true' : undefined}
          open={open}
          onOpenChange={handleOpenChange}
          className={cn('min-w-0', className)}
        >
          {children}
        </Collapsible>
      </ReasoningContext.Provider>
    );
  },
);
Reasoning.displayName = 'Reasoning';

export interface ReasoningTriggerProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  label?: React.ReactNode;
  durationLabel?: React.ReactNode;
  hideIcon?: boolean;
}

const ReasoningTrigger = React.forwardRef<HTMLButtonElement, ReasoningTriggerProps>(
  ({ className, label, durationLabel, hideIcon = false, children, ...props }, ref) => {
    const { open, isStreaming } = React.useContext(ReasoningContext);

    return (
      <CollapsibleTrigger asChild>
        <button
          ref={ref}
          type="button"
          data-slot="reasoning-trigger"
          className={cn(
            'inline-flex items-center gap-1.5 rounded-md py-0.5 text-left text-[13.5px] text-muted-foreground tx-fast cursor-pointer hover:text-foreground',
            className,
          )}
          {...props}
        >
          {!hideIcon ? (
            isStreaming ? (
              <Loader2 className="size-3.5 shrink-0 text-primary spin-slow" strokeWidth={1.75} />
            ) : (
              <Lightbulb className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
            )
          ) : null}
          {children ?? (
            <>
              <span className={cn('font-medium', isStreaming ? 'text-primary' : 'text-foreground/85')}>
                {label ?? (isStreaming ? '思考中' : '已思考')}
              </span>
              {durationLabel ? (
                <span className="text-[12.5px] text-muted-foreground tabular">{durationLabel}</span>
              ) : null}
            </>
          )}
          <ChevronDown
            className={cn(
              'size-3.5 shrink-0 opacity-70 tx-fast',
              open && 'rotate-180',
            )}
            strokeWidth={1.75}
          />
        </button>
      </CollapsibleTrigger>
    );
  },
);
ReasoningTrigger.displayName = 'ReasoningTrigger';

export interface ReasoningContentProps extends React.HTMLAttributes<HTMLDivElement> {}

const ReasoningContent = React.forwardRef<HTMLDivElement, ReasoningContentProps>(
  ({ className, children, ...props }, ref) => (
    <CollapsibleContent data-slot="reasoning-content">
      <div
        ref={ref}
        className={cn(
          'mt-2 pl-0.5 text-[13px] leading-relaxed text-muted-foreground whitespace-pre-wrap break-words',
          className,
        )}
        {...props}
      >
        {children}
      </div>
    </CollapsibleContent>
  ),
);
ReasoningContent.displayName = 'ReasoningContent';

export { Reasoning, ReasoningTrigger, ReasoningContent };

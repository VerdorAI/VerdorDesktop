import * as React from 'react';
import { cn } from '@/lib/utils';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './tooltip';

interface PromptInputContextValue {
  value: string;
  setValue: (next: string) => void;
  isLoading: boolean;
  disabled: boolean;
  maxHeight: number;
  onSubmit?: () => void;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
}

const PromptInputContext = React.createContext<PromptInputContextValue | null>(null);

function usePromptInputContext(): PromptInputContextValue {
  const ctx = React.useContext(PromptInputContext);
  if (!ctx) {
    throw new Error('PromptInput subcomponents must be rendered inside <PromptInput>.');
  }
  return ctx;
}

export interface PromptInputProps extends React.HTMLAttributes<HTMLDivElement> {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  isLoading?: boolean;
  disabled?: boolean;
  maxHeight?: number;
  onSubmit?: () => void;
}

const PromptInput = React.forwardRef<HTMLDivElement, PromptInputProps>(
  (
    {
      className,
      value: controlledValue,
      defaultValue = '',
      onValueChange,
      isLoading = false,
      disabled = false,
      maxHeight = 220,
      onSubmit,
      children,
      onClick,
      ...props
    },
    ref,
  ) => {
    const [uncontrolledValue, setUncontrolledValue] = React.useState(defaultValue);
    const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);

    const value = controlledValue !== undefined ? controlledValue : uncontrolledValue;
    const setValue = React.useCallback(
      (next: string) => {
        if (controlledValue === undefined) {
          setUncontrolledValue(next);
        }
        onValueChange?.(next);
      },
      [controlledValue, onValueChange],
    );

    const contextValue = React.useMemo<PromptInputContextValue>(
      () => ({
        value,
        setValue,
        isLoading,
        disabled,
        maxHeight,
        onSubmit,
        textareaRef,
      }),
      [value, setValue, isLoading, disabled, maxHeight, onSubmit],
    );

    return (
      <PromptInputContext.Provider value={contextValue}>
        <div
          ref={ref}
          data-slot="prompt-input"
          data-disabled={disabled ? 'true' : undefined}
          onClick={(e) => {
            onClick?.(e);
            if (e.target === e.currentTarget) {
              textareaRef.current?.focus();
            }
          }}
          className={cn(
            'rounded-[22px] border border-input bg-card px-4 pt-3.5 pb-2.5 shadow-[0_2px_10px_rgba(0,0,0,0.03)] tx-fast focus-within:border-ring/60',
            disabled && 'opacity-65',
            className,
          )}
          {...props}
        >
          {children}
        </div>
      </PromptInputContext.Provider>
    );
  },
);
PromptInput.displayName = 'PromptInput';

export interface PromptInputTextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  disableAutosize?: boolean;
  /** Submit on Enter without Shift (default true). */
  submitOnEnter?: boolean;
}

const PromptInputTextarea = React.forwardRef<HTMLTextAreaElement, PromptInputTextareaProps>(
  (
    {
      className,
      disableAutosize = false,
      submitOnEnter = true,
      onChange,
      onKeyDown,
      disabled: localDisabled,
      value: localValue,
      rows = 2,
      ...props
    },
    forwardedRef,
  ) => {
    const {
      value: ctxValue,
      setValue,
      disabled: ctxDisabled,
      maxHeight,
      onSubmit,
      textareaRef,
    } = usePromptInputContext();

    const effectiveValue = localValue !== undefined ? localValue : ctxValue;
    const effectiveDisabled = Boolean(localDisabled ?? ctxDisabled);

    const mergedRef = React.useCallback(
      (node: HTMLTextAreaElement | null) => {
        textareaRef.current = node;
        if (typeof forwardedRef === 'function') {
          forwardedRef(node);
        } else if (forwardedRef) {
          forwardedRef.current = node;
        }
      },
      [forwardedRef, textareaRef],
    );

    React.useLayoutEffect(() => {
      if (disableAutosize) return;
      const el = textareaRef.current;
      if (!el) return;
      el.style.height = 'auto';
      const nextHeight = Math.min(el.scrollHeight, maxHeight);
      el.style.height = `${nextHeight}px`;
    }, [effectiveValue, disableAutosize, maxHeight, textareaRef]);

    return (
      <textarea
        ref={mergedRef}
        data-slot="prompt-input-textarea"
        rows={rows}
        value={effectiveValue}
        disabled={effectiveDisabled}
        onChange={(e) => {
          setValue(e.target.value);
          onChange?.(e);
        }}
        onKeyDown={(e) => {
          onKeyDown?.(e);
          if (e.defaultPrevented) return;
          if (
            submitOnEnter &&
            e.key === 'Enter' &&
            !e.shiftKey &&
            !e.nativeEvent.isComposing
          ) {
            e.preventDefault();
            onSubmit?.();
          }
        }}
        className={cn(
          'w-full resize-none bg-transparent text-[14.5px] leading-relaxed text-foreground placeholder:text-muted-foreground/80 focus:outline-none disabled:cursor-not-allowed',
          className,
        )}
        {...props}
      />
    );
  },
);
PromptInputTextarea.displayName = 'PromptInputTextarea';

export interface PromptInputActionsProps extends React.HTMLAttributes<HTMLDivElement> {}

const PromptInputActions = React.forwardRef<HTMLDivElement, PromptInputActionsProps>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      data-slot="prompt-input-actions"
      className={cn('mt-2 flex items-center justify-between gap-2', className)}
      {...props}
    />
  ),
);
PromptInputActions.displayName = 'PromptInputActions';

export interface PromptInputActionProps {
  tooltip?: React.ReactNode;
  side?: 'top' | 'bottom' | 'left' | 'right';
  className?: string;
  children: React.ReactNode;
}

const PromptInputAction = ({
  tooltip,
  side = 'top',
  className,
  children,
}: PromptInputActionProps) => {
  if (!tooltip) {
    return <span className={cn('inline-flex items-center', className)}>{children}</span>;
  }
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent side={side} className={className}>
          {tooltip}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
};
PromptInputAction.displayName = 'PromptInputAction';

export { PromptInput, PromptInputTextarea, PromptInputActions, PromptInputAction };

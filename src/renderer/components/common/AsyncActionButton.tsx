import * as React from 'react';
import { Loader2 } from 'lucide-react';
import { Button, type ButtonProps } from '@/components/ui/button';

export interface AsyncActionButtonProps extends Omit<ButtonProps, 'onClick'> {
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void | Promise<unknown>;
  /** External loading state override combined with internal promise lock. */
  loading?: boolean;
  /** Optional text shown while loading. Keeps children when omitted. */
  loadingText?: React.ReactNode;
  /** Hide spinner icon when pending. */
  hideSpinner?: boolean;
}

export const AsyncActionButton = React.forwardRef<HTMLButtonElement, AsyncActionButtonProps>(
  (
    {
      onClick,
      loading = false,
      loadingText,
      hideSpinner = false,
      disabled,
      children,
      ...props
    },
    ref,
  ) => {
    const [pending, setPending] = React.useState(false);
    const mountedRef = React.useRef(true);

    React.useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
      };
    }, []);

    const isBusy = loading || pending;

    const handleClick = React.useCallback(
      (event: React.MouseEvent<HTMLButtonElement>) => {
        if (isBusy || disabled || !onClick) return;
        const result = onClick(event);
        if (result && typeof (result as Promise<unknown>).then === 'function') {
          setPending(true);
          Promise.resolve(result).finally(() => {
            if (mountedRef.current) {
              setPending(false);
            }
          });
        }
      },
      [isBusy, disabled, onClick],
    );

    return (
      <Button
        ref={ref}
        data-slot="async-action-button"
        aria-busy={isBusy || undefined}
        disabled={disabled || isBusy}
        onClick={handleClick}
        {...props}
      >
        {isBusy && !hideSpinner ? (
          <Loader2 className="size-3.5 shrink-0 spin-slow" strokeWidth={1.75} />
        ) : null}
        {isBusy && loadingText !== undefined ? loadingText : children}
      </Button>
    );
  },
);
AsyncActionButton.displayName = 'AsyncActionButton';

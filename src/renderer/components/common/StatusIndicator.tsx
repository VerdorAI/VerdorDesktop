import * as React from 'react';
import { cn } from '@/lib/utils';

export type StatusKind = 'connected' | 'connecting' | 'warning' | 'error' | 'idle';

const STATUS_DOT_CLASS: Record<StatusKind, string> = {
  connected: 'bg-primary',
  connecting: 'bg-amber',
  warning: 'bg-amber',
  error: 'bg-destructive',
  idle: 'bg-muted-foreground/50',
};

const STATUS_DEFAULT_ARIA: Record<StatusKind, string> = {
  connected: '已连接',
  connecting: '连接中',
  warning: '需要注意',
  error: '异常',
  idle: '空闲',
};

export interface StatusIndicatorProps extends React.HTMLAttributes<HTMLSpanElement> {
  status: StatusKind;
  label?: React.ReactNode;
  size?: 'sm' | 'md';
  /** Subtle pulse ring only when `connecting` or explicitly requested. */
  pulse?: boolean;
}

export function StatusIndicator({
  status,
  label,
  size = 'sm',
  pulse,
  className,
  ...props
}: StatusIndicatorProps) {
  const showPulse = pulse ?? status === 'connecting';
  const dotSizeClass = size === 'md' ? 'size-2.5' : 'size-2';

  return (
    <span
      data-slot="status-indicator"
      data-status={status}
      className={cn('inline-flex items-center gap-1.5', className)}
      {...props}
    >
      <span
        aria-label={label ? undefined : STATUS_DEFAULT_ARIA[status]}
        aria-hidden={label ? 'true' : undefined}
        className="relative inline-flex shrink-0 items-center justify-center"
      >
        <span
          className={cn(
            'rounded-full',
            dotSizeClass,
            STATUS_DOT_CLASS[status],
            showPulse && 'opacity-90',
          )}
        />
        {showPulse ? (
          <span
            aria-hidden="true"
            className={cn(
              'absolute inset-0 rounded-full opacity-40 animate-ping',
              STATUS_DOT_CLASS[status],
            )}
          />
        ) : null}
      </span>
      {label !== undefined ? (
        <span className="truncate text-[12.5px] text-muted-foreground">{label}</span>
      ) : null}
    </span>
  );
}

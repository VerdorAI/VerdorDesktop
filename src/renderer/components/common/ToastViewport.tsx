import * as React from 'react';
import { AlertCircle, AlertTriangle, Info, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useUiStore, type UiToast } from '@/stores/ui.store';

export const DEFAULT_TOAST_DURATION_MS = 3600;
export const MAX_VISIBLE_TOASTS = 3;

export interface ToastViewportProps {
  /** Auto-dismiss timeout in milliseconds (default 3600ms). */
  durationMs?: number;
  className?: string;
}

interface ToastItemProps {
  toast: UiToast;
  durationMs: number;
  onDismiss: (id: string) => void;
}

const LEVEL_STYLES: Record<
  UiToast['level'],
  {
    icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
    iconClassName: string;
    borderClassName: string;
  }
> = {
  info: {
    icon: Info,
    iconClassName: 'text-primary',
    borderClassName: 'border-border',
  },
  warning: {
    icon: AlertTriangle,
    iconClassName: 'text-amber',
    borderClassName: 'border-amber-soft',
  },
  error: {
    icon: AlertCircle,
    iconClassName: 'text-destructive',
    borderClassName: 'border-destructive/35',
  },
};

const ToastItem: React.FC<ToastItemProps> = React.memo(({ toast, durationMs, onDismiss }) => {
  const [paused, setPaused] = React.useState(false);

  React.useEffect(() => {
    if (paused || durationMs <= 0) return;
    const timer = window.setTimeout(() => {
      onDismiss(toast.id);
    }, durationMs);
    return () => {
      window.clearTimeout(timer);
    };
  }, [toast.id, durationMs, paused, onDismiss]);

  const { icon: Icon, iconClassName, borderClassName } = LEVEL_STYLES[toast.level];

  return (
    <div
      data-slot="toast-item"
      data-level={toast.level}
      role={toast.level === 'error' ? 'alert' : 'status'}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      style={{ boxShadow: 'var(--shadow-popover)' }}
      className={cn(
        'pointer-events-auto flex max-w-[min(460px,calc(100vw-32px))] items-center gap-2 rounded-xl border bg-card/95 px-3 py-2 text-[12.5px] leading-snug text-foreground backdrop-blur-sm tx-fast',
        borderClassName,
      )}
    >
      <Icon className={cn('size-4 shrink-0', iconClassName)} strokeWidth={1.75} />
      <span className="min-w-0 flex-1 break-words">{toast.message}</span>
      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        aria-label="关闭通知"
        title="关闭通知"
        className="flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
      >
        <X className="size-3.5" strokeWidth={1.75} />
      </button>
    </div>
  );
});
ToastItem.displayName = 'ToastItem';

/**
 * Global floating toast queue (`Z-50`, design/0007 §2):
 * - Docked at top-center of `Left Side` to avoid bottom composer and right-side buttons.
 * - Shows at most 3 concurrent toasts with auto-dismiss (default 3600ms, pause on hover).
 */
export const ToastViewport: React.FC<ToastViewportProps> = ({
  durationMs = DEFAULT_TOAST_DURATION_MS,
  className,
}) => {
  const toasts = useUiStore((s) => s.toasts);
  const dismissToast = useUiStore((s) => s.dismissToast);

  const visibleToasts = React.useMemo(
    () => toasts.slice(-MAX_VISIBLE_TOASTS),
    [toasts],
  );

  return (
    <div
      data-slot="toast-viewport"
      role="region"
      aria-label="系统通知"
      aria-live="polite"
      className={cn(
        'pointer-events-none fixed top-3 left-1/2 -translate-x-1/2 z-[var(--z-toast)] flex flex-col items-center gap-2',
        className,
      )}
    >
      {visibleToasts.map((toast) => (
        <ToastItem
          key={toast.id}
          toast={toast}
          durationMs={durationMs}
          onDismiss={dismissToast}
        />
      ))}
    </div>
  );
};
ToastViewport.displayName = 'ToastViewport';

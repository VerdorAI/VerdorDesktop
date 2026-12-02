import * as React from 'react';
import { Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ShortcutBadge } from './ShortcutBadge';

export interface SearchFilterInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'defaultValue' | 'onChange'> {
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  /** Called after `debounceMs` once input stabilizes (also fires immediately on clear). */
  onDebouncedChange?: (value: string) => void;
  debounceMs?: number;
  shortcutHint?: string | readonly string[];
  inputClassName?: string;
}

export const SearchFilterInput = React.forwardRef<HTMLInputElement, SearchFilterInputProps>(
  (
    {
      value: controlledValue,
      defaultValue = '',
      onChange,
      onDebouncedChange,
      debounceMs = 180,
      shortcutHint,
      placeholder = '搜索…',
      disabled,
      className,
      inputClassName,
      onKeyDown,
      ...props
    },
    ref,
  ) => {
    const [uncontrolledValue, setUncontrolledValue] = React.useState(defaultValue);
    const isControlled = controlledValue !== undefined;
    const value = isControlled ? controlledValue : uncontrolledValue;

    const latestDebouncedCb = React.useRef(onDebouncedChange);
    latestDebouncedCb.current = onDebouncedChange;
    const timerRef = React.useRef<number | null>(null);

    const scheduleDebounced = React.useCallback(
      (next: string, immediate = false) => {
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current);
          timerRef.current = null;
        }
        if (!latestDebouncedCb.current) return;
        if (immediate || debounceMs <= 0) {
          latestDebouncedCb.current(next);
          return;
        }
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          latestDebouncedCb.current?.(next);
        }, debounceMs);
      },
      [debounceMs],
    );

    React.useEffect(() => {
      return () => {
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current);
        }
      };
    }, []);

    const updateValue = React.useCallback(
      (next: string, immediate = false) => {
        if (!isControlled) {
          setUncontrolledValue(next);
        }
        onChange?.(next);
        scheduleDebounced(next, immediate);
      },
      [isControlled, onChange, scheduleDebounced],
    );

    return (
      <div
        data-slot="search-filter-input"
        className={cn(
          'relative flex h-8 items-center rounded-lg border border-input bg-card px-2.5 text-foreground tx-fast focus-within:border-ring/70',
          disabled && 'opacity-55',
          className,
        )}
      >
        <Search className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
        <input
          ref={ref}
          type="text"
          value={value}
          disabled={disabled}
          placeholder={placeholder}
          onChange={(e) => updateValue(e.target.value)}
          onKeyDown={(e) => {
            onKeyDown?.(e);
            if (!e.defaultPrevented && e.key === 'Escape' && value.length > 0) {
              e.preventDefault();
              updateValue('', true);
            }
          }}
          className={cn(
            'mx-2 h-full min-w-0 flex-1 bg-transparent text-[13px] text-foreground placeholder:text-muted-foreground/80 focus:outline-none',
            inputClassName,
          )}
          {...props}
        />
        {value.length > 0 && !disabled ? (
          <button
            type="button"
            onClick={() => updateValue('', true)}
            aria-label="清空搜索"
            title="清空"
            className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            <X className="size-3.5" strokeWidth={1.75} />
          </button>
        ) : shortcutHint ? (
          <ShortcutBadge keys={shortcutHint} className="shrink-0 opacity-80" />
        ) : null}
      </div>
    );
  },
);
SearchFilterInput.displayName = 'SearchFilterInput';

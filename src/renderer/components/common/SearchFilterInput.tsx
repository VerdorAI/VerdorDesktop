/**
 * `[Renderer]` 通用防抖搜索过滤输入框组件（支持清除按钮与空态快捷键徽标）。
 */

import * as React from 'react';
import { Search, X } from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { ShortcutBadge } from './ShortcutBadge';

// ==============================
// 导出 Props 类型定义
// ==============================

/**
 * `[Renderer]` {@link SearchFilterInput} 搜索过滤输入框属性。
 */
export interface SearchFilterInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'defaultValue' | 'onChange'> {
  /**
   * 受控模式下的搜索关键字；传入后由外部状态驱动，不读取非受控内部状态。
   */
  value?: string;

  /**
   * 非受控模式下的初始输入内容。
   *
   * @defaultValue ''
   */
  defaultValue?: string;

  /** 输入值实时变化回调（每次键入或清空均立即同步触发）。 */
  onChange?: (value: string) => void;

  /**
   * 防抖变化回调；在连续停止输入 `debounceMs` 毫秒后触发，点击清空按钮或按 `Escape` 清空时立即触发。
   */
  onDebouncedChange?: (value: string) => void;

  /**
   * {@link SearchFilterInputProps.onDebouncedChange | onDebouncedChange} 的防抖等待时间（毫秒）；
   * 设为 `<= 0` 时退化为同步立即触发。
   *
   * @defaultValue 180
   */
  debounceMs?: number;

  /**
   * 当输入框内容为空时在右侧显示的快捷键徽标（传给 {@link ShortcutBadge}，如 `'Mod+F'`）。
   */
  shortcutHint?: string | readonly string[];

  /** 传给内部原生 `<input>` 元素的额外样式类名。 */
  inputClassName?: string;
}

// ==============================
// 导出搜索过滤输入框组件
// ==============================

/**
 * `[Renderer]` 带防抖回调、清空按钮与快捷键提示的搜索过滤输入框。
 *
 * @remarks
 * - **受控与非受控**：支持 `value` + `onChange` 受控模式及 `defaultValue` 非受控模式，
 *   调用方应保持生命周期内模式一致，避免在运行时切换受控性；
 * - **键盘快捷清空**：输入框存在文本且外部 `onKeyDown` 未调用 `preventDefault()` 时，
 *   按下 `Escape` 会阻止冒泡并立即清空输入且同步触发 `onDebouncedChange('')`；
 * - **定时器清理**：内部通过 `useEffect` 在组件卸载时自动清理未触发的防抖定时器，避免卸载后回调泄漏；
 * - **Ref 语义**：支持通过 `ref` 直接获取底层 `<input>` DOM 元素（用于聚焦或选区控制）。
 *
 * @defaultValue `defaultValue = ''`、`debounceMs = 180`、`placeholder = '搜索…'`
 *
 * @example
 * ```tsx
 * <SearchFilterInput
 *   value={query}
 *   onChange={setQuery}
 *   onDebouncedChange={handleRemoteSearch}
 *   shortcutHint="Mod+F"
 *   placeholder="过滤文件..."
 * />
 * ```
 */
export const SearchFilterInput = React.forwardRef<HTMLInputElement, SearchFilterInputProps>(
  (
    {
      value: controlledValue,
      defaultValue = '',
      onChange,
      onDebouncedChange,
      debounceMs = 180,
      shortcutHint,
      placeholder,
      disabled,
      className,
      inputClassName,
      onKeyDown,
      ...props
    },
    ref,
  ) => {
    const { t } = useAppTranslation('common');
    const resolvedPlaceholder = placeholder ?? t('actions.searchPlaceholder');
    const [uncontrolledValue, setUncontrolledValue] = React.useState(defaultValue);
    const isControlled = controlledValue !== undefined;
    const value = isControlled ? controlledValue : uncontrolledValue;

    // 使用 ref 持有最新防抖回调，避免外部内联函数引用变更导致定时器被频繁取消重建。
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
          'relative flex h-8 items-center rounded-md border border-input bg-card px-2.5 text-foreground tx-fast focus-within:border-ring/70',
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
          placeholder={resolvedPlaceholder}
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
            aria-label={t('actions.clearSearch')}
            title={t('actions.clear')}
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

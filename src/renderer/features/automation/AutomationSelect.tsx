/**
 * `[Renderer]` 自动化管理表单专用无头下拉选择器（基于 `@base-ui/react/popover`，严禁原生 `<select>`）。
 */

import * as React from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';

/** {@link AutomationSelect} 单个可选项定义。 */
export interface AutomationSelectOption {
  /** 选项唯一值。 */
  readonly value: string;
  /** 选项主展示文案。 */
  readonly label: string;
  /** 可选副说明文案。 */
  readonly description?: string;
  /** 可选前置状态色点 CSS 颜色值（如设备语义色）。 */
  readonly dotColor?: string;
  /** 是否禁用该选项。 */
  readonly disabled?: boolean;
}

/** {@link AutomationSelect} 组件输入属性。 */
export interface AutomationSelectProps {
  /** 当前选中的选项值。 */
  readonly value: string;
  /** 选中项变更时触发的回调。 */
  readonly onValueChange: (nextValue: string) => void;
  /** 候选选项列表。 */
  readonly options: readonly AutomationSelectOption[];
  /** 未命中任何选项时显示的占位文案。 */
  readonly placeholder?: string;
  /** 辅助技术可读名称（同时应用于触发器与 `listbox`）。 */
  readonly ariaLabel: string;
  /** 是否禁用下拉选择器。 */
  readonly disabled?: boolean;
  /** 可选 `data-slot` 标识。 */
  readonly dataSlot?: string;
  /** 附加到触发器按钮的样式类名。 */
  readonly className?: string;
  /** 附加到浮层内容容器的样式类名。 */
  readonly contentClassName?: string;
}

/**
 * `[Renderer]` 基于 `@base-ui/react/popover` 的轻量语义下拉选择器，自动适配模态层层级与双主题。
 */
export const AutomationSelect: React.FC<AutomationSelectProps> = ({
  value,
  onValueChange,
  options,
  placeholder,
  ariaLabel,
  disabled = false,
  dataSlot,
  className,
  contentClassName,
}) => {
  const { t } = useAppTranslation('market');
  const resolvedPlaceholder = placeholder ?? t('automation.select.placeholder');
  const [open, setOpen] = React.useState(false);

  const selected = React.useMemo(
    () => options.find((item) => item.value === value) ?? null,
    [options, value],
  );

  const handleSelect = React.useCallback(
    (option: AutomationSelectOption) => {
      if (option.disabled) return;
      onValueChange(option.value);
      setOpen(false);
    },
    [onValueChange],
  );

  return (
    <Popover open={open} onOpenChange={(next) => !disabled && setOpen(next)}>
      <PopoverTrigger
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="listbox"
        disabled={disabled}
        data-slot={dataSlot}
        className={cn(
          'inline-flex h-8.5 w-full items-center justify-between gap-2 rounded-lg border border-input bg-background px-2.5 text-[12.5px] text-foreground tx-fast cursor-pointer select-none',
          'hover:bg-accent/55 focus-visible:border-primary/65 focus-visible:outline-none',
          'disabled:cursor-not-allowed disabled:opacity-55',
          open && 'border-emphasis/60 bg-accent/40',
          className,
        )}
      >
        <span className={cn('flex min-w-0 items-center gap-2 truncate text-left', !selected && 'text-muted-foreground')}>
          {selected?.dotColor ? (
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: selected.dotColor }}
            />
          ) : null}
          <span className="truncate">{selected ? selected.label : resolvedPlaceholder}</span>
        </span>
        <ChevronDown
          className={cn(
            'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150',
            open && 'rotate-180 text-foreground',
          )}
          strokeWidth={1.75}
          aria-hidden="true"
        />
      </PopoverTrigger>

      <PopoverContent
        align="start"
        sideOffset={6}
        data-slot={dataSlot ? `${dataSlot}-popover` : 'automation-select-popover'}
        className={cn(
          'popover-glass w-[var(--anchor-width,240px)] min-w-[200px] max-w-[380px] p-1.5 select-none',
          contentClassName,
        )}
      >
        <div
          role="listbox"
          aria-label={ariaLabel}
          className="max-h-[260px] space-y-0.5 overflow-y-auto"
        >
          {options.length === 0 ? (
            <div className="px-2.5 py-4 text-center text-[12px] text-muted-foreground">
              {t('automation.select.empty')}
            </div>
          ) : (
            options.map((opt) => {
              const isSelected = opt.value === value;
              return (
                <button
                  key={opt.value || '__empty__'}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={opt.disabled}
                  onClick={() => handleSelect(opt)}
                  className={cn(
                    'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[12.5px] tx-fast cursor-pointer disabled:pointer-events-none disabled:opacity-45',
                    isSelected
                      ? 'bg-emphasis/10 font-medium text-foreground'
                      : 'text-foreground hover:bg-accent/70',
                  )}
                >
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    {opt.dotColor ? (
                      <span
                        aria-hidden="true"
                        className="size-2 shrink-0 rounded-full"
                        style={{ backgroundColor: opt.dotColor }}
                      />
                    ) : null}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate leading-5">{opt.label}</span>
                      {opt.description ? (
                        <span className="block truncate text-[11px] font-normal text-muted-foreground">
                          {opt.description}
                        </span>
                      ) : null}
                    </span>
                  </span>
                  {isSelected ? (
                    <Check
                      className="size-3.5 shrink-0 text-emphasis"
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                  ) : null}
                </button>
              );
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
};
AutomationSelect.displayName = 'AutomationSelect';

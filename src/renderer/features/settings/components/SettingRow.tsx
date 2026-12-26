/**
 * `[Renderer]` 全页设置内共用的分组容器、设置行、分段切换、开关、勾选与渐进披露子行原语。
 */

import * as React from 'react';
import { Check, Minus, Plus } from 'lucide-react';
import { m } from 'motion/react';
import { SegmentedControl } from '@/components/ui/segmented-control';
import {
  SettingsGroupCard,
  SettingsRow,
  SettingsSectionDivider,
  type SettingsGroupCardProps,
  type SettingsRowProps,
  type SettingsSectionDividerProps,
} from '@/components/ui/setting-row';
import { EASE_OUT_EXPO, REDUCED_FADE_MAX_MS, TRANSITION_INSTANT } from '@/lib/motion';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { useSettingsInnerEscape } from '../SettingsModal';

// ==============================
// 重导出通用分组容器、单行与分隔线原语（唯一真源位于 @/components/ui/setting-row）
// ==============================

export {
  SettingsGroupCard,
  SettingsRow,
  SettingsSectionDivider,
  type SettingsGroupCardProps,
  type SettingsRowProps,
  type SettingsSectionDividerProps,
};

// ==============================
// 导出分段切换与语义开关原语
// ==============================

/** 分段选项条目定义。 */
export interface SettingsSegmentOption<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly dataSlot?: string;
}

/** {@link SettingsSegmentedControl} 组件属性。 */
export interface SettingsSegmentedControlProps<T extends string> {
  /** 当前选中项取值。 */
  readonly value: T;
  /** 候选选项集合。 */
  readonly options: ReadonlyArray<SettingsSegmentOption<T>>;
  /** 切换选中项回调。 */
  readonly onChange: (nextValue: T) => void;
  /** 无障碍组标签。 */
  readonly ariaLabel: string;
  /** 是否禁用整个分段选择器。 */
  readonly disabled?: boolean;
  /** 可选外容器额外类名。 */
  readonly className?: string;
}

/**
 * `[Renderer]` 同心圆角（外 `8px` / 内 `6px`）丝绒分段选择器（复用全局 {@link SegmentedControl}）。
 */
export function SettingsSegmentedControl<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  disabled = false,
  className,
}: SettingsSegmentedControlProps<T>) {
  return (
    <SegmentedControl
      role="group"
      value={value}
      options={options}
      onChange={onChange}
      ariaLabel={ariaLabel}
      disabled={disabled}
      className={className}
    />
  );
}

/** {@link SettingsNumberStepper} 组件属性。 */
export interface SettingsNumberStepperProps {
  /** 当前已生效的整数值。 */
  readonly value: number;
  /** 允许下限（含）。 */
  readonly min: number;
  /** 允许上限（含）。 */
  readonly max: number;
  /** 单次点按步进量（默认 `1`）。 */
  readonly step?: number;
  /** 右侧轻单位后缀（例如 `'px'`、`'条'`）。 */
  readonly unit?: string;
  /** 值变更提交回调（已确保钳位在 `[min, max]` 闭区间内）。 */
  readonly onChange: (nextValue: number) => void;
  /** 无障碍名称。 */
  readonly ariaLabel: string;
  /** 可选输入框 ID。 */
  readonly inputId?: string;
  /** 是否禁用交互。 */
  readonly disabled?: boolean;
  /** 根容器稳定定位标记。 */
  readonly dataSlot?: string;
  /** 输入框稳定定位标记。 */
  readonly inputDataSlot?: string;
  /** 减号按钮稳定定位标记。 */
  readonly decrementDataSlot?: string;
  /** 加号按钮稳定定位标记。 */
  readonly incrementDataSlot?: string;
  /** 可选额外外框类名。 */
  readonly className?: string;
}

/**
 * `[Renderer]` 统一纸墨风数字步进输入框（`[ − | 15 px | + ]`），支持点按步进、上下键微调、直接键入与 Esc 撤销草稿。
 */
export const SettingsNumberStepper: React.FC<SettingsNumberStepperProps> = ({
  value,
  min,
  max,
  step = 1,
  unit,
  onChange,
  ariaLabel,
  inputId,
  disabled = false,
  dataSlot,
  inputDataSlot,
  decrementDataSlot,
  incrementDataSlot,
  className,
}) => {
  const { t } = useAppTranslation('settings');
  const [draft, setDraft] = React.useState<string | null>(null);

  const discard = React.useCallback(() => {
    setDraft(null);
  }, []);

  useSettingsInnerEscape(draft !== null, discard);

  const clampValue = React.useCallback(
    (raw: number) => Math.min(max, Math.max(min, Math.round(raw))),
    [max, min],
  );

  const commitDraft = React.useCallback(() => {
    if (draft === null) return;
    const text = draft.trim();
    if (/^-?\d+$/.test(text)) {
      const next = clampValue(Number(text));
      if (next !== value) {
        onChange(next);
      }
    }
    setDraft(null);
  }, [clampValue, draft, onChange, value]);

  const stepBy = React.useCallback(
    (delta: number) => {
      if (disabled) return;
      const trimmed = draft?.trim() ?? '';
      const base = draft !== null && /^-?\d+$/.test(trimmed) ? clampValue(Number(trimmed)) : value;
      const next = clampValue(base + delta);
      if (next !== value) {
        onChange(next);
      }
      setDraft(null);
    },
    [clampValue, disabled, draft, onChange, value],
  );

  const canDecrement = !disabled && (value > min || draft !== null);
  const canIncrement = !disabled && (value < max || draft !== null);

  return (
    <div
      data-slot={dataSlot}
      className={cn(
        'inline-flex h-8 shrink-0 items-center overflow-hidden rounded-lg border border-border/80 bg-background/95 shadow-2xs tx-fast dark:bg-card/90',
        'focus-within:border-primary/65 focus-within:ring-2 focus-within:ring-primary/15',
        disabled && 'pointer-events-none opacity-50',
        className,
      )}
    >
      <button
        type="button"
        aria-label={t('components.settingRow.decreaseAria', { label: ariaLabel })}
        data-slot={decrementDataSlot}
        disabled={!canDecrement}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => stepBy(-step)}
        className="inline-flex h-full w-7 items-center justify-center text-muted-foreground tx-fast cursor-pointer hover:bg-accent/70 hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
      >
        <Minus className="size-3" strokeWidth={2} aria-hidden="true" />
      </button>
      <div className="flex h-full items-center border-x border-border/60 px-2">
        <input
          id={inputId}
          type="text"
          inputMode="numeric"
          aria-label={ariaLabel}
          data-slot={inputDataSlot}
          disabled={disabled}
          value={draft ?? String(value)}
          onChange={(event) => setDraft(event.currentTarget.value)}
          onBlur={commitDraft}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter') {
              event.preventDefault();
              commitDraft();
            } else if (event.key === 'Escape' && draft !== null) {
              event.preventDefault();
              event.stopPropagation();
              discard();
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              stepBy(step);
            } else if (event.key === 'ArrowDown') {
              event.preventDefault();
              stepBy(-step);
            }
          }}
          className="w-7 bg-transparent text-center font-mono text-[12.5px] font-medium text-foreground tabular-nums select-text focus:outline-none"
        />
        {unit ? (
          <span className="ml-0.5 text-[11px] text-muted-foreground select-none">{unit}</span>
        ) : null}
      </div>
      <button
        type="button"
        aria-label={t('components.settingRow.increaseAria', { label: ariaLabel })}
        data-slot={incrementDataSlot}
        disabled={!canIncrement}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => stepBy(step)}
        className="inline-flex h-full w-7 items-center justify-center text-muted-foreground tx-fast cursor-pointer hover:bg-accent/70 hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
      >
        <Plus className="size-3" strokeWidth={2} aria-hidden="true" />
      </button>
    </div>
  );
};
SettingsNumberStepper.displayName = 'SettingsNumberStepper';

/** {@link SettingsSwitch} 组件属性。 */
export interface SettingsSwitchProps {
  /** 当前开关状态。 */
  readonly checked: boolean;
  /** 状态切换回调。 */
  readonly onCheckedChange: (checked: boolean) => void;
  /** 无障碍标签。 */
  readonly ariaLabel: string;
  /** 是否禁用交互。 */
  readonly disabled?: boolean;
  /** 可选稳定测试/定位标记。 */
  readonly dataSlot?: string;
}

/**
 * `[Renderer]` 统一语义配色开关控件。
 */
export const SettingsSwitch: React.FC<SettingsSwitchProps> = ({
  checked,
  onCheckedChange,
  ariaLabel,
  disabled = false,
  dataSlot,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel}
    data-slot={dataSlot}
    disabled={disabled}
    onClick={() => onCheckedChange(!checked)}
    className={cn(
      'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border p-0.5 tx-fast cursor-pointer disabled:cursor-not-allowed disabled:opacity-50',
      checked ? 'border-primary bg-primary' : 'border-input bg-input/75 dark:bg-input',
    )}
  >
    <span
      className={cn(
        'block size-3.5 rounded-full shadow-xs transition-transform duration-150',
        checked
          ? 'translate-x-4 bg-primary-foreground'
          : 'translate-x-0 bg-card dark:bg-foreground/80',
      )}
    />
  </button>
);
SettingsSwitch.displayName = 'SettingsSwitch';

/** {@link SettingsCheckbox} 组件属性。 */
export interface SettingsCheckboxProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'size'> {
  /**
   * 视觉呈现形态：`'checkbox'` 为语义勾选框，`'switch'` 为开关滑块形态（底层仍保留原生 checkbox 语义）。
   *
   * @defaultValue 'checkbox'
   */
  readonly variant?: 'checkbox' | 'switch';
  /** 稳定定位标记（透传至底层 `<input>`，亦支持标准 `data-slot` 属性）。 */
  readonly dataSlot?: string;
  readonly 'data-slot'?: string;
}

/**
 * `[Renderer]` 统一语义配色勾选框 / 开关形态输入框（取代浏览器默认 Web checkbox 样式）。
 *
 * @remarks
 * 底层保留 `<input type="checkbox" className="peer sr-only" />`，在完全消除原生 Web 外观的同时
 * 完整继承 `<label>` 联动、键盘空格切换、屏幕阅读器与既有表单/测试契约。
 */
export const SettingsCheckbox = React.forwardRef<HTMLInputElement, SettingsCheckboxProps>(
  ({ variant = 'checkbox', dataSlot, 'data-slot': dataSlotAttr, className, ...inputProps }, ref) => (
    <span className={cn('relative inline-flex shrink-0 items-center justify-center', className)}>
      <input
        ref={ref}
        type="checkbox"
        data-slot={dataSlotAttr ?? dataSlot}
        className="peer sr-only"
        {...inputProps}
      />
      {variant === 'switch' ? (
        <span
          aria-hidden="true"
          className={cn(
            'relative inline-flex h-5 w-9 items-center rounded-full border border-input bg-muted p-0.5 tx-fast',
            'peer-checked:border-primary peer-checked:bg-primary',
            'peer-focus-visible:ring-2 peer-focus-visible:ring-ring/50 peer-focus-visible:ring-offset-1 peer-focus-visible:ring-offset-background',
            'peer-disabled:cursor-not-allowed peer-disabled:opacity-50',
            'peer-checked:[&>span]:translate-x-4',
          )}
        >
          <span className="block size-3.5 rounded-full bg-card shadow-xs transition-transform duration-150" />
        </span>
      ) : (
        <span
          aria-hidden="true"
          className={cn(
            'inline-flex size-4 items-center justify-center rounded-sm border border-input bg-background text-transparent tx-fast',
            'peer-checked:border-primary peer-checked:bg-primary peer-checked:text-primary-foreground',
            'peer-hover:border-emphasis/60',
            'peer-focus-visible:ring-2 peer-focus-visible:ring-ring/50 peer-focus-visible:ring-offset-1 peer-focus-visible:ring-offset-background',
            'peer-disabled:cursor-not-allowed peer-disabled:opacity-50',
          )}
        >
          <Check className="size-3" strokeWidth={2.5} />
        </span>
      )}
    </span>
  ),
);
SettingsCheckbox.displayName = 'SettingsCheckbox';

// ==============================
// 导出渐进披露条件子行原语
// ==============================

/** {@link SettingsConditionalSubRow} 组件属性。 */
export interface SettingsConditionalSubRowProps {
  /** 是否展开显示子设置行。 */
  readonly open: boolean;
  /** 可选定位行标识，用于搜索跳转滚动与脉冲高亮。 */
  readonly rowId?: string;
  /** 是否处于搜索命中聚焦态。 */
  readonly focused?: boolean;
  /** 可选稳定测试/定位标记。 */
  readonly dataSlot?: string;
  /** 展开时渲染的子设置内容。 */
  readonly children: React.ReactNode;
  /** 是否在内容左侧显示从属缩进竖线（默认为 `true`，整行横排工具条可设为 `false`）。 */
  readonly indented?: boolean;
  /** 可选额外样式类名。 */
  readonly className?: string;
}

/**
 * `[Renderer]` 渐进披露条件子设置行（遵循 `design/0045` §5.3）。
 *
 * @remarks
 * 仅在父项开启或命中特定模式时展示次级参数（如悬浮看板尺寸滑块、Cookie 授权子开关），
 * 通过温和左缩进与细竖线表达从属层级，并严格遵守全局三档动效策略。
 */
export const SettingsConditionalSubRow: React.FC<SettingsConditionalSubRowProps> = ({
  open,
  rowId,
  focused = false,
  dataSlot,
  children,
  indented = true,
  className,
}) => {
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);

  if (!open) return null;

  const motionProps =
    resolvedMotionMode === 'off'
      ? {
          initial: false as const,
          animate: { opacity: 1, y: 0 },
          transition: TRANSITION_INSTANT,
        }
      : resolvedMotionMode === 'reduced'
        ? {
            initial: { opacity: 0 },
            animate: { opacity: 1 },
            transition: { duration: REDUCED_FADE_MAX_MS / 1000, ease: EASE_OUT_EXPO },
          }
        : {
            initial: { opacity: 0, y: -4 },
            animate: { opacity: 1, y: 0 },
            transition: { duration: 0.16, ease: EASE_OUT_EXPO },
          };

  return (
    <m.div
      data-slot={dataSlot}
      data-settings-row-id={rowId}
      initial={motionProps.initial}
      animate={motionProps.animate}
      transition={motionProps.transition}
      className={cn(
        '-mx-3 rounded-lg px-3 py-3 tx-fast hover:bg-accent/40',
        focused && 'settings-row-focus-pulse',
        className,
      )}
    >
      {indented ? (
        <div className="border-l border-border/75 pl-4">{children}</div>
      ) : (
        children
      )}
    </m.div>
  );
};
SettingsConditionalSubRow.displayName = 'SettingsConditionalSubRow';

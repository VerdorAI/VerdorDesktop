/**
 * `[Renderer]` 无头一体式浮层（Headless Popover）共享基础原语。
 *
 * @remarks
 * 承接 `spec/0008` 条款 2（无头一体式浮层纪律）与 `design/0057`，为全工作台轻量悬浮卡片与点击触发浮层提供
 * 统一的无页眉、无横线、无独立脚栏拼装构件：
 * - {@link PopoverSearchRow}：内嵌柔底搜索行（取代重页眉与全宽搜索横线，右侧按需承接轻量计数与刷新微动作）；
 * - {@link PopoverSectionLabel}：无底色低对比度微标题行（用于无需搜索的短列表或分组头）；
 * - {@link PopoverActionRow}：末行融入式动作项（取代 `--popover-footer` 与 `border-t` 脚栏）；
 * - {@link PopoverEmptyState}：单层无边框柔底空态提示。
 */

import * as React from 'react';
import { Search, X } from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';

// ==============================
// 导出属性契约
// ==============================

/**
 * {@link PopoverSearchRow} 组件属性。
 */
export interface PopoverSearchRowProps {
  /** 当前搜索文本。 */
  value: string;
  /** 搜索文本变更回调。 */
  onChange: (value: string) => void;
  /** 输入框占位提示文案。 */
  placeholder: string;
  /** 无障碍读取标签。 */
  ariaLabel: string;
  /** 清空按钮的无障碍标签，默认 `'清空筛选'`。 */
  clearAriaLabel?: string;
  /** 左侧前置插槽（如子视图无框返回按钮，独立置于柔底搜索胶囊左侧）。 */
  leadingSlot?: React.ReactNode;
  /** 右侧尾随插槽（如轻量 `tabular` 计数或幽灵刷新图标按钮，内嵌于柔底搜索行右侧）。 */
  trailingSlot?: React.ReactNode;
  /** 输入框 Ref（用于自动聚焦或清空后回焦）。 */
  inputRef?: React.Ref<HTMLInputElement>;
  /** 输入框键盘事件（如上下游标移动与回车确认）。 */
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
  /** 按下 `Escape` 且输入框非空时是否优先清空搜索词并阻止冒泡关闭浮层，默认 `true`。 */
  clearOnEscape?: boolean;
  /** 清空后是否自动回焦输入框，默认 `false`。 */
  focusOnClear?: boolean;
  /** 可选追加至外层容器的自定义类名。 */
  className?: string;
  /** 可选附加到输入框的 `data-slot` 标记。 */
  inputDataSlot?: string;
  /** 可选追加至输入框的自定义类名。 */
  inputClassName?: string;
}

/**
 * {@link PopoverSectionLabel} 组件属性。
 */
export interface PopoverSectionLabelProps {
  /** 左侧低对比微标题内容。 */
  title: React.ReactNode;
  /** 右侧轻量计数、文字动作或微图标按钮。 */
  trailing?: React.ReactNode;
  /** 右侧尾随插槽的子元素写法（优先级同 `trailing`，便于直接嵌套交互控件）。 */
  children?: React.ReactNode;
  /** 可选追加类名。 */
  className?: string;
}

/**
 * {@link PopoverActionRow} 组件属性。
 */
export interface PopoverActionRowProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** 左侧线性图标（建议 `size-3.5`）。 */
  icon?: React.ReactNode;
  /** 右侧辅助提示或箭头图标。 */
  trailing?: React.ReactNode;
}

/**
 * {@link PopoverEmptyState} 组件属性。
 */
export interface PopoverEmptyStateProps {
  /** 空态主标题。 */
  title: React.ReactNode;
  /** 可选自然语言补充引导。 */
  description?: React.ReactNode;
  /** 可选 `data-slot` 定位标记。 */
  dataSlot?: string;
  /** 可选追加类名。 */
  className?: string;
}

// ==============================
// 导出无头浮层基础原语组件
// ==============================

/**
 * `[Renderer]` 浮层内嵌柔底搜索行（零全宽横线、零重页眉，聚焦态轻浮现边界）。
 */
export const PopoverSearchRow: React.FC<PopoverSearchRowProps> = ({
  value,
  onChange,
  placeholder,
  ariaLabel,
  clearAriaLabel,
  leadingSlot,
  trailingSlot,
  inputRef,
  onKeyDown,
  clearOnEscape = true,
  focusOnClear = false,
  className,
  inputDataSlot,
  inputClassName,
}) => {
  const { t } = useAppTranslation('common');
  const resolvedClearAriaLabel = clearAriaLabel ?? t('actions.clearFilter');
  const internalRef = React.useRef<HTMLInputElement | null>(null);

  const assignInputRef = React.useCallback(
    (node: HTMLInputElement | null) => {
      internalRef.current = node;
      if (typeof inputRef === 'function') {
        inputRef(node);
      } else if (inputRef && 'current' in inputRef) {
        (inputRef as React.MutableRefObject<HTMLInputElement | null>).current = node;
      }
    },
    [inputRef],
  );

  const handleKeyDown: React.KeyboardEventHandler<HTMLInputElement> = (event) => {
    if (clearOnEscape && event.key === 'Escape' && value) {
      event.preventDefault();
      event.stopPropagation();
      onChange('');
      return;
    }
    onKeyDown?.(event);
  };

  const handleClear = () => {
    onChange('');
    if (focusOnClear) {
      internalRef.current?.focus();
    }
  };

  const searchCapsule = (
    <div
      className={cn(
        'flex h-8 min-w-0 items-center gap-1.5 rounded-md border border-transparent bg-muted/55 px-2.5 tx-fast focus-within:border-primary/40 focus-within:bg-background/80',
        leadingSlot ? 'flex-1' : 'w-full shrink-0',
        !leadingSlot && className,
      )}
    >
      <Search className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
      <input
        ref={assignInputRef}
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        aria-label={ariaLabel}
        data-slot={inputDataSlot}
        className={cn(
          'min-w-0 flex-1 select-text bg-transparent text-[12px] text-foreground placeholder:text-muted-foreground/75 focus:outline-none',
          inputClassName,
        )}
      />
      {value ? (
        <button
          type="button"
          onClick={handleClear}
          aria-label={resolvedClearAriaLabel}
          className="flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
        >
          <X className="size-3" strokeWidth={1.75} />
        </button>
      ) : null}
      {trailingSlot}
    </div>
  );

  if (!leadingSlot) {
    return searchCapsule;
  }

  return (
    <div className={cn('flex w-full shrink-0 items-center gap-1.5', className)}>
      {leadingSlot}
      {searchCapsule}
    </div>
  );
};
PopoverSearchRow.displayName = 'PopoverSearchRow';

/**
 * `[Renderer]` 浮层无底色微标题行（供短列表顶标或分组小标题复用）。
 */
export const PopoverSectionLabel: React.FC<PopoverSectionLabelProps> = ({
  title,
  trailing,
  children,
  className,
}) => {
  const rightContent = children ?? trailing;
  return (
    <div
      className={cn(
        'flex items-center justify-between gap-2 px-2 py-1 text-[11px] font-medium text-muted-foreground',
        className,
      )}
    >
      <span className="min-w-0 truncate">{title}</span>
      {rightContent ? <span className="flex shrink-0 items-center gap-1">{rightContent}</span> : null}
    </div>
  );
};
PopoverSectionLabel.displayName = 'PopoverSectionLabel';

/**
 * `[Renderer]` 浮层末行融入式动作项（与列表共用同心 `rounded-md`，零 `border-t` 与脚栏底色）。
 */
export const PopoverActionRow = React.forwardRef<HTMLButtonElement, PopoverActionRowProps>(
  ({ icon, trailing, className, children, type = 'button', ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(
        'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[11.5px] font-medium text-foreground/88 tx-fast cursor-pointer hover:bg-accent/70 hover:text-foreground disabled:pointer-events-none disabled:opacity-45',
        className,
      )}
      {...props}
    >
      <span className="flex min-w-0 items-center gap-2">
        {icon ? <span className="flex shrink-0 items-center">{icon}</span> : null}
        <span className="truncate">{children}</span>
      </span>
      {trailing ? <span className="flex shrink-0 items-center">{trailing}</span> : null}
    </button>
  ),
);
PopoverActionRow.displayName = 'PopoverActionRow';

/**
 * `[Renderer]` 浮层内单层无边框柔底空态提示。
 */
export const PopoverEmptyState: React.FC<PopoverEmptyStateProps> = ({
  title,
  description,
  dataSlot,
  className,
}) => (
  <div
    data-slot={dataSlot}
    className={cn(
      'rounded-lg bg-muted/45 px-3.5 py-4 text-center',
      className,
    )}
  >
    <div className="text-[12px] font-medium text-foreground">{title}</div>
    {description ? (
      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{description}</p>
    ) : null}
  </div>
);
PopoverEmptyState.displayName = 'PopoverEmptyState';

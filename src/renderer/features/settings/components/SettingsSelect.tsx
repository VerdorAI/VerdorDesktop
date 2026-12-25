/**
 * `[Renderer]` 设置中心无头一体式下拉选择器（基于 `@base-ui/react/popover`，取代原生 HTML `<select>`）。
 *
 * @remarks
 * - 统一替换设置各分区的浏览器原生 `<select>`，消除浅/暗双主题下的原生系统弹窗割裂感；
 * - 复用 {@link Popover} 与 {@link PopoverSectionLabel}/{@link PopoverSearchRow} 无头浮层原语（`design/0057`），
 *   自动继承 `ModalLayerContext` 的 `calc(var(--z-modal) + 1)` 层级并同步维护 `popoverOpenCount`；
 * - 接入 {@link useSettingsInnerEscape}，在设置页内按 `Escape` 时仅关闭当前下拉浮层，绝不误关设置页；
 * - 支持扁平选项与分组选项（如模型服务商分组）、超长列表自动内嵌搜索筛选与完整键盘方向键导航。
 */

import * as React from 'react';
import { Check, ChevronDown } from 'lucide-react';
import {
  PopoverEmptyState,
  PopoverSearchRow,
  PopoverSectionLabel,
} from '@/components/ui/headless-popover';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import { useSettingsInnerEscape } from '../SettingsModal';

// ==============================
// 导出下拉选项与组件属性契约
// ==============================

/** 单条下拉选项定义。 */
export interface SettingsSelectOption {
  /** 选项稳定值。 */
  readonly value: string;
  /** 展示主文案。 */
  readonly label: string;
  /** 可选次级说明文案。 */
  readonly description?: string;
  /** 可选前置图标。 */
  readonly icon?: React.ReactNode;
  /** 是否禁用该选项。 */
  readonly disabled?: boolean;
}

/** 分组下拉选项定义。 */
export interface SettingsSelectGroup {
  /** 分组唯一标识。 */
  readonly id: string;
  /** 分组标题。 */
  readonly label: string;
  /** 可选分组图标。 */
  readonly icon?: React.ReactNode;
  /** 该分组下的选项清单。 */
  readonly options: readonly SettingsSelectOption[];
}

/** {@link SettingsSelect} 组件输入属性。 */
export interface SettingsSelectProps {
  /** 当前选中值。 */
  readonly value: string;
  /** 选中项变更回调。 */
  readonly onValueChange: (nextValue: string) => void;
  /** 扁平选项清单（与 `groups` 二选一或配合 `emptyOption` 使用）。 */
  readonly options?: readonly SettingsSelectOption[];
  /** 分组选项清单（如按模型服务商分组）。 */
  readonly groups?: readonly SettingsSelectGroup[];
  /** 可选置顶空值/默认跟随选项。 */
  readonly emptyOption?: SettingsSelectOption;
  /** 未匹配任何选项时的占位文案。 */
  readonly placeholder?: string;
  /** 无障碍标签。 */
  readonly ariaLabel: string;
  /** 可选 HTML `id`（用于 `<label htmlFor>` 关联）。 */
  readonly id?: string;
  /** 是否禁用交互。 */
  readonly disabled?: boolean;
  /** 浮层水平对齐方式，默认 `'end'`。 */
  readonly align?: 'start' | 'end' | 'center';
  /** 是否启用内嵌搜索筛选；缺省时在总选项数 ≥ 12 时自动开启。 */
  readonly searchable?: boolean;
  /** 内嵌搜索占位文案。 */
  readonly searchPlaceholder?: string;
  /** 稳定定位与测试标记。 */
  readonly dataSlot?: string;
  /** 触发按钮附加类名。 */
  readonly className?: string;
  /** 浮层内容附加类名。 */
  readonly contentClassName?: string;
}

const AUTO_SEARCH_THRESHOLD = 12;

// ==============================
// 导出设置无头下拉选择器组件
// ==============================

/**
 * `[Renderer]` 设置中心统一风格的无头下拉选择器组件。
 */
export const SettingsSelect: React.FC<SettingsSelectProps> = ({
  value,
  onValueChange,
  options,
  groups,
  emptyOption,
  placeholder,
  ariaLabel,
  id,
  disabled = false,
  align = 'end',
  searchable,
  searchPlaceholder,
  dataSlot,
  className,
  contentClassName,
}) => {
  const { t } = useAppTranslation('settings');
  const resolvedPlaceholder = placeholder ?? t('components.select.placeholder');
  const resolvedSearchPlaceholder = searchPlaceholder ?? t('components.select.searchPlaceholder');
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [activeIndex, setActiveIndex] = React.useState(-1);

  const countedRef = React.useRef(false);
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  const searchInputRef = React.useRef<HTMLInputElement | null>(null);
  const listRef = React.useRef<HTMLDivElement | null>(null);

  const syncPopoverCount = React.useCallback((nextOpen: boolean) => {
    if (nextOpen && !countedRef.current) {
      countedRef.current = true;
      useUiStore.getState().adjustPopoverOpenCount(1);
    } else if (!nextOpen && countedRef.current) {
      countedRef.current = false;
      useUiStore.getState().adjustPopoverOpenCount(-1);
    }
  }, []);

  React.useEffect(
    () => () => {
      if (countedRef.current) {
        countedRef.current = false;
        useUiStore.getState().adjustPopoverOpenCount(-1);
      }
    },
    [],
  );

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      if (disabled && nextOpen) return;
      setOpen(nextOpen);
      syncPopoverCount(nextOpen);
      if (nextOpen) {
        setQuery('');
      }
    },
    [disabled, syncPopoverCount],
  );

  useSettingsInnerEscape(open, () => {
    handleOpenChange(false);
    triggerRef.current?.focus();
  });

  // 汇总全部候选项用于当前展示文本匹配与自动搜索阈值计算
  const allOptions = React.useMemo<readonly SettingsSelectOption[]>(() => {
    const result: SettingsSelectOption[] = [];
    if (emptyOption) result.push(emptyOption);
    if (options) result.push(...options);
    if (groups) {
      for (const group of groups) {
        result.push(...group.options);
      }
    }
    return result;
  }, [emptyOption, groups, options]);

  const showSearch = searchable ?? allOptions.length >= AUTO_SEARCH_THRESHOLD;
  const normalizedQuery = query.trim().toLowerCase();

  const matchesQuery = React.useCallback(
    (opt: SettingsSelectOption, groupLabel?: string): boolean => {
      if (!normalizedQuery) return true;
      return (
        opt.label.toLowerCase().includes(normalizedQuery) ||
        opt.value.toLowerCase().includes(normalizedQuery) ||
        Boolean(opt.description?.toLowerCase().includes(normalizedQuery)) ||
        Boolean(groupLabel?.toLowerCase().includes(normalizedQuery))
      );
    },
    [normalizedQuery],
  );

  const filteredEmptyOption = React.useMemo(
    () => (emptyOption && matchesQuery(emptyOption) ? emptyOption : null),
    [emptyOption, matchesQuery],
  );

  const filteredFlatOptions = React.useMemo(
    () => (options ?? []).filter((opt) => matchesQuery(opt)),
    [matchesQuery, options],
  );

  const filteredGroups = React.useMemo(
    () =>
      (groups ?? [])
        .map((group) => ({
          ...group,
          options: group.options.filter((opt) => matchesQuery(opt, group.label)),
        }))
        .filter((group) => group.options.length > 0),
    [groups, matchesQuery],
  );

  // 可导航的扁平顺序，用于键盘上下选择
  const navigableOptions = React.useMemo<readonly SettingsSelectOption[]>(() => {
    const list: SettingsSelectOption[] = [];
    if (filteredEmptyOption) list.push(filteredEmptyOption);
    list.push(...filteredFlatOptions);
    for (const group of filteredGroups) {
      list.push(...group.options);
    }
    return list;
  }, [filteredEmptyOption, filteredFlatOptions, filteredGroups]);

  React.useEffect(() => {
    if (!open) {
      setActiveIndex(-1);
      return;
    }
    const selectedIdx = navigableOptions.findIndex((opt) => opt.value === value && !opt.disabled);
    if (selectedIdx >= 0) {
      setActiveIndex(selectedIdx);
    } else {
      const firstEnabled = navigableOptions.findIndex((opt) => !opt.disabled);
      setActiveIndex(firstEnabled);
    }
  }, [navigableOptions, open, value]);

  React.useEffect(() => {
    if (!open) return;
    if (showSearch) {
      window.requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  }, [open, showSearch]);

  const selectedOption = React.useMemo(
    () => allOptions.find((opt) => opt.value === value) ?? null,
    [allOptions, value],
  );

  const handleSelect = React.useCallback(
    (option: SettingsSelectOption) => {
      if (option.disabled) return;
      onValueChange(option.value);
      handleOpenChange(false);
      triggerRef.current?.focus();
    },
    [handleOpenChange, onValueChange],
  );

  const moveActive = React.useCallback(
    (step: 1 | -1) => {
      if (navigableOptions.length === 0) return;
      const total = navigableOptions.length;
      let next = activeIndex;
      for (let i = 0; i < total; i += 1) {
        next = (next + step + total) % total;
        if (!navigableOptions[next]?.disabled) {
          setActiveIndex(next);
          return;
        }
      }
    },
    [activeIndex, navigableOptions],
  );

  const handleListKeyDown = React.useCallback(
    (event: React.KeyboardEvent) => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        moveActive(1);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        moveActive(-1);
      } else if (event.key === 'Home') {
        event.preventDefault();
        const idx = navigableOptions.findIndex((opt) => !opt.disabled);
        setActiveIndex(idx);
      } else if (event.key === 'End') {
        event.preventDefault();
        for (let i = navigableOptions.length - 1; i >= 0; i -= 1) {
          if (!navigableOptions[i]?.disabled) {
            setActiveIndex(i);
            break;
          }
        }
      } else if (event.key === 'Enter') {
        const target = navigableOptions[activeIndex];
        if (target && !target.disabled) {
          event.preventDefault();
          handleSelect(target);
        }
      }
    },
    [activeIndex, handleSelect, moveActive, navigableOptions],
  );

  const optionIndexByValue = React.useMemo(() => {
    const map = new Map<string, number>();
    navigableOptions.forEach((opt, idx) => {
      map.set(opt.value, idx);
    });
    return map;
  }, [navigableOptions]);

  const renderOptionRow = (option: SettingsSelectOption) => {
    const isSelected = option.value === value;
    const navIdx = optionIndexByValue.get(option.value) ?? -1;
    const isHighlighted = navIdx >= 0 && navIdx === activeIndex;

    return (
      <button
        key={option.value || '__empty__'}
        type="button"
        role="option"
        aria-selected={isSelected}
        disabled={option.disabled}
        data-slot={dataSlot ? `${dataSlot}-option` : 'settings-select-option'}
        data-value={option.value}
        onMouseEnter={() => {
          if (navIdx >= 0 && !option.disabled) setActiveIndex(navIdx);
        }}
        onClick={() => handleSelect(option)}
        className={cn(
          'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[12.5px] tx-fast cursor-pointer disabled:pointer-events-none disabled:opacity-45',
          isSelected
            ? 'bg-accent font-medium text-foreground'
            : isHighlighted
              ? 'bg-accent/70 text-foreground'
              : 'text-foreground hover:bg-accent/65',
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          {option.icon ? <span className="flex shrink-0 items-center">{option.icon}</span> : null}
          <span className="min-w-0 flex-1">
            <span className="block truncate leading-5">{option.label}</span>
            {option.description ? (
              <span className="block truncate text-[11px] font-normal text-muted-foreground">
                {option.description}
              </span>
            ) : null}
          </span>
        </span>
        {isSelected ? (
          <Check className="size-3.5 shrink-0 text-emphasis" strokeWidth={2} aria-hidden="true" />
        ) : null}
      </button>
    );
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="listbox"
        disabled={disabled}
        data-slot={dataSlot}
        className={cn(
          'inline-flex h-8 min-w-[116px] max-w-full items-center justify-between gap-2 rounded-md border border-input bg-background/80 px-2.5 text-[12.5px] font-medium text-foreground tx-fast cursor-pointer',
          'hover:bg-accent/55 focus-visible:border-primary/65 focus-visible:outline-none',
          'disabled:cursor-not-allowed disabled:opacity-55',
          open && 'border-emphasis/60 bg-accent/40',
          className,
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          {selectedOption?.icon ? (
            <span className="flex shrink-0 items-center">{selectedOption.icon}</span>
          ) : null}
          <span className={cn('truncate text-left', !selectedOption && 'text-muted-foreground font-normal')}>
            {selectedOption ? selectedOption.label : resolvedPlaceholder}
          </span>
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
        align={align}
        sideOffset={6}
        data-slot={dataSlot ? `${dataSlot}-popover` : 'settings-select-popover'}
        onKeyDown={handleListKeyDown}
        className={cn(
          'popover-glass w-auto min-w-[180px] max-w-[320px] p-1.5 select-none',
          contentClassName,
        )}
      >
        {showSearch ? (
          <PopoverSearchRow
            value={query}
            onChange={setQuery}
            placeholder={resolvedSearchPlaceholder}
            ariaLabel={t('components.select.filterAria', { label: ariaLabel })}
            inputRef={searchInputRef}
            onKeyDown={handleListKeyDown}
            className="mb-1"
          />
        ) : null}

        <div
          ref={listRef}
          role="listbox"
          aria-label={ariaLabel}
          className="max-h-[280px] space-y-0.5 overflow-y-auto"
        >
          {navigableOptions.length === 0 ? (
            <PopoverEmptyState
              title={t('components.select.emptyTitle')}
              description={t('components.select.emptyDescription')}
            />
          ) : (
            <>
              {filteredEmptyOption ? renderOptionRow(filteredEmptyOption) : null}
              {filteredFlatOptions.map(renderOptionRow)}
              {filteredGroups.map((group, groupIndex) => (
                <div
                  key={group.id}
                  className={cn(
                    'space-y-0.5',
                    (groupIndex > 0 || filteredEmptyOption || filteredFlatOptions.length > 0) &&
                      'mt-1 border-t border-border/60 pt-1',
                  )}
                >
                  <PopoverSectionLabel
                    title={
                      <span className="inline-flex items-center gap-1.5">
                        {group.icon ? (
                          <span className="flex shrink-0 items-center">{group.icon}</span>
                        ) : null}
                        <span className="truncate">{group.label}</span>
                      </span>
                    }
                  />
                  {group.options.map(renderOptionRow)}
                </div>
              ))}
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
};
SettingsSelect.displayName = 'SettingsSelect';

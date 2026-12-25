/**
 * `[Renderer]` 通用内联标签直添组件（Tag Chips Input，`design/0076`）。
 *
 * @remarks
 * 替代旧版逗号分隔文本输入框：
 * - 输入关键词后按 `Enter`（非 IME 组合态）直接生成去重标签胶囊；
 * - 点击胶囊 `×` 或输入框为空时按 `Backspace` 移除末尾标签；
 * - 可选展示项目库已有常用标签建议，一键点选追加。
 */

import * as React from 'react';
import { Plus, X } from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';

// ==============================
// 导出属性契约与直添标签组件
// ==============================

/** {@link TagChipsInput} 组件输入属性。 */
export interface TagChipsInputProps {
  /** 当前已选标签列表。 */
  readonly value: readonly string[];
  /** 标签数组变更回调。 */
  readonly onChange: (nextTags: string[]) => void;
  /** 可选常用建议标签池（自动剔除已在 `value` 中的项，最多展示 6 枚）。 */
  readonly suggestions?: readonly string[];
  /** 输入框占位提示文案。 */
  readonly placeholder?: string;
  /** 无障碍标签。 */
  readonly ariaLabel?: string;
  /** 可选输入框 ID（供外层 `<label htmlFor>` 关联）。 */
  readonly inputId?: string;
  /** 是否禁用交互。 */
  readonly disabled?: boolean;
  /** 可选外部容器类名。 */
  readonly className?: string;
  /** 可选稳定测试标记。 */
  readonly dataSlot?: string;
}

/**
 * `[Renderer]` 内联标签直添组件。
 */
export const TagChipsInput: React.FC<TagChipsInputProps> = ({
  value,
  onChange,
  suggestions = [],
  placeholder,
  ariaLabel,
  inputId,
  disabled = false,
  className,
  dataSlot = 'tag-chips-input',
}) => {
  const { t } = useAppTranslation('common');
  const resolvedPlaceholder = placeholder ?? t('ui.tagChips.placeholder');
  const resolvedAriaLabel = ariaLabel ?? t('ui.tagChips.ariaLabel');
  const [draft, setDraft] = React.useState('');
  const inputRef = React.useRef<HTMLInputElement | null>(null);

  const normalizedSet = React.useMemo(
    () => new Set(value.map((tag) => tag.trim().toLowerCase())),
    [value],
  );

  const availableSuggestions = React.useMemo(
    () =>
      suggestions
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && !normalizedSet.has(s.toLowerCase()))
        .slice(0, 6),
    [normalizedSet, suggestions],
  );

  const commitDraft = React.useCallback(
    (raw: string) => {
      const cleaned = raw.trim();
      if (!cleaned) return;
      if (normalizedSet.has(cleaned.toLowerCase())) {
        setDraft('');
        return;
      }
      onChange([...value, cleaned]);
      setDraft('');
    },
    [normalizedSet, onChange, value],
  );

  const removeTag = React.useCallback(
    (target: string) => {
      if (disabled) return;
      onChange(value.filter((item) => item !== target));
    },
    [disabled, onChange, value],
  );

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      commitDraft(draft);
    } else if (event.key === 'Backspace' && draft === '' && value.length > 0) {
      event.preventDefault();
      onChange(value.slice(0, -1));
    }
  };

  return (
    <div data-slot={dataSlot} className={cn('space-y-2', className)}>
      <div
        onClick={() => inputRef.current?.focus()}
        className={cn(
          'flex min-h-[38px] flex-wrap items-center gap-1.5 rounded-lg border border-input bg-background px-2 py-1.5 tx-fast focus-within:border-primary',
          disabled && 'opacity-60',
        )}
      >
        {value.map((tag) => (
          <span
            key={tag}
            data-slot="tag-chip-item"
            className="inline-flex h-6 items-center gap-1 rounded-md bg-emphasis/12 pr-1 pl-2 text-[12px] font-medium text-emphasis"
          >
            <span className="max-w-[160px] truncate">{tag}</span>
            <button
              type="button"
              disabled={disabled}
              aria-label={t('ui.tagChips.removeTagAria', { tag })}
              onClick={(event) => {
                event.stopPropagation();
                removeTag(tag);
              }}
              className="inline-flex size-4 cursor-pointer items-center justify-center rounded-full text-emphasis/75 tx-fast hover:bg-emphasis/15 hover:text-emphasis disabled:pointer-events-none"
            >
              <X className="size-3" strokeWidth={2} aria-hidden="true" />
            </button>
          </span>
        ))}

        <div className="flex min-w-[130px] flex-1 items-center gap-1">
          <input
            ref={inputRef}
            id={inputId}
            type="text"
            value={draft}
            disabled={disabled}
            aria-label={resolvedAriaLabel}
            placeholder={resolvedPlaceholder}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleKeyDown}
            onBlur={() => {
              if (draft.trim()) commitDraft(draft);
            }}
            className="h-6 min-w-0 flex-1 select-text bg-transparent px-1 text-[12.5px] text-foreground placeholder:text-muted-foreground/75 focus:outline-none"
          />
          {draft.trim() ? (
            <button
              type="button"
              disabled={disabled}
              aria-label={t('ui.tagChips.confirmAddAria')}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => commitDraft(draft)}
              className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-0.5 rounded-md bg-emphasis/12 px-2 text-[11.5px] font-medium text-emphasis tx-fast hover:bg-emphasis/20"
            >
              <Plus className="size-3" strokeWidth={2} aria-hidden="true" />
              <span>{t('actions.add')}</span>
            </button>
          ) : null}
        </div>
      </div>

      {availableSuggestions.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted-foreground">
          <span>{t('ui.tagChips.quickAddPrefix')}</span>
          {availableSuggestions.map((tag) => (
            <button
              key={tag}
              type="button"
              disabled={disabled}
              data-slot="tag-chip-suggestion"
              onClick={() => commitDraft(tag)}
              className="inline-flex h-[22px] cursor-pointer items-center gap-0.5 rounded-full border border-dashed border-border px-2 text-[11px] text-muted-foreground tx-fast hover:border-solid hover:border-emphasis hover:text-emphasis disabled:pointer-events-none"
            >
              <Plus className="size-2.5" strokeWidth={2} aria-hidden="true" />
              <span>{tag}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
};
TagChipsInput.displayName = 'TagChipsInput';

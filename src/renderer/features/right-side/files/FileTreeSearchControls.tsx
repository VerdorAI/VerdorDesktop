/**
 * `[Renderer]` 工作区文件树紧凑搜索栏与无头轻量筛选浮层组件（`VerdorDesktop#26`）。
 *
 * @remarks
 * 严格遵循 `spec/0007`（零工程黑话）与 `spec/0008`（无头一体式浮层、100% 语义 Token、零 `transition-all`）：
 * - 在窄侧栏内保持单行清爽搜索胶囊，右侧集成极简筛选入口；
 * - 筛选菜单基于 `@base-ui/react/popover` 并通过 `useUiStore.setPopoverOpen` 广播全局遮挡信号，
 *   确保与原生浏览器视图遮挡及 `Escape` 分层退出链 100% 兼容；
 * - 仅在激活非默认筛选、正则语法错误或触发模糊降级时展示紧凑单行辅助条，零冗余占位。
 */

import * as React from 'react';
import { Check, RotateCcw, Search, SlidersHorizontal, X } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ActionTooltip } from '@/components/ui/tooltip';
import { PopoverSectionLabel } from '@/components/ui/headless-popover';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';
import {
  countActiveFileSearchFilters,
  DEFAULT_FILE_SEARCH_OPTIONS,
  type FileSearchPatternMode,
  type FileSearchTargetType,
  type WorkspaceFileSearchOptions,
} from './fileSearchQuery';

// ==============================
// 导出属性契约
// ==============================

/** {@link FileTreeSearchControls} 组件属性。 */
export interface FileTreeSearchControlsProps {
  /** 当前受控输入值。 */
  readonly value: string;
  /** 输入变化立即回调。 */
  readonly onChange: (value: string) => void;
  /** 防抖后的搜索提交回调（清空或点击快捷语法时立即触发）。 */
  readonly onDebouncedChange: (value: string) => void;
  /** 当前筛选开关组合。 */
  readonly options: WorkspaceFileSearchOptions;
  /** 筛选开关变更回调。 */
  readonly onOptionsChange: (next: WorkspaceFileSearchOptions) => void;
  /** 防抖等待时长（毫秒），默认 `160`。 */
  readonly debounceMs?: number;
  /** 是否禁用输入与筛选控件（未关联项目时）。 */
  readonly disabled?: boolean;
  /** 正则表达式非法时的错误提示（非空时展示行内报错）。 */
  readonly syntaxError?: string | null;
  /** 是否因严格匹配无结果而回退至模糊匹配。 */
  readonly usedFuzzyFallback?: boolean;
  /** 可选自定义搜索框占位文案（如主目录本地筛选提示）。 */
  readonly placeholder?: string;
}

// ==============================
// 私有快捷语法片段定义
// ==============================

const SYNTAX_HINT_TOKENS = ['ext:md', 'path:docs/', '-vendor', '"README.md"'] as const;

// ==============================
// 导出紧凑搜索与筛选控件组件
// ==============================

/**
 * `[Renderer]` 工作区文件树单行搜索胶囊、轻量条件筛选浮层与活跃条件芯片条。
 */
export const FileTreeSearchControls: React.FC<FileTreeSearchControlsProps> = ({
  value,
  onChange,
  onDebouncedChange,
  options,
  onOptionsChange,
  debounceMs = 160,
  disabled = false,
  syntaxError = null,
  usedFuzzyFallback = false,
  placeholder,
}) => {
  const { t } = useAppTranslation(['rightSide', 'common']);
  const [filterOpen, setFilterOpen] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const focusInputOnCloseRef = React.useRef(false);
  const latestDebouncedCb = React.useRef(onDebouncedChange);
  latestDebouncedCb.current = onDebouncedChange;
  const timerRef = React.useRef<number | null>(null);

  // 浮层展开期间向全局遮挡计数广播，保障原生浏览器视图遮挡与 Escape 分层退让。
  React.useEffect(() => {
    if (!filterOpen) return;
    useUiStore.getState().setPopoverOpen(true);
    return () => {
      useUiStore.getState().setPopoverOpen(false);
    };
  }, [filterOpen]);

  React.useEffect(() => {
    return () => {
      if (timerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const scheduleDebounced = React.useCallback(
    (next: string, immediate = false) => {
      if (timerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (immediate || debounceMs <= 0 || typeof window === 'undefined') {
        latestDebouncedCb.current(next);
        return;
      }
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        latestDebouncedCb.current(next);
      }, debounceMs);
    },
    [debounceMs],
  );

  const updateValue = React.useCallback(
    (next: string, immediate = false) => {
      onChange(next);
      scheduleDebounced(next, immediate);
    },
    [onChange, scheduleDebounced],
  );

  const patchOptions = React.useCallback(
    (patch: Partial<WorkspaceFileSearchOptions>) => {
      onOptionsChange({ ...options, ...patch });
    },
    [onOptionsChange, options],
  );

  const appendSyntaxToken = React.useCallback(
    (snippet: string) => {
      const trimmed = value.trim();
      const next = trimmed ? `${trimmed} ${snippet}` : snippet;
      focusInputOnCloseRef.current = true;
      updateValue(next, true);
      setFilterOpen(false);
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => {
          const el = inputRef.current;
          if (!el) return;
          el.focus();
          try {
            el.setSelectionRange(next.length, next.length);
          } catch {
            // 忽略非文本选区环境异常
          }
        });
      } else {
        inputRef.current?.focus();
      }
    },
    [updateValue, value],
  );

  const activeFilterCount = countActiveFileSearchFilters(options);

  const activeChips = React.useMemo(() => {
    const chips: Array<{
      readonly id: string;
      readonly label: string;
      readonly onRemove: () => void;
    }> = [];
    if (options.caseSensitive) {
      chips.push({
        id: 'case',
        label: t('files.search.chipCaseSensitive'),
        onRemove: () => patchOptions({ caseSensitive: false }),
      });
    }
    if (options.exactMatch) {
      chips.push({
        id: 'exact',
        label: t('files.search.chipExactMatch'),
        onRemove: () => patchOptions({ exactMatch: false }),
      });
    }
    if (options.patternMode === 'glob') {
      chips.push({
        id: 'glob',
        label: t('files.search.modeGlob'),
        onRemove: () => patchOptions({ patternMode: 'plain' }),
      });
    } else if (options.patternMode === 'regex') {
      chips.push({
        id: 'regex',
        label: t('files.search.modeRegex'),
        onRemove: () => patchOptions({ patternMode: 'plain' }),
      });
    }
    if (options.targetType === 'files') {
      chips.push({
        id: 'files-only',
        label: t('files.search.targetFiles'),
        onRemove: () => patchOptions({ targetType: 'all' }),
      });
    } else if (options.targetType === 'dirs') {
      chips.push({
        id: 'dirs-only',
        label: t('files.search.targetDirs'),
        onRemove: () => patchOptions({ targetType: 'all' }),
      });
    }
    if (!options.excludeIgnoredAndDeps) {
      chips.push({
        id: 'include-ignored',
        label: t('files.search.chipIncludeIgnored'),
        onRemove: () => patchOptions({ excludeIgnoredAndDeps: true }),
      });
    }
    return chips;
  }, [options, patchOptions, t]);

  return (
    <div data-slot="files-search-controls" className="px-2 pt-2 pb-1.5 select-none">
      <div
        data-slot="search-filter-input"
        className={cn(
          'relative flex h-7 items-center gap-1.5 rounded-md border border-border/70 bg-muted/45 px-2 text-foreground tx-fast hover:border-border focus-within:border-ring/70 focus-within:bg-background/80',
          syntaxError && 'border-destructive/70 focus-within:border-destructive',
          disabled && 'opacity-55',
        )}
      >
        <Search className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
        <input
          ref={inputRef}
          type="text"
          value={value}
          disabled={disabled}
          aria-label={t('files.tree.searchAria')}
          placeholder={placeholder ?? t('files.tree.searchPlaceholder')}
          onChange={(event) => updateValue(event.target.value)}
          onKeyDown={(event) => {
            if (!event.defaultPrevented && event.key === 'Escape' && value.length > 0) {
              event.preventDefault();
              event.stopPropagation();
              updateValue('', true);
            }
          }}
          className="h-full min-w-0 flex-1 select-text bg-transparent text-[12px] text-foreground placeholder:text-muted-foreground/80 focus:outline-none"
        />
        {value.length > 0 && !disabled ? (
          <ActionTooltip content={t('common:actions.clear')} side="bottom">
            <button
              type="button"
              data-slot="files-search-clear-btn"
              onClick={() => updateValue('', true)}
              aria-label={t('common:actions.clearSearch')}
              className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
            >
              <X className="size-3" strokeWidth={1.75} />
            </button>
          </ActionTooltip>
        ) : null}
        <Popover open={filterOpen} onOpenChange={setFilterOpen}>
          <ActionTooltip content={t('files.search.filterMenuTitle')} side="bottom" disabled={filterOpen}>
            <PopoverTrigger
              render={
                <button
                  type="button"
                  data-slot="files-search-filter-trigger"
                  data-active-filters={activeFilterCount}
                  disabled={disabled}
                  aria-label={t('files.search.filterMenuAria')}
                  className={cn(
                    'relative flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground tx-fast hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-45',
                    (filterOpen || activeFilterCount > 0) && 'bg-accent text-foreground',
                  )}
                />
              }
            >
              <SlidersHorizontal className="size-3" strokeWidth={1.75} />
              {activeFilterCount > 0 ? (
                <span
                  aria-hidden="true"
                  className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-primary"
                />
              ) : null}
            </PopoverTrigger>
          </ActionTooltip>
          <PopoverContent
            align="end"
            side="bottom"
            sideOffset={6}
            finalFocus={() => {
              if (focusInputOnCloseRef.current) {
                focusInputOnCloseRef.current = false;
                return inputRef.current;
              }
              return true;
            }}
            className="w-[268px] p-2 select-none"
          >
            <div data-slot="files-search-filter-popover" className="space-y-2.5 text-xs">
              {/* 目标类型 */}
              <div className="space-y-1">
                <PopoverSectionLabel title={t('files.search.targetLabel')} className="px-1 py-0" />
                <SegmentedControl<FileSearchTargetType>
                  role="group"
                  layout="grid"
                  ariaLabel={t('files.search.targetLabel')}
                  value={options.targetType}
                  onChange={(targetType) => patchOptions({ targetType })}
                  className="grid-cols-3 gap-0.5 bg-muted/60"
                  itemClassName="h-6 min-h-0 px-1.5 py-0 text-[11px] font-medium"
                  options={[
                    { value: 'all', label: t('files.search.targetAll') },
                    { value: 'files', label: t('files.search.targetFiles') },
                    { value: 'dirs', label: t('files.search.targetDirs') },
                  ]}
                />
              </div>

              {/* 匹配模式 */}
              <div className="space-y-1">
                <PopoverSectionLabel title={t('files.search.modeLabel')} className="px-1 py-0" />
                <SegmentedControl<FileSearchPatternMode>
                  role="group"
                  layout="grid"
                  ariaLabel={t('files.search.modeLabel')}
                  value={options.patternMode}
                  onChange={(patternMode) => patchOptions({ patternMode })}
                  className="grid-cols-3 gap-0.5 bg-muted/60"
                  itemClassName="h-6 min-h-0 px-1.5 py-0 text-[11px] font-medium"
                  options={[
                    { value: 'plain', label: t('files.search.modePlain') },
                    { value: 'glob', label: t('files.search.modeGlob') },
                    { value: 'regex', label: t('files.search.modeRegex') },
                  ]}
                />
              </div>

              {/* 匹配精度与目录过滤 */}
              <div className="space-y-1">
                <PopoverSectionLabel
                  title={t('files.search.optionsLabel')}
                  className="px-1 py-0"
                  trailing={
                    activeFilterCount > 0 ? (
                      <button
                        type="button"
                        data-slot="files-search-reset-filters-btn"
                        onClick={() => onOptionsChange({ ...DEFAULT_FILE_SEARCH_OPTIONS })}
                        className="inline-flex cursor-pointer items-center gap-0.5 rounded px-1 py-0.5 text-[10.5px] font-medium text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                      >
                        <RotateCcw className="size-2.5" aria-hidden="true" />
                        <span>{t('files.search.resetFilters')}</span>
                      </button>
                    ) : null
                  }
                />
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    data-slot="files-search-opt-case"
                    aria-pressed={options.caseSensitive}
                    onClick={() => patchOptions({ caseSensitive: !options.caseSensitive })}
                    className={cn(
                      'flex h-7 cursor-pointer items-center justify-between gap-1 rounded-md border px-2 text-[11px] tx-fast',
                      options.caseSensitive
                        ? 'border-primary/45 bg-primary/12 font-medium text-foreground'
                        : 'border-border/70 bg-card/70 text-muted-foreground hover:bg-accent/70 hover:text-foreground',
                    )}
                  >
                    <span className="truncate">{t('files.search.caseSensitive')}</span>
                    <span className="shrink-0 font-mono text-[10.5px] opacity-80">Aa</span>
                  </button>
                  <button
                    type="button"
                    data-slot="files-search-opt-exact"
                    aria-pressed={options.exactMatch}
                    onClick={() => patchOptions({ exactMatch: !options.exactMatch })}
                    className={cn(
                      'flex h-7 cursor-pointer items-center justify-between gap-1 rounded-md border px-2 text-[11px] tx-fast',
                      options.exactMatch
                        ? 'border-primary/45 bg-primary/12 font-medium text-foreground'
                        : 'border-border/70 bg-card/70 text-muted-foreground hover:bg-accent/70 hover:text-foreground',
                    )}
                  >
                    <span className="truncate">{t('files.search.exactMatch')}</span>
                    <span className="shrink-0 font-mono text-[10.5px] opacity-80">""</span>
                  </button>
                </div>
                <button
                  type="button"
                  data-slot="files-search-opt-exclude-deps"
                  aria-pressed={options.excludeIgnoredAndDeps}
                  onClick={() =>
                    patchOptions({ excludeIgnoredAndDeps: !options.excludeIgnoredAndDeps })
                  }
                  className={cn(
                    'flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border px-2 py-1.5 text-left text-[11px] tx-fast',
                    options.excludeIgnoredAndDeps
                      ? 'border-border/70 bg-muted/45 text-foreground hover:bg-accent/65'
                      : 'border-amber/40 bg-amber/10 text-foreground hover:bg-amber/15',
                  )}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">
                      {t('files.search.excludeDepsLabel')}
                    </span>
                    <span className="block truncate text-[10px] text-muted-foreground">
                      {t('files.search.excludeDepsHint')}
                    </span>
                  </span>
                  <span
                    aria-hidden="true"
                    className={cn(
                      'flex size-4 shrink-0 items-center justify-center rounded-sm border',
                      options.excludeIgnoredAndDeps
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-background',
                    )}
                  >
                    {options.excludeIgnoredAndDeps ? <Check className="size-3" strokeWidth={2.25} /> : null}
                  </span>
                </button>
              </div>

              {/* 快捷条件语法 */}
              <div className="space-y-1">
                <PopoverSectionLabel title={t('files.search.syntaxHintsLabel')} className="px-1 py-0" />
                <div className="flex flex-wrap gap-1 px-0.5">
                  {SYNTAX_HINT_TOKENS.map((snippet) => (
                    <button
                      key={snippet}
                      type="button"
                      data-slot="files-search-syntax-chip"
                      onClick={() => appendSyntaxToken(snippet)}
                      className="cursor-pointer rounded-sm bg-muted/65 px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                    >
                      {snippet}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </PopoverContent>
        </Popover>
      </div>

      {/* 已激活的非默认筛选条件芯片条 */}
      {activeChips.length > 0 ? (
        <div
          data-slot="files-search-active-chips"
          className="mt-1.5 flex flex-wrap items-center gap-1"
        >
          {activeChips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={chip.onRemove}
              title={t('files.search.removeFilterChipTitle', { label: chip.label })}
              className="inline-flex cursor-pointer items-center gap-0.5 rounded-sm bg-accent/75 px-1.5 py-0.5 text-[10.5px] text-foreground tx-fast hover:bg-accent"
            >
              <span>{chip.label}</span>
              <X className="size-2.5 opacity-70" aria-hidden="true" />
            </button>
          ))}
        </div>
      ) : null}

      {/* 正则语法错误行内提示 */}
      {syntaxError ? (
        <p
          data-slot="files-search-syntax-error"
          role="alert"
          className="mt-1.5 px-0.5 text-[11px] text-destructive"
        >
          {t('files.search.invalidRegex')}
        </p>
      ) : null}

      {/* 模糊降级显式提示 */}
      {!syntaxError && usedFuzzyFallback ? (
        <p
          data-slot="files-search-fuzzy-fallback"
          role="status"
          className="mt-1.5 rounded-sm bg-muted/55 px-2 py-1 text-[10.5px] text-muted-foreground"
        >
          {t('files.search.fuzzyFallbackNotice')}
        </p>
      ) : null}
    </div>
  );
};
FileTreeSearchControls.displayName = 'FileTreeSearchControls';

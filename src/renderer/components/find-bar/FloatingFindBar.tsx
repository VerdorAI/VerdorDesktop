/**
 * `[Renderer]` 源码、Diff 与渲染视图共用的悬浮查找/替换条（参考 VS Code，BUG 0139）。
 *
 * @remarks
 * - 悬浮于当前内容区右上方（`z-[var(--z-popover)]`），绝不挤压正文或触发全局搜索；
 * - 可编辑源码模式支持左侧箭头展开/收起第二行「替换为」，提供「替换当前项」与「全部替换」，
 *   并支持「仅在选区中查找」、区分大小写、全词匹配与正则捕获组替换；
 * - 只读源码、Diff 与渲染预览自动隐藏替换入口，仅提供查找与跳转；
 * - `Esc` 优先关闭查找条并调用 `onClose()` 归还焦点，阻断事件冒泡防止关闭外层 Sheet。
 */

import * as React from 'react';
import {
  ArrowDown,
  ArrowUp,
  CaseSensitive,
  ChevronRight,
  Regex,
  Replace,
  ReplaceAll,
  TextSelect,
  WholeWord,
  X,
} from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import type { FindOptions } from './findEngine';

// ==============================
// 导出属性契约与悬浮查找替换条组件
// ==============================

/** {@link FloatingFindBar} 组件输入属性。 */
export interface FloatingFindBarProps {
  /** 查找条是否可见。 */
  readonly open: boolean;
  /** 当前查找词。 */
  readonly query: string;
  /** 当前替换词（仅可编辑模式使用）。 */
  readonly replacement?: string;
  /** 查找匹配选项（区分大小写 / 全词 / 正则）。 */
  readonly options: FindOptions;
  /** 是否允许展开替换行（仅可编辑源码为 `true`；只读源码/Diff/渲染预览一律为 `false`）。 */
  readonly canReplace?: boolean;
  /** 替换行是否已展开（仅在 `canReplace === true` 时生效）。 */
  readonly replaceExpanded?: boolean;
  /** 是否显示「仅在选区中查找」开关。 */
  readonly canSearchInSelection?: boolean;
  /** 当前是否开启「仅在选区中查找」。 */
  readonly searchInSelection?: boolean;
  /** 选区范围是否有效（无选区时禁用该切换按钮并提示）。 */
  readonly hasSelectionScope?: boolean;
  /** 当前命中序号（0-based；无命中时为 `-1`）。 */
  readonly currentIndex: number;
  /** 总命中数量。 */
  readonly totalMatches: number;
  /** 正则表达式无效或其他校验错误提示。 */
  readonly error?: string | null;
  /** 每次递增时主动聚焦并全选查找输入框（用于重复按 `⌘F` 聚焦）。 */
  readonly focusNonce?: number;
  /** 每次递增时主动聚焦替换输入框（用于 `⌥⌘F` / `Ctrl+H`）。 */
  readonly focusReplaceNonce?: number;
  /** 查找关键词变更回调。 */
  readonly onQueryChange: (next: string) => void;
  /** 替换文本变更回调。 */
  readonly onReplacementChange?: (next: string) => void;
  /** 查找选项变更回调。 */
  readonly onOptionsChange: (next: FindOptions) => void;
  /** 切换替换行展开/收起态的回调。 */
  readonly onToggleReplaceExpanded?: (expanded: boolean) => void;
  /** 切换「仅在选区中查找」状态的回调。 */
  readonly onToggleSearchInSelection?: (enabled: boolean) => void;
  /** 跳转下一处命中的回调。 */
  readonly onNext: () => void;
  /** 跳转上一处命中的回调。 */
  readonly onPrev: () => void;
  /** 替换当前命中的回调。 */
  readonly onReplaceCurrent?: () => void;
  /** 原子替换全部命中的回调。 */
  readonly onReplaceAll?: () => void;
  /** 关闭查找栏并归还焦点的回调。 */
  readonly onClose: () => void;
  /** 附加到悬浮栏根容器的样式类名。 */
  readonly className?: string;
}

const iconBtn =
  'inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40';

const toggleBtn = (active: boolean) =>
  cn(
    'inline-flex size-6 shrink-0 items-center justify-center rounded-sm tx-fast cursor-pointer disabled:pointer-events-none disabled:opacity-40',
    active
      ? 'bg-emphasis/15 text-emphasis ring-1 ring-inset ring-emphasis/30'
      : 'text-muted-foreground hover:bg-accent hover:text-foreground',
  );

/**
 * `[Renderer]` 悬浮查找与替换交互条组件，悬浮于内容区右上角并屏蔽外层 `Escape` 穿透。
 */
export const FloatingFindBar: React.FC<FloatingFindBarProps> = React.memo(function FloatingFindBar({
  open,
  query,
  replacement = '',
  options,
  canReplace = false,
  replaceExpanded = false,
  canSearchInSelection = false,
  searchInSelection = false,
  hasSelectionScope = false,
  currentIndex,
  totalMatches,
  error = null,
  focusNonce = 0,
  focusReplaceNonce = 0,
  onQueryChange,
  onReplacementChange,
  onOptionsChange,
  onToggleReplaceExpanded,
  onToggleSearchInSelection,
  onNext,
  onPrev,
  onReplaceCurrent,
  onReplaceAll,
  onClose,
  className,
}) {
  const { t } = useAppTranslation('common');
  const findInputRef = React.useRef<HTMLInputElement | null>(null);
  const replaceInputRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    if (!open) return;
    const input = findInputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, [open, focusNonce]);

  React.useEffect(() => {
    if (!open || !canReplace || !replaceExpanded || focusReplaceNonce <= 0) return;
    const input = replaceInputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, [open, canReplace, replaceExpanded, focusReplaceNonce]);

  if (!open) return null;

  const showReplaceRow = canReplace && replaceExpanded;
  const hasQuery = query.length > 0;
  const hasError = Boolean(error);
  const noResults = hasQuery && !hasError && totalMatches === 0;
  const canNavigate = !hasError && totalMatches > 0;
  const canExecuteReplace = canReplace && !hasError && totalMatches > 0 && hasQuery;
  const displayIndex = canNavigate ? (currentIndex >= 0 ? currentIndex + 1 : 1) : 0;
  const countLabel = !hasQuery
    ? ''
    : hasError
      ? t('findBar.regexInvalid')
      : totalMatches === 0
        ? t('findBar.noResults')
        : `${displayIndex} / ${totalMatches}`;

  const handleKeyDownContainer = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
  };

  return (
    <div
      data-slot="floating-find-bar"
      role="search"
      aria-label={t('findBar.regionAria')}
      onKeyDown={handleKeyDownContainer}
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      className={cn(
        'pointer-events-auto absolute top-2 right-3 z-[var(--z-popover)] flex max-w-[min(430px,calc(100%-24px))] flex-col gap-1.5 rounded-lg border border-border/85 bg-popover/95 p-1.5 text-xs text-popover-foreground shadow-md backdrop-blur-md select-none',
        className,
      )}
    >
      {/* 第一行：展开替换箭头（可编辑时） + 查找框 + 选项 + 计数 + 上/下跳转 + 关闭 */}
      <div className="flex items-center gap-1">
        {canReplace ? (
          <button
            type="button"
            data-slot="floating-find-toggle-replace"
            aria-label={showReplaceRow ? t('findBar.collapseReplace') : t('findBar.expandReplace')}
            aria-expanded={showReplaceRow}
            title={showReplaceRow ? t('findBar.collapseReplace') : t('findBar.expandReplace')}
            className={iconBtn}
            onClick={() => onToggleReplaceExpanded?.(!showReplaceRow)}
          >
            <ChevronRight
              className={cn(
                'size-3.5 transition-transform duration-150 ease-out',
                showReplaceRow && 'rotate-90',
              )}
              strokeWidth={1.75}
            />
          </button>
        ) : null}

        <div
          className={cn(
            'flex min-w-[156px] flex-1 items-center gap-0.5 rounded-md border bg-background px-1.5 py-0.5',
            hasError
              ? 'border-destructive/75 focus-within:ring-1 focus-within:ring-destructive/40'
              : 'border-input focus-within:border-primary/60 focus-within:ring-1 focus-within:ring-primary/25',
          )}
        >
          <input
            ref={findInputRef}
            type="text"
            data-slot="floating-find-input"
            aria-label={t('findBar.findInputAria')}
            placeholder={t('findBar.findPlaceholder')}
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Enter') {
                event.preventDefault();
                event.stopPropagation();
                if (event.shiftKey) onPrev();
                else onNext();
              } else if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                onClose();
              }
            }}
            className="h-5 min-w-0 flex-1 bg-transparent font-mono text-[12px] text-foreground outline-none placeholder:text-muted-foreground/75 select-text"
          />
          <button
            type="button"
            data-slot="floating-find-opt-case"
            aria-label={t('findBar.caseSensitive')}
            aria-pressed={options.caseSensitive}
            title={t('findBar.caseSensitive')}
            className={toggleBtn(options.caseSensitive)}
            onClick={() => onOptionsChange({ ...options, caseSensitive: !options.caseSensitive })}
          >
            <CaseSensitive className="size-3.5" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            data-slot="floating-find-opt-word"
            aria-label={t('findBar.wholeWord')}
            aria-pressed={options.wholeWord}
            title={t('findBar.wholeWord')}
            className={toggleBtn(options.wholeWord)}
            onClick={() => onOptionsChange({ ...options, wholeWord: !options.wholeWord })}
          >
            <WholeWord className="size-3.5" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            data-slot="floating-find-opt-regex"
            aria-label={t('findBar.regex')}
            aria-pressed={options.regex}
            title={t('findBar.regex')}
            className={toggleBtn(options.regex)}
            onClick={() => onOptionsChange({ ...options, regex: !options.regex })}
          >
            <Regex className="size-3.5" strokeWidth={1.75} />
          </button>
          {canSearchInSelection ? (
            <button
              type="button"
              data-slot="floating-find-opt-selection"
              aria-label={t('findBar.searchInSelection')}
              aria-pressed={searchInSelection}
              disabled={!searchInSelection && !hasSelectionScope}
              title={
                searchInSelection
                  ? t('findBar.disableSelectionScope')
                  : hasSelectionScope
                    ? t('findBar.enableSelectionScope')
                    : t('findBar.selectTextFirst')
              }
              className={toggleBtn(searchInSelection)}
              onClick={() => onToggleSearchInSelection?.(!searchInSelection)}
            >
              <TextSelect className="size-3.5" strokeWidth={1.75} />
            </button>
          ) : null}
        </div>

        <span
          data-slot="floating-find-count"
          role="status"
          aria-live="polite"
          className={cn(
            'min-w-[52px] shrink-0 px-1 text-right font-mono text-[11px] tabular',
            hasError || noResults ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {countLabel}
        </span>

        <button
          type="button"
          data-slot="floating-find-prev"
          aria-label={t('findBar.prevMatchAria')}
          title={t('findBar.prevMatchTitle')}
          disabled={!canNavigate}
          className={iconBtn}
          onClick={onPrev}
        >
          <ArrowUp className="size-3.5" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          data-slot="floating-find-next"
          aria-label={t('findBar.nextMatchAria')}
          title={t('findBar.nextMatchTitle')}
          disabled={!canNavigate}
          className={iconBtn}
          onClick={onNext}
        >
          <ArrowDown className="size-3.5" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          data-slot="floating-find-close"
          aria-label={t('findBar.closeAria')}
          title={t('findBar.closeTitle')}
          className={iconBtn}
          onClick={onClose}
        >
          <X className="size-3.5" strokeWidth={1.75} />
        </button>
      </div>

      {/* 第二行：替换输入框 + 替换当前项 + 全部替换（仅可编辑源码且展开时渲染） */}
      {showReplaceRow ? (
        <div data-slot="floating-find-replace-row" className="flex items-center gap-1 pl-7">
          <div className="flex min-w-[156px] flex-1 items-center rounded-md border border-input bg-background px-1.5 py-0.5 focus-within:border-primary/60 focus-within:ring-1 focus-within:ring-primary/25">
            <input
              ref={replaceInputRef}
              type="text"
              data-slot="floating-replace-input"
              aria-label={t('findBar.replaceInputAria')}
              placeholder={t('findBar.replacePlaceholder')}
              value={replacement}
              onChange={(event) => onReplacementChange?.(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'Enter') {
                  event.preventDefault();
                  event.stopPropagation();
                  if (!canExecuteReplace) return;
                  if (event.metaKey || event.ctrlKey) {
                    onReplaceAll?.();
                  } else {
                    onReplaceCurrent?.();
                  }
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  onClose();
                }
              }}
              className="h-5 min-w-0 flex-1 bg-transparent font-mono text-[12px] text-foreground outline-none placeholder:text-muted-foreground/75 select-text"
            />
          </div>
          <button
            type="button"
            data-slot="floating-replace-current-btn"
            aria-label={t('findBar.replaceCurrentAria')}
            title={
              hasError
                ? error ?? t('findBar.regexInvalidTooltip')
                : totalMatches === 0
                  ? t('findBar.noMatchesToReplace')
                  : t('findBar.replaceCurrentTitle')
            }
            disabled={!canExecuteReplace}
            className={iconBtn}
            onClick={() => onReplaceCurrent?.()}
          >
            <Replace className="size-3.5" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            data-slot="floating-replace-all-btn"
            aria-label={t('findBar.replaceAllAria')}
            title={
              hasError
                ? error ?? t('findBar.regexInvalidTooltip')
                : totalMatches === 0
                  ? t('findBar.noMatchesToReplace')
                  : searchInSelection
                    ? t('findBar.replaceAllInSelectionTitle')
                    : t('findBar.replaceAllInFileTitle')
            }
            disabled={!canExecuteReplace}
            className={iconBtn}
            onClick={() => onReplaceAll?.()}
          >
            <ReplaceAll className="size-3.5" strokeWidth={1.75} />
          </button>
        </div>
      ) : null}

      {/* 正则语法错误内联提示 */}
      {hasError ? (
        <div
          data-slot="floating-find-error"
          role="alert"
          className="rounded-sm bg-destructive/10 px-2 py-1 text-[11px] text-destructive select-text"
        >
          {error}
        </div>
      ) : null}
    </div>
  );
});
FloatingFindBar.displayName = 'FloatingFindBar';

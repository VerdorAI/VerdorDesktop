/**
 * `[Renderer]` GitHub 风格行内限定词语法高亮与下拉智能补全搜索框组件（`kind: "search", mode: "qualifier"`）。
 *
 * @remarks
 * 承接 `design/0078` 与 `spec/0005` / `spec/0007` / `spec/0008`：
 * - 行内限定词值与 `@me` 实时以幽篁语义色（`--verdor-lapis`）高亮呈现，与透明 `<input>` 1:1 光标对齐；
 * - 聚焦或键入时弹出与 GitHub 原生一致的限定词/候选值补全浮层（`z-[var(--z-popover)]`），支持快捷预设、
 *   键盘 `↑`/`↓`/`Tab`/`Enter`/`Esc` 全流程无鼠标筛选；
 * - 自由打字 280ms 防抖同步远端查询，回车、清空、点选预设或完成候选值补全时 0ms 立即提交。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import {
  ArrowUpDown,
  AtSign,
  CheckCircle2,
  CircleDashed,
  Eye,
  FolderGit2,
  GitBranch,
  GitPullRequest,
  Layers,
  LayoutGrid,
  Milestone,
  Play,
  Search,
  Tag,
  User,
  UserCheck,
  Users,
  Workflow,
  X,
  Zap,
} from 'lucide-react';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import {
  applyAutocompleteSuggestion,
  parseQualifierSearchConfig,
  resolveAutocompleteContext,
  tokenizeQualifierDisplay,
  type SearchAutocompleteSuggestion,
} from './sduiQualifierSearch';

// ==============================
// 导出组件属性契约
// ==============================

/** {@link SduiQualifierSearchInput} 组件属性。 */
export interface SduiQualifierSearchInputProps {
  /** 当前绑定的搜索查询值（来自 `state[stateKey]`）。 */
  readonly value: string;
  /** 查询值提交回调（防抖输入或即时动作触发）。 */
  readonly onChange: (nextValue: string) => void;
  /** 已解析的 `ViewNode.propsJson` 配置字典。 */
  readonly props: Record<string, unknown>;
  /** 当前活跃子作用域（例如 `state.root_tab` 的 `'prs'` / `'issues'` / `'commits'`）。 */
  readonly activeScope?: string;
  /** 是否禁用输入。 */
  readonly disabled?: boolean;
  /** 防抖毫秒数（默认 `280`，单测可覆盖为 `0`）。 */
  readonly debounceMs?: number;
}

// ==============================
// 私有图标映射辅助
// ==============================

function renderQualifierIcon(iconName: string | undefined): React.ReactNode {
  const cls = 'size-3.5 shrink-0 text-muted-foreground';
  switch ((iconName ?? '').trim().toLowerCase()) {
    case 'layout-grid':
      return <LayoutGrid className={cls} strokeWidth={1.75} />;
    case 'circle-dashed':
      return <CircleDashed className={cls} strokeWidth={1.75} />;
    case 'user':
      return <User className={cls} strokeWidth={1.75} />;
    case 'user-check':
      return <UserCheck className={cls} strokeWidth={1.75} />;
    case 'users':
      return <Users className={cls} strokeWidth={1.75} />;
    case 'at-sign':
      return <AtSign className={cls} strokeWidth={1.75} />;
    case 'tag':
      return <Tag className={cls} strokeWidth={1.75} />;
    case 'git-pull-request':
      return <GitPullRequest className={cls} strokeWidth={1.75} />;
    case 'eye':
      return <Eye className={cls} strokeWidth={1.75} />;
    case 'check-circle':
      return <CheckCircle2 className={cls} strokeWidth={1.75} />;
    case 'git-branch':
      return <GitBranch className={cls} strokeWidth={1.75} />;
    case 'folder-git-2':
      return <FolderGit2 className={cls} strokeWidth={1.75} />;
    case 'milestone':
      return <Milestone className={cls} strokeWidth={1.75} />;
    case 'workflow':
      return <Workflow className={cls} strokeWidth={1.75} />;
    case 'zap':
      return <Zap className={cls} strokeWidth={1.75} />;
    case 'play':
      return <Play className={cls} strokeWidth={1.75} />;
    case 'layers':
      return <Layers className={cls} strokeWidth={1.75} />;
    case 'arrow-up-down':
      return <ArrowUpDown className={cls} strokeWidth={1.75} />;
    default:
      return <Search className={cls} strokeWidth={1.75} />;
  }
}

// ==============================
// 导出结构化限定词搜索框组件
// ==============================

/**
 * `[Renderer]` 渲染 GitHub 风格行内语法高亮与智能补全搜索输入原语。
 */
export const SduiQualifierSearchInput: React.FC<SduiQualifierSearchInputProps> = ({
  value,
  onChange,
  props,
  activeScope,
  disabled = false,
  debounceMs = 280,
}) => {
  const { t } = useAppTranslation('rightSide');
  const config = React.useMemo(() => parseQualifierSearchConfig(props), [props]);

  const [draft, setDraft] = React.useState(value);
  const [cursorPos, setCursorPos] = React.useState(value.length);
  const [open, setOpen] = React.useState(false);
  const [activeIndex, setActiveIndex] = React.useState(-1);
  const [scrollLeft, setScrollLeft] = React.useState(0);

  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const debounceTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastCommittedRef = React.useRef(value);

  // 外部状态变更（例如空态快捷按钮切换查询条件）同步更新输入框本地草稿。
  React.useEffect(() => {
    if (value !== lastCommittedRef.current) {
      lastCommittedRef.current = value;
      setDraft(value);
      setCursorPos(value.length);
    }
  }, [value]);

  React.useEffect(() => {
    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    };
  }, []);

  // 点击浮层外部自动收起补全菜单。
  React.useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [open]);

  const flushCommit = React.useCallback(
    (nextVal: string) => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (nextVal !== lastCommittedRef.current) {
        lastCommittedRef.current = nextVal;
        onChange(nextVal);
      }
    },
    [onChange],
  );

  const scheduleCommit = React.useCallback(
    (nextVal: string) => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (debounceMs <= 0) {
        flushCommit(nextVal);
        return;
      }
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null;
        if (nextVal !== lastCommittedRef.current) {
          lastCommittedRef.current = nextVal;
          onChange(nextVal);
        }
      }, debounceMs);
    },
    [debounceMs, flushCommit, onChange],
  );

  const displaySegments = React.useMemo(() => tokenizeQualifierDisplay(draft), [draft]);
  const autocomplete = React.useMemo(
    () => resolveAutocompleteContext(draft, cursorPos, config, activeScope),
    [activeScope, config, cursorPos, draft],
  );

  // 候选项变化时重置键盘高亮游标，防止越界。
  React.useEffect(() => {
    setActiveIndex(-1);
  }, [autocomplete.mode, autocomplete.activeQualifierKey, autocomplete.suggestions.length]);

  const applySuggestion = React.useCallback(
    (suggestion: SearchAutocompleteSuggestion) => {
      const applied = applyAutocompleteSuggestion(
        draft,
        autocomplete.tokenStart,
        autocomplete.tokenEnd,
        suggestion,
      );
      setDraft(applied.nextValue);
      setCursorPos(applied.nextCursor);
      setActiveIndex(-1);
      setOpen(applied.keepOpen);
      if (!applied.keepOpen) {
        flushCommit(applied.nextValue.trim());
      }
      queueMicrotask(() => {
        const el = inputRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(applied.nextCursor, applied.nextCursor);
          setScrollLeft(el.scrollLeft);
        }
      });
    },
    [autocomplete.tokenEnd, autocomplete.tokenStart, draft, flushCommit],
  );

  const applyPreset = React.useCallback(
    (presetQuery: string) => {
      setDraft(presetQuery);
      setCursorPos(presetQuery.length);
      setOpen(false);
      setActiveIndex(-1);
      flushCommit(presetQuery);
    },
    [flushCommit],
  );

  const handleClear = React.useCallback(() => {
    setDraft('');
    setCursorPos(0);
    setActiveIndex(-1);
    flushCommit('');
    inputRef.current?.focus();
  }, [flushCommit]);

  const handleInputChange = React.useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const nextVal = e.target.value;
      const nextCursor = e.target.selectionStart ?? nextVal.length;
      setDraft(nextVal);
      setCursorPos(nextCursor);
      setScrollLeft(e.target.scrollLeft);
      setOpen(true);
      scheduleCommit(nextVal);
    },
    [scheduleCommit],
  );

  const syncCursor = React.useCallback((e: React.SyntheticEvent<HTMLInputElement>) => {
    const el = e.currentTarget;
    setCursorPos(el.selectionStart ?? el.value.length);
    setScrollLeft(el.scrollLeft);
  }, []);

  const handleKeyDown = React.useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      // 中文/日文输入法组合选词期间禁止劫持方向键、回车与 Esc。
      if (e.nativeEvent.isComposing || e.keyCode === 229) {
        return;
      }
      const count = autocomplete.suggestions.length;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (!open) {
          setOpen(true);
          setActiveIndex(count > 0 ? 0 : -1);
          return;
        }
        if (count > 0) {
          setActiveIndex((prev) => (prev < 0 ? 0 : (prev + 1) % count));
        }
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (open && count > 0) {
          setActiveIndex((prev) => (prev <= 0 ? count - 1 : prev - 1));
        }
        return;
      }
      if (e.key === 'Tab' && open && count > 0) {
        e.preventDefault();
        const target = autocomplete.suggestions[activeIndex >= 0 ? activeIndex : 0];
        if (target) applySuggestion(target);
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (open && activeIndex >= 0 && activeIndex < count) {
          applySuggestion(autocomplete.suggestions[activeIndex]);
          return;
        }
        setOpen(false);
        flushCommit(draft.trim());
        return;
      }
      if (e.key === 'Escape') {
        if (open) {
          e.preventDefault();
          setOpen(false);
        }
      }
    },
    [activeIndex, applySuggestion, autocomplete.suggestions, draft, flushCommit, open],
  );

  const sectionHeading =
    autocomplete.mode === 'values' && autocomplete.activeQualifierKey
      ? t('sdui.qualifierSearch.valuesHeading', { key: `${autocomplete.activeQualifierKey}:` })
      : autocomplete.mode === 'mentions'
        ? t('sdui.qualifierSearch.mentionsHeading')
        : t('sdui.qualifierSearch.qualifiersHeading');

  const showPresets = autocomplete.presets.length > 0;

  return (
    <div
      ref={containerRef}
      data-slot="sdui-qualifier-search"
      className="relative w-full min-w-0"
    >
      {/* 行内语法高亮搜索输入框 */}
      <div
        className={cn(
          'relative flex h-8 w-full items-center rounded-md border border-input bg-background px-2 tx-fast focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/25',
          disabled && 'opacity-50 pointer-events-none',
        )}
      >
        <Search
          className="mr-1.5 size-3.5 shrink-0 text-muted-foreground"
          strokeWidth={1.75}
          aria-hidden="true"
        />

        <div className="relative h-full min-w-0 flex-1 overflow-hidden">
          {/* 1:1 光标对齐语法高亮底层 */}
          <div
            data-slot="sdui-qualifier-highlight-mirror"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex items-center overflow-hidden font-mono text-[12px] leading-[30px] whitespace-pre select-none"
          >
            <div style={{ transform: `translateX(${-scrollLeft}px)` }}>
              {displaySegments.map((seg, idx) => {
                if (seg.kind === 'whitespace') {
                  return <span key={idx}>{seg.text}</span>;
                }
                if (seg.kind === 'qualifier') {
                  return (
                    <span key={idx} data-qualifier-token="true">
                      <span className="text-muted-foreground">{seg.prefix}</span>
                      {seg.value ? (
                        <span className="rounded-xs bg-[var(--verdor-lapis)]/20 text-[var(--verdor-lapis)]">
                          {seg.value}
                        </span>
                      ) : null}
                    </span>
                  );
                }
                if (seg.kind === 'mention') {
                  return (
                    <span
                      key={idx}
                      data-mention-token="true"
                      className="rounded-xs bg-[var(--verdor-lapis)]/20 text-[var(--verdor-lapis)]"
                    >
                      {seg.text}
                    </span>
                  );
                }
                return (
                  <span key={idx} className="text-foreground">
                    {seg.text}
                  </span>
                );
              })}
            </div>
          </div>

          {/* 原生透明文本前景输入层（保留原生光标、IME、选区与复制粘贴） */}
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded={open}
            aria-autocomplete="list"
            disabled={disabled}
            value={draft}
            placeholder={config.placeholder}
            spellCheck={false}
            autoComplete="off"
            onFocus={(e) => {
              syncCursor(e);
              setOpen(true);
            }}
            onChange={handleInputChange}
            onClick={syncCursor}
            onKeyUp={syncCursor}
            onScroll={(e) => setScrollLeft(e.currentTarget.scrollLeft)}
            onKeyDown={handleKeyDown}
            className="relative z-[1] h-full w-full bg-transparent font-mono text-[12px] leading-[30px] text-transparent caret-foreground placeholder:font-sans placeholder:text-muted-foreground/75 selection:bg-primary/25 outline-none select-text"
          />
        </div>

        {draft ? (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleClear}
            aria-label={t('sdui.qualifierSearch.clearAria')}
            className="ml-1 inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            <X className="size-3" strokeWidth={1.85} />
          </button>
        ) : null}
      </div>

      {/* GitHub 风格下拉限定词与快捷筛选补全浮层 */}
      {open && !disabled ? (
        <div
          role="listbox"
          data-slot="sdui-qualifier-popover"
          className="absolute top-full right-0 left-0 z-[var(--z-popover)] mt-1 overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-md select-none"
        >
          {showPresets ? (
            <div className="border-b border-border/60 px-2 py-1.5">
              <div className="mb-1 text-[10px] font-medium text-muted-foreground">
                {t('sdui.qualifierSearch.presetsHeading')}
              </div>
              <div className="flex flex-wrap gap-1">
                {autocomplete.presets.map((preset) => {
                  const isActivePreset = draft.trim().toLowerCase() === preset.query.trim().toLowerCase();
                  return (
                    <button
                      key={`${preset.label}-${preset.query}`}
                      type="button"
                      data-sdui-search-preset={preset.query}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => applyPreset(preset.query)}
                      className={cn(
                        'inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] tx-fast cursor-pointer',
                        isActivePreset
                          ? 'border-primary/60 bg-accent font-medium text-foreground'
                          : 'border-border/70 bg-card/60 text-muted-foreground hover:bg-accent hover:text-foreground',
                      )}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div className="px-2.5 pt-1.5 pb-0.5 text-[10px] font-medium text-muted-foreground">
            {sectionHeading}
          </div>

          <div className="max-h-[240px] overflow-y-auto p-1">
            {autocomplete.suggestions.length === 0 ? (
              <div className="px-2 py-2.5 text-center text-[11.5px] text-muted-foreground">
                {t('sdui.qualifierSearch.noSuggestions')}
              </div>
            ) : (
              autocomplete.suggestions.map((item, idx) => {
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    data-sdui-search-option={item.id}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => applySuggestion(item)}
                    className={cn(
                      'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left tx-fast cursor-pointer',
                      isActive ? 'bg-accent text-foreground' : 'text-foreground/90 hover:bg-accent/70',
                    )}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      {renderQualifierIcon(item.icon)}
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[12px] font-medium leading-tight">
                          {item.label}
                        </div>
                        {item.description ? (
                          <div className="truncate text-[10.5px] text-muted-foreground">
                            {item.description}
                          </div>
                        ) : null}
                      </div>
                    </div>
                    {item.keyHint ? (
                      <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground/85">
                        {item.keyHint}
                      </span>
                    ) : null}
                  </button>
                );
              })
            )}
          </div>

          <div className="border-t border-border/50 bg-muted/25 px-2.5 py-1 text-[10px] text-muted-foreground/80">
            {t('sdui.qualifierSearch.keyboardHint')}
          </div>
        </div>
      ) : null}
    </div>
  );
};

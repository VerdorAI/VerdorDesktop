/**
 * `[Renderer]` 全套 Lucide 线性图标可搜索挑选器（`design/0082`）。
 *
 * @remarks
 * - 零业务 Store 耦合，支持检索并按需渲染全套 `2,465` 枚 Lucide 图标；
 * - 默认优先渲染 Tier 1 精选高频图标并分批加载全库，避免一次性挂载数千个 SVG DOM 节点；
 * - 100% 语义 Token 样式与可访问性按钮标注，遵循 `spec/0008` 与 `spec/0015`。
 */

import * as React from 'react';
import { Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  POPULAR_LUCIDE_ICON_IDS,
  TagLucideIcon,
  filterLucideIconNames,
  loadAllLucideIconNames,
  normalizeTagIconName,
} from './tag-registry';

// ==============================
// 导出属性契约与全套 Lucide 图标挑选器
// ==============================

const DEFAULT_PAGE_SIZE = 72;

/** {@link LucideIconPicker} 组件输入属性。 */
export interface LucideIconPickerProps {
  /** 当前选中的 Lucide kebab-case 图标短名。 */
  readonly value: string;
  /** 选中某个图标时的回调。 */
  readonly onChange: (iconName: string) => void;
  /** 是否以紧凑网格呈现（适用于内联微表单）。 */
  readonly compact?: boolean;
  /** 搜索框占位文案。 */
  readonly placeholder?: string;
  /** 是否禁用交互。 */
  readonly disabled?: boolean;
  /** 可选外部容器类名。 */
  readonly className?: string;
  /** 稳定测试标记。 */
  readonly dataSlot?: string;
}

/**
 * `[Renderer]` 全套 Lucide 图标搜索与挑选器（支持中英文检索与分页浏览）。
 */
export const LucideIconPicker: React.FC<LucideIconPickerProps> = ({
  value,
  onChange,
  compact = false,
  placeholder = '搜索全部 Lucide 图标（如 bug、rocket、数据库、火箭）…',
  disabled = false,
  className,
  dataSlot = 'lucide-icon-picker',
}) => {
  const activeIcon = normalizeTagIconName(value);
  const [query, setQuery] = React.useState('');
  const [catalog, setCatalog] = React.useState<readonly string[]>(POPULAR_LUCIDE_ICON_IDS);
  const [catalogLoaded, setCatalogLoaded] = React.useState(false);
  const [visibleCount, setVisibleCount] = React.useState(compact ? 48 : DEFAULT_PAGE_SIZE);
  const [hoveredName, setHoveredName] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    void loadAllLucideIconNames().then((names) => {
      if (cancelled) return;
      if (names.length > 0) {
        setCatalog(names);
      }
      setCatalogLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    setVisibleCount(compact ? 48 : DEFAULT_PAGE_SIZE);
  }, [query, compact]);

  const filteredIds = React.useMemo(
    () => filterLucideIconNames(catalog, query),
    [catalog, query],
  );

  const visibleIds = React.useMemo(
    () => filteredIds.slice(0, visibleCount),
    [filteredIds, visibleCount],
  );

  const remainingCount = Math.max(0, filteredIds.length - visibleIds.length);
  const previewIconName = hoveredName ?? activeIcon;

  return (
    <div
      data-slot={dataSlot}
      className={cn(
        'rounded-lg border border-border/75 bg-background/60 p-2',
        disabled && 'pointer-events-none opacity-60',
        className,
      )}
    >
      {/* 顶部搜索框与总量指示 */}
      <div className="mb-2 flex items-center gap-1.5">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <input
            type="text"
            value={query}
            disabled={disabled}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={placeholder}
            aria-label="搜索 Lucide 图标"
            data-slot="lucide-icon-picker-search"
            className="h-8 w-full select-text rounded-md border border-input bg-background pr-7 pl-8 text-[12px] text-foreground placeholder:text-muted-foreground/75 tx-fast focus:border-primary focus:outline-none"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="清空图标搜索"
              className="absolute top-1/2 right-1.5 inline-flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-sm text-muted-foreground tx-fast hover:bg-muted hover:text-foreground"
            >
              <X className="size-3" strokeWidth={2} aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <span
          data-slot="lucide-icon-picker-count"
          className="shrink-0 rounded-md bg-muted/70 px-2 py-1 text-[11px] tabular-nums text-muted-foreground"
        >
          {catalogLoaded ? `${filteredIds.length}` : `${POPULAR_LUCIDE_ICON_IDS.length}+`}
        </span>
      </div>

      {/* 图标网格滚动区 */}
      {visibleIds.length === 0 ? (
        <div className="flex h-28 flex-col items-center justify-center gap-1 text-center text-[12px] text-muted-foreground">
          <span>未找到匹配的图标</span>
          <span className="text-[11px] text-muted-foreground/80">
            可尝试英文短名（如 rocket、database、sparkles）
          </span>
        </div>
      ) : (
        <div
          data-slot="lucide-icon-picker-grid"
          className={cn(
            'grid gap-1 overflow-y-auto pr-0.5',
            compact ? 'max-h-[144px] grid-cols-8' : 'max-h-[212px] grid-cols-9',
          )}
        >
          {visibleIds.map((iconId) => {
            const isSelected = activeIcon === iconId;
            return (
              <button
                key={iconId}
                type="button"
                disabled={disabled}
                title={iconId}
                aria-label={iconId}
                aria-pressed={isSelected}
                data-slot="lucide-icon-picker-item"
                data-icon-id={iconId}
                onMouseEnter={() => setHoveredName(iconId)}
                onMouseLeave={() => setHoveredName(null)}
                onClick={() => onChange(iconId)}
                className={cn(
                  'inline-flex h-8 w-full cursor-pointer items-center justify-center rounded-md border tx-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  isSelected
                    ? 'border-emphasis bg-emphasis/14 text-emphasis shadow-xs'
                    : 'border-transparent bg-transparent text-muted-foreground hover:border-border/70 hover:bg-muted/70 hover:text-foreground',
                )}
              >
                <TagLucideIcon
                  name={iconId}
                  className="size-4"
                  strokeWidth={isSelected ? 2 : 1.75}
                  aria-hidden="true"
                />
              </button>
            );
          })}
        </div>
      )}

      {/* 底部当前聚焦图标短名与分页加载更多 */}
      <div className="mt-2 flex items-center justify-between gap-2 border-t border-border/50 pt-1.5 text-[11px] text-muted-foreground">
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <TagLucideIcon
            name={previewIconName}
            className="size-3.5 shrink-0 text-foreground"
            strokeWidth={1.8}
            aria-hidden="true"
          />
          <code className="truncate font-mono text-[11px] text-foreground/85">
            {previewIconName}
          </code>
        </span>

        {remainingCount > 0 ? (
          <button
            type="button"
            disabled={disabled}
            data-slot="lucide-icon-picker-more"
            onClick={() => setVisibleCount((prev) => prev + DEFAULT_PAGE_SIZE)}
            className="shrink-0 cursor-pointer rounded-md px-2 py-0.5 text-[11px] font-medium text-emphasis tx-fast hover:bg-emphasis/10"
          >
            加载更多（余 {remainingCount}）
          </button>
        ) : (
          <span className="shrink-0 text-[10.5px] text-muted-foreground/75">
            {query ? '已展示全部匹配' : '全套 Lucide'}
          </span>
        )}
      </div>
    </div>
  );
};

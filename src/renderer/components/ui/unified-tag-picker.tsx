/**
 * `[Renderer]` 全局统一标签多选与内联新建原语（`UnifiedTagPicker`，`design/0082`）。
 *
 * @remarks
 * - 零业务 Store 耦合，纯 Props + 回调驱动，供单项目详情、添加项目弹窗等复用；
 * - 严格禁止弹窗套弹窗：点击「+ 新建标签」在原位展开轻量内联微表单（含实时预览、
 *   全套 Lucide 可搜索挑选器与 6 档纸墨语义色点），保存后自动选中并回传给父组件。
 */

import * as React from 'react';
import { ArrowUpRight, Check, ChevronDown, ChevronUp, Plus, Search } from 'lucide-react';
import type { SessionTagDefinition__Output } from '@shared/types/index';
import { cn } from '@/lib/utils';
import { LucideIconPicker } from './lucide-icon-picker';
import { TagPill } from './tag-pill';
import {
  DEFAULT_TAG_ICON,
  TAG_COLOR_OPTIONS,
  TAG_ICON_OPTIONS,
  TagLucideIcon,
  type TagColorToken,
} from './tag-registry';

// ==============================
// 导出属性契约与统一标签选择器组件
// ==============================

/** 新建标签表单提交载荷。 */
export interface UnifiedTagCreatePayload {
  readonly name: string;
  readonly icon: string;
  readonly colorToken: TagColorToken;
}

/** {@link UnifiedTagPicker} 组件输入属性。 */
export interface UnifiedTagPickerProps {
  /** 全软件全局标签定义列表。 */
  readonly tagDefinitions: readonly SessionTagDefinition__Output[];
  /** 当前已选中的全局标签 `tagId` 列表。 */
  readonly selectedTagIds: readonly string[];
  /** 选中标签 `tagId` 变更回调。 */
  readonly onChange: (nextTagIds: string[]) => void;
  /** 可选原地新建全局标签回调；传入后展示「+ 新建标签」内联微表单。 */
  readonly onCreateTag?: (payload: UnifiedTagCreatePayload) => Promise<SessionTagDefinition__Output>;
  /** 可选「管理全部标签 ↗」跳转回调。 */
  readonly onManageAllTags?: () => void;
  /** 最多允许勾选的标签数量（项目默认 `12`，对话默认 `8`）。 */
  readonly maxTags?: number;
  /** 禁用全部交互。 */
  readonly disabled?: boolean;
  /** 搜索占位符。 */
  readonly searchPlaceholder?: string;
  /** 外部容器类名。 */
  readonly className?: string;
  /** 稳定测试标记。 */
  readonly dataSlot?: string;
}

const MAX_TAG_NAME_RUNES = 16;

function runeLength(str: string): number {
  return Array.from(str).length;
}

/**
 * `[Renderer]` 全软件统一标签多选与内联新建原语。
 */
export const UnifiedTagPicker: React.FC<UnifiedTagPickerProps> = ({
  tagDefinitions,
  selectedTagIds,
  onChange,
  onCreateTag,
  onManageAllTags,
  maxTags = 12,
  disabled = false,
  searchPlaceholder = '搜索或筛选标签…',
  className,
  dataSlot = 'unified-tag-picker',
}) => {
  const [query, setQuery] = React.useState('');
  const [creating, setCreating] = React.useState(false);
  const [draftName, setDraftName] = React.useState('');
  const [draftIcon, setDraftIcon] = React.useState<string>(DEFAULT_TAG_ICON);
  const [draftColor, setDraftColor] = React.useState<TagColorToken>('bamboo');
  const [showAllIcons, setShowAllIcons] = React.useState(false);
  const [submittingCreate, setSubmittingCreate] = React.useState(false);
  const [createError, setCreateError] = React.useState<string | null>(null);

  const defById = React.useMemo(() => {
    const map = new Map<string, SessionTagDefinition__Output>();
    for (const def of tagDefinitions) {
      map.set(def.tagId, def);
    }
    return map;
  }, [tagDefinitions]);

  const selectedSet = React.useMemo(() => new Set(selectedTagIds), [selectedTagIds]);
  const selectedDefs = React.useMemo(
    () =>
      selectedTagIds
        .map((id) => defById.get(id))
        .filter((item): item is SessionTagDefinition__Output => Boolean(item)),
    [defById, selectedTagIds],
  );

  const filteredDefs = React.useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return tagDefinitions;
    return tagDefinitions.filter((def) => def.name.toLowerCase().includes(trimmed));
  }, [query, tagDefinitions]);

  const atLimit = selectedTagIds.length >= maxTags;

  const toggleTagId = React.useCallback(
    (tagId: string) => {
      if (disabled) return;
      if (selectedSet.has(tagId)) {
        onChange(selectedTagIds.filter((id) => id !== tagId));
        return;
      }
      if (selectedTagIds.length >= maxTags) return;
      onChange([...selectedTagIds, tagId]);
    },
    [disabled, maxTags, onChange, selectedSet, selectedTagIds],
  );

  const resetCreateForm = React.useCallback(() => {
    setDraftName('');
    setDraftIcon(DEFAULT_TAG_ICON);
    setDraftColor('bamboo');
    setShowAllIcons(false);
    setCreateError(null);
    setCreating(false);
  }, []);

  const handleSubmitCreate = React.useCallback(
    async (event?: React.FormEvent) => {
      event?.preventDefault();
      if (!onCreateTag || submittingCreate || disabled) return;
      const trimmed = draftName.trim();
      if (!trimmed) {
        setCreateError('请输入标签名称');
        return;
      }
      if (runeLength(trimmed) > MAX_TAG_NAME_RUNES) {
        setCreateError(`名称不超过 ${MAX_TAG_NAME_RUNES} 个字符`);
        return;
      }
      const lower = trimmed.toLowerCase();
      if (tagDefinitions.some((def) => def.name.trim().toLowerCase() === lower)) {
        setCreateError(`标签「${trimmed}」已存在`);
        return;
      }

      setSubmittingCreate(true);
      setCreateError(null);
      try {
        const created = await onCreateTag({
          name: trimmed,
          icon: draftIcon,
          colorToken: draftColor,
        });
        if (!selectedSet.has(created.tagId) && selectedTagIds.length < maxTags) {
          onChange([...selectedTagIds, created.tagId]);
        }
        resetCreateForm();
      } catch (err) {
        setCreateError(err instanceof Error ? err.message : '创建标签失败');
      } finally {
        setSubmittingCreate(false);
      }
    },
    [
      disabled,
      draftColor,
      draftIcon,
      draftName,
      maxTags,
      onChange,
      onCreateTag,
      resetCreateForm,
      selectedSet,
      selectedTagIds,
      submittingCreate,
      tagDefinitions,
    ],
  );

  return (
    <div data-slot={dataSlot} className={cn('space-y-2.5', className)}>
      {/* 顶部已选胶囊与上限/管理跳转 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {selectedDefs.length > 0 ? (
            selectedDefs.map((def) => (
              <TagPill
                key={def.tagId}
                name={def.name}
                icon={def.icon}
                colorToken={def.colorToken}
                size="md"
                disabled={disabled}
                onRemove={() => toggleTagId(def.tagId)}
              />
            ))
          ) : (
            <span className="text-[12px] text-muted-foreground">尚未选择标签</span>
          )}
        </div>
        <div className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
          <span className="tabular-nums">
            {selectedTagIds.length} / {maxTags}
          </span>
          {onManageAllTags ? (
            <button
              type="button"
              disabled={disabled}
              onClick={onManageAllTags}
              data-slot="unified-tag-picker-manage-link"
              className="inline-flex cursor-pointer items-center gap-0.5 font-medium text-emphasis tx-fast hover:underline disabled:pointer-events-none disabled:opacity-50"
            >
              <span>管理全部标签</span>
              <ArrowUpRight className="size-3" strokeWidth={2} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      {/* 搜索过滤与可选标签矩阵 */}
      <div className="rounded-lg border border-border/75 bg-card/45 p-2.5">
        <div className="mb-2 flex items-center gap-2">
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
              placeholder={searchPlaceholder}
              aria-label="筛选已有全局标签"
              className="h-8 w-full select-text rounded-md border border-input bg-background pr-2.5 pl-8 text-[12px] text-foreground placeholder:text-muted-foreground/75 tx-fast focus:border-primary focus:outline-none"
            />
          </div>
          {onCreateTag ? (
            <button
              type="button"
              disabled={disabled}
              data-slot="unified-tag-picker-new-btn"
              onClick={() => {
                if (!creating && query.trim() && !draftName.trim()) {
                  setDraftName(query.trim().slice(0, MAX_TAG_NAME_RUNES));
                }
                setCreating((prev) => !prev);
                setCreateError(null);
              }}
              className={cn(
                'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2.5 text-[12px] font-medium tx-fast',
                creating
                  ? 'border-emphasis/40 bg-emphasis/10 text-emphasis'
                  : 'border-border/80 bg-background text-foreground hover:bg-muted/70',
              )}
            >
              <Plus className="size-3.5" strokeWidth={2} aria-hidden="true" />
              <span>新建标签</span>
            </button>
          ) : null}
        </div>

        {/* 已有全局标签网格 */}
        {filteredDefs.length > 0 ? (
          <div
            data-slot="unified-tag-picker-list"
            className="flex max-h-[144px] flex-wrap gap-1.5 overflow-y-auto py-0.5"
          >
            {filteredDefs.map((def) => {
              const isSelected = selectedSet.has(def.tagId);
              const blocked = !isSelected && atLimit;
              return (
                <button
                  key={def.tagId}
                  type="button"
                  disabled={disabled || blocked}
                  aria-pressed={isSelected}
                  data-slot="unified-tag-picker-option"
                  data-tag-id={def.tagId}
                  onClick={() => toggleTagId(def.tagId)}
                  className={cn(
                    'inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border px-2 text-[12px] tx-fast',
                    isSelected
                      ? 'border-emphasis/60 bg-emphasis/10 text-foreground'
                      : 'border-border/70 bg-background/80 text-muted-foreground hover:border-border hover:bg-muted/60 hover:text-foreground',
                    blocked && 'cursor-not-allowed opacity-45',
                  )}
                >
                  <TagPill
                    name={def.name}
                    icon={def.icon}
                    colorToken={def.colorToken}
                    size="sm"
                    className="pointer-events-none"
                  />
                  {isSelected ? (
                    <Check className="size-3 text-emphasis" strokeWidth={2.25} aria-hidden="true" />
                  ) : null}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="py-3 text-center text-[12px] text-muted-foreground">
            {tagDefinitions.length === 0 ? '尚未创建全局标签' : '没有匹配的标签'}
          </div>
        )}

        {/* 原地展开内联新建标签微表单（严禁弹窗套弹窗） */}
        {creating && onCreateTag ? (
          <div
            data-slot="unified-tag-picker-inline-create"
            className="mt-2.5 space-y-2.5 border-t border-border/65 pt-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-foreground">新建全局标签</span>
              <TagPill
                name={draftName.trim() || '标签预览'}
                icon={draftIcon}
                colorToken={draftColor}
                size="sm"
              />
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={draftName}
                maxLength={MAX_TAG_NAME_RUNES * 2}
                disabled={submittingCreate}
                onChange={(event) => {
                  setDraftName(event.target.value);
                  if (createError) setCreateError(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    void handleSubmitCreate();
                  }
                }}
                placeholder="输入标签名（1–16 字）"
                aria-label="新标签名称"
                data-slot="unified-tag-picker-create-name"
                className="h-8 min-w-0 flex-1 select-text rounded-md border border-input bg-background px-2.5 text-[12.5px] text-foreground placeholder:text-muted-foreground/75 tx-fast focus:border-primary focus:outline-none"
              />
              {/* 6 档纸墨语义色点 */}
              <div className="flex items-center gap-1" role="radiogroup" aria-label="标签色系">
                {TAG_COLOR_OPTIONS.map((opt) => {
                  const selected = draftColor === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={submittingCreate}
                      aria-label={opt.label}
                      aria-checked={selected}
                      role="radio"
                      onClick={() => setDraftColor(opt.id)}
                      className={cn(
                        'inline-flex size-6 cursor-pointer items-center justify-center rounded-full border tx-fast',
                        selected
                          ? 'border-emphasis bg-emphasis/10'
                          : 'border-transparent hover:bg-muted',
                      )}
                    >
                      <span
                        className="size-3 rounded-full"
                        style={{ backgroundColor: opt.swatchVar }}
                      />
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 高频快捷图标行 + 展开全套 Lucide 搜索 */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1">
                  {TAG_ICON_OPTIONS.map((opt) => {
                    const selected = draftIcon === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={submittingCreate}
                        title={opt.id}
                        aria-label={opt.id}
                        aria-pressed={selected}
                        onClick={() => setDraftIcon(opt.id)}
                        className={cn(
                          'inline-flex size-7 cursor-pointer items-center justify-center rounded-md border tx-fast',
                          selected
                            ? 'border-emphasis bg-emphasis/14 text-emphasis'
                            : 'border-transparent text-muted-foreground hover:bg-muted hover:text-foreground',
                        )}
                      >
                        <TagLucideIcon name={opt.id} className="size-3.5" strokeWidth={1.85} />
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  disabled={submittingCreate}
                  onClick={() => setShowAllIcons((prev) => !prev)}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-medium text-emphasis tx-fast hover:bg-emphasis/10"
                >
                  <span>{showAllIcons ? '收起图标库' : '更多图标'}</span>
                  {showAllIcons ? (
                    <ChevronUp className="size-3" strokeWidth={2} aria-hidden="true" />
                  ) : (
                    <ChevronDown className="size-3" strokeWidth={2} aria-hidden="true" />
                  )}
                </button>
              </div>

              {showAllIcons ? (
                <LucideIconPicker
                  compact
                  value={draftIcon}
                  disabled={submittingCreate}
                  onChange={(iconName) => setDraftIcon(iconName)}
                />
              ) : null}
            </div>

            {createError ? (
              <p className="text-[11.5px] text-destructive" role="alert">
                {createError}
              </p>
            ) : null}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={submittingCreate}
                onClick={resetCreateForm}
                className="inline-flex h-7 cursor-pointer items-center rounded-md px-2.5 text-[12px] text-muted-foreground tx-fast hover:bg-muted hover:text-foreground"
              >
                取消
              </button>
              <button
                type="button"
                disabled={submittingCreate || !draftName.trim()}
                data-slot="unified-tag-picker-create-submit"
                onClick={() => void handleSubmitCreate()}
                className="inline-flex h-7 cursor-pointer items-center rounded-md bg-primary px-3 text-[12px] font-medium text-primary-foreground tx-fast hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submittingCreate ? '创建中…' : '创建并选中'}
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
};

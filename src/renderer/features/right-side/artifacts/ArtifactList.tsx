/**
 * `[Renderer]` 右侧「产物」工作台列表、轻量筛选、未读圆点与上下文菜单组件（`design/0071`）。
 *
 * @remarks
 * 严格遵循 `spec/0007`（自然中文类型名称、零实现黑话）、`spec/0008`（语义 Token、连贯 Hover 滑板、
 * 默认 `select-none` 壳体）与 `spec/0020`（80ms 流式落笔柔和动效与三级动效降级）。
 */

import * as React from 'react';
import { m } from 'motion/react';
import {
  CloudOff,
  FileText,
  Globe,
  Laptop,
  Layers,
  Link2,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Puzzle,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type {
  ArtifactHoldStateDto,
  ArtifactSummaryDto,
  ArtifactTypeDescriptorDto,
  ArtifactWritingEventDto,
} from '@shared/types/artifact';
import { SearchFilterInput } from '@/components/common/SearchFilterInput';
import { InlineTitleEditor } from '@/components/ui/inline-title-editor';
import {
  AnchoredContextMenu,
  type ContextMenuActionItem,
} from '@/components/ui/local-file-actions-menu';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { StatusMicroBadge } from '@/components/ui/status-badge';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { formatRelativeTime } from '@/lib/format';
import { resolveEffectiveMotionMode, TRANSITION_INSTANT } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { ActionTooltip } from '@/components/ui/tooltip';
import type { ArtifactListScope, ArtifactWithNodeDto } from '@/stores/artifact.store';
import { useConnectionStore } from '@/stores/connection.store';
import { useUiStore } from '@/stores/ui.store';
import { SheetContentLoading } from '../SheetContentLoading';
import { ArtifactDeviceBadge } from './artifactDeviceHelpers';

// ==============================
// 导出类型与筛选辅助纯函数
// ==============================

/** 列表顶部可见的三段作用域筛选值（回收站通过独立入口按钮进入）。 */
export type ArtifactVisibleScope = Exclude<ArtifactListScope, 'trash'>;

/**
 * {@link ArtifactList} 产物列表组件属性契约。
 */
export interface ArtifactListProps {
  /** 当前已加载的产物摘要列表。 */
  readonly artifacts: readonly ArtifactSummaryDto[];
  /** 是否正在拉取产物列表。 */
  readonly loadingList: boolean;
  /** 分页游标；非空时展示「加载更多」按钮。 */
  readonly nextCursor?: string;
  /** 当前作用域筛选值。 */
  readonly scope: ArtifactVisibleScope;
  /** 当前类型筛选值（空串表示全部类型）。 */
  readonly typeFilter: string;
  /** 当前搜索关键词。 */
  readonly query: string;
  /** 当前活跃对话 ID（为空时「当前对话」作用域置灰不可选）。 */
  readonly activeSessionId?: string | null;
  /** 当前活跃项目 ID（为空时「当前项目」作用域置灰不可选）。 */
  readonly activeProjectId?: string | null;
  /** 当前已连接本机守护进程 ID（用于区分跨设备来源产物）。 */
  readonly currentDaemonId?: string | null;
  /** 可选多设备「全部设备」混排模式：展示轻量设备色点 + 别名微标。 */
  readonly showDeviceBadges?: boolean;
  /** 可选按 `artifactId` 映射所属设备节点 ID。 */
  readonly nodeIdByArtifactId?: Readonly<Record<string, string>>;
  /** 当前选中的产物 ID。 */
  readonly selectedArtifactId: string | null;
  /** 服务端注册的产物类型目录。 */
  readonly typesCatalog: readonly ArtifactTypeDescriptorDto[];
  /** 流式落笔状态映射。 */
  readonly writingByArtifactId: Readonly<Record<string, ArtifactWritingEventDto>>;
  /** 回合级局部占用锁映射。 */
  readonly holdsByArtifactId: Readonly<Record<string, ArtifactHoldStateDto>>;
  /** 属主离线且仅使用本地缓存的产物 ID 映射。 */
  readonly offlineCachedOnlyIds: Readonly<Record<string, boolean>>;
  /** 是否禁止修改操作（如归档只读会话）。 */
  readonly readOnly?: boolean;
  /** 对话内右侧面板模式：隐藏跨会话「当前项目 / 全部」作用域切换器，恒定聚焦当前对话。 */
  readonly hideScopeSelector?: boolean;
  /** 切换作用域筛选回调。 */
  readonly onScopeChange?: (scope: ArtifactVisibleScope) => void;
  /** 切换类型筛选回调。 */
  readonly onTypeFilterChange: (typeName: string) => void;
  /** 搜索框即时变化回调。 */
  readonly onQueryChange: (query: string) => void;
  /** 搜索框防抖变化回调。 */
  readonly onQueryDebouncedChange?: (query: string) => void;
  /** 重置所有筛选条件回调。 */
  readonly onResetFilters: () => void;
  /** 手动刷新产物列表回调。 */
  readonly onRefresh: () => void;
  /** 加载下一页回调。 */
  readonly onLoadMore?: () => void;
  /** 打开「最近删除（回收站）」入口回调。 */
  readonly onOpenTrash: () => void;
  /** 选中列表项回调（触发 Sheet 展开与已读水位推进）。 */
  readonly onSelectArtifact: (item: ArtifactSummaryDto) => void;
  /** 重命名产物回调。 */
  readonly onRenameArtifact: (artifactId: string, nextTitle: string) => Promise<void> | void;
  /** 软删除产物回调。 */
  readonly onDeleteArtifact: (item: ArtifactSummaryDto) => Promise<void> | void;
  /** 可选附加样式类名。 */
  readonly className?: string;
}

/**
 * 解析产物类型面向用户的自然显示名（严禁暴露内部实现词）。
 */
export function resolveArtifactTypeDisplayName(
  typeName: string,
  typesCatalog: readonly ArtifactTypeDescriptorDto[],
  t: (key: string) => string,
): string {
  const clean = (typeName || '').trim();
  if (clean === 'document') return t('artifacts.types.document');
  if (clean === 'web') return t('artifacts.types.web');
  const desc = typesCatalog.find((entry) => entry.typeName === clean);
  if (desc?.displayName?.trim()) return desc.displayName.trim();
  return clean ? t('artifacts.types.custom') : t('artifacts.types.unknown');
}

/**
 * 按当前类型、搜索关键词、会话与项目作用域对产物列表执行前端即时过滤（排除已软删除条目）。
 */
export function filterVisibleArtifacts(input: {
  readonly artifacts: readonly ArtifactSummaryDto[];
  readonly typeFilter: string;
  readonly query: string;
  readonly scope: ArtifactVisibleScope;
  readonly activeProjectId?: string | null;
  readonly activeSessionId?: string | null;
}): ArtifactSummaryDto[] {
  const cleanType = input.typeFilter.trim();
  const cleanQuery = input.query.trim().toLowerCase();
  const cleanProject = (input.activeProjectId ?? '').trim();
  const cleanSession = (input.activeSessionId ?? '').trim();

  return input.artifacts.filter((item) => {
    if (item.deletedUnixMs > 0) return false;
    if (cleanType && item.typeName !== cleanType) return false;
    if (input.scope === 'project' && cleanProject && item.projectId !== cleanProject) {
      return false;
    }
    if (input.scope === 'session') {
      if (!cleanSession) return false;
      if (item.creatorSessionId !== cleanSession && item.latestSessionId !== cleanSession) {
        return false;
      }
    }
    if (cleanQuery) {
      const hayTitle = item.title.toLowerCase();
      const hayType = item.typeName.toLowerCase();
      if (!hayTitle.includes(cleanQuery) && !hayType.includes(cleanQuery)) {
        return false;
      }
    }
    return true;
  });
}

// ==============================
// 私有类型图标辅助
// ==============================

function renderArtifactTypeIcon(typeName: string, className = 'size-3.5 shrink-0'): React.ReactNode {
  if (typeName === 'document') {
    return <FileText className={className} strokeWidth={1.75} aria-hidden="true" />;
  }
  if (typeName === 'web') {
    return <Globe className={className} strokeWidth={1.75} aria-hidden="true" />;
  }
  return <Puzzle className={className} strokeWidth={1.75} aria-hidden="true" />;
}

// ==============================
// 导出产物列表组件
// ==============================

/**
 * `[Renderer]` 右侧栏「产物」筛选与列表组件。
 */
export const ArtifactList: React.FC<ArtifactListProps> = ({
  artifacts,
  loadingList,
  nextCursor = '',
  scope,
  typeFilter,
  query,
  activeSessionId,
  activeProjectId,
  currentDaemonId,
  showDeviceBadges = false,
  nodeIdByArtifactId,
  selectedArtifactId,
  typesCatalog,
  writingByArtifactId,
  holdsByArtifactId,
  offlineCachedOnlyIds,
  readOnly = false,
  hideScopeSelector = false,
  onScopeChange,
  onTypeFilterChange,
  onQueryChange,
  onQueryDebouncedChange,
  onResetFilters,
  onRefresh,
  onLoadMore,
  onOpenTrash,
  onSelectArtifact,
  onRenameArtifact,
  onDeleteArtifact,
  className,
}) => {
  const { t } = useAppTranslation('rightSide');
  const devicesById = useConnectionStore((s) => s.devicesById);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const hoverPlate = useHoverPlate();

  const [renamingId, setRenamingId] = React.useState<string | null>(null);
  const [contextMenu, setContextMenu] = React.useState<{
    readonly x: number;
    readonly y: number;
    readonly item: ArtifactSummaryDto;
  } | null>(null);

  const visibleItems = React.useMemo(
    () =>
      filterVisibleArtifacts({
        artifacts,
        typeFilter,
        query,
        scope,
        activeProjectId,
        activeSessionId,
      }),
    [activeProjectId, activeSessionId, artifacts, query, scope, typeFilter],
  );

  React.useEffect(() => {
    hoverPlate.hide();
  }, [hoverPlate.hide, query, scope, typeFilter, visibleItems.length]);

  // 合并内置类型与已注册扩展类型用于轻量类型筛选条。
  const typeOptions = React.useMemo(() => {
    const options: Array<{ readonly value: string; readonly label: string }> = [
      { value: '', label: t('artifacts.filters.allTypes') },
      { value: 'document', label: t('artifacts.types.document') },
      { value: 'web', label: t('artifacts.types.web') },
    ];
    const seen = new Set<string>(['', 'document', 'web']);
    for (const desc of typesCatalog) {
      const name = desc.typeName.trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      options.push({
        value: name,
        label: desc.displayName?.trim() || t('artifacts.types.custom'),
      });
    }
    for (const item of artifacts) {
      const name = item.typeName.trim();
      if (!name || seen.has(name) || item.deletedUnixMs > 0) continue;
      seen.add(name);
      options.push({
        value: name,
        label: resolveArtifactTypeDisplayName(name, typesCatalog, t),
      });
    }
    return options;
  }, [artifacts, t, typesCatalog]);

  const scopeOptions = React.useMemo(
    () => [
      {
        value: 'session' as const,
        label: t('artifacts.filters.currentSession'),
        disabled: !activeSessionId,
        dataSlot: 'artifact-scope-session',
      },
      {
        value: 'project' as const,
        label: t('artifacts.filters.currentProject'),
        disabled: !activeProjectId,
        dataSlot: 'artifact-scope-project',
      },
      {
        value: 'all' as const,
        label: t('artifacts.filters.all'),
        dataSlot: 'artifact-scope-all',
      },
    ],
    [activeProjectId, activeSessionId, t],
  );

  const hasActiveFilter = Boolean(
    typeFilter.trim() || query.trim() || (!hideScopeSelector && scope !== 'all'),
  );

  const contextMenuItems = React.useMemo<ContextMenuActionItem[]>(() => {
    if (!contextMenu || readOnly) return [];
    const target = contextMenu.item;
    return [
      {
        kind: 'item',
        id: 'rename',
        label: t('artifacts.actions.rename'),
        icon: <Pencil className="size-3.5 text-muted-foreground" strokeWidth={1.75} />,
        dataSlot: 'artifact-context-rename',
        onSelect: () => {
          setRenamingId(target.artifactId);
        },
      },
      {
        kind: 'separator',
        id: 'sep-1',
      },
      {
        kind: 'item',
        id: 'delete',
        label: t('artifacts.actions.delete'),
        icon: <Trash2 className="size-3.5 text-destructive" strokeWidth={1.75} />,
        dataSlot: 'artifact-context-delete',
        onSelect: () => {
          void onDeleteArtifact(target);
        },
      },
    ];
  }, [contextMenu, onDeleteArtifact, readOnly, t]);

  const openMenuForButton = React.useCallback(
    (event: React.MouseEvent<HTMLButtonElement>, item: ArtifactSummaryDto) => {
      event.preventDefault();
      event.stopPropagation();
      const rect = event.currentTarget.getBoundingClientRect();
      setContextMenu({
        x: rect.right,
        y: rect.bottom + 4,
        item,
      });
    },
    [],
  );

  const writingTransition =
    effectiveMotionMode === 'full'
      ? { duration: 0.08, ease: 'easeOut' as const }
      : TRANSITION_INSTANT;

  return (
    <div
      data-slot="artifact-list-shell"
      className={cn(
        'flex min-h-0 flex-1 flex-col overflow-hidden bg-background select-none',
        className,
      )}
    >
      {/* 顶部工具与轻量筛选区 */}
      <div className="shrink-0 space-y-2 border-b border-border/60 px-2.5 pt-2 pb-2.5">
        <div className="flex items-center justify-between gap-1.5">
          <div className="min-w-0 flex-1">
            {hideScopeSelector ? (
              <span
                data-slot="artifact-session-only-label"
                className="inline-flex h-6 items-center px-1 text-[11.5px] font-medium text-muted-foreground"
              >
                {t('artifacts.filters.currentSession')}
              </span>
            ) : (
              <SegmentedControl
                role="group"
                layout="grid"
                ariaLabel={t('modules.artifacts')}
                value={scope}
                onChange={(next) => onScopeChange?.(next)}
                className="grid-cols-3 gap-0.5 bg-muted/60 text-xs"
                itemClassName="h-6 min-h-0 px-1.5 py-0 text-[11px] font-medium"
                options={scopeOptions}
              />
            )}
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            <ActionTooltip content={t('artifacts.filters.trash')} side="bottom">
              <button
                type="button"
                data-slot="artifact-open-trash-btn"
                onClick={onOpenTrash}
                aria-label={t('artifacts.filters.trash')}
                className="flex size-6.5 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
              >
                <Trash2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              </button>
            </ActionTooltip>
            <ActionTooltip content={t('artifacts.actions.refresh')} side="bottom">
              <button
                type="button"
                data-slot="artifact-refresh-btn"
                onClick={onRefresh}
                disabled={loadingList}
                aria-label={t('artifacts.actions.refresh')}
                className="flex size-6.5 cursor-pointer items-center justify-center rounded-md text-muted-foreground tx-fast hover:bg-accent hover:text-foreground disabled:opacity-50"
              >
                <RefreshCw
                  className={cn('size-3.5', loadingList && 'animate-spin')}
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              </button>
            </ActionTooltip>
          </div>
        </div>

        <SearchFilterInput
          value={query}
          debounceMs={180}
          onChange={onQueryChange}
          onDebouncedChange={onQueryDebouncedChange}
          placeholder={t('artifacts.filters.searchPlaceholder')}
          aria-label={t('artifacts.filters.searchAria')}
          className="h-7.5"
          inputClassName="text-[12px]"
        />

        {/* 轻量类型筛选胶囊条 */}
        <div
          data-slot="artifact-type-filters"
          role="group"
          aria-label={t('artifacts.filters.allTypes')}
          className="no-scrollbar flex items-center gap-1 overflow-x-auto pb-0.5"
        >
          {typeOptions.map((opt) => {
            const active = typeFilter === opt.value;
            return (
              <button
                key={opt.value || '__all__'}
                type="button"
                data-slot="artifact-type-filter-chip"
                data-type-filter={opt.value || 'all'}
                aria-pressed={active}
                onClick={() => onTypeFilterChange(opt.value)}
                className={cn(
                  'inline-flex h-6 shrink-0 cursor-pointer items-center rounded-md px-2 text-[11px] font-medium tx-fast',
                  active
                    ? 'bg-emphasis/12 text-emphasis'
                    : 'text-muted-foreground hover:bg-accent/70 hover:text-foreground',
                )}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 列表滚动体 */}
      <div
        ref={hoverPlate.containerRef}
        onMouseLeave={hoverPlate.hide}
        className="relative min-h-0 flex-1 overflow-y-auto px-2 py-2"
      >
        <div
          ref={hoverPlate.plateRef}
          data-slot="artifact-list-hover-plate"
          aria-hidden="true"
          className="pointer-events-none absolute top-0 left-0 rounded-lg bg-accent/55 opacity-0 transition-[transform,height,width,opacity] duration-150 ease-out"
        />

        {loadingList && artifacts.length === 0 ? (
          <SheetContentLoading
            variant="document"
            label={t('shell.loadingArtifacts')}
            className="p-3"
          />
        ) : visibleItems.length === 0 ? (
          <div
            data-slot="artifact-list-empty"
            className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center"
          >
            <Layers
              className="size-6 text-muted-foreground/60"
              strokeWidth={1.6}
              aria-hidden="true"
            />
            <div className="text-[13px] font-medium text-foreground">
              {hasActiveFilter ? t('artifacts.empty.noMatchTitle') : t('artifacts.empty.title')}
            </div>
            <p className="max-w-[230px] text-[11.5px] leading-relaxed text-muted-foreground">
              {hasActiveFilter
                ? t('artifacts.empty.noMatchDescription')
                : t('artifacts.empty.description')}
            </p>
            {hasActiveFilter ? (
              <button
                type="button"
                data-slot="artifact-reset-filters-btn"
                onClick={onResetFilters}
                className="mt-1 inline-flex h-7 cursor-pointer items-center rounded-md border border-border bg-card px-2.5 text-[11.5px] font-medium text-foreground tx-fast hover:bg-accent"
              >
                {t('artifacts.empty.resetFilters')}
              </button>
            ) : null}
          </div>
        ) : (
          <div role="list" className="relative space-y-1">
            {visibleItems.map((item) => {
              const isSelected = selectedArtifactId === item.artifactId;
              const hasUnread = item.headVersion > item.seenVersion;
              const writing = writingByArtifactId[item.artifactId];
              const isWriting = Boolean(writing?.live);
              const activeHold = holdsByArtifactId[item.artifactId] ?? item.activeHold;
              const isOfflineCached = Boolean(offlineCachedOnlyIds[item.artifactId]);
              const itemNodeId =
                (item as ArtifactWithNodeDto).nodeId || nodeIdByArtifactId?.[item.artifactId];
              const itemDevice = itemNodeId ? devicesById[itemNodeId] : undefined;
              const isRemoteSource = Boolean(
                !showDeviceBadges &&
                  item.daemonId &&
                  currentDaemonId &&
                  item.daemonId !== currentDaemonId,
              );
              const typeLabel = resolveArtifactTypeDisplayName(item.typeName, typesCatalog, t);
              const isRenaming = renamingId === item.artifactId;

              return (
                <div
                  key={itemNodeId ? `${itemNodeId}::${item.artifactId}` : item.artifactId}
                  role="listitem"
                  data-slot="artifact-list-item"
                  data-artifact-id={item.artifactId}
                  data-node-id={itemNodeId || undefined}
                  data-selected={isSelected ? 'true' : 'false'}
                  data-unread={hasUnread ? 'true' : 'false'}
                  onMouseEnter={(event) => hoverPlate.moveTo(event.currentTarget)}
                  onContextMenu={(event) => {
                    if (readOnly) return;
                    event.preventDefault();
                    event.stopPropagation();
                    setContextMenu({ x: event.clientX, y: event.clientY, item });
                  }}
                  className={cn(
                    'group relative flex flex-col gap-1.5 rounded-lg px-2.5 py-2 tx-fast',
                    isSelected && 'bg-accent/80',
                  )}
                >
                  <div className="flex items-start gap-2">
                    <button
                      type="button"
                      data-slot="artifact-list-select-btn"
                      onClick={() => onSelectArtifact(item)}
                      className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 text-left focus:outline-none"
                    >
                      <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center text-muted-foreground">
                        {renderArtifactTypeIcon(
                          item.typeName,
                          cn('size-3.5 shrink-0', isSelected ? 'text-emphasis' : 'text-muted-foreground'),
                        )}
                      </span>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          {hasUnread ? (
                            <span
                              data-slot="artifact-unread-dot"
                              aria-label={t('artifacts.badges.unreadDotAria')}
                              title={t('artifacts.badges.newVersion')}
                              className="size-1.5 shrink-0 rounded-full bg-primary"
                            />
                          ) : null}

                          {isRenaming ? (
                            <InlineTitleEditor
                              initialValue={item.title}
                              placeholder={t('artifacts.actions.renamePlaceholder')}
                              ariaLabel={t('artifacts.actions.renameTitle')}
                              onCommit={(next) => {
                                setRenamingId(null);
                                const trimmed = next.trim();
                                if (trimmed && trimmed !== item.title) {
                                  void onRenameArtifact(item.artifactId, trimmed);
                                }
                              }}
                              onCancel={() => setRenamingId(null)}
                              inputClassName="h-6 px-1.5 text-[12.5px] font-medium"
                            />
                          ) : (
                            <span
                              className={cn(
                                'min-w-0 flex-1 truncate text-[12.5px] leading-snug',
                                hasUnread || isSelected
                                  ? 'font-medium text-foreground'
                                  : 'text-foreground/90',
                              )}
                              title={item.title}
                            >
                              {item.title}
                            </span>
                          )}
                        </div>

                        {/* 第二行：自然类型名、设备微标、版本、评论与时间 */}
                        <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-muted-foreground">
                          <span
                            data-slot="artifact-type-label"
                            className="rounded-sm bg-muted/80 px-1.5 py-px text-[10.5px] text-foreground/80"
                          >
                            {typeLabel}
                          </span>
                          {showDeviceBadges && itemDevice ? (
                            <ArtifactDeviceBadge
                              device={itemDevice}
                              compact
                              dataSlot="artifact-device-badge"
                            />
                          ) : null}
                          <span className="font-mono text-[10.5px] tabular">
                            {t('artifacts.badges.versionTag', { version: item.headVersion })}
                          </span>
                          {item.openCommentCount > 0 ? (
                            <span
                              data-slot="artifact-comment-count"
                              title={t('artifacts.badges.commentCount', {
                                count: item.openCommentCount,
                              })}
                              className="inline-flex items-center gap-0.5 text-[10.5px] text-emphasis tabular"
                            >
                              <MessageSquare className="size-2.5" strokeWidth={1.75} aria-hidden="true" />
                              <span>{item.openCommentCount}</span>
                            </span>
                          ) : null}
                          <span className="ml-auto shrink-0 text-[10.5px] text-muted-foreground/80 tabular">
                            {formatRelativeTime(item.updatedUnixMs)}
                          </span>
                        </div>
                      </div>
                    </button>

                    {!readOnly && !isRenaming ? (
                      <button
                        type="button"
                        data-slot="artifact-item-menu-btn"
                        aria-label={t('artifacts.actions.moreActions')}
                        onClick={(event) => openMenuForButton(event, item)}
                        className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 hover:bg-background/80 hover:text-foreground"
                      >
                        <MoreHorizontal className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>

                  {/* 状态柔和微标行：流式落笔 / 占用锁 / 跨机来源 / 离线缓存 / 关联文件 */}
                  {isWriting || activeHold || isRemoteSource || isOfflineCached || item.linkedRelativePath ? (
                    <div className="flex flex-wrap items-center gap-1 pl-6">
                      {isWriting ? (
                        <m.span
                          data-slot="artifact-writing-badge"
                          initial={effectiveMotionMode === 'full' ? { opacity: 0.35 } : false}
                          animate={{ opacity: 1 }}
                          transition={writingTransition}
                          className="inline-flex"
                        >
                          <StatusMicroBadge tone="primary" pulseDot>
                            {writing?.place
                              ? t('artifacts.badges.writingWithPlace', { place: writing.place })
                              : t('artifacts.badges.writing')}
                          </StatusMicroBadge>
                        </m.span>
                      ) : null}

                      {activeHold ? (
                        <StatusMicroBadge tone="amber" data-slot="artifact-held-badge">
                          {t('artifacts.badges.held')}
                        </StatusMicroBadge>
                      ) : null}

                      {isRemoteSource ? (
                        <StatusMicroBadge
                          tone="lapis"
                          data-slot="artifact-remote-badge"
                          icon={<Laptop className="size-[10px]" strokeWidth={1.75} aria-hidden="true" />}
                        >
                          {t('artifacts.badges.remoteSource')}
                        </StatusMicroBadge>
                      ) : null}

                      {isOfflineCached ? (
                        <StatusMicroBadge
                          tone="amber"
                          data-slot="artifact-offline-badge"
                          icon={<CloudOff className="size-[10px]" strokeWidth={1.75} aria-hidden="true" />}
                        >
                          {t('artifacts.badges.offlineCached')}
                        </StatusMicroBadge>
                      ) : null}

                      {item.linkedRelativePath ? (
                        <StatusMicroBadge
                          tone="muted"
                          data-slot="artifact-linked-badge"
                          icon={<Link2 className="size-[10px]" strokeWidth={1.75} aria-hidden="true" />}
                        >
                          {t('artifacts.badges.linkedFile')}
                        </StatusMicroBadge>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}

            {nextCursor && onLoadMore ? (
              <div className="pt-2 text-center">
                <button
                  type="button"
                  data-slot="artifact-load-more-btn"
                  disabled={loadingList}
                  onClick={onLoadMore}
                  className="inline-flex h-7 cursor-pointer items-center rounded-md px-3 text-[11.5px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground disabled:opacity-50"
                >
                  {t('artifacts.actions.loadMore')}
                </button>
              </div>
            ) : null}
          </div>
        )}
      </div>

      <AnchoredContextMenu
        open={contextMenu !== null}
        anchorPoint={contextMenu ? { x: contextMenu.x, y: contextMenu.y } : null}
        caption={contextMenu?.item.title}
        items={contextMenuItems}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setContextMenu(null);
          }
        }}
      />
    </div>
  );
};
ArtifactList.displayName = 'ArtifactList';

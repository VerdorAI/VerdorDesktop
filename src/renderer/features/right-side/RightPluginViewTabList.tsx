/**
 * `[Renderer]` 插件多视图已打开标签页的共享状态图标与收起态紧凑垂直标签页列表。
 *
 * @remarks
 * - {@link PluginViewTabIcon} 由展开态顶部横向标签栏（`RightSideCardHeader`）与收起态紧凑垂直标签列表共用，
 *   保持 PR / Issue / Commit / Run / Stack 语义图标与状态色 100% 一致；
 * - {@link RightPluginViewTabList} 在面板收起（顶部横向标签栏隐藏）且用户将顶栏按钮组切换至「标签页」时渲染，
 *   展示当前插件已打开的全部详情页签，支持单击展开回跳、中键或 `×` 关闭以及拖曳引用至对话/看板。
 */

import * as React from 'react';
import {
  CheckCircle2,
  CircleCheck,
  CircleDot,
  CircleSlash,
  Clock,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  Layers,
  Play,
  X,
  XCircle,
} from 'lucide-react';
import {
  shouldSuppressLabelDragClick,
  startPendingLabelDrag,
  useActiveLabelDrag,
} from '@/components/label-drag';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import {
  createInlineLabelPresentation,
  resolvePluginLeadingIconState,
} from '@/features/link-preview/resolveLabelPresentation';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { ActionTooltip } from '@/components/ui/tooltip';
import {
  normalizePluginViewTabIdentity,
  resolvePluginViewTabEntityDragInfo,
  useUiStore,
  type PluginViewTabEntityKind,
  type RightPluginViewTabEntry,
  type RightSidePluginSlot,
} from '@/stores/ui.store';
import { RightPluginIcon } from './RightModuleIcon';
import { useTransientLocalBlur } from './files/filePreview';

// ==============================
// 导出插件多视图标签语义状态图标
// ==============================

export interface PluginViewTabIconProps {
  /** 实体语义类别（`pr` / `issue` / `commit` / `run` / `stack` / `generic`）。 */
  readonly kind: PluginViewTabEntityKind;
  /** 实体实时状态（如 `open` / `merged` / `closed` / `draft` / `success` / `failure`）。 */
  readonly state?: string;
  /** 未知实体类型时回退使用的插件图标标识。 */
  readonly fallbackIcon?: string;
}

/**
 * `[Renderer]` 渲染插件多视图标签页的语义状态图标（状态变化时附带轻柔局部模糊过渡）。
 */
export const PluginViewTabIcon: React.FC<PluginViewTabIconProps> = ({
  kind,
  state,
  fallbackIcon,
}) => {
  const normState = (state ?? '').trim().toLowerCase();
  const iconBlurRef = useTransientLocalBlur<HTMLSpanElement>(`${kind}:${normState}`, {
    radiusPx: 1.8,
    durationMs: 170,
    fromOpacity: 0.38,
  });
  const iconCls = 'size-3.5 shrink-0';

  const iconEl = (() => {
    if (kind === 'pr') {
      if (normState === 'merged') {
        return (
          <GitMerge
            className={iconCls}
            style={{ color: 'var(--label-plugin-indigo, var(--verdor-plum))' }}
            strokeWidth={2}
            aria-hidden="true"
          />
        );
      }
      if (normState === 'closed') {
        return (
          <GitPullRequestClosed
            className={iconCls}
            style={{ color: 'var(--destructive)' }}
            strokeWidth={2}
            aria-hidden="true"
          />
        );
      }
      if (normState === 'draft') {
        return (
          <GitPullRequestDraft
            className={cn(iconCls, 'text-muted-foreground')}
            strokeWidth={2}
            aria-hidden="true"
          />
        );
      }
      return (
        <GitPullRequest
          className={iconCls}
          style={{ color: 'var(--verdor-done)' }}
          strokeWidth={2}
          aria-hidden="true"
        />
      );
    }

    if (kind === 'issue') {
      if (normState === 'not_planned') {
        return (
          <CircleSlash
            className={cn(iconCls, 'text-muted-foreground')}
            strokeWidth={2}
            aria-hidden="true"
          />
        );
      }
      if (normState === 'closed' || normState === 'completed') {
        return (
          <CircleCheck
            className={iconCls}
            style={{ color: 'var(--label-plugin-indigo, var(--verdor-plum))' }}
            strokeWidth={2}
            aria-hidden="true"
          />
        );
      }
      return (
        <CircleDot
          className={iconCls}
          style={{ color: 'var(--verdor-done)' }}
          strokeWidth={2}
          aria-hidden="true"
        />
      );
    }

    if (kind === 'commit') {
      return (
        <GitCommitHorizontal
          className={cn(iconCls, 'text-muted-foreground')}
          strokeWidth={2}
          aria-hidden="true"
        />
      );
    }

    if (kind === 'run') {
      if (normState === 'success' || normState === 'completed') {
        return (
          <CheckCircle2
            className={iconCls}
            style={{ color: 'var(--verdor-done)' }}
            strokeWidth={2}
            aria-hidden="true"
          />
        );
      }
      if (
        normState === 'failure' ||
        normState === 'failed' ||
        normState === 'timed_out' ||
        normState === 'cancelled'
      ) {
        return (
          <XCircle
            className={iconCls}
            style={{ color: 'var(--destructive)' }}
            strokeWidth={2}
            aria-hidden="true"
          />
        );
      }
      if (
        normState === 'in_progress' ||
        normState === 'queued' ||
        normState === 'pending' ||
        normState === 'waiting'
      ) {
        return <Clock className={cn(iconCls, 'text-amber')} strokeWidth={2} aria-hidden="true" />;
      }
      return (
        <Play
          className={cn(iconCls, 'text-muted-foreground')}
          strokeWidth={2}
          aria-hidden="true"
        />
      );
    }

    if (kind === 'stack') {
      return (
        <Layers
          className={cn(iconCls, 'text-muted-foreground')}
          strokeWidth={2}
          aria-hidden="true"
        />
      );
    }

    return <RightPluginIcon icon={fallbackIcon} className={cn(iconCls, 'text-muted-foreground')} />;
  })();

  return (
    <span ref={iconBlurRef} className="inline-flex shrink-0 items-center">
      {iconEl}
    </span>
  );
};

// ==============================
// 导出收起态紧凑垂直标签页列表组件
// ==============================

export interface RightPluginViewTabListProps {
  /** 所属右侧面板索引（`0` 主卡 / `1` 副卡）。 */
  readonly paneIdx: 0 | 1;
  /** 当前插件槽位元信息。 */
  readonly slot: RightSidePluginSlot;
  /** 当前插件已打开的详情标签页列表。 */
  readonly tabs: readonly RightPluginViewTabEntry[];
  /** 是否处于移动视口（禁用桌面拖拽启动）。 */
  readonly isMobileViewport: boolean;
}

function resolveTabEntityKind(
  viewTab: RightPluginViewTabEntry,
  normKind: PluginViewTabEntityKind | undefined,
): PluginViewTabEntityKind {
  if (viewTab.entityKind === 'pr' || viewTab.entityKind === 'pull_request') return 'pr';
  if (viewTab.entityKind === 'issue') return 'issue';
  if (viewTab.entityKind === 'commit') return 'commit';
  if (viewTab.entityKind === 'run') return 'run';
  if (viewTab.entityKind === 'stack') return 'stack';
  return normKind ?? 'generic';
}

/**
 * `[Renderer]` 面板收起时承载于紧凑侧栏「标签页」视图中的垂直已打开标签页列表。
 */
export const RightPluginViewTabList: React.FC<RightPluginViewTabListProps> = ({
  paneIdx,
  slot,
  tabs,
  isMobileViewport,
}) => {
  const { t } = useAppTranslation('rightSide');
  const activatePluginViewTabInPane = useUiStore((s) => s.activatePluginViewTabInPane);
  const closePluginViewTabInPane = useUiStore((s) => s.closePluginViewTabInPane);
  const activeLabelDrag = useActiveLabelDrag();

  const hoverPlate = useHoverPlate({
    rowSelector: '[data-slot="right-plugin-compact-tab-item"]',
  });

  if (tabs.length === 0) {
    return (
      <div
        data-slot="right-plugin-compact-tabs-empty"
        className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-5 py-10 text-center select-none"
      >
        <div className="flex size-9 items-center justify-center rounded-lg border border-border/70 bg-muted/35 text-muted-foreground">
          <Layers className="size-4" strokeWidth={1.75} aria-hidden="true" />
        </div>
        <div className="text-[12.5px] font-medium text-foreground">
          {t('shell.pluginCompactTabsEmptyTitle')}
        </div>
        <p className="max-w-[220px] text-[11.5px] leading-relaxed text-muted-foreground">
          {t('shell.pluginCompactTabsEmptyDesc')}
        </p>
      </div>
    );
  }

  return (
    <div
      data-slot="right-plugin-compact-tabs-list"
      data-plugin-id={slot.pluginId}
      className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5 select-none"
    >
      <div
        ref={hoverPlate.containerRef}
        role="list"
        aria-label={t('shell.openPluginViewTabsAria')}
        onMouseLeave={hoverPlate.hide}
        className="relative flex flex-col gap-0.5"
      >
        <div
          ref={hoverPlate.plateRef}
          aria-hidden="true"
          style={{ opacity: 0 }}
          className="pointer-events-none absolute top-0 left-0 rounded-md bg-accent/65"
        />
        {tabs.map((viewTab) => {
          const norm = normalizePluginViewTabIdentity(viewTab.viewId);
          const effectiveKind = resolveTabEntityKind(viewTab, norm?.kind);
          const refLabel = norm?.refLabel ?? '';
          const displayTitle = viewTab.title?.trim() ?? '';
          const primaryText = displayTitle || refLabel || viewTab.viewId;
          const secondaryParts = [
            displayTitle && refLabel ? refLabel : '',
            norm?.shortRepo || '',
          ].filter(Boolean);
          const secondaryText = secondaryParts.join(' · ');
          const closeLabel = [refLabel, displayTitle].filter(Boolean).join(' ') || viewTab.viewId;
          const dragSourceId = `compact-plugin-view-tab:${paneIdx}:${viewTab.pluginId}:${viewTab.entityKey}`;
          const isDragging =
            activeLabelDrag?.phase === 'dragging' && activeLabelDrag.source.id === dragSourceId;

          return (
            <div
              key={`${viewTab.pluginId}::${viewTab.entityKey}`}
              role="listitem"
              data-slot="right-plugin-compact-tab-item"
              data-entity-key={viewTab.entityKey}
              data-view-id={viewTab.viewId}
              onMouseEnter={(e) => hoverPlate.moveTo(e.currentTarget)}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  closePluginViewTabInPane(paneIdx, slot.pluginId, viewTab.entityKey);
                }
              }}
              onPointerDown={
                isMobileViewport
                  ? undefined
                  : (event) => {
                      const target = event.target as HTMLElement | null;
                      if (target?.closest?.('[data-plugin-compact-tab-close="true"]')) return;
                      const dragInfo = resolvePluginViewTabEntityDragInfo(viewTab);
                      const iconState = resolvePluginLeadingIconState({
                        fallbackIcon: dragInfo.iconKind,
                      });
                      const chipTargetKey = /^https?:\/\//i.test(dragInfo.canonicalUrl)
                        ? dragInfo.canonicalUrl
                        : dragInfo.targetKey;
                      startPendingLabelDrag(event, {
                        sourceId: dragSourceId,
                        targetElement: event.currentTarget,
                        ghostMode: 'clone',
                        presentation: createInlineLabelPresentation({
                          kind: 'plugin',
                          displayName: dragInfo.displayName,
                          targetKey: chipTargetKey,
                          leadingIcon: iconState.leadingIcon,
                          ...(iconState.leadingIconTone
                            ? { leadingIconTone: iconState.leadingIconTone }
                            : {}),
                          tone: 'plugin',
                          trailing: null,
                        }),
                        chipPayload: {
                          targetKey: chipTargetKey,
                          displayName: dragInfo.displayName,
                          pluginMeta: {
                            tone: 'plugin',
                            leadingIcon: iconState.leadingIcon,
                            ...(iconState.leadingIconTone
                              ? { leadingIconTone: iconState.leadingIconTone }
                              : {}),
                          },
                          pluginEntity: {
                            pluginId: viewTab.pluginId,
                            canonicalUrl: dragInfo.canonicalUrl,
                            targetKey: dragInfo.targetKey,
                            openViewId: viewTab.viewId,
                            ...(dragInfo.ruleId ? { ruleId: dragInfo.ruleId } : {}),
                          },
                          pluginViewTab: {
                            paneIdx,
                            pluginId: viewTab.pluginId,
                            entityKey: viewTab.entityKey,
                            viewId: viewTab.viewId,
                          },
                        },
                      });
                    }
              }
              className={cn(
                'group relative z-[1] flex items-center gap-2 rounded-md px-2 py-1.5 tx-fast',
                isDragging && 'opacity-40',
              )}
            >
              <button
                type="button"
                onClick={(event) => {
                  if (shouldSuppressLabelDragClick()) {
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                  }
                  activatePluginViewTabInPane(paneIdx, slot.pluginId, viewTab.entityKey);
                }}
                className="flex min-w-0 flex-1 items-start gap-2 text-left cursor-pointer focus:outline-none"
              >
                <span className="mt-0.5 shrink-0">
                  <PluginViewTabIcon
                    kind={effectiveKind}
                    state={viewTab.entityState}
                    fallbackIcon={slot.icon}
                  />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12px] font-medium leading-snug text-foreground">
                    {primaryText}
                  </div>
                  {secondaryText ? (
                    <div className="truncate font-mono text-[10.5px] leading-snug text-muted-foreground">
                      {secondaryText}
                    </div>
                  ) : null}
                </div>
              </button>
              <ActionTooltip content={t('shell.closeTab', { label: closeLabel })} side="left">
                <button
                  type="button"
                  data-plugin-compact-tab-close="true"
                  onClick={(e) => {
                    e.stopPropagation();
                    closePluginViewTabInPane(paneIdx, slot.pluginId, viewTab.entityKey);
                  }}
                  aria-label={t('shell.closeTab', { label: closeLabel })}
                  className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground/70 opacity-75 tx-fast cursor-pointer group-hover:opacity-100 hover:bg-background/80 hover:text-foreground"
                >
                  <X className="size-3" strokeWidth={1.8} aria-hidden="true" />
                </button>
              </ActionTooltip>
            </div>
          );
        })}
      </div>
    </div>
  );
};
RightPluginViewTabList.displayName = 'RightPluginViewTabList';

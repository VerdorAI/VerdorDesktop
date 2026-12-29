/**
 * `[Renderer]` 开放幽篁无框紧凑列表 SDUI 原语（`kind: "compact_list"`）。
 *
 * @remarks
 * 承接 `design/0078` 与 `spec/0005` / `spec/0007` / `spec/0008`：
 * - 零外框、零 `divide-y`，采用 HoverPlate 柔和紧凑行与左侧激活指示脊线；
 * - 支持 `filterStateKey` + `secondaryFilterKey` + `localFilterFields` 0ms 纯本地筛选；
 * - 点击携带 `optimisticSheet` 的条目时 0ms 同步写入乐观标题快照并触发 `open_sheet` 展开 Sheet；
 * - 携带 `pluginEntity` 的条目自动绑定只读标签拖拽源（可拖入输入舱引用或看板状态登记，不唤醒顶部垃圾桶）。
 *
 * @packageDocumentation
 */

import * as React from 'react';
import {
  CheckCircle2,
  CircleCheck,
  CircleDot,
  CircleSlash,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  Layers,
  Loader2,
  MinusCircle,
  Pin,
  XCircle,
} from 'lucide-react';
import type { PluginSemanticTone, PluginViewNodeDto } from '@shared/types/index';
import {
  shouldSuppressLabelDragClick,
  startPendingLabelDrag,
  type DraggablePluginEntityPayload,
} from '@/components/label-drag';
import {
  createInlineLabelPresentation,
  resolvePluginLeadingIconState,
} from '@/features/link-preview/resolveLabelPresentation';
import { useHoverPlate } from '@/components/ui/useHoverPlate';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { resolveEffectiveMotionMode } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { usePluginStore } from '@/stores/plugin.store';
import { useUiStore } from '@/stores/ui.store';
import { TONE_BADGE_CLASS, type SduiNodeProps } from '../sduiStyles';
import { useSduiDataSlice, useSduiHostContext, type SduiActionHandler } from './context';
import { extractInlineAvatarMap, SduiUserAvatar } from './SduiUserAvatar';

// ==============================
// 导出无框紧凑列表组件属性契约
// ==============================

/**
 * {@link SduiCompactListNode} 无框紧凑列表属性。
 */
export interface SduiCompactListNodeProps extends Omit<SduiNodeProps, 'onAction'> {
  /** 动作派发回调。 */
  readonly onAction: SduiActionHandler;
  /** 已解析的 `propsJson` 字典。 */
  readonly props: Record<string, unknown>;
}

// ==============================
// 私有语义图标、乐观模板与拖拽载荷辅助
// ==============================

interface ResolvedOptimisticSheet {
  readonly viewId: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly skeletonKind?: string;
}

function interpolateRecordTemplate(
  template: string | undefined,
  item: Record<string, unknown>,
): string {
  if (!template?.trim()) return '';
  return template
    .replace(/\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g, (_m, k: string) =>
      item[k] === undefined || item[k] === null ? '' : String(item[k]),
    )
    .trim();
}

function resolveRowOptimisticSheet(
  node: PluginViewNodeDto,
  item: Record<string, unknown>,
): ResolvedOptimisticSheet | null {
  const rowOpt = item.optimisticSheet;
  if (rowOpt && typeof rowOpt === 'object' && !Array.isArray(rowOpt)) {
    const rec = rowOpt as Record<string, unknown>;
    const viewId = String(rec.viewId ?? rec.openViewId ?? '').trim();
    if (viewId) {
      const title = String(rec.title ?? item.title ?? viewId).trim();
      const subtitle = typeof rec.subtitle === 'string' && rec.subtitle.trim() ? rec.subtitle.trim() : undefined;
      const skeletonKind = typeof rec.skeletonKind === 'string' && rec.skeletonKind.trim() ? rec.skeletonKind.trim() : undefined;
      return { viewId, title, ...(subtitle ? { subtitle } : {}), ...(skeletonKind ? { skeletonKind } : {}) };
    }
  }
  if (node.optimisticSheetJson?.trim()) {
    try {
      const tpl = JSON.parse(node.optimisticSheetJson) as Record<string, unknown>;
      const viewId = interpolateRecordTemplate(String(tpl.viewIdTemplate ?? tpl.viewId ?? ''), item);
      if (viewId) {
        const title = interpolateRecordTemplate(String(tpl.titleTemplate ?? tpl.title ?? ''), item) || String(item.title ?? viewId);
        const subtitle = interpolateRecordTemplate(String(tpl.subtitleTemplate ?? tpl.subtitle ?? ''), item) || undefined;
        const skeletonKind = typeof tpl.skeletonKind === 'string' && tpl.skeletonKind.trim() ? tpl.skeletonKind.trim() : undefined;
        return { viewId, title, ...(subtitle ? { subtitle } : {}), ...(skeletonKind ? { skeletonKind } : {}) };
      }
    } catch {
      // 忽略畸形乐观模板 JSON
    }
  }
  return null;
}

function parseRowPluginEntity(
  raw: unknown,
  fallbackPluginId: string,
  fallbackViewId?: string,
): DraggablePluginEntityPayload | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const pluginId = String(rec.pluginId ?? fallbackPluginId).trim();
  const targetKey = String(rec.targetKey ?? '').trim();
  const canonicalUrl = String(rec.canonicalUrl ?? rec.url ?? '').trim();
  if (!pluginId || (!targetKey && !canonicalUrl)) return null;

  const params: Record<string, string> = {};
  if (rec.params && typeof rec.params === 'object' && !Array.isArray(rec.params)) {
    for (const [k, v] of Object.entries(rec.params as Record<string, unknown>)) {
      if (v !== undefined && v !== null) params[k] = String(v);
    }
  }
  const openViewId = String(rec.openViewId ?? fallbackViewId ?? '').trim();
  const ruleId = typeof rec.ruleId === 'string' && rec.ruleId.trim() ? rec.ruleId.trim() : undefined;

  return {
    pluginId,
    canonicalUrl: canonicalUrl || targetKey,
    targetKey: targetKey || canonicalUrl,
    ...(ruleId ? { ruleId } : {}),
    ...(Object.keys(params).length > 0 ? { params } : {}),
    ...(openViewId ? { openViewId } : {}),
  };
}

function renderSemanticRowIcon(iconKind: string, allowAnimation: boolean): React.ReactNode {
  const cls = 'size-3.5 shrink-0';
  switch (iconKind.trim().toLowerCase()) {
    case 'pr-open':
    case 'open':
      return <GitPullRequest className={cn(cls, 'text-[var(--verdor-done)]')} strokeWidth={1.9} />;
    case 'pr-merged':
    case 'merged':
      return (
        <GitMerge
          className={cn(cls, 'text-[var(--label-plugin-indigo,var(--verdor-plum))]')}
          strokeWidth={1.9}
        />
      );
    case 'pr-closed':
      return <GitPullRequestClosed className={cn(cls, 'text-destructive')} strokeWidth={1.9} />;
    case 'pr-draft':
    case 'draft':
      return <GitPullRequestDraft className={cn(cls, 'text-muted-foreground')} strokeWidth={1.9} />;
    case 'issue-open':
      return <CircleDot className={cn(cls, 'text-[var(--verdor-done)]')} strokeWidth={1.9} />;
    case 'issue-closed':
    case 'closed':
      return (
        <CircleCheck
          className={cn(cls, 'text-[var(--label-plugin-indigo,var(--verdor-plum))]')}
          strokeWidth={1.9}
        />
      );
    case 'issue-not-planned':
      return <CircleSlash className={cn(cls, 'text-muted-foreground')} strokeWidth={1.9} />;
    case 'stack':
      return <Layers className={cn(cls, 'text-emphasis')} strokeWidth={1.85} />;
    case 'action-pass':
      return <CheckCircle2 className={cn(cls, 'text-[var(--verdor-done)]')} strokeWidth={1.9} />;
    case 'action-fail':
      return <XCircle className={cn(cls, 'text-destructive')} strokeWidth={1.9} />;
    case 'action-pending':
      return (
        <Loader2
          className={cn(cls, 'text-[var(--verdor-amber)]', allowAnimation && 'spin-slow')}
          strokeWidth={1.9}
        />
      );
    case 'action-skipped':
      return <MinusCircle className={cn(cls, 'text-muted-foreground')} strokeWidth={1.85} />;
    case 'commit':
      return (
        <GitCommitHorizontal className={cn(cls, 'text-muted-foreground')} strokeWidth={1.85} />
      );
    case 'branch':
      return <GitBranch className={cn(cls, 'text-emphasis')} strokeWidth={1.85} />;
    default:
      return null;
  }
}

// ==============================
// 导出无框紧凑列表原语组件
// ==============================

/**
 * `[Renderer]` 渲染幽篁零外框紧凑列表原语（`kind: "compact_list"`）。
 */
export const SduiCompactListNode: React.FC<SduiCompactListNodeProps> = ({
  node,
  props,
  state,
  onStateChange,
  onAction,
}) => {
  const { pluginId, sessionId } = useSduiHostContext();
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const allowAnimation = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible) !== 'reduced';
  const hoverPlate = useHoverPlate();

  const filterStateKey = typeof props.filterStateKey === 'string' ? props.filterStateKey.trim() : '';
  const remoteSearchParamKey =
    typeof props.remoteSearchParamKey === 'string' ? props.remoteSearchParamKey.trim() : '';
  const sessionScoped = props.sessionScoped === true;
  const rawFilterValue = filterStateKey ? String(state[filterStateKey] ?? '').trim() : '';

  const effectiveDataParams = React.useMemo<Record<string, unknown> | undefined>(() => {
    const base =
      props.dataParams && typeof props.dataParams === 'object' && !Array.isArray(props.dataParams)
        ? { ...(props.dataParams as Record<string, unknown>) }
        : {};
    let touched = Object.keys(base).length > 0;
    if (remoteSearchParamKey) {
      base[remoteSearchParamKey] = rawFilterValue;
      touched = true;
    }
    if (sessionScoped && sessionId) {
      base._sid = sessionId;
      touched = true;
    }
    return touched ? base : undefined;
  }, [props.dataParams, rawFilterValue, remoteSearchParamKey, sessionId, sessionScoped]);

  const { data: sliceData, loading, errorReason, errorDetail } = useSduiDataSlice<unknown>(
    node.dataKey,
    effectiveDataParams,
  );
  const inlineAvatarMap = React.useMemo(() => extractInlineAvatarMap(sliceData), [sliceData]);
  const avatarResolveDataKey =
    typeof props.avatarResolveDataKey === 'string' ? props.avatarResolveDataKey.trim() : undefined;

  const allItems = React.useMemo<readonly Record<string, unknown>[]>(() => {
    if (Array.isArray(sliceData)) return sliceData as Record<string, unknown>[];
    if (
      sliceData &&
      typeof sliceData === 'object' &&
      Array.isArray((sliceData as { items?: unknown }).items)
    ) {
      return (sliceData as { items: Record<string, unknown>[] }).items;
    }
    if (node.stateKey && Array.isArray(state[node.stateKey])) {
      return state[node.stateKey] as Record<string, unknown>[];
    }
    return Array.isArray(props.items) ? (props.items as Record<string, unknown>[]) : [];
  }, [node.stateKey, props.items, sliceData, state]);

  const secondaryFilterKey =
    typeof props.secondaryFilterKey === 'string' ? props.secondaryFilterKey.trim() : '';
  const secondaryItemField =
    typeof props.secondaryFilterField === 'string' && props.secondaryFilterField.trim()
      ? props.secondaryFilterField.trim()
      : 'state';
  const filterFields = React.useMemo(() => {
    if (Array.isArray(props.localFilterFields) && props.localFilterFields.length > 0) {
      return (props.localFilterFields as unknown[]).map((f) => String(f).trim()).filter(Boolean);
    }
    return ['title', 'subtitle', 'number', 'id', 'author', 'branch', 'shortHash'];
  }, [props.localFilterFields]);

  const query = rawFilterValue.toLowerCase();
  const secondaryVal = secondaryFilterKey
    ? String(state[secondaryFilterKey] ?? '').trim().toLowerCase()
    : '';

  const filteredItems = React.useMemo(() => {
    return allItems.filter((item) => {
      if (secondaryVal && secondaryVal !== 'all') {
        const itemState = String(item[secondaryItemField] ?? item.status ?? '').trim().toLowerCase();
        if (itemState && itemState !== secondaryVal) return false;
      }
      // 远端限定词检索（remoteSearchParamKey）由后端精确执行语义求值，避免前端把 `is:board`/`author:@me` 当普通关键字误杀结果。
      if (!query || remoteSearchParamKey) return true;
      return filterFields.some((field) => {
        const val = item[field];
        return val !== undefined && val !== null && String(val).toLowerCase().includes(query);
      });
    });
  }, [allItems, filterFields, query, remoteSearchParamKey, secondaryItemField, secondaryVal]);

  React.useEffect(() => {
    hoverPlate.hide();
  }, [hoverPlate.hide, filteredItems.length, query, secondaryVal]);

  const { t } = useAppTranslation('rightSide');
  const rawRowKey = props.rowKey ?? props.row_key;
  const rowKey = typeof rawRowKey === 'string' && rawRowKey.trim() ? rawRowKey.trim() : 'id';
  const selectedKey =
    typeof props.selectedStateKey === 'string' && props.selectedStateKey
      ? props.selectedStateKey
      : 'selectedItemId';
  const selectedId = String(state[selectedKey] ?? '');
  const sliceEmptyText =
    sliceData &&
    typeof sliceData === 'object' &&
    !Array.isArray(sliceData) &&
    typeof (sliceData as { emptyText?: unknown }).emptyText === 'string'
      ? (sliceData as { emptyText: string }).emptyText.trim()
      : '';
  const emptyText =
    sliceEmptyText ||
    (typeof props.emptyText === 'string' && props.emptyText
      ? props.emptyText
      : query
        ? t('sdui.compactList.emptyFiltered')
        : t('sdui.compactList.empty'));
  const emptyQuickFilters = React.useMemo(() => {
    if (!Array.isArray(props.emptyQuickFilters)) return [];
    const out: Array<{ readonly label: string; readonly query: string }> = [];
    for (const raw of props.emptyQuickFilters) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const rec = raw as Record<string, unknown>;
      const label = String(rec.label ?? '').trim();
      if (!label) continue;
      out.push({ label, query: typeof rec.query === 'string' ? rec.query : '' });
    }
    return out;
  }, [props.emptyQuickFilters]);
  const showSliceError = Boolean(errorReason && allItems.length === 0);

  return (
    <div
      ref={hoverPlate.containerRef}
      onMouseLeave={hoverPlate.hide}
      data-sdui-node={node.id}
      data-sdui-kind="compact_list"
      className="relative flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-1.5 py-1 select-none"
    >
      <div
        ref={hoverPlate.plateRef}
        data-slot="sdui-compact-hover-plate"
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-0 rounded-md bg-accent/60 opacity-0 transition-[transform,height,width,opacity] duration-150 ease-out"
      />
      {filteredItems.length === 0 ? (
        loading ? (
          <div className="space-y-1.5 px-2 py-2" aria-hidden="true">
            <div className="h-9 w-full rounded-md bg-muted/40 animate-pulse" />
            <div className="h-9 w-full rounded-md bg-muted/35 animate-pulse" />
            <div className="h-9 w-full rounded-md bg-muted/30 animate-pulse" />
          </div>
        ) : (
          <div className="space-y-2.5 px-2.5 py-6 text-center text-[12px] text-muted-foreground">
            <div>{showSliceError ? t('sdui.compactList.loadFailed') : emptyText}</div>
            {!showSliceError && filterStateKey && emptyQuickFilters.length > 0 ? (
              <div
                data-slot="sdui-compact-empty-quick-filters"
                className="flex flex-wrap items-center justify-center gap-1.5 pt-0.5"
              >
                {emptyQuickFilters.map((qf) => (
                  <button
                    key={`${qf.label}-${qf.query}`}
                    type="button"
                    data-sdui-empty-quick-filter={qf.query}
                    onClick={() => onStateChange(filterStateKey, qf.query)}
                    className="inline-flex items-center rounded-md border border-border/70 bg-card/60 px-2 py-1 text-[11px] text-foreground/90 tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
                  >
                    {qf.label}
                  </button>
                ))}
              </div>
            ) : null}
            {showSliceError && errorDetail ? (
              <details
                data-slot="sdui-slice-error-detail"
                className="mx-auto max-w-full rounded-md border border-border/70 bg-muted/35 px-2.5 py-1.5 text-left text-[11px]"
              >
                <summary className="cursor-pointer text-muted-foreground tx-fast hover:text-foreground">
                  {t('sdui.compactList.viewTechDetail')}
                </summary>
                <pre className="mt-1.5 max-h-40 overflow-y-auto whitespace-pre-wrap break-all font-mono text-[10.5px] leading-relaxed text-muted-foreground select-text">
                  {errorDetail}
                </pre>
              </details>
            ) : null}
          </div>
        )
      ) : (
        filteredItems.map((item, idx) => {
          const itemId = String(item[rowKey] ?? item.id ?? idx);
          const isSelected = Boolean(selectedId && selectedId === itemId);
          const title = String(item.title ?? item.subject ?? item.label ?? itemId);
          const rawSubtitle = item.subtitle ? String(item.subtitle) : '';
          const numberText =
            item.number !== undefined && item.number !== null ? `#${String(item.number)}` : '';
          // 标题行已展示 `#编号` 时，去除副标题开头重复的 `#编号 · `，避免同一行出现两次编号
          const subtitle =
            numberText && rawSubtitle.startsWith(numberText)
              ? rawSubtitle
                  .slice(numberText.length)
                  .replace(/^\s*·\s*/, '')
                  .trim()
              : rawSubtitle;
          const iconKind = String(item.icon ?? item.statusIcon ?? item.state ?? '');
          const additions = typeof item.additions === 'number' ? item.additions : undefined;
          const deletions = typeof item.deletions === 'number' ? item.deletions : undefined;
          const badge = item.badge ? String(item.badge) : '';
          const badgeTone = String(item.badgeTone ?? 'muted') as PluginSemanticTone;
          const authorName = typeof item.author === 'string' ? item.author.trim() : '';
          const authorAvatar =
            typeof item.authorAvatar === 'string' ? item.authorAvatar.trim() : '';
          const isPinnedBranch = Boolean(item.currentBranch || item.pinned || item.boardTracked);
          const optSheet = resolveRowOptimisticSheet(node, item);
          const entity = parseRowPluginEntity(item.pluginEntity, pluginId, optSheet?.viewId);

          return (
            <button
              key={itemId}
              type="button"
              data-sdui-compact-item={itemId}
              data-selected={isSelected ? 'true' : undefined}
              onMouseEnter={(e) => hoverPlate.moveTo(e.currentTarget)}
              onPointerDown={
                entity
                  ? (e) => {
                      const displayLabel = numberText ? `${numberText} ${title}` : title;
                      const dragIconState = resolvePluginLeadingIconState({
                        badge: badge
                          ? {
                              text: badge,
                              tone: badgeTone === 'done' ? 'primary' : badgeTone,
                              icon: iconKind || 'git-pull-request',
                            }
                          : undefined,
                        fallbackIcon: iconKind || 'git-pull-request',
                      });
                      startPendingLabelDrag(e, {
                        sourceId: `sdui-compact:${pluginId}:${itemId}`,
                        presentation: createInlineLabelPresentation({
                          kind: 'plugin',
                          displayName: displayLabel,
                          targetKey: entity.targetKey,
                          leadingIcon: dragIconState.leadingIcon,
                          ...(dragIconState.leadingIconTone
                            ? { leadingIconTone: dragIconState.leadingIconTone }
                            : {}),
                          tone: 'plugin',
                          trailing: null,
                        }),
                        chipPayload: {
                          targetKey: entity.targetKey,
                          displayName: displayLabel,
                          pluginMeta: {
                            tone: 'plugin',
                            leadingIcon: dragIconState.leadingIcon,
                            ...(dragIconState.leadingIconTone
                              ? { leadingIconTone: dragIconState.leadingIconTone }
                              : {}),
                          },
                          pluginEntity: entity,
                        },
                        compact: true,
                      });
                    }
                  : undefined
              }
              onClick={() => {
                if (shouldSuppressLabelDragClick()) return;
                onStateChange(selectedKey, itemId);
                if (optSheet) {
                  if (pluginId) {
                    usePluginStore.getState().setOptimisticPluginSheet(pluginId, optSheet);
                  }
                  onAction({
                    actionId: node.actionId || '',
                    actionKind: 'open_sheet',
                    payloadJson: JSON.stringify({
                      ...item,
                      viewId: optSheet.viewId,
                      optimisticTitle: optSheet.title,
                      optimisticSubtitle: optSheet.subtitle,
                      skeletonKind: optSheet.skeletonKind,
                      callBackend: Boolean(node.actionId && !node.clientOnly),
                    }),
                  });
                  return;
                }
                if (!node.clientOnly && node.actionId) {
                  onAction({
                    actionId: node.actionId,
                    actionKind: node.actionKind || 'call_plugin_action',
                    payloadJson: JSON.stringify(item),
                  });
                }
              }}
              className={cn(
                'group relative z-[1] flex w-full flex-col gap-0.5 rounded-md px-2.5 py-1.5 text-left transition-[background-color,color] duration-150 ease-out cursor-pointer',
                isSelected ? 'bg-accent text-foreground' : 'text-foreground/90',
              )}
            >
              {isSelected ? (
                <span
                  aria-hidden="true"
                  className="absolute inset-y-0 left-0 my-auto h-4 w-[2.5px] rounded-full bg-primary"
                />
              ) : null}
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  {renderSemanticRowIcon(iconKind, allowAnimation)}
                  {numberText ? (
                    <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                      {numberText}
                    </span>
                  ) : null}
                  <span className="truncate text-[12.5px] font-medium text-foreground">
                    {title}
                  </span>
                  {isPinnedBranch ? (
                    <Pin className="size-3 shrink-0 text-emphasis" strokeWidth={1.8} />
                  ) : null}
                </div>
                {additions !== undefined || deletions !== undefined ? (
                  <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[10.5px] tabular-nums">
                    {additions ? <span className="text-diff-add-fg">+{additions}</span> : null}
                    {deletions ? <span className="text-[var(--diff-del-fg)]">-{deletions}</span> : null}
                  </span>
                ) : badge ? (
                  <span
                    className={cn(
                      'inline-flex shrink-0 items-center rounded border px-1.5 py-px text-[10px] font-medium leading-3.5',
                      TONE_BADGE_CLASS[badgeTone] ?? TONE_BADGE_CLASS.muted,
                    )}
                  >
                    {badge}
                  </span>
                ) : null}
              </div>
              {subtitle ? (
                <div className="flex items-center gap-1.5 pl-5 font-mono text-[10.5px] text-muted-foreground">
                  {authorAvatar ? (
                    <SduiUserAvatar
                      name={authorName || title}
                      avatarUrl={authorAvatar}
                      resolveDataKey={avatarResolveDataKey}
                      inlineAvatarMap={inlineAvatarMap}
                      size="xs"
                    />
                  ) : null}
                  <span className="min-w-0 truncate">{subtitle}</span>
                </div>
              ) : null}
            </button>
          );
        })
      )}
    </div>
  );
};

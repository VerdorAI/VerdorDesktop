/**
 * `[Renderer]` 实况看板「状态」分组卡片（会话级双向状态登记、拖拽落槽、点击 0ms 直开 Sheet 与回收坞移除）。
 *
 * @remarks
 * 承接 `design/0011`、`design/0078 §8.2`、`design/0084` 与 `spec/0007` / `spec/0008`：
 * - 空闲无状态项且无活跃兼容插件 Label 拖拽时返回 `null`（严守 `design/0011` 零占位）；
 * - 检测到携带有效 `pluginEntity` 且目标插件支持看板跟踪的拖拽会话时，动态浮现虚线承接落槽，
 *   松手调用 `trackPluginBoardStatus({ source: 'manual' })` 完成人工登记置顶（同时豁免本容器自源重投）；
 * - 优先按正规 `item.lifecycle === 'completed'`（无 `lifecycle` 时回退旧文本匹配）切分活跃列表与默认折叠「已完成」；
 * - 左键点击状态行优先经 `item.openViewId` 0ms 直开右侧对应插件 Sheet（绝不误开浏览器）；
 * - 可移除条目支持行尾悬停 `×` 移除，亦支持物理拎起（往下拖入输入舱引用，往上拖入顶部回收坞取消登记并支持 4 秒撤回）。
 */

import * as React from 'react';
import { normalizeBoardLimit } from '@shared/board-preferences';
import {
  ERROR_REASONS,
  type PluginInfoDto,
  type PluginSemanticTone,
} from '@shared/types/index';
import { useRouter } from '@tanstack/react-router';
import {
  Activity,
  CheckCircle2,
  CircleCheck,
  CircleDot,
  CircleSlash,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  KeyRound,
  Loader2,
  X,
  XCircle,
} from 'lucide-react';
import { ErrorMessage } from '@/components/common/ErrorMessage';
import {
  shouldSuppressLabelDragClick,
  startPendingLabelDrag,
  useIsLabelDragSource,
  useLabelDropZone,
  type DraggableLabelSource,
  type DraggablePluginEntityPayload,
} from '@/components/label-drag';
import type { LiveBoardStatusItem } from '@/entities/live-overview';
import { LinkHoverCard } from '@/features/link-preview/LinkHoverCard';
import { classifyLinkTarget } from '@/features/link-preview/linkRouter';
import {
  createInlineLabelPresentation,
  resolvePluginLeadingIconState,
} from '@/features/link-preview/resolveLabelPresentation';
import {
  linkPreviewCache,
  useLinkPreviewEntry,
} from '@/features/link-preview/useLinkPreviewCache';
import { SessionDetailHoverCard } from '@/features/sidebar/SessionDetailHoverCard';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { presentError, presentStructuredError } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { ActionTooltip } from '@/components/ui/tooltip';
import { useConnectionStore } from '@/stores/connection.store';
import { usePluginStore } from '@/stores/plugin.store';
import {
  toPluginTabId,
  useUiStore,
  type RightSidePluginSlot,
} from '@/stores/ui.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { BoardCard, BoardCompleted } from './BoardCard';
import { BoardRecord, recordClass } from './BoardRecord';

// ==============================
// 导出看板状态拖拽准入判定与组件属性
// ==============================

/**
 * 判断指定插件是否声明支持实况看板「状态」分组登记。
 */
export function doesPluginSupportBoardTracking(
  pluginId: string | undefined,
  plugins: readonly PluginInfoDto[],
  rightSideSlots: Readonly<Record<string, RightSidePluginSlot>>,
): boolean {
  const cleanId = (pluginId ?? '').trim();
  if (!cleanId) return false;
  const slot = rightSideSlots[toPluginTabId(cleanId)];
  if (slot?.supportsBoardTracking) return true;
  const found = plugins.find((p) => p.pluginId === cleanId);
  if (!found || found.enabled === false || found.trusted === false) {
    return false;
  }
  return Boolean(
    found.supportsBoardTracking || found.abilitiesProvides?.includes('board.status@v1'),
  );
}

/**
 * 判断当前活跃拖拽源是否可投放入实况看板「状态」分组（含自源重投豁免）。
 */
export function isCompatibleBoardStatusDrag(
  source: DraggableLabelSource | null | undefined,
  plugins: readonly PluginInfoDto[],
  rightSideSlots: Readonly<Record<string, RightSidePluginSlot>>,
  boardZoneId?: string,
): boolean {
  const pluginId = source?.chipPayload.pluginEntity?.pluginId;
  if (!pluginId) return false;
  if (boardZoneId && source?.discard?.originContainerId === boardZoneId) {
    return false;
  }
  if (!boardZoneId && source?.discard?.kind === 'board-status') {
    return false;
  }
  return doesPluginSupportBoardTracking(pluginId, plugins, rightSideSlots);
}

/**
 * {@link PluginStatusCard} 组件属性。
 */
export interface PluginStatusCardProps {
  readonly items: readonly LiveBoardStatusItem[];
  readonly workspaceRoot: string;
  readonly sessionId?: string;
  readonly paneIdx?: 0 | 1;
  readonly statusLimit?: number;
  readonly embedded?: boolean;
  readonly overlay?: boolean;
  readonly morphKey?: string;
  readonly syncPending?: boolean;
  readonly exiting?: boolean;
  readonly onOpenPluginDetail?: (pluginId: string) => void;
}

// ==============================
// 私有生命周期、排序与渲染辅助
// ==============================

let nextBoardStatusZoneSeq = 0;

const TONE_CLASSES: Readonly<Record<PluginSemanticTone, string>> = {
  default: 'text-foreground bg-muted',
  muted: 'text-muted-foreground bg-muted',
  primary: 'text-emphasis bg-emphasis/10',
  amber: 'text-amber bg-amber/10',
  done: 'text-[var(--verdor-done)] bg-[var(--verdor-done)]/10',
  destructive: 'text-destructive bg-destructive/10',
};

const TONE_DOT_CLASSES: Readonly<Record<PluginSemanticTone, string>> = {
  default: 'bg-foreground/60',
  muted: 'bg-muted-foreground/75',
  primary: 'bg-emphasis',
  amber: 'bg-amber',
  done: 'bg-[var(--verdor-done)]',
  destructive: 'bg-destructive',
};

interface StatusCardError {
  readonly pluginId: string;
  readonly raw: unknown;
  readonly errorReason?: string;
  readonly errorMetadata?: Readonly<Record<string, string>>;
}

function isCompletedStatusItem(item: LiveBoardStatusItem): boolean {
  if (item.lifecycle === 'completed') return true;
  if (item.lifecycle === 'active') return false;
  return /^(已完成|已关闭|已合并|completed|done|closed|merged)$/i.test(item.value.trim());
}

function trackSourcePriority(source: LiveBoardStatusItem['trackSource']): number {
  if (source === 'manual') return 0;
  if (source === 'mcp') return 1;
  return 2;
}

function renderStatusLeadingIcon(iconName?: string): React.ReactNode {
  switch ((iconName ?? '').trim().toLowerCase()) {
    case 'git-pull-request':
    case 'pr-open':
      return <GitPullRequest size={15} className="text-[var(--verdor-done)]" />;
    case 'git-pull-request-closed':
    case 'pr-closed':
      return <GitPullRequestClosed size={15} className="text-destructive" />;
    case 'git-pull-request-draft':
    case 'pr-draft':
      return <GitPullRequestDraft size={15} className="text-muted-foreground" />;
    case 'git-merge':
    case 'pr-merged':
      return (
        <GitMerge
          size={15}
          className="text-[var(--label-plugin-indigo,var(--verdor-plum))]"
        />
      );
    case 'git-commit-horizontal':
    case 'commit':
      return <GitCommitHorizontal size={15} className="text-muted-foreground" />;
    case 'circle-dot':
    case 'issue-open':
      return <CircleDot size={15} className="text-[var(--verdor-done)]" />;
    case 'circle-check':
    case 'issue-closed':
      return (
        <CircleCheck
          size={15}
          className="text-[var(--label-plugin-indigo,var(--verdor-plum))]"
        />
      );
    case 'check-circle-2':
    case 'action-success':
      return <CheckCircle2 size={15} className="text-[var(--verdor-done)]" />;
    case 'x-circle':
    case 'action-failure':
      return <XCircle size={15} className="text-destructive" />;
    case 'play':
    case 'action-running':
    case 'action-queued':
      return <Loader2 size={15} className="text-[var(--verdor-amber)] animate-spin" />;
    case 'circle-slash':
    case 'minus-circle':
    case 'issue-not-planned':
    case 'action-cancelled':
      return <CircleSlash size={15} className="text-muted-foreground" />;
    case 'key-round':
      return <KeyRound size={15} className="text-[var(--verdor-amber)]" />;
    default:
      return <CircleDot size={15} />;
  }
}

const COMPACT_CI_VALUE_RE = /^([✓✕◌])\s*(\d+\/\d+)$/;

function renderStatusRightBadge(
  value: string | undefined,
  tone: PluginSemanticTone,
): React.ReactNode {
  const clean = (value ?? '').trim();
  if (!clean) return undefined;
  const ciMatch = COMPACT_CI_VALUE_RE.exec(clean);
  if (ciMatch) {
    const [, symbol, ratio] = ciMatch;
    if (symbol === '✓') {
      return (
        <span
          data-slot="board-status-ci"
          data-ci-state="success"
          title={`CI ${ratio}`}
          className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] font-medium text-[var(--verdor-done)] tabular-nums"
        >
          <CheckCircle2 className="size-3.5 shrink-0" strokeWidth={2} />
          <span>{ratio}</span>
        </span>
      );
    }
    if (symbol === '✕') {
      return (
        <span
          data-slot="board-status-ci"
          data-ci-state="failure"
          title={`CI ${ratio}`}
          className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] font-medium text-destructive tabular-nums"
        >
          <XCircle className="size-3.5 shrink-0" strokeWidth={2} />
          <span>{ratio}</span>
        </span>
      );
    }
    return (
      <span
        data-slot="board-status-ci"
        data-ci-state="pending"
        title={`CI ${ratio}`}
        className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] font-medium text-[var(--verdor-amber)] tabular-nums"
      >
        <Loader2 className="size-3.5 shrink-0 animate-spin" strokeWidth={2} />
        <span>{ratio}</span>
      </span>
    );
  }
  return (
    <span
      className={cn(
        'inline-flex max-w-[45%] shrink-0 items-center gap-1 truncate rounded-sm px-1.5 py-[1px] text-[10.5px] font-medium leading-[17px]',
        TONE_CLASSES[tone] ?? TONE_CLASSES.default,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'size-[5px] shrink-0 rounded-full',
          TONE_DOT_CLASSES[tone] ?? TONE_DOT_CLASSES.default,
        )}
      />
      <span className="truncate">{clean}</span>
    </span>
  );
}

function ensurePluginSlotForDirectOpen(pluginId: string, plugins: readonly PluginInfoDto[]): void {
  const cleanId = pluginId.trim();
  if (!cleanId) return;
  const ui = useUiStore.getState();
  if (ui.rightSidePluginSlots[toPluginTabId(cleanId)]?.register) return;
  const info = plugins.find((p) => p.pluginId === cleanId);
  if (!info?.enabled || !info.rightSide?.register) return;
  ui.registerRightSidePluginSlot({
    pluginId: cleanId,
    register: true,
    title: info.rightSide.title || info.displayName || cleanId,
    description: info.description,
    icon: info.rightSide.icon,
    sheet: {
      enabled: info.rightSide.sheetEnabled,
      policy: info.rightSide.sheetPolicy,
      defaultWidthRatio: info.rightSide.defaultWidthRatio,
    },
    chromeMode: info.rightSide.chromeMode,
    keepAlive: info.rightSide.keepAlive,
    registeredViews: info.rightSide.registeredViews,
    supportsBoardTracking: Boolean(
      info.supportsBoardTracking || info.abilitiesProvides?.includes('board.status@v1'),
    ),
  });
}

const BoardStatusRow: React.FC<{
  readonly item: LiveBoardStatusItem;
  readonly boardZoneId: string;
  readonly sourceTagText: string;
  readonly untrackDragHint: string;
  readonly untrackAriaLabel: string;
  readonly onActivateRow: (item: LiveBoardStatusItem) => void;
  readonly onUntrackRow: (item: LiveBoardStatusItem) => { onUndo: () => Promise<void> };
}> = ({
  item,
  boardZoneId,
  sourceTagText,
  untrackDragHint,
  untrackAriaLabel,
  onActivateRow,
  onUntrackRow,
}) => {
  const dragSourceId = `board-status:${item.pluginId}:${item.id}`;
  const isBeingDragged = useIsLabelDragSource(dragSourceId);
  const pluginLabel = item.pluginLabel || item.pluginDisplayName || item.pluginId;
  const canonicalUrl = (item.canonicalUrl || item.actionUrl || '').trim();
  const hostId = useConnectionStore((s) => s.focusedNodeId ?? s.activeNodeId ?? 'default') || 'default';
  const workspaceRoot = useWorkspaceStore((s) => s.workspaceRoot);
  const previewEntry = useLinkPreviewEntry(hostId, canonicalUrl);
  const hydratedCard =
    previewEntry?.status === 'ready' && previewEntry.result?.ok ? previewEntry.result.card : null;
  const canRemove =
    item.removable === true ||
    (item.removable !== false && (item.trackSource === 'manual' || item.trackSource === 'mcp'));
  const isClickable = Boolean(item.openViewId?.trim() || item.actionId);

  const rawDetail = item.detail.trim();
  const subtitleText = React.useMemo(() => {
    if (!sourceTagText) return rawDetail || pluginLabel;
    if (!rawDetail) return sourceTagText;
    if (rawDetail.includes(sourceTagText)) return rawDetail;
    return `${rawDetail} · ${sourceTagText}`;
  }, [pluginLabel, rawDetail, sourceTagText]);

  const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (!canRemove) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest?.('[data-slot="board-status-untrack-btn"]')) return;
    const targetKey = canonicalUrl || item.id;
    const isCiValue = COMPACT_CI_VALUE_RE.test((item.value ?? '').trim());
    const iconState = resolvePluginLeadingIconState({
      badge:
        item.value && !isCiValue
          ? {
              text: item.value,
              tone: item.tone === 'done' ? 'primary' : item.tone,
              icon: item.icon || 'git-pull-request',
            }
          : undefined,
      fallbackIcon: item.icon || 'git-pull-request',
    });
    startPendingLabelDrag(e, {
      sourceId: dragSourceId,
      targetElement: (e.currentTarget.closest?.('a') as HTMLElement | null) ?? e.currentTarget,
      presentation: createInlineLabelPresentation({
        kind: 'plugin',
        displayName: item.label,
        targetKey,
        leadingIcon: iconState.leadingIcon,
        ...(iconState.leadingIconTone ? { leadingIconTone: iconState.leadingIconTone } : {}),
        tone: 'plugin',
        trailing: null,
      }),
      chipPayload: {
        targetKey,
        displayName: item.label,
        pluginMeta: {
          tone: 'plugin',
          leadingIcon: iconState.leadingIcon,
          ...(iconState.leadingIconTone ? { leadingIconTone: iconState.leadingIconTone } : {}),
        },
        pluginEntity: {
          pluginId: item.pluginId,
          canonicalUrl: canonicalUrl || targetKey,
          targetKey: item.id,
          ...(item.openViewId ? { openViewId: item.openViewId } : {}),
        },
      },
      discard: {
        kind: 'board-status',
        originContainerId: boardZoneId,
        itemLabel: item.label,
        confirmHint: untrackDragHint,
        onDiscard: () => onUntrackRow(item),
      },
    });
  };

  const handleRowClick = (e: React.MouseEvent<HTMLElement>) => {
    if (shouldSuppressLabelDragClick()) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const target = e.target as HTMLElement | null;
    if (target?.closest?.('[data-slot="board-status-untrack-btn"]')) return;
    if (isClickable) {
      e.preventDefault();
      onActivateRow(item);
    }
  };

  const tailNode = (
    <span className="inline-flex shrink-0 items-center gap-1">
      {rawDetail && !subtitleText.includes(pluginLabel) ? (
        <span className="max-w-[96px] truncate">{pluginLabel}</span>
      ) : null}
      {canRemove ? (
        <ActionTooltip content={untrackAriaLabel} side="left">
          <button
            type="button"
            data-slot="board-status-untrack-btn"
            aria-label={untrackAriaLabel}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onUntrackRow(item);
            }}
            className="flex size-5 items-center justify-center rounded text-muted-foreground opacity-0 tx-fast cursor-pointer group-hover/status-row:opacity-100 focus-visible:opacity-100 hover:bg-background/80 hover:text-destructive"
          >
            <X className="size-3" strokeWidth={1.75} />
          </button>
        </ActionTooltip>
      ) : null}
    </span>
  );

  const body = (
    <BoardRecord
      icon={renderStatusLeadingIcon(item.icon)}
      title={item.label}
      badge={renderStatusRightBadge(item.value, item.tone)}
      subtitle={subtitleText}
      tail={tailNode}
    />
  );

  const rowCls = cn(
    recordClass,
    'group/status-row',
    isClickable && 'cursor-pointer',
    canRemove && 'active:cursor-grabbing',
    isBeingDragged && 'opacity-35',
  );

  if (canonicalUrl && /^https?:\/\//i.test(canonicalUrl)) {
    const fallbackCard = {
      template: 'summary' as const,
      label: pluginLabel,
      title: item.label,
      end: '',
      subtitle: '',
      body: subtitleText,
      badges: item.value
        ? [{ text: item.value, tone: (item.tone === 'done' ? 'primary' : item.tone) as 'default' | 'primary' | 'muted' | 'destructive' | 'amber' }]
        : [],
      fields: [],
      footerText: '',
      canonicalUrl,
      ...(item.openViewId ? { openViewId: item.openViewId } : {}),
      ...(item.openSheet !== undefined ? { openSheet: item.openSheet } : {}),
    };
    return (
      <LinkHoverCard
        href={canonicalUrl}
        route={classifyLinkTarget(canonicalUrl)}
        bareTrigger
        disableNativeDrag={canRemove}
        defaultSide="left"
        className={rowCls}
        triggerWrapperClassName="block w-full"
        source="plugin"
        pluginId={item.pluginId}
        onHoverStart={() => {
          void linkPreviewCache.fetch({
            hostId,
            url: canonicalUrl,
            workspaceId: workspaceRoot || undefined,
            routeKind: 'plugin',
          });
        }}
        onLinkClick={handleRowClick}
        onOpenPlugin={isClickable ? () => onActivateRow(item) : undefined}
        card={hydratedCard ?? fallbackCard}
      >
        <span
          data-slot="board-status-row"
          data-item-id={item.id}
          onPointerDown={handlePointerDown}
          className="flex w-full min-w-0 items-start gap-1.5 @[331px]:gap-[9px]"
        >
          {body}
        </span>
      </LinkHoverCard>
    );
  }

  return (
    <SessionDetailHoverCard
      side="left"
      displayTitle={item.label}
      activity={{
        status: {
          label: item.value || pluginLabel,
          tone: item.tone === 'default' ? 'muted' : item.tone,
          dotClassName: 'bg-current',
        },
        detail: subtitleText,
        footer: pluginLabel,
      }}
    >
      <div
        role={isClickable ? 'button' : undefined}
        tabIndex={isClickable ? 0 : undefined}
        data-slot="board-status-row"
        data-item-id={item.id}
        onPointerDown={handlePointerDown}
        onClick={handleRowClick}
        onKeyDown={
          isClickable
            ? (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onActivateRow(item);
                }
              }
            : undefined
        }
        className={rowCls}
      >
        {body}
      </div>
    </SessionDetailHoverCard>
  );
};

// ==============================
// 导出实况看板「状态」分组组件
// ==============================

/**
 * `[Renderer]` 实况看板「状态」分组卡片。
 */
export function PluginStatusCard({
  items,
  workspaceRoot,
  sessionId,
  paneIdx = 0,
  statusLimit = 3,
  embedded = false,
  overlay = false,
  morphKey,
  syncPending = false,
  exiting = false,
  onOpenPluginDetail,
}: PluginStatusCardProps) {
  const { t } = useAppTranslation(['errors', 'rightSide']);
  const zoneIdRef = React.useRef('');
  if (!zoneIdRef.current) {
    zoneIdRef.current = `board-status-zone-${++nextBoardStatusZoneSeq}`;
  }
  const boardZoneId = zoneIdRef.current;
  const dropContainerRef = React.useRef<HTMLDivElement | null>(null);

  let router: ReturnType<typeof useRouter> | null = null;
  try {
    router = useRouter({ warn: false });
  } catch {
    router = null;
  }

  const activeNodeId = useConnectionStore((s) => s.activeNodeId);
  const plugins = usePluginStore((s) => s.plugins);
  const rightSidePluginSlots = useUiStore((s) => s.rightSidePluginSlots);
  const pushToast = useUiStore((s) => s.pushToast);

  const [error, setError] = React.useState<StatusCardError | null>(null);
  const [errorSessionId, setErrorSessionId] = React.useState(sessionId);
  if (errorSessionId !== sessionId) {
    setErrorSessionId(sessionId);
    if (error !== null) setError(null);
  }
  const [open, setOpen] = React.useState(true);

  const handleManualTrack = React.useCallback(
    async (entity: DraggablePluginEntityPayload, displayName?: string) => {
      setError(null);
      const res = await usePluginStore.getState().trackPluginBoardStatus({
        pluginId: entity.pluginId,
        workspaceRoot,
        sessionId,
        source: 'manual',
        canonicalUrl: entity.canonicalUrl,
        targetKey: entity.targetKey,
        ruleId: entity.ruleId,
        params: entity.params,
        displayHint: displayName || entity.targetKey,
      });
      if (!res.ok) {
        const msg = res.errorReason
          ? presentStructuredError({
              errorReason: res.errorReason,
              errorMetadata: res.errorMetadata,
              fallbackMessage: t('rightSide:board.pluginStatus.trackFailedToast'),
            }).message
          : t('rightSide:board.pluginStatus.trackFailedToast');
        pushToast(msg, 'warning');
      }
    },
    [pushToast, sessionId, t, workspaceRoot],
  );

  const { isDraggingAny, isHovered } = useLabelDropZone({
    id: boardZoneId,
    kind: 'board-status',
    priority: 25,
    elementRef: dropContainerRef,
    accepts: (_payload, source) =>
      !exiting && isCompatibleBoardStatusDrag(source, plugins, rightSidePluginSlots, boardZoneId),
    onDrop: (payload) => {
      if (exiting) return false;
      const entity = payload.pluginEntity;
      if (!entity?.pluginId) return false;
      void handleManualTrack(entity, payload.displayName);
      return true;
    },
  });

  const limit = normalizeBoardLimit(statusLimit);
  const { active, completed, hiddenActiveCount } = React.useMemo(() => {
    const activeAll: LiveBoardStatusItem[] = [];
    const completedAll: LiveBoardStatusItem[] = [];
    for (const item of items) {
      if (isCompletedStatusItem(item)) {
        completedAll.push(item);
      } else {
        activeAll.push(item);
      }
    }
    activeAll.sort(
      (a, b) => trackSourcePriority(a.trackSource) - trackSourcePriority(b.trackSource),
    );
    const visibleActive = activeAll.slice(0, limit);
    return {
      active: visibleActive,
      completed: completedAll,
      hiddenActiveCount: Math.max(0, activeAll.length - visibleActive.length),
    };
  }, [items, limit]);

  if (!items.length && !isDraggingAny) {
    return null;
  }

  const openPluginDetail = (targetPluginId: string) => {
    if (onOpenPluginDetail) {
      onOpenPluginDetail(targetPluginId);
      return;
    }
    if (router && activeNodeId) {
      void router.navigate({
        to: '/nodes/$nodeId/market' as never,
        params: { nodeId: activeNodeId } as never,
        search: {
          view: 'installed',
          tab: 'plugins',
          plugin: targetPluginId,
        } as never,
      });
    }
  };

  async function invoke({ pluginId, actionId }: LiveBoardStatusItem) {
    setError(null);
    try {
      const result = await usePluginStore
        .getState()
        .invokePluginAction({ pluginId, workspaceRoot, sessionId, actionId });
      if (!result?.ok) {
        setError({
          pluginId,
          raw: result?.errorMessage || t('rightSide:board.pluginStatus.actionUnavailable'),
          ...(result?.errorReason ? { errorReason: result.errorReason } : {}),
          ...(result?.errorMetadata ? { errorMetadata: result.errorMetadata } : {}),
        });
      }
    } catch (cause) {
      setError({ pluginId, raw: cause });
    }
  }

  const handleActivateRow = (item: LiveBoardStatusItem) => {
    const targetViewId = item.openViewId?.trim();
    if (targetViewId) {
      ensurePluginSlotForDirectOpen(item.pluginId, plugins);
      const opened = useUiStore.getState().openPluginInPane(paneIdx, item.pluginId, {
        viewId: targetViewId,
        openSheet: item.openSheet !== false,
        optimisticTitle: item.label,
        optimisticSubtitle: item.detail || undefined,
      });
      if (opened) return;
    }
    if (item.actionId) {
      void invoke(item);
    }
  };

  const handleUntrackRow = (item: LiveBoardStatusItem) => {
    void usePluginStore.getState().untrackPluginBoardStatus({
      pluginId: item.pluginId,
      workspaceRoot,
      sessionId,
      itemId: item.id,
    });
    return {
      onUndo: async () => {
        await usePluginStore.getState().trackPluginBoardStatus({
          pluginId: item.pluginId,
          workspaceRoot,
          sessionId,
          source: item.trackSource === 'mcp' ? 'mcp' : 'manual',
          canonicalUrl: item.canonicalUrl || item.actionUrl || '',
          targetKey: item.id,
          displayHint: item.label,
        });
      },
    };
  };

  const presentedError = error
    ? error.errorReason
      ? presentStructuredError({
          errorReason: error.errorReason,
          errorMetadata: error.errorMetadata,
          fallbackMessage: typeof error.raw === 'string' ? error.raw : '',
        })
      : presentError(error.raw)
    : null;
  const showSecretRecovery =
    Boolean(error) &&
    presentedError?.reason === ERROR_REASONS.PLUGIN_SECRET_REQUIRED &&
    Boolean(onOpenPluginDetail || (router && activeNodeId));

  const renderStatus = (item: LiveBoardStatusItem) => {
    const sourceTagText =
      item.trackSource === 'manual'
        ? t('rightSide:board.pluginStatus.sourceManual')
        : item.trackSource === 'mcp'
          ? t('rightSide:board.pluginStatus.sourceMcp')
          : '';
    return (
      <BoardStatusRow
        key={`${item.pluginId}:${item.id}`}
        item={item}
        boardZoneId={boardZoneId}
        sourceTagText={sourceTagText}
        untrackDragHint={t('rightSide:board.pluginStatus.untrackDragHint')}
        untrackAriaLabel={t('rightSide:board.pluginStatus.untrackAria', { label: item.label })}
        onActivateRow={handleActivateRow}
        onUntrackRow={handleUntrackRow}
      />
    );
  };

  return (
    <div
      ref={dropContainerRef}
      data-slot="board-status-drop-container"
      data-drop-ready={isDraggingAny ? 'true' : undefined}
      data-drop-hovered={isHovered ? 'true' : undefined}
    >
      <BoardCard
        dataSlot="board-status-card"
        icon={Activity}
        title={t('rightSide:board.pluginStatus.title')}
        embedded={embedded}
        overlay={overlay}
        morphKey={morphKey}
        syncPending={syncPending}
        collapsible
        open={open || (!exiting && isDraggingAny)}
        onToggle={() => setOpen(!open)}
        aside={active.length + completed.length}
      >
        {!exiting && isDraggingAny ? (
          <div
            data-slot="board-status-drop-slot"
            data-drop-hovered={isHovered ? 'true' : undefined}
            className={cn(
              'mx-1 my-1 rounded-lg px-3 py-2.5 text-center text-[11.5px] leading-snug select-none transition-[background-color,border-color,color] duration-150 ease-out',
              isHovered
                ? 'border border-solid border-emphasis bg-emphasis/12 font-medium text-emphasis'
                : 'border border-dashed border-emphasis/45 bg-emphasis/[0.05] text-muted-foreground',
            )}
          >
            {isHovered
              ? t('rightSide:board.pluginStatus.dropHoverHint')
              : t('rightSide:board.pluginStatus.dropReadyHint')}
          </div>
        ) : null}

        {active.map(renderStatus)}
        {hiddenActiveCount > 0 ? (
          <button
            type="button"
            data-slot="board-status-overflow-hint"
            onClick={() =>
              useUiStore.getState().openSettingsModal('appearance', 'settings-row-board-status-limit')
            }
            className="mt-0.5 flex h-7 w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 text-[11px] text-muted-foreground transition-colors duration-150 hover:bg-accent/55 hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
          >
            <span className="truncate">
              {t('rightSide:board.pluginStatus.overflowHint', { count: hiddenActiveCount })}
            </span>
            <span className="shrink-0 font-medium text-emphasis">
              {t('rightSide:board.pluginStatus.adjustLimit')}
            </span>
          </button>
        ) : null}
        {completed.length > 0 ? (
          <BoardCompleted count={completed.length}>{completed.map(renderStatus)}</BoardCompleted>
        ) : null}
        {error ? (
          <div
            role="alert"
            data-error-reason={presentedError?.reason}
            className="space-y-1.5 px-2 pt-1 text-xs text-destructive"
          >
            <ErrorMessage
              error={error.raw}
              errorReason={error.errorReason}
              errorMetadata={error.errorMetadata}
              action={t('rightSide:board.pluginStatus.actionFailed')}
            />
            {showSecretRecovery ? (
              <div>
                <button
                  type="button"
                  data-slot="plugin-secret-config-btn"
                  onClick={() => openPluginDetail(error.pluginId)}
                  className="inline-flex h-6 cursor-pointer items-center gap-1 rounded border border-emphasis/40 bg-emphasis/10 px-2 text-[11px] font-medium text-emphasis tx-fast hover:bg-emphasis/16"
                >
                  <KeyRound className="size-3" strokeWidth={1.75} />
                  <span>{t('actions.configurePluginToken')}</span>
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </BoardCard>
    </div>
  );
}

/**
 * `[Renderer]` 挂载于对话时间轴底部的单栏虚线框会话回顾、标签变更轻反馈与「下一步推荐」直发按钮组件（`design/0067`）。
 *
 * @remarks
 * - 面向全部顶层非归档主会话（不限于 Bamboo），与侧栏悬浮详情共用 `stores/session-recap` 资源；
 * - 对话回顾仅呈现精简要点列表（无「下一步」列、无冗余分组标题）；
 * - 若本轮结束存在已有标签自动增删，在回顾框内部底部以无边框、无底色行直接呈现并支持一键撤回
 *   （当关闭自动回顾而无外框包裹时，则以轻虚线外框独立承托）；
 * - 若开启「下一步推荐」，在回顾虚线框正下方渲染 2–3 枚可点击快捷按钮，点击后直接作为用户消息发送
 *   （不清空输入舱正在编写的草稿），同时立即隐匿旧回顾与推荐按钮；
 * - 严格遵守 `spec/0007`（仅面向用户感知，零底层机制外露）与 `spec/0008`（100% 语义 Token、无左竖线、
 *   正文 `select-text` 与交互控件 `select-none`、无 `transition-all` / `ease-in`、`m.*` 动效）。
 */

import * as React from 'react';
import { m } from 'motion/react';
import {
  ArrowRight,
  ChevronDown,
  CornerDownRight,
  FileText,
  Loader2,
  RefreshCw,
  RotateCcw,
  Tags,
  Trash2,
} from 'lucide-react';
import type { SessionRecapTagChange__Output } from '@shared/types/index';
import { resolveTagColorOption } from '@/features/sidebar/tagRegistry';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { formatRelativeTimeIntl } from '@/lib/formatIntl';
import { resolveVelvetTransition, SPRING_VELVET_CARD } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useConnectionStore } from '@/stores/connection.store';
import {
  observeRecap,
  peekInitialRecapState,
  recapNodeKey,
  triggerSessionRecapRefresh,
  type Resource,
  type SessionRecap,
  type SessionRecapStatus,
} from '@/stores/session-recap';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';

// ==============================
// 导出属性契约与纯显隐/还原辅助
// ==============================

/** {@link SessionRecapBar} 组件输入属性。 */
export interface SessionRecapBarProps {
  /** 目标顶层主会话 ID。 */
  readonly sessionId: string;
  /** 回顾或推荐区当前是否可见时的状态回调，供父级同步隐藏空态触发入口。 */
  readonly onVisibilityChange?: (visible: boolean) => void;
  /** 点击「下一步推荐」按钮时直接作为用户消息发送的回调；返回 `true` 表示已受理发出。 */
  readonly onSendSuggestedPrompt?: (prompt: string) => Promise<boolean> | boolean;
  /** 外部阻断态下（如断线、审批阻塞或待确认接续）禁用推荐按钮直发。 */
  readonly sendSuggestedPromptDisabled?: boolean;
  /** 初始是否展开回顾正文，默认 `true`。 */
  readonly defaultExpanded?: boolean;
  /** 外层时间线正在统一执行顺序滑入编排时抑制自身独立入场动画，避免双重位移或节奏错乱。 */
  readonly suppressEntranceMotion?: boolean;
  /** 外层附加类名。 */
  readonly className?: string;
}

/** 时间轴底部回顾与推荐区的纯显隐判定输入。 */
export interface TimelineSessionRecapVisibilityInput {
  /** 当前最新回顾与推荐载荷。 */
  readonly recap: SessionRecap | null | undefined;
  /** 服务端回顾调度与生成状态。 */
  readonly status: SessionRecapStatus | null | undefined;
  /** 是否正处于用户手动触发的刷新/生成中。 */
  readonly refreshing: boolean;
  /** 手动刷新或服务端失败错误文本。 */
  readonly refreshError: string | null | undefined;
  /** 当前会话是否存在运行中回合或首条发送占位。 */
  readonly isTurnRunning: boolean;
  /** 当前会话是否正处于等待用户回答（如 `ask_question`）的中间态。 */
  readonly waitingForDecision?: boolean;
  /** 当前已提交时间线的最末回合 ID（用于屏蔽落后于最新轮次的旧回顾回闪）。 */
  readonly lastCommittedTurnId: string;
  /** 用户发送下一句后记录的已隐匿回顾标识键；当新回顾到达或手动刷新时自动解除。 */
  readonly dismissedRecapKey: string | null;
}

/** 时间轴底部回顾与推荐区的显隐裁决结果。 */
export interface TimelineSessionRecapVisibility {
  /** 是否渲染整体区块。 */
  readonly visible: boolean;
  /** 是否展示回顾、标签轻反馈或下一步推荐正文。 */
  readonly showRecapContent: boolean;
  /** 是否展示手动刷新中的过渡状态。 */
  readonly showGenerating: boolean;
  /** 是否展示失败提示与重试入口（保持静默恒为 `false`）。 */
  readonly showFailed: boolean;
}

/** 判断回顾对象是否包含可展示的进展要点、下一步推荐或本轮标签变更。 */
export function hasSessionRecapContent(recap: SessionRecap | null | undefined): boolean {
  if (!recap) return false;
  const doneCount = Array.isArray(recap.done) ? recap.done.length : 0;
  const nextActionsCount = Array.isArray(recap.nextActions) ? recap.nextActions.length : 0;
  const tagChangesCount = Array.isArray(recap.appliedTagChanges)
    ? recap.appliedTagChanges.length
    : 0;
  return doneCount > 0 || nextActionsCount > 0 || tagChangesCount > 0;
}

/** 为单版回顾构造稳定版本标识键，用于区分旧回顾与新一轮刚生成的回顾。 */
export function buildSessionRecapIdentityKey(recap: SessionRecap | null | undefined): string {
  if (!recap) return '';
  return `${recap.throughTurnId || ''}:${recap.throughSeq || ''}:${recap.generatedUnixMs || ''}`;
}

/**
 * 基于会话当前标签 ID 集合与本轮 AI 变更记录，计算点击「撤回此次标签变更」后的目标标签 ID 集合。
 */
export function computeRevertedTagIds(
  currentTagIds: readonly string[],
  appliedTagChanges: readonly SessionRecapTagChange__Output[],
): string[] {
  const next = new Set(currentTagIds.map((id) => id.trim()).filter(Boolean));
  for (const change of appliedTagChanges) {
    const tagId = (change.tagId ?? '').trim();
    if (!tagId) continue;
    const action = (change.action ?? '').trim().toLowerCase();
    if (action === 'add') {
      next.delete(tagId);
    } else if (action === 'remove') {
      next.add(tagId);
    }
  }
  return Array.from(next);
}

/**
 * 裁决时间轴底部回顾与下一步推荐区的可见性与展示子态。
 *
 * @remarks
 * - 发送下一句后（`isTurnRunning` 为真或当前回顾键命中 `dismissedRecapKey`）立即隐藏；
 * - 若已有新轮次落入 `committedTurns`（`lastCommittedTurnId !== recap.throughTurnId`），
 *   旧轮次回顾与推荐保持隐藏，绝不在新轮次完成后的静默等待期内回闪；
 * - 后台静默排期（`SCHEDULED`）、自动生成期以及任何生成失败态均保持静默（仅写日志），
 *   仅在生成成功且包含可呈现内容时展示，用户手动刷新（`refreshing === true`）时保留过渡反馈。
 */
export function shouldShowTimelineSessionRecap(
  input: TimelineSessionRecapVisibilityInput,
): TimelineSessionRecapVisibility {
  if (input.isTurnRunning || input.waitingForDecision) {
    return {
      visible: false,
      showRecapContent: false,
      showGenerating: false,
      showFailed: false,
    };
  }

  const hasContent = hasSessionRecapContent(input.recap);
  const currentKey = buildSessionRecapIdentityKey(input.recap);
  const isStaleForLatestTurn = Boolean(
    hasContent &&
      input.recap?.throughTurnId &&
      input.lastCommittedTurnId &&
      input.recap.throughTurnId !== input.lastCommittedTurnId,
  );
  const dismissedCurrent = Boolean(
    input.dismissedRecapKey !== null &&
      (currentKey === input.dismissedRecapKey ||
        (!currentKey && input.dismissedRecapKey === '__idle_send__')),
  );

  const showRecapContent = hasContent && !isStaleForLatestTurn && !dismissedCurrent;
  const showGenerating = Boolean(input.refreshing);
  const showFailed = false;

  return {
    visible: showRecapContent || showGenerating,
    showRecapContent,
    showGenerating,
    showFailed,
  };
}

// ==============================
// 私有类型与标签变更行辅助组件
// ==============================

type RecapModelSnapshot = ReturnType<Resource['getState']> &
  Pick<Resource, 'refreshNow' | 'clear'>;

interface TagChangeStripProps {
  readonly changes: readonly SessionRecapTagChange__Output[];
  readonly undoing: boolean;
  readonly standalone: boolean;
  readonly onUndo: () => void;
}

const TagChangeStrip: React.FC<TagChangeStripProps> = ({
  changes,
  undoing,
  standalone,
  onUndo,
}) => {
  const { t } = useAppTranslation('chat');
  return (
    <div
      data-slot="session-recap-tag-changes"
      data-standalone={standalone ? 'true' : 'false'}
      className={cn(
        'flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted-foreground',
        standalone
          ? 'w-full rounded-xl border border-dashed border-border/80 bg-secondary/20 px-3.5 py-2'
          : 'pt-1',
      )}
    >
      <Tags className="size-3.5 shrink-0 text-muted-foreground/85" strokeWidth={1.75} aria-hidden="true" />
      <span className="shrink-0">{t('recap.tagsSynced')}</span>
      {changes.map((ch, idx) => {
        const isRemove = (ch.action ?? '').trim().toLowerCase() === 'remove';
        const colorOpt = resolveTagColorOption(ch.colorToken);
        return (
          <span
            key={`${ch.tagId || ch.name}-${ch.action}-${idx}`}
            data-slot="session-recap-tag-change-pill"
            data-action={isRemove ? 'remove' : 'add'}
            className={cn(
              'inline-flex h-[18px] items-center gap-0.5 rounded-sm px-1.5 text-[10.5px] font-medium leading-none',
              colorOpt.pillClassName,
              isRemove && 'line-through opacity-75',
            )}
          >
            <span aria-hidden="true">{isRemove ? '−' : '+'}</span>
            <span>{ch.name}</span>
          </span>
        );
      })}
      <button
        type="button"
        data-slot="session-recap-undo-tags-btn"
        disabled={undoing}
        onClick={onUndo}
        className="ml-auto inline-flex h-5.5 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
      >
        {undoing ? (
          <Loader2 className="size-3 animate-spin" strokeWidth={1.75} aria-hidden="true" />
        ) : (
          <RotateCcw className="size-3" strokeWidth={1.75} aria-hidden="true" />
        )}
        <span>{undoing ? t('recap.undoingTags') : t('recap.undoTags')}</span>
      </button>
    </div>
  );
};

// ==============================
// 导出时间轴底部回顾与推荐组件
// ==============================

/**
 * `[Renderer]` 挂载于主对话时间轴最底部的精简单栏虚线回顾框、标签变更轻反馈与「下一步推荐」直发按钮组件。
 */
export const SessionRecapBar: React.FC<SessionRecapBarProps> = ({
  sessionId,
  onVisibilityChange,
  onSendSuggestedPrompt,
  sendSuggestedPromptDisabled = false,
  defaultExpanded = true,
  suppressEntranceMotion = false,
  className,
}) => {
  const { t, locale } = useAppTranslation('chat');
  const nodeKey = useConnectionStore(recapNodeKey);
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isTurnRunning = useSessionStore((s) =>
    s.activeSessionId === sessionId &&
    (Boolean(s.activeTurn) ||
      s.view.turnStatus === 'TURN_STATUS_RUNNING' ||
      Boolean(s.firstMessageBySession[sessionId])),
  );
  const isWaitingForDecision = useSessionStore(
    (s) =>
      (s.pendingDecisionBySession[sessionId] ?? 0) > 0 ||
      (s.activeSessionId === sessionId &&
        (s.view.runtimeState?.waitingForDecision === true ||
          s.view.session?.waitingForDecision === true)),
  );
  const lastCommittedTurnId = useSessionStore((s) =>
    s.activeSessionId === sessionId && s.committedTurns.length > 0
      ? s.committedTurns[s.committedTurns.length - 1]!.turnId
      : '',
  );
  const userSendScrollNonce = useSessionStore((s) =>
    s.activeSessionId === sessionId ? s.userSendScrollNonce : 0,
  );

  const [modelState, setModelState] = React.useState<{
    readonly sessionId: string;
    readonly snapshot: RecapModelSnapshot | null;
  }>(() => {
    const initial = peekInitialRecapState(sessionId);
    return {
      sessionId,
      snapshot: initial
        ? {
            ...initial,
            refreshNow: () => triggerSessionRecapRefresh(sessionId),
            clear: async () => undefined,
          }
        : null,
    };
  });
  // 当 sessionId 刚切换时同步预读已水合快照，确保首帧即进入 DOM 参与 ChatTimeline 有序滑入与置底，
  // 杜绝等到 useEffect 后才突然蹦出底部回顾框引发倒序与视口跳动。
  const model: RecapModelSnapshot | null = React.useMemo(() => {
    if (modelState.sessionId === sessionId) {
      return modelState.snapshot;
    }
    const peeked = peekInitialRecapState(sessionId);
    return peeked
      ? {
          ...peeked,
          refreshNow: () => triggerSessionRecapRefresh(sessionId),
          clear: async () => undefined,
        }
      : null;
  }, [modelState.sessionId, modelState.snapshot, sessionId]);
  const [expanded, setExpanded] = React.useState(defaultExpanded);
  const [dismissedRecapKey, setDismissedRecapKey] = React.useState<string | null>(null);
  const [undoneTagKey, setUndoneTagKey] = React.useState<string | null>(null);
  const [undoingTags, setUndoingTags] = React.useState(false);
  const [sendingActionIndex, setSendingActionIndex] = React.useState<number | null>(null);

  const prevSessionIdRef = React.useRef(sessionId);
  const prevSendNonceRef = React.useRef(userSendScrollNonce);
  const latestRecapKeyRef = React.useRef('');
  const mountedRef = React.useRef(true);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  React.useEffect(() => {
    setExpanded(defaultExpanded);
    setDismissedRecapKey(null);
    setUndoneTagKey(null);
    setUndoingTags(false);
    setSendingActionIndex(null);
    prevSessionIdRef.current = sessionId;
    prevSendNonceRef.current =
      useSessionStore.getState().activeSessionId === sessionId
        ? useSessionStore.getState().userSendScrollNonce
        : 0;
    return observeRecap(sessionId, (resource) => {
      setModelState({
        sessionId,
        snapshot: {
          ...resource.getState(),
          refreshNow: resource.refreshNow,
          clear: resource.clear,
        },
      });
    });
  }, [defaultExpanded, nodeKey, sessionId]);

  const recap = model?.recap ?? null;
  const currentRecapKey = buildSessionRecapIdentityKey(recap);
  latestRecapKeyRef.current = currentRecapKey;

  const isSameSession = prevSessionIdRef.current === sessionId;
  const pendingSendDismiss = isSameSession && userSendScrollNonce > prevSendNonceRef.current;
  const effectiveDismissedRecapKey = pendingSendDismiss
    ? currentRecapKey || '__idle_send__'
    : model?.refreshing
      ? null
      : dismissedRecapKey !== null && currentRecapKey && currentRecapKey !== dismissedRecapKey
        ? null
        : dismissedRecapKey;

  // 用户在当前会话发送下一句内容时，立即隐匿当前回顾与推荐按钮，不等后端流帧往返。
  React.useEffect(() => {
    if (prevSessionIdRef.current === sessionId && userSendScrollNonce > prevSendNonceRef.current) {
      setDismissedRecapKey(latestRecapKeyRef.current || '__idle_send__');
    }
    prevSessionIdRef.current = sessionId;
    prevSendNonceRef.current = userSendScrollNonce;
  }, [sessionId, userSendScrollNonce]);

  // 当新一代回顾到达（标识键变化）或用户主动手动刷新时，解除先前的发送隐匿态。
  React.useEffect(() => {
    if (model?.refreshing) {
      setDismissedRecapKey(null);
      return;
    }
    if (dismissedRecapKey !== null && currentRecapKey && currentRecapKey !== dismissedRecapKey) {
      setDismissedRecapKey(null);
    }
  }, [currentRecapKey, dismissedRecapKey, model?.refreshing]);

  const visibility = shouldShowTimelineSessionRecap({
    recap,
    status: model?.status ?? null,
    refreshing: Boolean(model?.refreshing),
    refreshError: model?.refreshError ?? null,
    isTurnRunning,
    waitingForDecision: isWaitingForDecision,
    lastCommittedTurnId,
    dismissedRecapKey: effectiveDismissedRecapKey,
  });

  const doneItems = showableArray(recap?.done);
  const nextActions = showableArray(recap?.nextActions);
  const rawTagChanges = Array.isArray(recap?.appliedTagChanges) ? recap!.appliedTagChanges : [];
  const activeTagChanges =
    undoneTagKey && undoneTagKey === currentRecapKey ? [] : rawTagChanges;

  const hasRecapBox = visibility.showGenerating || (visibility.showRecapContent && doneItems.length > 0);
  const hasVisibleNextActions = visibility.showRecapContent && nextActions.length > 0;
  const hasVisibleTagChanges = visibility.showRecapContent && activeTagChanges.length > 0;

  const visible = Boolean(
    model && visibility.visible && (hasRecapBox || hasVisibleNextActions || hasVisibleTagChanges),
  );

  React.useEffect(() => {
    onVisibilityChange?.(visible);
  }, [onVisibilityChange, visible]);

  if (!visible || !model) {
    return null;
  }

  const { showRecapContent, showGenerating } = visibility;
  const previewText =
    showRecapContent && doneItems.length > 0
      ? doneItems[0]!
      : showGenerating
        ? t('recap.preparing')
        : '';

  const generatedUnixMs = Number(recap?.generatedUnixMs ?? 0);
  const generatedDate =
    Number.isFinite(generatedUnixMs) && generatedUnixMs > 0 ? new Date(generatedUnixMs) : null;

  const collapseMotionClass =
    resolvedMotionMode === 'off'
      ? ''
      : resolvedMotionMode === 'reduced'
        ? 'transition-opacity duration-100 ease-out'
        : 'transition-[grid-template-rows,opacity] duration-200 ease-out';

  const cardTransition = resolveVelvetTransition(resolvedMotionMode, SPRING_VELVET_CARD);

  const handleToggleExpand = () => {
    if (!showRecapContent || doneItems.length === 0) return;
    setExpanded((prev) => !prev);
  };

  const handleRefreshNow = () => {
    setDismissedRecapKey(null);
    void model.refreshNow();
  };

  const handleUndoTagChanges = async () => {
    if (undoingTags || activeTagChanges.length === 0) return;
    setUndoingTags(true);
    try {
      const store = useSessionStore.getState();
      const summary =
        store.sessions.find((s) => s.sessionId === sessionId) ??
        (store.view.session?.sessionId === sessionId ? store.view.session : null);
      const currentTagIds = (summary?.tags ?? [])
        .map((t) => t.tagId)
        .filter((id): id is string => Boolean(id));
      const revertedTagIds = computeRevertedTagIds(currentTagIds, activeTagChanges);
      await store.updateSessionMetadata({
        sessionId,
        updateTags: true,
        tagIds: revertedTagIds,
      });
      if (!mountedRef.current) return;
      setUndoneTagKey(currentRecapKey || '__undone__');
      useUiStore.getState().pushToast(t('recap.undoTagsSuccess'));
    } catch (err) {
      if (!mountedRef.current) return;
      useUiStore
        .getState()
        .pushToast(err instanceof Error ? err.message : t('recap.undoTagsFailed'), 'error');
    } finally {
      if (mountedRef.current) {
        setUndoingTags(false);
      }
    }
  };

  const handleClickNextAction = async (text: string, index: number) => {
    const trimmed = text.trim();
    if (!trimmed || !onSendSuggestedPrompt || sendSuggestedPromptDisabled || sendingActionIndex !== null) {
      return;
    }
    setSendingActionIndex(index);
    try {
      const sent = await onSendSuggestedPrompt(trimmed);
      if (mountedRef.current && sent) {
        setDismissedRecapKey(currentRecapKey || '__idle_send__');
      }
    } finally {
      if (mountedRef.current) {
        setSendingActionIndex(null);
      }
    }
  };

  return (
    <m.div
      data-slot="session-recap-bar"
      data-presentation="timeline-footer-dashed"
      data-recap-state={
        showGenerating ? 'generating' : showRecapContent ? 'ready' : 'idle'
      }
      initial={!suppressEntranceMotion && resolvedMotionMode === 'full' ? { opacity: 0, y: 6 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={suppressEntranceMotion ? { duration: 0 } : cardTransition}
      className={cn('mt-4 mb-1 w-full space-y-2 select-none', className)}
    >
      {/* 1. 单栏虚线对话回顾框（仅当存在回顾要点或手动刷新中时渲染） */}
      {hasRecapBox ? (
        <div
          data-slot="session-recap-dashed-frame"
          className="w-full rounded-xl border border-dashed border-border/80 bg-secondary/25 px-3.5 py-2.5"
        >
          <div
            data-slot="session-recap-summary-row"
            className="flex min-h-6 items-center justify-between gap-2"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {showGenerating ? (
                <Loader2
                  className="size-3.5 shrink-0 animate-spin text-emphasis"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              ) : (
                <FileText
                  className="size-3.5 shrink-0 text-emphasis"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              )}

              <span className="shrink-0 text-[12px] font-medium text-foreground">
                {t('recap.title')}
              </span>

              {!showRecapContent || doneItems.length === 0 || !expanded ? (
                previewText ? (
                  <span
                    data-slot="session-recap-preview-text"
                    className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground"
                  >
                    {previewText}
                  </span>
                ) : null
              ) : (
                <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                  {recap?.partial ? <span className="shrink-0">{t('recap.recentTurns')}</span> : null}
                  {generatedDate ? (
                    <time
                      dateTime={generatedDate.toISOString()}
                      className="truncate tabular-nums"
                    >
                      {recap?.partial ? '· ' : ''}
                      {t('recap.updatedAt', {
                        time: formatRelativeTimeIntl(generatedUnixMs, { locale }),
                      })}
                    </time>
                  ) : null}
                </div>
              )}

              {showRecapContent && doneItems.length > 0 && showGenerating ? (
                <span
                  data-slot="session-recap-inline-status"
                  className="shrink-0 rounded-sm bg-emphasis/12 px-1.5 py-0.5 text-[10.5px] font-medium text-emphasis"
                >
                  {t('recap.updating')}
                </span>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {showRecapContent && doneItems.length > 0 ? (
                <>
                  <button
                    type="button"
                    data-slot="session-recap-refresh-btn"
                    aria-label={t('recap.refreshAria')}
                    disabled={showGenerating || model.clearing}
                    onClick={handleRefreshNow}
                    className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-[11.5px] text-muted-foreground tx-fast hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <RefreshCw
                      className={cn('size-3', showGenerating && 'animate-spin')}
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                    <span>{t('recap.refresh')}</span>
                  </button>

                  <button
                    type="button"
                    data-slot="session-recap-clear-btn"
                    aria-label={t('recap.clearAria')}
                    disabled={model.clearing}
                    onClick={() => void model.clear()}
                    className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-[11.5px] text-muted-foreground tx-fast hover:bg-destructive/10 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Trash2 className="size-3" strokeWidth={1.75} aria-hidden="true" />
                    <span>{model.clearing ? t('recap.clearing') : t('recap.clear')}</span>
                  </button>

                  <button
                    type="button"
                    data-slot="session-recap-toggle-btn"
                    aria-expanded={expanded}
                    onClick={handleToggleExpand}
                    className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
                  >
                    <span>{expanded ? t('recap.collapse') : t('recap.expand')}</span>
                    <ChevronDown
                      className={cn(
                        'size-3.5 transition-transform duration-150 ease-out',
                        expanded && 'rotate-180',
                      )}
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                  </button>
                </>
              ) : null}
            </div>
          </div>

          {showRecapContent && doneItems.length > 0 ? (
            <div
              data-slot="session-recap-collapse"
              data-expanded={expanded ? 'true' : 'false'}
              aria-hidden={!expanded}
              className={cn(
                'grid',
                collapseMotionClass,
                expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
              )}
            >
              <div className="overflow-hidden">
                <div data-slot="session-recap-body" className="space-y-2 pt-2">
                  <ul
                    data-slot="session-recap-done-list"
                    className="select-text space-y-1 text-[12px] leading-relaxed text-foreground/90"
                  >
                    {doneItems.map((item, idx) => (
                      <li key={idx} className="break-words pl-2.5 -indent-2.5">
                        <span
                          aria-hidden="true"
                          className="mr-1.5 text-muted-foreground/75"
                        >
                          •
                        </span>
                        {item}
                      </li>
                    ))}
                  </ul>

                  {/* 回顾框内部包裹时：无 border、无底色直接呈现本轮标签变更轻反馈 */}
                  {hasVisibleTagChanges ? (
                    <TagChangeStrip
                      changes={activeTagChanges}
                      undoing={undoingTags}
                      standalone={false}
                      onUndo={() => void handleUndoTagChanges()}
                    />
                  ) : null}

                  {model.failed ? (
                    <p role="alert" className="text-[11.5px] text-destructive">
                      {t('recap.clearFailed')}
                    </p>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* 2. 独立标签变更轻反馈（仅当未开启自动回顾而上方无外框包裹时使用轻虚线框承托） */}
      {!hasRecapBox && hasVisibleTagChanges ? (
        <TagChangeStrip
          changes={activeTagChanges}
          undoing={undoingTags}
          standalone
          onUndo={() => void handleUndoTagChanges()}
        />
      ) : null}

      {/* 3. 对话回顾下方的「下一步推荐」竖排单列快捷直发按钮组（首项为主线推荐，其余为关联发散可选） */}
      {hasVisibleNextActions ? (
        <div
          data-slot="session-next-actions"
          role="group"
          aria-label={t('recap.nextActionsAria')}
          className="flex flex-col items-start gap-1.5"
        >
          {nextActions.map((action, idx) => {
            const isPrimaryChoice = idx === 0;
            const isSendingThis = sendingActionIndex === idx;
            const disabled =
              sendSuggestedPromptDisabled ||
              !onSendSuggestedPrompt ||
              sendingActionIndex !== null;
            return (
              <button
                key={`${action}-${idx}`}
                type="button"
                data-slot="session-next-action-btn"
                data-recommended={isPrimaryChoice ? 'true' : 'false'}
                disabled={disabled}
                onClick={() => void handleClickNextAction(action, idx)}
                className={cn(
                  'group/na inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-left text-[12px] text-foreground shadow-2xs tx-fast disabled:cursor-not-allowed disabled:opacity-55',
                  isPrimaryChoice
                    ? 'border-primary/35 bg-primary/[0.04] hover:border-primary/55 hover:bg-primary/[0.08]'
                    : 'border-border/85 bg-card/90 hover:border-emphasis/45 hover:bg-accent/55',
                )}
              >
                {isSendingThis ? (
                  <Loader2
                    className="size-3.5 shrink-0 animate-spin text-emphasis"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                ) : (
                  <CornerDownRight
                    className={cn(
                      'size-3.5 shrink-0 tx-fast',
                      isPrimaryChoice
                        ? 'text-emphasis'
                        : 'text-muted-foreground/80 group-hover/na:text-emphasis/80',
                    )}
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                )}
                <span className="min-w-0 break-words leading-snug">{action}</span>
                <ArrowRight
                  className="size-3 shrink-0 text-muted-foreground/70 transition-transform duration-150 ease-out group-hover/na:translate-x-0.5 group-hover/na:text-emphasis"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              </button>
            );
          })}
        </div>
      ) : null}
    </m.div>
  );
};
SessionRecapBar.displayName = 'SessionRecapBar';

// ==============================
// 私有字符串数组清洗辅助
// ==============================

function showableArray(raw: readonly string[] | null | undefined): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => item.trim()).filter(Boolean);
}

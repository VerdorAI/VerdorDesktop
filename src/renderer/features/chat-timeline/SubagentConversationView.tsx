/**
 * `[Renderer]` 外部只读子代理对话观察视图（`design/0038`）。
 *
 * @remarks
 * 当用户点击主时间线中的子代理委派小卡片或右侧实况看板「智能体」条目时，
 * 在当前会话主画布内平滑切入本视图：
 * - **高度复用主对话渲染体系**：直接将外部子代理的同构 `TimelineItem[]` 组装为标准
 *   {@link TimelineTurn} 交由 {@link MessageTurn} 渲染（复用 `ActivityTimeline`、`TimelineStep`、
 *   Diff 翻页计数与右侧预览、`GitTimelineItem` 与 `VerdorMarkdown` 正文）；
 * - **单焦点审批与严格无对话框边界**：所有子代理的权限审批统一收口在主对话（Main）展示与裁决，
 *   本只读视图绝不渲染 `ApprovalDock` 或 `ComposerBar`，仅在存在待审批时于底部只读栏提示返回主对话处理。
 */

import * as React from 'react';
import { ArrowLeft, Bot, Eye, Loader2, ShieldAlert, Square } from 'lucide-react';
import { CorridorColumn } from '@/app/layout/CorridorMotion';
import { ChatStageResizeHandles, useChatStageWidth } from '@/app/layout/chatStageWidth';
import { useMediaLightboxStore } from '@/components/common/mediaLightbox.store';
import { ScrollEdgeBlurFade } from '@/components/common/ScrollEdgeBlurFade';
import {
  buildSubagentTimelineTurn,
  isAsyncSubagentSpawnTool,
  type ExternalSubagentState,
  type ToolCallTimelineItem,
} from '@/entities/timeline/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { formatDurationMs } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { MessageTurn } from './MessageTurn';

// ==============================
// 导出属性契约与只读对话观察视图
// ==============================

export interface SubagentConversationViewProps {
  /** 待查看的外部子代理标识（L1 `childSessionId`、L2 `meta:<tcID>` 或 L3 派生 ID）。 */
  readonly subagentId: string;
  /** 返回顶层主对话视图的回调。 */
  readonly onBack: () => void;
  /** 点击任意文件 Diff 计数时的跳转回调（透传给复用的 `MessageTurn`）。 */
  readonly onOpenDiff?: (filePath?: string) => void;
  /** 右侧悬浮实况看板处于独立占列模式时需让出的右侧占位宽度（像素）。 */
  readonly columnBoardReservePx?: number;
  /** 附加到根容器的样式类名。 */
  readonly className?: string;
}

function extractAliasParentToolCallId(cleanId: string): string {
  if (cleanId.startsWith('meta:')) {
    return cleanId.slice('meta:'.length).trim();
  }
  if (cleanId.startsWith('agy-subagent:')) {
    const rest = cleanId.slice('agy-subagent:'.length).trim();
    const colonIdx = rest.lastIndexOf(':');
    return colonIdx > 0 ? rest.slice(0, colonIdx).trim() : rest;
  }
  if (cleanId.startsWith('claude-task:')) {
    return cleanId.slice('claude-task:'.length).trim();
  }
  if (cleanId.startsWith('codex-collab:')) {
    return cleanId.slice('codex-collab:'.length).trim();
  }
  if (cleanId.startsWith('tool-')) {
    return cleanId.slice('tool-'.length).trim();
  }
  return '';
}

function resolveSubagentContext(
  items: readonly { readonly kind: string }[],
  externalSubagents: readonly ExternalSubagentState[],
  subagentId: string,
): {
  readonly externalSubagent: ExternalSubagentState | null;
  readonly parentTool: ToolCallTimelineItem | null;
} {
  const cleanId = subagentId.trim();
  const candidates: ToolCallTimelineItem[] = [];
  for (const item of items) {
    if (item.kind === 'tool_call') {
      candidates.push(item as ToolCallTimelineItem);
    }
  }
  for (const sub of externalSubagents) {
    for (const item of sub.items) {
      if (item.kind === 'tool_call') {
        candidates.push(item as ToolCallTimelineItem);
      }
    }
  }

  let matchedSub = externalSubagents.find((item) => item.subagentId === cleanId) ?? null;

  // 若视图由 meta:<tcID> / agy-subagent:<tcID> / claude-task:<tcID> / codex-collab:<tcID> 打开，
  // 而后端随后已归并到关联同一 parentToolCallId 的规范子代理，无缝切换跟踪。
  const aliasTcId = extractAliasParentToolCallId(cleanId);
  if (!matchedSub && aliasTcId) {
    matchedSub =
      externalSubagents.find(
        (item) => item.parentToolCallId === aliasTcId || item.subagentId === cleanId,
      ) ?? null;
  }

  const findTool = (ext: ExternalSubagentState | null): ToolCallTimelineItem | null => {
    for (const tool of candidates) {
      if (tool.linkedSubagentId === cleanId) return tool;
      if (ext?.subagentId && tool.linkedSubagentId === ext.subagentId) return tool;
      if (tool.activity.subagent?.childId === cleanId) return tool;
      if (ext?.subagentId && tool.activity.subagent?.childId === ext.subagentId) return tool;
      if (tool.id === cleanId || tool.toolCallId === cleanId) return tool;
      if (ext?.parentToolCallId && tool.toolCallId === ext.parentToolCallId) return tool;
      if (aliasTcId && tool.toolCallId === aliasTcId) return tool;
    }
    return null;
  };

  const parentTool = findTool(matchedSub);

  // 若视图以 L3 父工具 ID（如 tool-tc-1）打开，随后升级出 L1/L2/合成 externalSubagent，通过父工具关联自动命中。
  if (!matchedSub && parentTool) {
    const linkedIds = [
      parentTool.linkedSubagentId,
      parentTool.activity.subagent?.childId,
      parentTool.toolCallId ? `meta:${parentTool.toolCallId}` : '',
      parentTool.toolCallId ? `agy-subagent:${parentTool.toolCallId}` : '',
      parentTool.toolCallId ? `claude-task:${parentTool.toolCallId}` : '',
      parentTool.toolCallId ? `codex-collab:${parentTool.toolCallId}` : '',
    ].filter((v): v is string => Boolean(v && v.trim()));
    matchedSub =
      externalSubagents.find(
        (item) =>
          linkedIds.includes(item.subagentId) ||
          (Boolean(parentTool.toolCallId) && item.parentToolCallId === parentTool.toolCallId),
      ) ?? null;
  }

  return {
    externalSubagent: matchedSub,
    parentTool,
  };
}

/**
 * `[Renderer]` 复用主对话渲染管线的外部子代理只读观察界面（无输入对话框）。
 */
export function SubagentConversationView({
  subagentId,
  onBack,
  onOpenDiff,
  columnBoardReservePx = 0,
  className,
}: SubagentConversationViewProps) {
  const { t } = useAppTranslation('chat');
  const view = useSessionStore((s) => s.view);
  const [cancelling, setCancelling] = React.useState(false);
  const scrollRef = React.useRef<HTMLDivElement | null>(null);

  const { externalSubagent, parentTool } = React.useMemo(
    () => resolveSubagentContext(view.items, view.externalSubagents, subagentId),
    [subagentId, view.externalSubagents, view.items],
  );

  const effectiveSubagentId = externalSubagent?.subagentId || subagentId;

  const isParentTurnRunning = React.useMemo(() => {
    if (view.turnStatus !== 'TURN_STATUS_RUNNING') return false;
    const toolTurnId = (parentTool?.turnId || '').trim();
    if (!toolTurnId) return true;
    return !view.committedTurns.some(
      (turn) => turn.turnId === toolTurnId && turn.status !== 'running',
    );
  }, [parentTool?.turnId, view.committedTurns, view.turnStatus]);

  const subTurn = React.useMemo(
    () =>
      buildSubagentTimelineTurn({
        subagentId: effectiveSubagentId,
        externalSubagent,
        parentTool,
        isParentTurnRunning,
      }),
    [effectiveSubagentId, externalSubagent, isParentTurnRunning, parentTool],
  );

  const subApprovals = React.useMemo(
    () =>
      view.pendingApprovals.filter(
        (approval) =>
          (approval.subagentId &&
            (approval.subagentId === subagentId ||
              approval.subagentId === effectiveSubagentId)) ||
          (parentTool && approval.toolCallId === parentTool.toolCallId),
      ),
    [effectiveSubagentId, parentTool, subagentId, view.pendingApprovals],
  );

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      const uiState = useUiStore.getState();
      if (
        useMediaLightboxStore.getState().open ||
        uiState.hoverCardOpenCount > 0 ||
        uiState.popoverOpenCount > 0 ||
        uiState.modalOpenCount > 0 ||
        uiState.commandPaletteOpen ||
        uiState.diagnosticsModalOpen ||
        uiState.settingsModalOpen
      ) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      onBack();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onBack]);

  const rawState = (externalSubagent?.state || '').trim().toLowerCase();
  const isApproval = rawState === 'requires_action' || subApprovals.length > 0;
  const isRunning =
    !isApproval &&
    (rawState === 'running' ||
      rawState === 'in_progress' ||
      rawState === 'pending' ||
      rawState === 'active' ||
      rawState === 'starting' ||
      (!externalSubagent &&
        (parentTool?.status === 'running' ||
          (parentTool != null &&
            !parentTool.isError &&
            isParentTurnRunning &&
            isAsyncSubagentSpawnTool(parentTool.toolName, parentTool.inputJson)))));
  const isCancelled = rawState === 'cancelled';
  const isFailed = rawState === 'failed' || rawState === 'error' || Boolean(parentTool?.isError);
  const isLive = isRunning || isApproval;

  const statusText = isApproval
    ? t('subagent.statusApproval')
    : isRunning
      ? t('subagent.statusRunning')
      : isCancelled
        ? t('subagent.statusCancelled')
        : isFailed
          ? t('subagent.statusFailed')
          : t('subagent.statusCompleted');

  const roleTitle =
    externalSubagent?.title?.trim() ||
    parentTool?.activity.subagent?.role?.trim() ||
    parentTool?.activity.subagent?.agentType?.trim() ||
    t('subagent.defaultRole');
  const agentType = parentTool?.activity.subagent?.agentType?.trim() || '';
  const typeTag =
    agentType && agentType.toLowerCase() !== roleTitle.toLowerCase() ? agentType : '';
  const parentTitle = view.session?.title?.trim() || t('subagent.defaultParent');
  const canCancel = Boolean(externalSubagent?.canCancel && isLive);
  const durationLabel =
    !isLive && parentTool?.durationMs ? formatDurationMs(parentTool.durationMs) : '';

  const handleCancel = React.useCallback(async () => {
    if (!externalSubagent || !externalSubagent.canCancel || cancelling) return;
    setCancelling(true);
    try {
      await useSessionStore
        .getState()
        .cancelExternalSubagent(externalSubagent.subagentId, view.session?.sessionId);
      useUiStore.getState().pushToast(t('subagent.cancelRequestedToast', { role: roleTitle }));
    } catch (err) {
      useUiStore
        .getState()
        .pushToast(
          t('subagent.cancelFailedToast', {
            error: err instanceof Error ? err.message : String(err),
          }),
          'error',
        );
    } finally {
      setCancelling(false);
    }
  }, [cancelling, externalSubagent, roleTitle, t, view.session?.sessionId]);

  const reserveStyle = React.useMemo<React.CSSProperties | undefined>(
    () =>
      columnBoardReservePx > 0
        ? { paddingRight: `${columnBoardReservePx + 24}px` }
        : undefined,
    [columnBoardReservePx],
  );

  const { maxWidthStyle: stageMaxWidthStyle } = useChatStageWidth({
    columnBoardReservePxOverride: columnBoardReservePx,
  });

  const hasVisibleBody = subTurn.items.length > 0;
  const hasRichProgress = subTurn.items.some((entry) => entry.kind !== 'user');
  const hasPendingApprovalsInMain = subApprovals.length > 0;

  return (
    <div
      data-slot="subagent-conversation-view"
      data-subagent-id={subagentId}
      className={cn('relative flex h-full min-h-0 flex-1 flex-col', className)}
    >
      {/* 顶部返回与面包屑状态条 */}
      <header
        data-slot="subagent-view-header"
        style={reserveStyle}
        className="shrink-0 border-b border-border/65 bg-background/96 px-6 py-2.5"
      >
        <CorridorColumn
          style={stageMaxWidthStyle}
          className="mx-auto flex w-full items-center justify-between gap-3"
        >
          <div className="flex min-w-0 items-center gap-2 text-[13px]">
            <button
              type="button"
              data-slot="subagent-back-btn"
              onClick={onBack}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[12.5px] font-medium text-muted-foreground tx-fast hover:bg-accent/70 hover:text-foreground"
            >
              <ArrowLeft className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span>{t('subagent.backToMain')}</span>
            </button>

            <span className="text-border" aria-hidden="true">
              /
            </span>

            <span className="hidden max-w-[11rem] truncate text-muted-foreground sm:inline">
              {parentTitle}
            </span>

            <span className="hidden text-border sm:inline" aria-hidden="true">
              /
            </span>

            <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-foreground">
              {isRunning ? (
                <Loader2 className="size-3.5 shrink-0 spin-slow text-emphasis" strokeWidth={1.75} />
              ) : (
                <Bot
                  className={cn(
                    'size-3.5 shrink-0',
                    isApproval ? 'text-amber' : isFailed ? 'text-destructive' : 'text-emphasis',
                  )}
                  strokeWidth={1.75}
                />
              )}
              <span data-slot="subagent-view-title" className="truncate">
                {roleTitle}
              </span>
            </span>

            {typeTag ? (
              <span className="shrink-0 rounded-md bg-muted/75 px-1.5 py-0.5 text-[11px] text-muted-foreground">
                {typeTag}
              </span>
            ) : null}

            <span
              data-slot="subagent-view-status"
              className={cn(
                'inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium tabular',
                isApproval
                  ? 'bg-amber/12 text-amber'
                  : isRunning
                    ? 'bg-emphasis/10 text-emphasis'
                    : isFailed
                      ? 'bg-destructive/10 text-destructive'
                      : 'bg-muted/75 text-muted-foreground',
              )}
            >
              {isLive ? (
                <span
                  className={cn(
                    'size-1.5 rounded-full animate-pulse',
                    isApproval ? 'bg-amber' : 'bg-primary',
                  )}
                  aria-hidden="true"
                />
              ) : null}
              <span>{durationLabel ? `${statusText} · ${durationLabel}` : statusText}</span>
            </span>
          </div>

          {canCancel ? (
            <button
              type="button"
              data-slot="subagent-view-cancel-btn"
              disabled={cancelling}
              onClick={() => void handleCancel()}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-destructive/30 bg-destructive/8 px-2.5 py-1 text-[12px] font-medium text-destructive tx-fast hover:bg-destructive/15 disabled:opacity-50"
            >
              <Square className="size-2.5" strokeWidth={1.75} aria-hidden="true" />
              <span>{cancelling ? t('subagent.cancelling') : t('subagent.cancel')}</span>
            </button>
          ) : null}
        </CorridorColumn>
      </header>

      {/* 中间对话阅读廊：100% 复用主对话 MessageTurn 渲染管线（审批统一收口于主对话，此处恒传空审批集） */}
      <div className="isolate relative flex min-h-0 flex-1 flex-col">
        <div
          ref={scrollRef}
          data-slot="subagent-view-scroll"
          data-timeline-scroll
          style={reserveStyle}
          className="verdor-floating-scrollbar min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-6 py-6"
        >
          <CorridorColumn style={stageMaxWidthStyle} className="mx-auto w-full space-y-3">
            {hasVisibleBody ? (
              <MessageTurn
                key={`${view.session?.sessionId}:${effectiveSubagentId}`}
                turn={subTurn}
                isActiveTurn={isLive}
                isLatestTurn
                isHydrated={!isLive}
                capabilities={view.capabilities}
                onOpenDiff={onOpenDiff}
                canFork={false}
                canRollback={false}
                canRollbackFiles={false}
              />
            ) : (
              <div className="rounded-xl border border-border/70 bg-card/70 px-5 py-6 text-center text-[13px] text-muted-foreground">
                {isLive ? t('subagent.initializing') : t('subagent.noRecords')}
              </div>
            )}

            {isLive ? (
              <div
                data-slot="subagent-live-progress"
                className="flex items-center gap-2 text-[12.5px] text-muted-foreground"
              >
                <Loader2 className="size-3.5 spin-slow text-emphasis" strokeWidth={1.75} />
                <span>
                  {hasRichProgress
                    ? t('subagent.liveProgressRich')
                    : t('subagent.liveProgressStarting')}
                </span>
              </div>
            ) : null}
          </CorridorColumn>
        </div>
        <ScrollEdgeBlurFade
          scrollRef={scrollRef}
          observeKey={`${view.session?.sessionId ?? ''}:${effectiveSubagentId}`}
          rightInsetPx={10}
        />
      </div>

      {/* 底部只读提示栏：严格无对话框 / 无输入舱；有待审批时引导回到主对话统一裁决 */}
      <footer
        data-slot="subagent-readonly-footer"
        style={reserveStyle}
        className="shrink-0 px-6 pb-4 pt-2"
      >
        <CorridorColumn
          style={stageMaxWidthStyle}
          className={cn(
            'mx-auto flex w-full items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-[12px] shadow-xs',
            hasPendingApprovalsInMain
              ? 'border-amber/40 bg-amber/10 text-foreground'
              : 'border-border/75 bg-card/90 text-muted-foreground',
          )}
        >
          <div className="flex min-w-0 items-center gap-2">
            {hasPendingApprovalsInMain ? (
              <ShieldAlert className="size-3.5 shrink-0 text-amber" strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <Eye className="size-3.5 shrink-0 text-muted-foreground/85" strokeWidth={1.75} aria-hidden="true" />
            )}
            <span className="truncate">
              {hasPendingApprovalsInMain
                ? t('subagent.approvalsRedirect', { count: subApprovals.length })
                : t('subagent.readonlyNotice')}
            </span>
          </div>
          <button
            type="button"
            data-slot="subagent-footer-back-btn"
            onClick={onBack}
            className={cn(
              'shrink-0 cursor-pointer rounded-md px-2.5 py-1 text-[12px] font-medium tx-fast',
              hasPendingApprovalsInMain
                ? 'bg-primary text-primary-foreground hover:opacity-90'
                : 'text-emphasis hover:bg-emphasis/10',
            )}
          >
            {hasPendingApprovalsInMain ? t('subagent.gotoMainApproval') : t('subagent.backToMain')}
          </button>
        </CorridorColumn>
      </footer>

      <ChatStageResizeHandles columnBoardReservePx={columnBoardReservePx} />
    </div>
  );
}

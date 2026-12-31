/**
 * `[Renderer]` 输入舱一体化「顶沿托盘（DockedRim）」内部纯业务内容子组件集合（`BUG 0129`）。
 *
 * @remarks
 * 本模块仅承载顶沿托盘内部的业务展示与交互逻辑，**绝不自行包裹 `<DockedRim>` 外壳**，
 * 统一由 {@link ComposerBar} 内建的 {@link ComposerDockedRim} 共享壳体负责物理层叠、
 * 双主题材质与接缝咬合。
 */

import * as React from 'react';
import type { TurnAttachmentInput } from '@shared/types/index';
import {
  ArrowUpToLine, ChevronDown, ChevronUp, Loader2, MessageCircleQuestion, Pause, Pencil, Play,
  SendHorizontal, ShieldAlert, Trash2, Undo2,
} from 'lucide-react';
import { DockedRimRow, QueueStackLayers } from '@/components/ui/docked-rim';
import { VelvetCollapse } from '@/components/ui/velvet-collapse';
import { renderQueuedSummaryContent } from '@/features/approval';
import { collectKnownSkillNames } from '@/features/composer/composerTriggers';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { cn } from '@/lib/utils';
import { useSessionStore } from '@/stores/session.store';
import { useWorkspaceStore } from '@/stores/workspace.store';

// ==============================
// 导出纯业务内容子组件
// ==============================

/**
 * {@link AskCollapsedRimContent} 属性。
 */
export interface AskCollapsedRimContentProps {
  /** 待确认问题总数（未知时传 `0`）。 */
  readonly questionCount: number;
  /** 点击「展开回答」恢复悬浮问答浮层的回调。 */
  readonly onExpand: () => void;
}

/**
 * `[Renderer]` 已暂收待确认问答的顶沿托盘单行摘要内容。
 */
export const AskCollapsedRimContent: React.FC<AskCollapsedRimContentProps> = React.memo(
  function AskCollapsedRimContent({ questionCount, onExpand }) {
    const { t } = useAppTranslation('chat');
    return (
      <DockedRimRow className="py-1.5 text-[11.5px]">
        <div className="flex min-w-0 items-center gap-2">
          <MessageCircleQuestion
            className="size-3.5 shrink-0 text-emphasis"
            strokeWidth={1.8}
            aria-hidden="true"
          />
          <span className="truncate font-medium text-foreground">
            {questionCount > 0
              ? t('rim.askCollapsedWithCount', { count: questionCount })
              : t('rim.askCollapsed')}
          </span>
        </div>
        <button
          type="button"
          data-slot="ask-question-expand"
          onClick={onExpand}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-sm bg-emphasis/12 px-2 py-0.5 text-[11px] font-medium text-emphasis tx-fast hover:bg-emphasis/20"
        >
          <span>{t('rim.askExpand')}</span>
          <ChevronUp className="size-3" strokeWidth={2} aria-hidden="true" />
        </button>
      </DockedRimRow>
    );
  },
);
AskCollapsedRimContent.displayName = 'AskCollapsedRimContent';

/**
 * {@link QueueCollapsedRimContent} 属性。
 */
export interface QueueCollapsedRimContentProps {
  /** 待发队列总条数（远端插入/排队 + 本机暂存合并计数）。 */
  readonly totalCount: number;
  /** 队列当前是否处于暂停状态。 */
  readonly paused?: boolean;
  /** 存在待人工核对草稿时的条数。 */
  readonly recoverableCount?: number;
  /** 可选远端状态标签文案（例如「已受理，等待发送」）。 */
  readonly statusLabel?: string;
  /** 点击展开恢复完整待发队列浮层的回调。 */
  readonly onExpand: () => void;
}

/**
 * `[Renderer]` 已暂收待发队列的顶沿托盘单行摘要内容（避免悬浮面板遮挡主对话时间线）。
 */
export const QueueCollapsedRimContent: React.FC<QueueCollapsedRimContentProps> = React.memo(
  function QueueCollapsedRimContent({
    totalCount,
    paused = false,
    recoverableCount = 0,
    statusLabel,
    onExpand,
  }) {
    const { t } = useAppTranslation('chat');
    const summaryLabel =
      recoverableCount > 0
        ? t('rim.queueRecoverable', { count: recoverableCount })
        : statusLabel || t('rim.queueWaiting');
    const isAlertTone = paused || recoverableCount > 0;

    return (
      <DockedRimRow className="py-1.5 text-[11.5px]">
        <button
          type="button"
          data-slot="queued-messages-expand-row"
          onClick={onExpand}
          aria-label={
            totalCount > 0
              ? t('rim.queueExpandAriaWithCount', { count: totalCount })
              : t('rim.queueExpandAria')
          }
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left tx-fast hover:text-emphasis"
        >
          <span
            aria-hidden="true"
            className={cn(
              'size-1.5 shrink-0 rounded-full',
              isAlertTone ? 'bg-amber' : 'bg-primary dot-running',
            )}
          />
          <span className="truncate font-medium text-foreground">
            {paused ? t('rim.queuePausedPrefix') : ''}
            {summaryLabel}
          </span>
          {totalCount > 0 ? (
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular">
              {t('rim.queueCount', { count: totalCount })}
            </span>
          ) : null}
        </button>
        <button
          type="button"
          data-slot="queued-messages-expand-btn"
          onClick={onExpand}
          aria-label={t('rim.queueExpandAria')}
          title={t('rim.queueExpandTitle')}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-sm bg-emphasis/10 px-2 py-0.5 text-[11px] font-medium text-emphasis tx-fast hover:bg-emphasis/18"
        >
          <span>{t('rim.queueExpand')}</span>
          <ChevronUp className="size-3" strokeWidth={2} aria-hidden="true" />
        </button>
      </DockedRimRow>
    );
  },
);
QueueCollapsedRimContent.displayName = 'QueueCollapsedRimContent';

/**
 * {@link SubSessionApprovalRedirectRimContent} 属性。
 */
export interface SubSessionApprovalRedirectRimContentProps {
  /** 汇聚至主对话的待确认审批条数。 */
  readonly count: number;
  /** 点击「前往主对话」的回调（为空时隐藏跳转按钮）。 */
  readonly onReturnToMain?: () => void;
  /** 可选按钮 `data-slot` 标识（默认 `'subsession-goto-main-approval-btn'`）。 */
  readonly buttonDataSlot?: string;
}

/**
 * `[Renderer]` 协作任务待审批事项汇聚至主对话时的顶沿托盘提醒内容。
 */
export const SubSessionApprovalRedirectRimContent: React.FC<SubSessionApprovalRedirectRimContentProps> =
  React.memo(function SubSessionApprovalRedirectRimContent({
    count,
    onReturnToMain,
    buttonDataSlot = 'subsession-goto-main-approval-btn',
  }) {
    const { t } = useAppTranslation('chat');
    return (
      <DockedRimRow className="py-1.5 text-[11.5px]">
        <div className="flex min-w-0 items-center gap-2">
          <ShieldAlert className="size-3.5 shrink-0 text-amber" strokeWidth={1.8} aria-hidden="true" />
          <span className="truncate font-medium">
            {t('rim.subsessionApprovalRedirect', { count })}
          </span>
        </div>
        {onReturnToMain ? (
          <button
            type="button"
            data-slot={buttonDataSlot}
            onClick={onReturnToMain}
            className="shrink-0 cursor-pointer rounded-sm bg-amber/15 px-2 py-0.5 text-[11px] font-medium text-amber tx-fast hover:bg-amber/25"
          >
            {t('rim.gotoMain')}
          </button>
        ) : null}
      </DockedRimRow>
    );
  });
SubSessionApprovalRedirectRimContent.displayName = 'SubSessionApprovalRedirectRimContent';

/**
 * 可恢复未决投递草稿条目结构。
 */
export interface RecoverableDeliveryEntry {
  readonly id: string;
  readonly state?: string;
  readonly reason?: string;
  readonly text: string;
  readonly attachments?: readonly TurnAttachmentInput[];
}

/**
 * {@link RemoteQueueItemActions} 属性。
 */
export interface RemoteQueueItemActionsProps {
  /** 待发条目的稳定投递标识。 */
  readonly deliveryId: string;
  /** 队列问题状态是否已完整水合（仅完整时允许单项操控）。 */
  readonly issuesComplete: boolean;
  /** 当前会话是否存在运行中的回合。 */
  readonly isTurnRunning: boolean;
  /** 当前条目是否允许无中断插入当前轮（仅排队项为 true）。 */
  readonly canInsertInTurn: boolean;
  /** 当前引擎是否支持原生同轮无中断插入。 */
  readonly supportsInTurnSteer: boolean;
  /** 远端队列当前是否处于暂停状态。 */
  readonly paused: boolean;
  /** 是否正在执行队列异步管理请求。 */
  readonly busy: boolean;
  /** 是否存在任意阻塞门控（审批 / 问答 / 授权）。 */
  readonly hasBlockingGate: boolean;
  /** 是否存在待用户回答的非阻塞问答决策（与普通工具审批分离，BUG 0147）。 */
  readonly hasPendingAskQuestion: boolean;
  /** 触发单条远端队列动作的回调（发送 / 编辑 / 删除）。 */
  readonly onAction: (action: 'insert_now' | 'promote' | 'dispatch_now' | 'withdraw' | 'delete', id: string) => void;
}

/**
 * `[Renderer]` 远端待发队列单行右侧三图标动作组（发送、编辑、删除）。
 */
export const RemoteQueueItemActions: React.FC<RemoteQueueItemActionsProps> = React.memo(
  function RemoteQueueItemActions({
    deliveryId,
    issuesComplete,
    isTurnRunning,
    canInsertInTurn,
    supportsInTurnSteer,
    paused,
    busy,
    hasBlockingGate,
    hasPendingAskQuestion,
    onAction,
  }) {
    const { t } = useAppTranslation('chat');
    if (!issuesComplete) return null;
    // 运行中的插入消息本就处于等待 Daemon 受理态，仅保留「编辑」与「删除」按钮，不渲染无意义的发送按钮；
    // 排队消息或非运行态则保留发送 / 插入当前轮 / 置顶按钮（dispatch_now 仅用于空闲态，不借用强停活跃轮）。
    const showSendAction = !isTurnRunning || canInsertInTurn;
    const send = !isTurnRunning
      ? ({
          action: 'dispatch_now',
          slot: 'dispatch-now-delivery',
          label: t('rim.itemActions.dispatchNow'),
          title: t('rim.itemActions.dispatchNow'),
        } as const)
      : supportsInTurnSteer
        ? ({
            action: 'insert_now',
            slot: 'insert-now-delivery',
            label: t('rim.itemActions.insertNow'),
            title: t('rim.itemActions.insertNowTitle'),
          } as const)
        : ({
            action: 'promote',
            slot: 'promote-delivery',
            label: t('rim.itemActions.promote'),
            title: t('rim.itemActions.promoteTitle'),
          } as const);
    const sendDisabled = busy || (isTurnRunning && paused) ||
      (send.action === 'insert_now' ? hasPendingAskQuestion : hasBlockingGate);
    const sendTitle = isTurnRunning && paused ? t('rim.itemActions.resumeFirst') : send.title;
    const SendIcon = send.action === 'promote' ? ArrowUpToLine : SendHorizontal;

    return (
      <div
        data-slot="remote-queue-item-actions"
        className="ml-auto flex shrink-0 items-center gap-0.5 text-muted-foreground select-none"
      >
        {showSendAction ? (
          <button
            type="button"
            data-slot={send.slot}
            aria-label={send.label}
            title={sendTitle}
            disabled={sendDisabled}
            onClick={() => onAction(send.action, deliveryId)}
            className="flex size-6 items-center justify-center rounded-sm tx-fast cursor-pointer hover:bg-emphasis/14 hover:text-emphasis disabled:pointer-events-none disabled:opacity-40"
          >
            <SendIcon className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          </button>
        ) : null}
        <button
          type="button"
          data-slot="withdraw-delivery"
          aria-label={t('rim.itemActions.editMessage')}
          title={t('rim.itemActions.withdrawToComposer')}
          disabled={busy}
          onClick={() => onAction('withdraw', deliveryId)}
          className="flex size-6 items-center justify-center rounded-sm tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
        >
          <Pencil className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </button>
        <button
          type="button"
          data-slot="delete-delivery"
          aria-label={t('rim.itemActions.deleteMessage')}
          title={canInsertInTurn ? t('rim.itemActions.deleteQueued') : t('rim.itemActions.deleteInserted')}
          disabled={busy}
          onClick={() => onAction('delete', deliveryId)}
          className="flex size-6 items-center justify-center rounded-sm tx-fast cursor-pointer hover:bg-destructive/10 hover:text-destructive disabled:pointer-events-none disabled:opacity-40"
        >
          <Trash2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
    );
  },
);
RemoteQueueItemActions.displayName = 'RemoteQueueItemActions';

/**
 * {@link RemoteQueueRimContent} 属性。
 */
export interface RemoteQueueRimContentProps {
  /** 多条待发消息默认只展示队首，与本机队列一致。 */
  readonly defaultExpanded?: boolean;
  /** 远端队列是否处于暂停态。 */
  readonly paused: boolean;
  /** 远端队列暂停或状态说明。 */
  readonly reason?: string;
  /** 队列状态标签文案（例如「等待发送」）。 */
  readonly statusLabel?: string;
  /** 远端队列是否包含待发送条目。 */
  readonly hasPendingRemote: boolean;
  /** 远端队列未决核对项是否已完整拉取。 */
  readonly issuesComplete: boolean;
  /** 是否允许一键全部撤回并编辑。 */
  readonly canRetrieve: boolean;
  /** 是否正处于队列控制请求中。 */
  readonly busy: boolean;
  /** 当前是否存在审批或问答阻塞门控。 */
  readonly hasBlockingGate: boolean;
  /** 待核对/未发送的草稿列表。 */
  readonly recoverable: readonly RecoverableDeliveryEntry[];
  /** 待插入发送的消息文案列表。 */
  readonly steering: readonly string[];
  /** 对应插入发送条目的稳定 ID 列表。 */
  readonly steeringIds?: readonly string[];
  /** 待整轮后排队发送的消息文案列表。 */
  readonly followUp: readonly string[];
  /** 对应排队发送条目的稳定 ID 列表。 */
  readonly followUpIds?: readonly string[];
  /** 可选：按投递 ID 映射的本窗口附件摘要（如 `1 张图片`），用于在队列行内提示携带的图片/附件。 */
  readonly attachmentSummaryById?: ReadonlyMap<string, string>;
  /** 队列动作回调（`resume` / `pause` / `all` / `acknowledge`）。 */
  readonly onQueueAction: (action: 'resume' | 'pause' | 'all' | 'acknowledge', itemId: string) => void;
  /** 将待核对草稿（含可选附件）取回至当前输入框的回调。 */
  readonly onRecoverDraft: (text: string, attachments?: readonly TurnAttachmentInput[]) => void;
  /** 渲染单条远端队列行动作控件的回调。 */
  readonly renderItemActions: (
    itemId: string | undefined,
    canPromote: boolean,
    canInsertInTurn?: boolean,
  ) => React.ReactNode;
  /** 可选向下暂收整个待发队列浮层的回调（收起为单行摘要条，不遮挡主对话时间线）。 */
  readonly onCollapse?: () => void;
}

/**
 * `[Renderer]` 远端待发队列的顶沿托盘纯内容组件。
 */
export const RemoteQueueRimContent: React.FC<RemoteQueueRimContentProps> = React.memo(
  function RemoteQueueRimContent({
    paused,
    reason,
    statusLabel,
    hasPendingRemote,
    issuesComplete,
    canRetrieve,
    busy,
    hasBlockingGate,
    recoverable,
    steering,
    steeringIds,
    followUp,
    followUpIds,
    attachmentSummaryById,
    onQueueAction,
    onRecoverDraft,
    renderItemActions,
    onCollapse,
    defaultExpanded = false,
  }) {
    const { t } = useAppTranslation('chat');
    const workspaceSkills = useWorkspaceStore((s) => s.skills);
    const workspaceSlashCommands = useWorkspaceStore((s) => s.slashCommands);
    const sessionAvailableCommands = useSessionStore((s) => s.view.availableCommands);
    const knownSkillNames = React.useMemo(
      () =>
        collectKnownSkillNames(workspaceSkills, [
          ...workspaceSlashCommands,
          ...(sessionAvailableCommands ?? []),
        ]),
      [sessionAvailableCommands, workspaceSkills, workspaceSlashCommands],
    );
    const count = steering.length + followUp.length;
    const [expanded, setExpanded] = React.useState(defaultExpanded);
    React.useEffect(() => {
      if (count <= 1) setExpanded(false);
    }, [count]);

    const stacked = count > 1 && !expanded;
    const summary = (
      <>
        <span role="status" className="min-w-0 break-words">
          {paused ? t('rim.queuePausedPrefix') : ''}
          {recoverable.length
            ? t('rim.queueRecoverable', { count: recoverable.length })
            : statusLabel || t('rim.queueWaiting')}
          {reason ? `：${reason}` : ''}
        </span>
        <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular">
          {t('rim.queueCount', { count })}
        </span>
      </>
    );

    // 插入消息在前，排队消息在后；折叠只改变可见范围，不改动各自的投递 ID 和操作。
    const renderRow = (index: number) => {
      const isSteering = index < steering.length;
      const offset = isSteering ? index : index - steering.length;
      const text = isSteering ? steering[offset] : followUp[offset];
      const id = isSteering ? steeringIds?.[offset] : followUpIds?.[offset];
      const attachmentSummary = id ? attachmentSummaryById?.get(id) : undefined;
      return (
        <div
          key={id || `queue-${index}`}
          data-slot="remote-queue-item"
          data-delivery-id={id || undefined}
          data-delivery-kind={isSteering ? 'steer' : 'follow_up'}
          className="flex min-w-0 items-center gap-1.5 rounded-lg bg-background/80 p-1"
        >
          {isSteering ? (
            <span className="shrink-0 rounded-sm bg-amber/12 px-1.5 py-0.5 text-[10px] font-medium text-amber">
              {t('rim.remoteQueue.steerBadge')}
            </span>
          ) : (
            <span className="shrink-0 rounded-sm bg-emphasis/12 px-1.5 py-0.5 text-[10px] font-medium text-emphasis">
              {t('rim.remoteQueue.followUpBadge')}
            </span>
          )}
          <span className="min-w-0 flex-1 truncate pr-1.5 text-foreground/85 select-text">
            {attachmentSummary ? (
              <span className="mr-1 text-muted-foreground">{attachmentSummary} ·</span>
            ) : null}
            {renderQueuedSummaryContent(text, knownSkillNames)}
          </span>
          {stacked && index === 0 ? (
            <button
              type="button"
              data-slot="remote-queue-stack-toggle"
              aria-label={t('rim.remoteQueue.expandAllAria', { count })}
              aria-expanded={false}
              onClick={() => setExpanded(true)}
              className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded-full bg-accent/80 px-1.5 py-0.5 font-mono text-[10.5px] tabular hover:text-foreground"
            >
              +{count - 1}
              <ChevronUp className="size-3" aria-hidden="true" />
            </button>
          ) : null}
          {renderItemActions(id, index > 0, !isSteering)}
        </div>
      );
    };

    return (
      <div
        role="region"
        aria-label={t('rim.remoteQueue.regionAria')}
        data-slot="remote-queue-bar"
        data-stacked={stacked}
        className="space-y-1.5 p-2"
      >
        <div className="flex items-center justify-between gap-2 px-1 text-[11.5px]">
          {count > 1 ? (
            <button
              type="button"
              data-slot="remote-queue-toggle"
              aria-expanded={expanded}
              aria-label={
                expanded
                  ? t('rim.remoteQueue.collapseAria')
                  : t('rim.remoteQueue.expandAllAria', { count })
              }
              onClick={() => setExpanded((prev) => !prev)}
              className="flex min-w-0 cursor-pointer items-center gap-1.5 rounded-sm text-left font-medium text-foreground tx-fast hover:text-emphasis"
            >
              {summary}
              {expanded ? (
                <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <ChevronUp className="size-3.5 shrink-0" aria-hidden="true" />
              )}
            </button>
          ) : (
            <div className="flex min-w-0 items-center gap-2 font-medium text-foreground">{summary}</div>
          )}
          <div className="flex shrink-0 items-center gap-0.5 text-muted-foreground">
            {onCollapse ? (
              <button
                type="button"
                data-slot="remote-queue-collapse-btn"
                aria-label={t('rim.remoteQueue.collapseToViewChat')}
                title={t('rim.remoteQueue.collapseTitle')}
                onClick={onCollapse}
                className="flex size-6 cursor-pointer items-center justify-center rounded-md tx-fast hover:bg-accent hover:text-foreground"
              >
                <ChevronDown className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : null}
            {paused && hasPendingRemote ? (
              <button
                type="button"
                data-slot="remote-queue-resume-btn"
                aria-label={t('rim.remoteQueue.resume')}
                title={t('rim.remoteQueue.resume')}
                disabled={busy || hasBlockingGate}
                onClick={() => onQueueAction('resume', '')}
                className="flex size-6 cursor-pointer items-center justify-center rounded-md text-emphasis tx-fast hover:bg-emphasis/14 disabled:opacity-40"
              >
                <Play className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : !paused && hasPendingRemote && issuesComplete ? (
              <button
                type="button"
                data-slot="remote-queue-pause-btn"
                aria-label={t('rim.remoteQueue.pause')}
                title={t('rim.remoteQueue.pause')}
                disabled={busy}
                onClick={() => onQueueAction('pause', '')}
                className="flex size-6 cursor-pointer items-center justify-center rounded-md tx-fast hover:bg-accent hover:text-foreground disabled:opacity-40"
              >
                <Pause className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : null}
            {canRetrieve ? (
              <button
                type="button"
                data-slot="remote-queue-clear-btn"
                aria-label={t('rim.remoteQueue.retrieveAll')}
                aria-busy={busy}
                title={busy ? t('rim.remoteQueue.processing') : t('rim.remoteQueue.retrieveAll')}
                disabled={busy}
                onClick={() => onQueueAction('all', '')}
                className="flex size-6 cursor-pointer items-center justify-center rounded-md tx-fast hover:bg-emphasis/14 hover:text-emphasis disabled:opacity-40"
              >
                {busy ? (
                  <Loader2 className="size-3.5 spin-slow" strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <Undo2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                )}
              </button>
            ) : null}
          </div>
        </div>
        <div className="max-h-[min(34vh,280px)] space-y-1 overflow-y-auto overscroll-contain text-[11.5px] text-muted-foreground">
          {recoverable.map((draft) => (
            <div key={draft.id} role="alert" className="whitespace-pre-wrap break-words select-text">
              {draft.state === 'unknown'
                ? t('rim.remoteQueue.unknownState')
                : t('rim.remoteQueue.unsentState')}
              {draft.reason ? `（${draft.reason}）` : ''}：{draft.text}
              <div className="flex gap-3 text-emphasis select-none">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onRecoverDraft(draft.text, draft.attachments)}
                >
                  {t('rim.remoteQueue.recoverToDraft')}
                </button>
                {issuesComplete ? (
                  <button
                    type="button"
                    data-slot="acknowledge-delivery"
                    disabled={busy}
                    onClick={() => onQueueAction('acknowledge', draft.id)}
                  >
                    {t('rim.remoteQueue.acknowledgedNoResend')}
                  </button>
                ) : null}
              </div>
            </div>
          ))}
          {count > 0 ? (
            <div>
              {stacked ? <QueueStackLayers count={count} slot="remote-queue-stack-layer" /> : null}
              {renderRow(0)}
              {count > 1 ? (
                <VelvetCollapse open={expanded} lazyMount dataSlot="remote-queue-more">
                  <div inert={!expanded} className="space-y-1 pt-1">
                    {Array.from({ length: count - 1 }, (_, i) => renderRow(i + 1))}
                  </div>
                </VelvetCollapse>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    );
  },
);
RemoteQueueRimContent.displayName = 'RemoteQueueRimContent';

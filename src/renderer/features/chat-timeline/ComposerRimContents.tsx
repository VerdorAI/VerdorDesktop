/**
 * `[Renderer]` 输入舱一体化「顶沿托盘（DockedRim）」内部纯业务内容子组件集合（`BUG 0129`）。
 *
 * @remarks
 * 本模块仅承载顶沿托盘内部的业务展示与交互逻辑，**绝不自行包裹 `<DockedRim>` 外壳**，
 * 统一由 {@link ComposerBar} 内建的 {@link ComposerDockedRim} 共享壳体负责物理层叠、
 * 双主题材质与接缝咬合。
 */

import * as React from 'react';
import {
  ArrowUpToLine, ChevronDown, ChevronUp, Loader2, MessageCircleQuestion, Pause, Pencil, Play,
  SendHorizontal, ShieldAlert, Trash2, Undo2,
} from 'lucide-react';
import { DockedRimRow, QueueStackLayers } from '@/components/ui/docked-rim';
import { VelvetCollapse } from '@/components/ui/velvet-collapse';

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
    return (
      <DockedRimRow className="py-1.5 text-[11.5px]">
        <div className="flex min-w-0 items-center gap-2">
          <MessageCircleQuestion
            className="size-3.5 shrink-0 text-primary"
            strokeWidth={1.8}
            aria-hidden="true"
          />
          <span className="truncate font-medium text-foreground">
            {questionCount > 0 ? `有待确认的问题（共 ${questionCount} 题）` : '有待确认的问题'}
          </span>
        </div>
        <button
          type="button"
          data-slot="ask-question-expand"
          onClick={onExpand}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-sm bg-primary/12 px-2 py-0.5 text-[11px] font-medium text-primary tx-fast hover:bg-primary/20"
        >
          <span>展开回答</span>
          <ChevronUp className="size-3" strokeWidth={2} aria-hidden="true" />
        </button>
      </DockedRimRow>
    );
  },
);
AskCollapsedRimContent.displayName = 'AskCollapsedRimContent';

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
    return (
      <DockedRimRow className="py-1.5 text-[11.5px]">
        <div className="flex min-w-0 items-center gap-2">
          <ShieldAlert className="size-3.5 shrink-0 text-amber" strokeWidth={1.8} aria-hidden="true" />
          <span className="truncate font-medium">
            当前协作任务有 {count} 项待确认事项已汇聚至主对话，请返回主对话统一处理
          </span>
        </div>
        {onReturnToMain ? (
          <button
            type="button"
            data-slot={buttonDataSlot}
            onClick={onReturnToMain}
            className="shrink-0 cursor-pointer rounded-sm bg-amber/15 px-2 py-0.5 text-[11px] font-medium text-amber tx-fast hover:bg-amber/25"
          >
            前往主对话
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
    if (!issuesComplete) return null;
    // dispatch_now 会强制中断活跃轮。没有原生插入能力时只能调整排队顺序，不能借用立即发送。
    const send = !isTurnRunning
      ? { action: 'dispatch_now', slot: 'dispatch-now-delivery', label: '立即发送', title: '立即发送' } as const
      : supportsInTurnSteer
        ? { action: 'insert_now', slot: 'insert-now-delivery', label: '插入当前轮', title: '不中断当前任务，在当前步骤完成后插入' } as const
        : { action: 'promote', slot: 'promote-delivery', label: '本轮结束后优先发送', title: '当前引擎不支持同轮插入，本轮正常结束后优先发送' } as const;
    const sendDisabled = busy || (isTurnRunning && (!canInsertInTurn || paused)) ||
      (send.action === 'insert_now' ? hasPendingAskQuestion : hasBlockingGate);
    const sendTitle = isTurnRunning && !canInsertInTurn
      ? '已在等待插入'
      : isTurnRunning && paused ? '请先恢复发送' : send.title;
    const SendIcon = send.action === 'promote' ? ArrowUpToLine : SendHorizontal;

    return (
      <div
        data-slot="remote-queue-item-actions"
        className="ml-auto flex shrink-0 items-center gap-0.5 text-muted-foreground select-none"
      >
        <button
          type="button"
          data-slot={send.slot}
          aria-label={send.label}
          title={sendTitle}
          disabled={sendDisabled}
          onClick={() => onAction(send.action, deliveryId)}
          className="flex size-6 items-center justify-center rounded-md tx-fast cursor-pointer hover:bg-primary/14 hover:text-primary disabled:pointer-events-none disabled:opacity-40"
        >
          <SendIcon className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </button>
        <button
          type="button"
          data-slot="withdraw-delivery"
          aria-label="编辑此消息"
          title="撤回至输入框编辑"
          disabled={busy}
          onClick={() => onAction('withdraw', deliveryId)}
          className="flex size-6 items-center justify-center rounded-md tx-fast cursor-pointer hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
        >
          <Pencil className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </button>
        <button
          type="button"
          data-slot="delete-delivery"
          aria-label="删除此消息"
          title="删除此排队消息"
          disabled={busy}
          onClick={() => onAction('delete', deliveryId)}
          className="flex size-6 items-center justify-center rounded-md tx-fast cursor-pointer hover:bg-destructive/10 hover:text-destructive disabled:pointer-events-none disabled:opacity-40"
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
  /** 队列动作回调（`resume` / `pause` / `all` / `acknowledge`）。 */
  readonly onQueueAction: (action: 'resume' | 'pause' | 'all' | 'acknowledge', itemId: string) => void;
  /** 将待核对草稿取回至当前输入框的回调。 */
  readonly onRecoverDraft: (text: string) => void;
  /** 渲染单条远端队列行动作控件的回调。 */
  readonly renderItemActions: (
    itemId: string | undefined,
    canPromote: boolean,
    canInsertInTurn?: boolean,
  ) => React.ReactNode;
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
    onQueueAction,
    onRecoverDraft,
    renderItemActions,
  }) {
    return (
      <div
        role="region"
        aria-label="等待发送队列"
        data-slot="remote-queue-bar"
        className="space-y-1.5 px-3 py-2"
      >
        <div className="flex items-center justify-between gap-2 text-[11.5px]">
          <div className="flex items-center gap-2 font-medium text-foreground">
            <span role="status">
              {paused ? '已暂停 · ' : ''}
              {recoverable.length ? `${recoverable.length} 条待核对` : statusLabel || '等待发送'}
              {reason ? `：${reason}` : ''}
            </span>
            <span className="font-mono text-[11px] text-muted-foreground tabular">
              {steering.length + followUp.length} 条
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            {paused && hasPendingRemote ? (
              <button
                type="button"
                data-slot="remote-queue-resume-btn"
                disabled={busy || hasBlockingGate}
                onClick={() => onQueueAction('resume', '')}
                className="rounded-sm bg-primary/12 px-2 py-0.5 text-[11px] font-medium text-primary tx-fast select-none hover:bg-primary/20 disabled:opacity-55 cursor-pointer"
              >
                恢复发送
              </button>
            ) : !paused && hasPendingRemote && issuesComplete ? (
              <button
                type="button"
                data-slot="remote-queue-pause-btn"
                disabled={busy}
                onClick={() => onQueueAction('pause', '')}
                className="rounded-sm px-2 py-0.5 text-[11px] font-medium text-muted-foreground tx-fast select-none hover:bg-muted/60 hover:text-foreground disabled:opacity-55 cursor-pointer"
              >
                暂停
              </button>
            ) : null}
            <button
              type="button"
              data-slot="remote-queue-clear-btn"
              disabled={busy || !canRetrieve}
              hidden={!canRetrieve}
              onClick={() => onQueueAction('all', '')}
              className="rounded-sm px-2 py-0.5 text-[11px] font-medium text-primary tx-fast select-none hover:bg-primary/10 disabled:opacity-55 cursor-pointer"
            >
              {busy ? '处理中…' : '全部撤回并编辑'}
            </button>
          </div>
        </div>
        <div className="max-h-48 space-y-1 overflow-y-auto text-[11.5px] text-muted-foreground">
          {recoverable.map((draft) => (
            <div key={draft.id} role="alert" className="whitespace-pre-wrap break-words select-text">
              {draft.state === 'unknown' ? '结果未知，请勿重复发送' : '未发送'}
              {draft.reason ? `（${draft.reason}）` : ''}：{draft.text}
              <div className="flex gap-3 text-primary select-none">
                <button type="button" disabled={busy} onClick={() => onRecoverDraft(draft.text)}>
                  取回到草稿
                </button>
                {issuesComplete ? (
                  <button
                    type="button"
                    data-slot="acknowledge-delivery"
                    disabled={busy}
                    onClick={() => onQueueAction('acknowledge', draft.id)}
                  >
                    已核对，不重发
                  </button>
                ) : null}
              </div>
            </div>
          ))}
          {steering.map((text, idx) => (
            <div key={`steer-${idx}`} className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 rounded bg-amber/12 px-1 py-0.5 text-[10px] font-medium text-amber">
                插入
              </span>
              <span className="min-w-0 flex-1 truncate text-foreground/85 select-text">{text}</span>
              {renderItemActions(steeringIds?.[idx], idx > 0, false)}
            </div>
          ))}
          {followUp.map((text, idx) => (
            <div key={`follow-${idx}`} className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 rounded bg-primary/12 px-1 py-0.5 text-[10px] font-medium text-primary">
                排队
              </span>
              <span className="min-w-0 flex-1 truncate text-foreground/85 select-text">{text}</span>
              {renderItemActions(followUpIds?.[idx], idx > 0 || steering.length > 0, true)}
            </div>
          ))}
        </div>
      </div>
    );
  },
);
RemoteQueueRimContent.displayName = 'RemoteQueueRimContent';

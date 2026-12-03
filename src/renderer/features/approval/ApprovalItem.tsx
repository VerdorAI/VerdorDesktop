import * as React from 'react';
import { AlertCircle, Check, ShieldAlert, X } from 'lucide-react';
import type { ApprovalDecisionKind, PendingApproval__Output } from '@shared/types/index';
import { AsyncActionButton } from '@/components/common/AsyncActionButton';
import { ShortcutBadge } from '@/components/common/ShortcutBadge';
import type { ApprovalResolvedBannerItem } from '@/entities/timeline/index';
import { cn } from '@/lib/utils';
import { ApprovalResolvedBanner } from './ApprovalResolvedBanner';
import { extractApprovalPreview } from './approvalPreview';

// ==============================
// 内部状态类型与子组件契约
// ==============================

/**
 * 单条待审批项在原位收敛过渡期的瞬态状态。
 *
 * @internal
 */
export interface ConvergingApprovalState {
  /** 触发收敛的原始待审批条目快照。 */
  readonly approval: PendingApproval__Output;
  /** 本端提交或远端同步回来的裁决结果类型。 */
  readonly decision: ApprovalDecisionKind | string;
  /** 完成裁决的客户端标识；本端裁决时可为空字符串。 */
  readonly resolvedByClientId: string;
  /** 可选裁决附加说明或原因文本。 */
  readonly reason?: string;
  /** 当前过渡阶段：`'collapsing'` 为 150ms 面板淡出，`'converged'` 已转为单行结果节点。 */
  readonly phase: 'collapsing' | 'converged';
}

/**
 * {@link ApprovalItem} 的渲染属性。
 *
 * @internal
 */
export interface ApprovalItemProps {
  /** 待审批请求条目快照。 */
  approval: PendingApproval__Output;
  /** 渲染形态：`'timeline'` 嵌入时间轴节点并带左竖线，`'dock'` 作为底部独立浮动停靠项。 */
  variant: 'timeline' | 'dock';
  /** 是否在图标下方绘制垂直时间轴连线（仅 `variant="timeline"` 生效）。 */
  showConnector: boolean;
  /** 是否作为当前首个待审批项展示 `Mod+Enter` / `Esc` 键盘快捷键提示徽章。 */
  isPrimaryShortcutTarget: boolean;
  /** 可选收敛过渡态；当 `phase === 'converged'` 时就地渲染为 {@link ApprovalResolvedBanner}。 */
  converging?: ConvergingApprovalState;
  /** 审批提交回调函数，提交失败时抛出的错误将回显于当前项告警区域。 */
  onDecide: (approval: PendingApproval__Output, decision: ApprovalDecisionKind) => Promise<void>;
}

/**
 * `[Renderer]` 渲染单条待审批请求的交互卡片与原位收敛过渡态。
 *
 * @remarks
 * 本组件为 `ApprovalDock` 内部拆分条目，不直接对外导出。交互期间锁定正在提交的
 * `submittingDecision` 防止重复点击；收到裁决并进入 `converged` 阶段后，无缝切换为
 * {@link ApprovalResolvedBanner} 以避免时间轴跳动。
 *
 * @internal
 */
export function ApprovalItem({
  approval,
  variant,
  showConnector,
  isPrimaryShortcutTarget,
  converging,
  onDecide,
}: ApprovalItemProps) {
  const [showRawInput, setShowRawInput] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [submittingDecision, setSubmittingDecision] = React.useState<ApprovalDecisionKind | null>(
    null,
  );
  const preview = React.useMemo(() => extractApprovalPreview(approval), [approval]);

  const handleAction = React.useCallback(
    async (decision: ApprovalDecisionKind) => {
      if (submittingDecision) return;
      setErrorMsg(null);
      setSubmittingDecision(decision);
      try {
        await onDecide(approval, decision);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
        setSubmittingDecision(null);
      }
    },
    [approval, onDecide, submittingDecision],
  );

  // 已完成 150ms 面板淡出收敛时，直接就地渲染单行已裁决节点。
  if (converging?.phase === 'converged') {
    const resolvedItem: ApprovalResolvedBannerItem = {
      id: `converged-${approval.approvalId}`,
      kind: 'approval_resolved',
      turnId: approval.turnId,
      approvalId: approval.approvalId,
      toolCallId: approval.toolCallId,
      decision: converging.decision,
      resolvedByClientId: converging.resolvedByClientId,
      reason: converging.reason,
      timestampUnixMs: Date.now(),
    };
    return (
      <ApprovalResolvedBanner
        item={resolvedItem}
        targetLabel={preview.commandOrTarget}
        variant={variant === 'timeline' ? 'timeline' : 'banner'}
        showConnector={showConnector}
      />
    );
  }

  const isCollapsing = converging?.phase === 'collapsing';

  const actionPanel = (
    <div
      data-slot="approval-panel"
      className={cn(
        'mt-2.5 rounded-xl border border-border bg-card p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]',
        'transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)]',
        isCollapsing ? 'pointer-events-none scale-[0.985] opacity-0' : 'scale-100 opacity-100',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-[13px] leading-relaxed text-muted-foreground">
          {approval.reason || `允许工具 ${approval.toolName} 执行此操作？（跨端 First-Decision-Wins 仲裁）`}
        </p>
        {preview.prettyInput ? (
          <button
            type="button"
            onClick={() => setShowRawInput((prev) => !prev)}
            className="shrink-0 rounded-md px-1.5 py-0.5 text-[11.5px] text-muted-foreground tx-fast cursor-pointer hover:bg-accent hover:text-foreground"
          >
            {showRawInput ? '收起参数' : '查看参数'}
          </button>
        ) : null}
      </div>

      {showRawInput && preview.prettyInput ? (
        <pre className="mt-2 max-h-40 overflow-auto rounded-lg bg-muted/60 px-3 py-2 font-mono text-[11.5px] leading-[1.55] text-foreground">
          {preview.prettyInput}
        </pre>
      ) : null}

      {errorMsg ? (
        <p className="mt-2 text-[12px] text-destructive" role="alert">
          {errorMsg}
        </p>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <AsyncActionButton
          size="sm"
          variant="default"
          loading={submittingDecision === 'APPROVAL_DECISION_KIND_ALLOW'}
          disabled={Boolean(submittingDecision) || isCollapsing}
          onClick={() => handleAction('APPROVAL_DECISION_KIND_ALLOW')}
          className="h-8 px-3.5 text-[13px]"
        >
          <Check className="size-3.5" strokeWidth={1.75} />
          <span>允许执行</span>
          {isPrimaryShortcutTarget ? (
            <ShortcutBadge
              keys="Mod+Enter"
              className="ml-0.5 opacity-80 [&>kbd]:border-primary-foreground/25 [&>kbd]:bg-primary-foreground/15 [&>kbd]:text-primary-foreground"
            />
          ) : null}
        </AsyncActionButton>

        <AsyncActionButton
          size="sm"
          variant="outline"
          loading={submittingDecision === 'APPROVAL_DECISION_KIND_DENY'}
          disabled={Boolean(submittingDecision) || isCollapsing}
          onClick={() => handleAction('APPROVAL_DECISION_KIND_DENY')}
          className="h-8 px-3.5 text-[13px]"
        >
          <X className="size-3.5" strokeWidth={1.75} />
          <span>拒绝</span>
          {isPrimaryShortcutTarget ? <ShortcutBadge keys="Esc" className="ml-0.5" /> : null}
        </AsyncActionButton>

        <AsyncActionButton
          size="sm"
          variant="ghost"
          loading={submittingDecision === 'APPROVAL_DECISION_KIND_ALLOW_ALWAYS'}
          disabled={Boolean(submittingDecision) || isCollapsing}
          onClick={() => handleAction('APPROVAL_DECISION_KIND_ALLOW_ALWAYS')}
          className="ml-auto h-8 px-2.5 text-[12.5px] text-muted-foreground"
        >
          本会话始终允许
        </AsyncActionButton>
      </div>
    </div>
  );

  if (variant === 'dock') {
    return (
      <div
        data-slot="approval-dock-item"
        data-approval-id={approval.approvalId}
        className="w-full"
      >
        <div className="flex items-center gap-2 text-[13.5px]">
          <span className="flex size-5 shrink-0 items-center justify-center text-amber" aria-hidden="true">
            <ShieldAlert className="size-3.5" strokeWidth={1.75} />
          </span>
          <span className="shrink-0 font-medium text-foreground">等待审批</span>
          <span className="min-w-0 truncate font-mono text-[12.5px] text-muted-foreground">
            {preview.commandOrTarget}
          </span>
        </div>
        {actionPanel}
      </div>
    );
  }

  return (
    <div
      role="listitem"
      data-slot="approval-timeline-node"
      data-approval-id={approval.approvalId}
      className="flex gap-3"
    >
      <div className="flex w-5 shrink-0 flex-col items-center">
        <div
          className="mt-[3px] flex size-5 items-center justify-center text-amber"
          aria-hidden="true"
        >
          <AlertCircle className="size-3.5" strokeWidth={1.75} />
        </div>
        {showConnector ? <div className="my-1 w-px flex-1 bg-border" /> : null}
      </div>
      <div className={cn('min-w-0 flex-1', showConnector ? 'pb-3.5' : 'pb-0.5')}>
        <div className="flex items-center gap-2 text-[13.5px]">
          <span className="shrink-0 font-medium text-foreground">等待审批</span>
          <span className="min-w-0 truncate font-mono text-[12.5px] text-muted-foreground">
            {preview.commandOrTarget}
          </span>
        </div>
        {actionPanel}
      </div>
    </div>
  );
}

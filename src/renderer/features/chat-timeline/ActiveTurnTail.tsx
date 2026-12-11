import * as React from 'react';
import { ShieldAlert } from 'lucide-react';
import { isSubSessionSummary } from '@shared/types/index';
import { deriveLiveActivitySnapshot } from '@/entities/timeline/index';
import { ApprovalDock } from '@/features/approval/index';
import { useSessionStore } from '@/stores/session.store';
import { useUiStore } from '@/stores/ui.store';
import { LiveActivitySvg } from './LiveActivitySvg';
import { LivingHeartbeatCard } from './LivingHeartbeatCard';
import { MessageTurn } from './MessageTurn';
import { useLiveTurnClock } from './useLiveTurnClock';

// ==============================
// 导出属性契约与流式尾部订阅器
// ==============================

/**
 * {@link ActiveTurnTail} 组件的输入属性。
 */
export interface ActiveTurnTailProps {
  /** 会话级共享已动画步骤 ID 集合，确保新追加的流式活动步骤仅播放一次入场动效。 */
  animatedStepIds: Set<string>;
  /** 当流式输出或待审批项变化时触发的稳定回调，供外层滚动容器保持吸底。 */
  onTailUpdate?: () => void;
  /** 点击 Diff 计数时的自定义跳转回调。 */
  onOpenDiff?: (filePath?: string) => void;
  /** 点击轮次检查点操作时的自定义回调。 */
  onOpenCheckpoints?: () => void;
}

/**
 * `[Renderer]` 隔离高频流式增量订阅的活跃轮次尾部容器。
 *
 * @remarks
 * 独占订阅 `useSessionStore` 中的 `activeTurn`、`view.pendingApprovals` 与 `view.capabilities`，
 * 从而将高频率的文本、思考过程与工具增量渲染隔离在尾部局部节点内，保证历史已提交的
 * {@link MessageTurn} 与外层 `ChatTimeline` 在流式输出期间保持 **0 次重渲染**。
 * 归属于当前 `activeTurn`（或未绑定 `turnId`）的待审批请求随时间轴内联呈现；孤立（不属于当前轮次）
 * 的待审批请求则单独通过 {@link ApprovalDock} 兜底展示在尾部。
 */
export const ActiveTurnTail = React.memo(function ActiveTurnTail({
  animatedStepIds,
  onTailUpdate,
  onOpenDiff,
  onOpenCheckpoints,
}: ActiveTurnTailProps) {
  const activeTurn = useSessionStore((s) => s.activeTurn);
  const currentSession = useSessionStore((s) => s.view.session);
  const pendingApprovals = useSessionStore((s) => s.view.pendingApprovals);
  const capabilities = useSessionStore((s) => s.view.capabilities);
  const lastFrameReceivedUnixMs = useSessionStore((s) => s.view.lastFrameReceivedUnixMs);
  const chatStageStyle = useUiStore((s) => s.chatStageStyle);

  // 单焦点审批原则（Attention is all you need）：
  // 1. 在 SubSession 视图内不渲染任何 ApprovalDock，统一引导返回主对话裁决；
  // 2. 来自子代理（subagentId）或子会话（originSessionId / expandsParentScope）的审批
  //    停靠在主对话 ComposerBar 融合式顶沿托盘（workRimSlot / DockedRim），绝不插进主对话时间轴正文打断阅读流。
  const isViewingSubSession = Boolean(currentSession && isSubSessionSummary(currentSession));
  const parentSessionId = (currentSession?.parentSessionId || '').trim();
  const visibleApprovals = React.useMemo(() => {
    if (isViewingSubSession) return [];
    return pendingApprovals.filter(
      (approval) =>
        !(approval.subagentId || '').trim() &&
        !(approval.originSessionId || '').trim() &&
        !approval.expandsParentScope,
    );
  }, [isViewingSubSession, pendingApprovals]);
  const redirectedApprovalCount = isViewingSubSession ? pendingApprovals.length : 0;

  const isRunning = activeTurn?.status === 'running';
  const { nowMs } = useLiveTurnClock(
    isRunning && chatStageStyle !== 'editorial-study',
    lastFrameReceivedUnixMs,
  );
  const liveSnapshot = React.useMemo(
    () =>
      deriveLiveActivitySnapshot({
        activeTurn,
        pendingApprovals,
        lastFrameReceivedUnixMs,
        nowMs,
      }),
    [activeTurn, lastFrameReceivedUnixMs, nowMs, pendingApprovals],
  );

  // 流式内容或待审批集合增长时通知滚动容器维持吸底状态。
  React.useEffect(() => {
    if (!activeTurn && pendingApprovals.length === 0) return;
    onTailUpdate?.();
  }, [activeTurn, pendingApprovals.length, onTailUpdate]);

  const { attachedApprovals, orphanApprovals } = React.useMemo(() => {
    if (!activeTurn) {
      return { attachedApprovals: [], orphanApprovals: visibleApprovals };
    }
    const attached = visibleApprovals.filter(
      (a) => !a.turnId || a.turnId === activeTurn.turnId,
    );
    const orphan = visibleApprovals.filter(
      (a) => Boolean(a.turnId) && a.turnId !== activeTurn.turnId,
    );
    return { attachedApprovals: attached, orphanApprovals: orphan };
  }, [activeTurn, visibleApprovals]);

  if (!activeTurn && orphanApprovals.length === 0 && redirectedApprovalCount === 0) {
    return null;
  }

  return (
    <div data-slot="active-turn-tail" className="flex flex-col gap-5">
      {activeTurn ? (
        <MessageTurn
          turn={activeTurn}
          isActiveTurn
          isLatestTurn
          isHydrated={false}
          chatStageStyle={chatStageStyle}
          livePhase={liveSnapshot.phase}
          animatedStepIds={animatedStepIds}
          pendingApprovals={attachedApprovals}
          capabilities={capabilities}
          onOpenDiff={onOpenDiff}
          onOpenCheckpoints={onOpenCheckpoints}
        />
      ) : null}

      {isRunning && chatStageStyle === 'editorial-study' ? (
        <LivingHeartbeatCard />
      ) : isRunning ? (
        <div
          role="status"
          aria-live="polite"
          data-slot="active-turn-live-indicator"
          data-phase={liveSnapshot.phase}
          className={
            chatStageStyle === 'precision-workbench'
              ? 'flex items-center gap-2 text-[12px] text-muted-foreground sm:pl-[90px]'
              : 'flex items-center gap-2 text-[12.5px] text-muted-foreground'
          }
        >
          <LiveActivitySvg phase={liveSnapshot.phase} size={15} />
          <span className="font-medium text-foreground/85">{liveSnapshot.stageLabel}</span>
          {liveSnapshot.phase === 'stalled' ? (
            <span className="text-destructive">{liveSnapshot.detail}</span>
          ) : null}
        </div>
      ) : null}

      {orphanApprovals.length > 0 ? (
        <ApprovalDock approvals={orphanApprovals} variant="timeline" />
      ) : null}

      {redirectedApprovalCount > 0 ? (
        <div
          role="status"
          data-slot="subsession-approval-redirect-banner"
          className="flex items-center justify-between gap-3 rounded-xl border border-amber/40 bg-amber/10 px-3.5 py-2.5 text-[12.5px] text-foreground"
        >
          <div className="flex min-w-0 items-center gap-2">
            <ShieldAlert className="size-4 shrink-0 text-amber" strokeWidth={1.75} aria-hidden="true" />
            <span className="truncate">
              当前子会话有 {redirectedApprovalCount} 项权限申请已汇聚至主对话，请返回主对话统一裁决
            </span>
          </div>
          {parentSessionId ? (
            <button
              type="button"
              data-slot="subsession-goto-main-approval-btn"
              onClick={() => void useSessionStore.getState().selectSession(parentSessionId)}
              className="shrink-0 cursor-pointer rounded-md bg-primary px-2.5 py-1 text-[12px] font-medium text-primary-foreground tx-fast hover:opacity-90"
            >
              前往主对话审批
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});

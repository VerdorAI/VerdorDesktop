import * as React from 'react';
import { ApprovalDock } from '@/features/approval/index';
import { useSessionStore } from '@/stores/session.store';
import { MessageTurn } from './MessageTurn';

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
  const pendingApprovals = useSessionStore((s) => s.view.pendingApprovals);
  const capabilities = useSessionStore((s) => s.view.capabilities);

  // 流式内容或待审批集合增长时通知滚动容器维持吸底状态。
  React.useEffect(() => {
    if (!activeTurn && pendingApprovals.length === 0) return;
    onTailUpdate?.();
  }, [activeTurn, pendingApprovals.length, onTailUpdate]);

  const { attachedApprovals, orphanApprovals } = React.useMemo(() => {
    if (!activeTurn) {
      return { attachedApprovals: [], orphanApprovals: pendingApprovals };
    }
    const attached = pendingApprovals.filter(
      (a) => !a.turnId || a.turnId === activeTurn.turnId,
    );
    const orphan = pendingApprovals.filter(
      (a) => Boolean(a.turnId) && a.turnId !== activeTurn.turnId,
    );
    return { attachedApprovals: attached, orphanApprovals: orphan };
  }, [activeTurn, pendingApprovals]);

  if (!activeTurn && orphanApprovals.length === 0) {
    return null;
  }

  return (
    <div data-slot="active-turn-tail" className="flex flex-col gap-6">
      {activeTurn ? (
        <MessageTurn
          turn={activeTurn}
          isActiveTurn
          isHydrated={false}
          animatedStepIds={animatedStepIds}
          pendingApprovals={attachedApprovals}
          capabilities={capabilities}
          onOpenDiff={onOpenDiff}
          onOpenCheckpoints={onOpenCheckpoints}
        />
      ) : null}

      {orphanApprovals.length > 0 ? (
        <ApprovalDock approvals={orphanApprovals} variant="timeline" />
      ) : null}
    </div>
  );
});

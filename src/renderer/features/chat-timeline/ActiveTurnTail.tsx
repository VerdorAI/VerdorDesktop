import * as React from 'react';
import { deriveLiveActivitySnapshot } from '@/entities/timeline/index';
import { isAskUserQuestionToolName } from '@/features/approval/index';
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
  /** 当流式输出、新轮次启动或用户新发言追加时触发的稳定回调，供外层滚动容器保持吸底；`force: true` 表示强制恢复吸底并置底。 */
  onTailUpdate?: (options?: { force?: boolean }) => void;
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
 * 全部阻塞式权限审批统一收口至 `ComposerBar` 顶沿融合式 `DockedRim` 托盘（`workRimSlot`），
 * 本组件仅维持活跃轮次正文流与实时心跳指示，绝不在对话时间轴内联插入审批交互卡。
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
  const lastFrameReceivedUnixMs = useSessionStore((s) => s.view.lastFrameReceivedUnixMs);
  const chatStageStyle = useUiStore((s) => s.chatStageStyle);

  // 防止与顶沿 DockedRim 审批托盘中的 AskUserQuestion 阻塞审批重复渲染非阻塞问答卡。
  const blockedQuestionToolIds = React.useMemo(() => {
    const ids = new Set<string>();
    for (const approval of pendingApprovals) {
      if (approval.toolCallId) {
        ids.add(approval.toolCallId);
      }
      if (isAskUserQuestionToolName(approval.toolName)) {
        ids.add('__ask_question_pending__');
      }
    }
    return ids;
  }, [pendingApprovals]);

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

  // 追踪最近一次观测到的活跃轮次 ID 与轮次内用户消息数：新轮次落盘或轮次内 steer 注入用户话语时强制置底。
  const prevTurnIdRef = React.useRef<string | null>(null);
  const prevUserItemCountRef = React.useRef(0);

  // 流式内容变化时通知滚动容器维持吸底状态；新轮次启动或新增用户条目时无条件强制置底。
  React.useEffect(() => {
    if (!activeTurn) {
      prevTurnIdRef.current = null;
      prevUserItemCountRef.current = 0;
      return;
    }
    let userItemCount = 0;
    for (const item of activeTurn.items) {
      if (item.kind === 'user') {
        userItemCount += 1;
      }
    }
    const isNewTurn = prevTurnIdRef.current !== activeTurn.turnId;
    const hasNewUserEntry = !isNewTurn && userItemCount > prevUserItemCountRef.current;
    prevTurnIdRef.current = activeTurn.turnId;
    prevUserItemCountRef.current = userItemCount;
    onTailUpdate?.(isNewTurn || hasNewUserEntry ? { force: true } : undefined);
  }, [activeTurn, onTailUpdate]);

  if (!activeTurn) {
    return null;
  }

  return (
    <div data-slot="active-turn-tail" className="flex flex-col gap-5">
      <MessageTurn
        turn={activeTurn}
        isActiveTurn
        isLatestTurn
        isHydrated={false}
        chatStageStyle={chatStageStyle}
        livePhase={liveSnapshot.phase}
        animatedStepIds={animatedStepIds}
        blockedQuestionToolIds={blockedQuestionToolIds}
        capabilities={capabilities}
        onOpenDiff={onOpenDiff}
        onOpenCheckpoints={onOpenCheckpoints}
      />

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
    </div>
  );
});

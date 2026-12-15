import * as React from 'react';
import { BlurSwapText } from '@/components/ui/blur-swap-text';
import type { SemanticRailTone } from '@/components/ui/semantic-timeline-rail';
import {
  deriveLiveActivitySnapshot,
  formatCompactTurnTokens,
  formatElapsedClock,
} from '@/entities/timeline/index';
import { isAskUserQuestionToolName } from '@/features/approval/index';
import { cn } from '@/lib/utils';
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
  /** 上一已提交轮次末尾链内节点向下接力给当前活跃轮次首节点（如跨轮 `ask_reply`）的语义轨色。 */
  leadingChainTone?: SemanticRailTone | null;
}

// ==============================
// 导出活跃轮次流式尾部容器
// ==============================

/**
 * `[Renderer]` 隔离高频流式增量订阅的活跃轮次尾部容器（`design/0052` ADR）。
 *
 * @remarks
 * - 独占订阅 `useSessionStore` 中的 `activeTurn`、`view.pendingApprovals`、`view.capabilities` 与 `view.latestTurnUsage`，
 *   将高频流式更新物理隔离在尾部，保证历史已提交块与外层 `ChatTimeline` 保持 **0 次重渲染**（守住 `BUG 0100`）；
 * - 底部实时状态行保持轻量无圆框独立展示，**不与上方语义时间线竖线强行相连**，上方时间线在最后一个活动节点处干净收口；
 * - 全部阻塞式权限审批严格收口至输入舱顶沿 `DockedRim` 托盘，绝不在时间线内联插入审批按钮卡。
 */
export const ActiveTurnTail = React.memo(function ActiveTurnTail({
  animatedStepIds,
  onTailUpdate,
  onOpenDiff,
  onOpenCheckpoints,
  leadingChainTone = null,
}: ActiveTurnTailProps) {
  const activeTurn = useSessionStore((s) => s.activeTurn);
  const pendingApprovals = useSessionStore((s) => s.view.pendingApprovals);
  const capabilities = useSessionStore((s) => s.view.capabilities);
  const lastFrameReceivedUnixMs = useSessionStore((s) => s.view.lastFrameReceivedUnixMs);
  const latestTurnUsage = useSessionStore((s) => s.view.latestTurnUsage);
  const chatStageStyle = useUiStore((s) => s.chatStageStyle);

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
        latestTurnUsage,
        nowMs,
      }),
    [activeTurn, lastFrameReceivedUnixMs, latestTurnUsage, nowMs, pendingApprovals],
  );

  // 追踪最近一次观测到的活跃轮次 ID 与轮次内用户消息数：新轮次落盘或轮次内 steer 注入用户话语时强制置底。
  const prevTurnIdRef = React.useRef<string | null>(null);
  const prevUserItemCountRef = React.useRef(0);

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

  const tokenText =
    liveSnapshot.turnTotalTokens !== undefined
      ? formatCompactTurnTokens(liveSnapshot.turnTotalTokens)
      : undefined;

  return (
    <div data-slot="active-turn-tail" className="flex flex-col">
      <MessageTurn
        turn={activeTurn}
        isActiveTurn
        isLatestTurn
        isHydrated={false}
        chatStageStyle={chatStageStyle}
        livePhase={liveSnapshot.phase}
        leadingChainTone={leadingChainTone}
        animatedStepIds={animatedStepIds}
        blockedQuestionToolIds={blockedQuestionToolIds}
        capabilities={capabilities}
        onOpenDiff={onOpenDiff}
        onOpenCheckpoints={onOpenCheckpoints}
      />

      {isRunning && chatStageStyle === 'editorial-study' ? (
        <div className="pt-4">
          <LivingHeartbeatCard />
        </div>
      ) : isRunning ? (
        <div
          role="status"
          aria-live="polite"
          data-slot="active-turn-live-indicator"
          data-detached="true"
          data-phase={liveSnapshot.phase}
          className={cn(
            'pt-2.5',
            chatStageStyle === 'precision-workbench' && 'sm:pl-[90px]',
          )}
        >
          <div
            className={cn(
              'inline-flex items-center gap-2 text-muted-foreground',
              chatStageStyle === 'precision-workbench' ? 'text-[12px]' : 'text-[12.5px]',
            )}
          >
            <LiveActivitySvg phase={liveSnapshot.phase} size={15} />
            <BlurSwapText
              text={liveSnapshot.stageLabel}
              className="font-medium text-foreground/85"
            />
            <span aria-hidden="true" className="text-[11px] text-muted-foreground/55">
              ·
            </span>
            <span className="font-mono text-[11.5px] tabular-nums text-muted-foreground/85">
              {formatElapsedClock(liveSnapshot.elapsedSec)}
            </span>
            {tokenText ? (
              <>
                <span aria-hidden="true" className="text-[11px] text-muted-foreground/55">
                  ·
                </span>
                <span
                  data-slot="active-turn-live-tokens"
                  className="font-mono text-[11.5px] tabular-nums text-muted-foreground/85"
                >
                  {tokenText}
                </span>
              </>
            ) : null}
            {liveSnapshot.phase === 'stalled' ? (
              <span className="text-destructive">{liveSnapshot.detail}</span>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
});

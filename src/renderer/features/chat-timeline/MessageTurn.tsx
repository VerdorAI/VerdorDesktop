/**
 * `[Renderer]` 单轮对话时间轴渲染器（复用 `flattenTurnToBlocks` + `FlowTimelineBlockView` 单一真源，对齐 `design/0052` ADR）。
 *
 * @remarks
 * 主要服务于活跃流式轮次 {@link ActiveTurnTail}、子代理只读观察视图 `SubagentConversationView`
 * 及组件级单测；历史已提交长对话由 `ChatTimeline` 拍平后直接交由单层文档流视口 `FlowTimelineViewport` 渲染。
 */

import * as React from 'react';
import type {
  HarnessCapabilities__Output,
  RollbackMode,
  TurnCheckpointSummary__Output,
} from '@shared/types/index';
import type { SemanticRailTone } from '@/components/ui/semantic-timeline-rail';
import type { LiveActivityPhase, TimelineTurn } from '@/entities/timeline/index';
import { cn } from '@/lib/utils';
import type { ChatStageStyle } from '@/stores/ui.store';
import { FlowTimelineBlockView } from './FlowTimelineBlockView';
import { parseContextDeltaPrefix, type ParsedContextDeltaPrefix } from './MessageTurnParts';
import { flattenTurnToBlocks } from './timelineBlocks';
import { useTimelineExpandAnchor, useTimelinePosition, useTurnDisplay } from './timelineDisplay';
import { useTimelineMotionBudget } from './useTimelineMotionBudget';

export { parseContextDeltaPrefix, type ParsedContextDeltaPrefix };

// ==============================
// 导出单轮渲染属性契约
// ==============================

/**
 * {@link MessageTurn} 组件的输入属性。
 */
export interface MessageTurnProps {
  /** 单轮对话时间轴快照，包含用户消息、思考、工具调用、助手正文与系统提示。 */
  turn: TimelineTurn;
  /** 标识当前轮次是否正在实时流式生成中。 */
  isActiveTurn?: boolean;
  /** 标识当前轮次是否为整段对话的最末一轮。 */
  isLatestTurn?: boolean;
  /** 已有阻塞式待审批项覆盖的问题工具 ID 集合（同时用于呈现 `amber-spin` 轨道态）。 */
  blockedQuestionToolIds?: ReadonlySet<string>;
  /** 下一轮是否直接以交互式问答回执开场（`bugs/0092`）。 */
  hasSubsequentAskReply?: boolean;
  /** 上一轮末尾链内节点向下接力给本轮首节点（如跨轮 `ask_reply`）的语义轨色。 */
  leadingChainTone?: SemanticRailTone | null;
  /** 非阻塞时间线问答卡提交用户选择时的自定义回调（兼容保留）。 */
  onSubmitQuestionReply?: (replyPrompt: string, toolCallId: string) => Promise<void> | void;
  /** 标识是否源于历史快照回放或虚拟列表重挂载，用于抑制入场动画重复触发。 */
  isHydrated?: boolean;
  /** 会话级共享已动画步骤 ID 集合。 */
  animatedStepIds?: Set<string>;
  /** 当前会话所在节点/引擎的能力位图。 */
  capabilities?: HarnessCapabilities__Output | null;
  /** 点击任意文件变更计数时触发的自定义回调。 */
  onOpenDiff?: (filePath?: string) => void;
  /** 点击底部「检查点」操作按钮时触发的自定义回调。 */
  onOpenCheckpoints?: () => void;
  /** 是否允许从该轮次的用户消息处分叉开启新对话。 */
  canFork?: boolean;
  /** 点击「从此处分叉新对话」时触发的回调。 */
  onForkFromTurn?: (turn: TimelineTurn, userText?: string) => void;
  /** 是否允许原位回退至此轮对话。 */
  canRollback?: boolean;
  /** 是否允许将工作区文件还原至此轮检查点。 */
  canRollbackFiles?: boolean;
  /** 当前轮次对应的服务端检查点摘要。 */
  checkpointSummary?: TurnCheckpointSummary__Output | null;
  /** 选择回退模式后触发的回调。 */
  onRollbackToTurn?: (turn: TimelineTurn, mode?: RollbackMode) => void;
  /** 纯对话主区当前生效的视觉风格（`design/0019`）。 */
  chatStageStyle?: ChatStageStyle;
  /** 活跃轮次当前推导出的实时工作阶段（仅精密手账左时间码列使用）。 */
  livePhase?: LiveActivityPhase;
  /** 活跃轮次底部挂接 `SemanticTailOrb` 时的目标接力线色（仅 `quiet-tactile` 运行态使用）。 */
  liveTailTone?: SemanticRailTone | null;
  /** 活跃轮次底部挂接 `SemanticTailOrb` 时强制单节点也与尾徽章成链。 */
  forceChainedForLiveTail?: boolean;
  /** 可选渠道显示名映射表。 */
  providerDisplayNames?: ReadonlyMap<string, string>;
  /** 附加到 `<article>` 根节点的样式类名。 */
  className?: string;
}

// ==============================
// 导出单轮时间轴渲染组件
// ==============================

/**
 * `[Renderer]` 单轮对话时间轴渲染器（经 `React.memo` 冻结不变轮次）。
 */
export const MessageTurn = React.memo(function MessageTurn({
  turn,
  isActiveTurn = false,
  isLatestTurn = false,
  isHydrated = false,
  animatedStepIds,
  blockedQuestionToolIds,
  hasSubsequentAskReply = false,
  leadingChainTone = null,
  onSubmitQuestionReply: _onSubmitQuestionReply,
  capabilities,
  onOpenDiff,
  onOpenCheckpoints,
  canFork = false,
  onForkFromTurn,
  canRollback = false,
  canRollbackFiles = false,
  checkpointSummary = null,
  onRollbackToTurn,
  chatStageStyle = 'quiet-tactile',
  livePhase,
  liveTailTone = null,
  forceChainedForLiveTail = false,
  providerDisplayNames,
  className,
}: MessageTurnProps) {
  const { mode, count, state, version, toggle } = useTurnDisplay(turn.turnId);
  const [groupVersion, refreshGroup] = React.useReducer((v: number) => v + 1, 0);
  const position = useTimelinePosition();
  const expandAnchor = useTimelineExpandAnchor();
  const articleRef = React.useRef<HTMLElement>(null);
  const localAnimatedStepIdsRef = React.useRef<Set<string>>(new Set());
  const effectiveAnimatedStepIds = animatedStepIds ?? localAnimatedStepIdsRef.current;

  useTimelineMotionBudget(articleRef, turn, isActiveTurn && !isHydrated, effectiveAnimatedStepIds);

  const blocks = React.useMemo(
    () => {
      void version;
      void groupVersion;
      return flattenTurnToBlocks(turn, {
        mode,
        recentCount: count,
        expandedSegments: state.expandedSegments,
        collapsedGroups: state.collapsedGroups,
        isActiveTurn,
        isLatestTurn,
        hasSubsequentAskReply,
        leadingChainTone: chatStageStyle === 'quiet-tactile' ? leadingChainTone : null,
        trailingChainTone:
          chatStageStyle === 'quiet-tactile' && hasSubsequentAskReply ? 'lapis' : null,
        pendingApprovalToolIds: blockedQuestionToolIds,
        liveTailTone: chatStageStyle === 'quiet-tactile' ? liveTailTone : null,
        forceChainedForLiveTail:
          chatStageStyle === 'quiet-tactile' && forceChainedForLiveTail,
      });
    },
    [
      turn,
      mode,
      count,
      state.expandedSegments,
      state.collapsedGroups,
      version,
      groupVersion,
      isActiveTurn,
      isLatestTurn,
      hasSubsequentAskReply,
      leadingChainTone,
      blockedQuestionToolIds,
      chatStageStyle,
      liveTailTone,
      forceChainedForLiveTail,
    ],
  );

  const handleToggleSegment = React.useCallback(
    (_turnId: string, segmentId: string, buttonEl: HTMLElement) => {
      expandAnchor.lock(buttonEl);
      toggle(segmentId);
    },
    [expandAnchor, toggle],
  );

  const handleToggleToolGroup = React.useCallback(
    (_turnId: string, groupId: string, buttonEl: HTMLElement) => {
      const opening = state.collapsedGroups.has(groupId);
      const scope = articleRef.current;
      if (scope && buttonEl !== document.body) {
        position(buttonEl, scope, opening);
      }
      if (opening) state.collapsedGroups.delete(groupId);
      else state.collapsedGroups.add(groupId);
      refreshGroup();
    },
    [position, state.collapsedGroups],
  );

  if (blocks.length === 0) {
    return null;
  }

  return (
    <article
      ref={articleRef}
      data-slot="message-turn"
      data-turn-id={turn.turnId}
      data-turn-status={turn.status}
      data-chat-style={chatStageStyle}
      data-segment-id={turn.segmentId !== undefined ? String(turn.segmentId) : undefined}
      data-segment-provider-id={turn.segmentProviderId || undefined}
      className={cn('flex flex-col', className)}
    >
      {blocks.map((block, index) => (
        <FlowTimelineBlockView
          key={block.key}
          block={block}
          isActiveTurn={isActiveTurn}
          isStreamingTail={isActiveTurn && index === blocks.length - 1}
          isHydrated={isHydrated}
          chatStageStyle={chatStageStyle}
          livePhase={livePhase}
          pendingApprovalToolIds={blockedQuestionToolIds}
          expandedDetails={state.details}
          onToggleSegment={handleToggleSegment}
          onToggleToolGroup={handleToggleToolGroup}
          onBlockSettled={expandAnchor.settle}
          providerDisplayNames={providerDisplayNames}
          capabilities={capabilities}
          canFork={canFork}
          onForkFromTurn={onForkFromTurn}
          canRollback={canRollback}
          canRollbackFiles={canRollbackFiles}
          checkpointSummary={checkpointSummary}
          onRollbackToTurn={onRollbackToTurn}
          onOpenDiff={onOpenDiff}
          onOpenCheckpoints={onOpenCheckpoints}
          insideRecentConveyor={mode === 'recent' && block.kind === 'activity_step'}
        />
      ))}
    </article>
  );
});

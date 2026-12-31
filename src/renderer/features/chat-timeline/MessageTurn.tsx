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
import type { TimelineTurn } from '@/entities/timeline/index';
import { cn } from '@/lib/utils';
import { FlowTimelineBlockView } from './FlowTimelineBlockView';
import { parseContextDeltaPrefix, type ParsedContextDeltaPrefix } from './MessageTurnParts';
import { flattenTurnToBlocks, type TimelineRenderBlock } from './timelineBlocks';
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
  /** 上一轮末尾是否以 AI 结项正文收尾（为 `true` 时本轮首条 `ask_reply` 独立脱轨展示）。 */
  precededByAssistantProse?: boolean;
  /** 非阻塞时间线问答卡提交用户选择时的自定义回调（兼容保留）。 */
  onSubmitQuestionReply?: (replyPrompt: string, toolCallId: string) => Promise<void> | void;
  /** 标识是否源于历史快照回放或虚拟列表重挂载，用于抑制入场动画重复触发。 */
  isHydrated?: boolean;
  /** 切换会话时初始快照已存在的活跃轮次条目 ID 集合；命中块视为已水合，统一参与外层有序滑入而非独立延迟播动画。 */
  hydratedItemIds?: ReadonlySet<string>;
  /** 当前会话全量快照水合提交代次（透传给已水合正文块，防止快照刷新或热缓存补拉后对已有文字重播流式高斯模糊）。 */
  hydratedSyncEpoch?: number;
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
  /** 活跃轮次底部挂接 `SemanticTailOrb` 时的目标接力线色。 */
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
  hydratedItemIds,
  hydratedSyncEpoch,
  animatedStepIds,
  blockedQuestionToolIds,
  hasSubsequentAskReply = false,
  leadingChainTone = null,
  precededByAssistantProse = false,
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
        expandedBrowserGroups: state.expandedBrowserGroups,
        isActiveTurn,
        isLatestTurn,
        hasSubsequentAskReply,
        leadingChainTone,
        precededByAssistantProse,
        trailingChainTone: hasSubsequentAskReply ? 'lapis' : null,
        pendingApprovalToolIds: blockedQuestionToolIds,
        liveTailTone,
        forceChainedForLiveTail,
      });
    },
    [
      turn,
      mode,
      count,
      state.expandedSegments,
      state.collapsedGroups,
      state.expandedBrowserGroups,
      version,
      groupVersion,
      isActiveTurn,
      isLatestTurn,
      hasSubsequentAskReply,
      leadingChainTone,
      precededByAssistantProse,
      blockedQuestionToolIds,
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

  const handleToggleBrowserGroup = React.useCallback(
    (_turnId: string, groupId: string, isLiveTail: boolean, buttonEl: HTMLElement) => {
      const opening = isLiveTail
        ? state.collapsedGroups.has(groupId)
        : !state.expandedBrowserGroups.has(groupId);
      const scope = articleRef.current;
      if (scope && buttonEl !== document.body) {
        position(buttonEl, scope, opening);
      }
      if (isLiveTail) {
        if (state.collapsedGroups.has(groupId)) state.collapsedGroups.delete(groupId);
        else state.collapsedGroups.add(groupId);
      } else if (state.expandedBrowserGroups.has(groupId)) {
        state.expandedBrowserGroups.delete(groupId);
      } else {
        state.expandedBrowserGroups.add(groupId);
      }
      refreshGroup();
    },
    [position, state.collapsedGroups, state.expandedBrowserGroups],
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
      data-segment-id={turn.segmentId !== undefined ? String(turn.segmentId) : undefined}
      data-segment-provider-id={turn.segmentProviderId || undefined}
      className={cn('flex flex-col', className)}
    >
      {blocks.map((block, index) => {
        const blockHydrated = isHydrated || isBlockHydratedFromSnapshot(block, hydratedItemIds);
        return (
          <FlowTimelineBlockView
            key={block.key}
            block={block}
            isActiveTurn={isActiveTurn}
            isStreamingTail={isActiveTurn && index === blocks.length - 1}
            isHydrated={blockHydrated}
            hydratedSyncEpoch={blockHydrated ? hydratedSyncEpoch : undefined}
            pendingApprovalToolIds={blockedQuestionToolIds}
            expandedDetails={state.details}
            onToggleSegment={handleToggleSegment}
            onToggleToolGroup={handleToggleToolGroup}
            onToggleBrowserGroup={handleToggleBrowserGroup}
            animatedStepIds={effectiveAnimatedStepIds}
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
        );
      })}
    </article>
  );
});

/** 判断活跃轮次内的某个扁平块是否完全由切会话初始快照水合而来（免触发滞后因果动画，随外层统一有序滑入）。 */
function isBlockHydratedFromSnapshot(
  block: TimelineRenderBlock,
  hydratedItemIds?: ReadonlySet<string>,
): boolean {
  if (!hydratedItemIds || hydratedItemIds.size === 0) return false;
  switch (block.kind) {
    case 'activity_step':
      return hydratedItemIds.has(block.node.id);
    case 'user_message':
    case 'ask_reply':
    case 'steer_or_followup': {
      const cmdId = block.item.clientCmdId?.trim();
      return (
        hydratedItemIds.has(block.item.id) ||
        Boolean(cmdId && hydratedItemIds.has(`cmd:${cmdId}`))
      );
    }
    case 'interim_prose':
    case 'final_prose':
    case 'slash_output':
    case 'system_notice':
      return hydratedItemIds.has(block.item.id);
    case 'activity_segment_toggle':
      return (
        block.allNodes.length > 0 &&
        block.allNodes.every((node) => hydratedItemIds.has(node.id))
      );
    case 'tool_group_inline':
    case 'tool_group_header':
    case 'browser_group':
      return (
        block.group.nodes.length > 0 &&
        block.group.nodes.every((node) => hydratedItemIds.has(node.id))
      );
    default:
      return false;
  }
}

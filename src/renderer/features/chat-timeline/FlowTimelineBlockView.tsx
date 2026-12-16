/**
 * `[Renderer]` 单层文档流扁平块统一渲染器（`design/0052` ADR · 三套样式 × 三种展示模式唯一渲染真源）。
 *
 * @remarks
 * 同时服务于：
 * 1. `ChatTimeline` 的单层扁平块虚拟视口 {@link FlowTimelineViewport}（历史已提交轮次）；
 * 2. {@link MessageTurn}（活跃流式轮次 `ActiveTurnTail`、`SubagentConversationView` 与组件级测试）。
 *
 * - **`quiet-tactile`（默认）**：启用完整幽篁语义时间线左轨（`x = 12px`、全偶数 `8px` 五态圆点、`2px` 两段接力渐变、
 *   全折叠活态微型仪表头、一半展开虚线传送带、零弹跳 `VelvetCollapse` 与全 Lucide 中性色）；
 * - **`editorial-study` / `precision-workbench`**：共享同一套无叠压单层文档流与 `VelvetCollapse`，保持各自书斋手记/精密手账表达。
 */

import * as React from 'react';
import { AnimatePresence, m } from 'motion/react';
import { AlertCircle, ChevronRight, Terminal } from 'lucide-react';
import type {
  HarnessCapabilities__Output,
  RollbackMode,
  TurnCheckpointSummary__Output,
} from '@shared/types/index';
import {
  SemanticCollapsibleGroup,
  SemanticRailItem,
  SemanticSubStepItem,
  type SemanticRailMeta,
} from '@/components/ui/semantic-timeline-rail';
import { TimelineCollapsibleGroup } from '@/components/ui/timeline-rail';
import { VelvetCollapse } from '@/components/ui/velvet-collapse';
import type {
  LiveActivityPhase,
  TimelineContinuationMarker,
  TimelineTurn,
  ToolCallTimelineItem,
} from '@/entities/timeline/index';
import { ApprovalResolvedBanner } from '@/features/approval/index';
import { cn } from '@/lib/utils';
import { resolveEffectiveMotionMode, SPRING_VELVET_CARD } from '@/lib/motion';
import { useUiStore, type ChatStageStyle } from '@/stores/ui.store';
import type { ActivityTimelineNode } from './ActivityTimeline';
import { AssistantProse } from './AssistantProse';
import { ContinuationMarkerRow } from './ContinuationMarkerRow';
import { DiffFlipCounter } from './DiffFlipCounter';
import { GitTimelineItem } from './GitTimelineItem';
import {
  AskQuestionReplyReceipt,
  formatTurnShortClock,
  LiveCollapsedTicker,
  parseContextDeltaPrefix,
  renderPrecisionRow,
  resolvePrecisionAssistantTag,
  SteerOrFollowUpBlock,
  TimelineFoldCountPill,
  TurnChannelAttribution,
  TurnFooterActions,
  UserMessageBlock,
} from './MessageTurnParts';
import { renderVerbIcon, TimelineStep } from './TimelineStep';
import {
  classifyActivityNodeRail,
  type TimelineRenderBlock,
} from './timelineBlocks';

// ==============================
// 导出单块渲染属性契约
// ==============================

/**
 * {@link FlowTimelineBlockView} 共享上下文与动作回调。
 */
export interface FlowTimelineBlockViewProps {
  /** 待渲染的单层文档流扁平块。 */
  readonly block: TimelineRenderBlock;
  /** 是否属于整轮的实时活跃流式态。 */
  readonly isActiveTurn?: boolean;
  /** 是否属于当前正在实时流式追加的最后一个块（用于正文流式补全与实时入链动效）。 */
  readonly isStreamingTail?: boolean;
  /** 是否来源于历史快照或虚拟窗口回收重挂载（为 `true` 时严格 0 动画重播）。 */
  readonly isHydrated?: boolean;
  /** 当前全局对话舞台风格（`quiet-tactile` / `editorial-study` / `precision-workbench`）。 */
  readonly chatStageStyle: ChatStageStyle;
  /** 活跃轮次实时阶段（精密手账左时间码列使用）。 */
  readonly livePhase?: LiveActivityPhase;
  /** 当前等待用户在输入舱 `DockedRim` 审批的 `toolCallId` 集合。 */
  readonly pendingApprovalToolIds?: ReadonlySet<string>;
  /** 本轮步骤详情展开状态集合（跨虚拟窗口回收持久留存）。 */
  readonly expandedDetails?: Set<string>;
  /** 切换段级展示折叠（`collapsed` / `recent` 模式控制头）。 */
  readonly onToggleSegment?: (turnId: string, segmentId: string, buttonEl: HTMLElement) => void;
  /** 切换 `all` 模式下常规过程步骤组展开/收起。 */
  readonly onToggleToolGroup?: (turnId: string, groupId: string, buttonEl: HTMLElement) => void;
  /** 任意 `VelvetCollapse` 过渡落定回调（供 `FlowTimelineViewport` 做一次权威测高回写）。 */
  readonly onBlockSettled?: () => void;
  /** 跨渠道接续标记跳回原轮次回调。 */
  readonly onJumpToMarkerSource?: (marker: TimelineContinuationMarker) => void;
  /** 渠道显示名映射表。 */
  readonly providerDisplayNames?: ReadonlyMap<string, string>;
  /** 节点能力位图（门控检查点按钮）。 */
  readonly capabilities?: HarnessCapabilities__Output | null;
  /** 允许从用户消息处分叉对话。 */
  readonly canFork?: boolean;
  /** 点击分叉回调。 */
  readonly onForkFromTurn?: (turn: TimelineTurn, userText?: string) => void;
  /** 允许对话回退。 */
  readonly canRollback?: boolean;
  /** 允许文件检查点回退。 */
  readonly canRollbackFiles?: boolean;
  /** 按 `turnId` 索引的服务端检查点摘要。 */
  readonly checkpointSummary?: TurnCheckpointSummary__Output | null;
  /** 触发三模回退回调。 */
  readonly onRollbackToTurn?: (turn: TimelineTurn, mode?: RollbackMode) => void;
  /** 打开右侧 Diff 回调。 */
  readonly onOpenDiff?: (filePath?: string) => void;
  /** 打开右侧检查点回调。 */
  readonly onOpenCheckpoints?: () => void;
  /** 若当前块处于 `recent` 展示模式的传送带滑窗内，标记 `data-timeline-suction="true"`。 */
  readonly insideRecentConveyor?: boolean;
  /** 供外层在块级标注轮次边界（`isTurnStart` 块挂载 `data-turn-id` 便于锚点定位）。 */
  readonly markTurnAnchor?: boolean;
}

// ==============================
// 私有活动节点与过程组汇总辅助
// ==============================

/** 乐观结项助手正文的未入链占位轨道元信息（贴左 x = 0、无点无线，后续若追加工具时同实例平滑右移 30px 入链）。 */
const UNCHAINED_PROSE_RAIL: SemanticRailMeta = {
  chained: false,
  indentKind: 'text',
  dotTopPx: 11,
  dotKind: 'neutral-ring',
  prevTone: null,
  fromTone: 'neutral',
  toTone: null,
};

function computeSegmentAggregateMeta(nodes: readonly ActivityTimelineNode[], hiddenCount: number) {
  const tools: ToolCallTimelineItem[] = [];
  const counts = new Map<string, number>();
  let added = 0;
  let removed = 0;
  for (const [index, node] of nodes.entries()) {
    if (node.kind === 'tool_call') {
      // 摘要只描述已折叠的前缀，右侧 Diff 仍汇总整段。按调用而非动词保留最近三个图标。
      if (index < hiddenCount) {
        tools.push(node);
        if (tools.length > 3) tools.shift();
        if (node.status === 'completed' && !node.isError) {
          const label = node.activity.verbLabel.done;
          counts.set(label, (counts.get(label) ?? 0) + 1);
        }
      }
      const stats = node.diffStats ?? node.activity.diffStats;
      if (stats) {
        added += stats.added;
        removed += stats.removed;
      }
    }
  }
  const latest = nodes[nodes.length - 1];
  let latestTickerKey = 'empty';
  let latestTickerText = '';
  if (latest) {
    latestTickerKey = `${latest.id}:${latest.kind === 'tool_call' ? latest.status : 't'}`;
    if (latest.kind === 'thinking') {
      latestTickerText = '正在推理与规划下一步…';
    } else if (latest.kind === 'tool_call') {
      const verb =
        latest.status === 'running'
          ? latest.activity.verbLabel.active
          : latest.activity.verbLabel.done;
      const target = latest.activity.target || latest.toolName;
      latestTickerText = target ? `${verb} ${target}` : verb;
    } else {
      latestTickerText = '已记录审批结果';
    }
  }
  const summary = Array.from(counts, ([label, count]) => `${label} ${count} 次`).join(' · ');
  return { added, removed, latestTickerKey, latestTickerText, tools, summary };
}

/** 稳定的调用 ID 让留在栈内的图标只移位，不随每次流式更新重复入场。 */
function FoldedToolStack({ tools, live }: {
  tools: readonly ToolCallTimelineItem[];
  live: boolean;
}) {
  const mode = useUiStore((s) => resolveEffectiveMotionMode(s.resolvedMotionMode, s.isWindowVisible));
  const animate = live && mode === 'full';
  if (!tools.length) return null;
  return (
    <span
      data-slot="timeline-fold-tool-stack"
      aria-hidden="true"
      className="relative inline-flex h-5 shrink-0 items-center"
      style={{ width: 20 + (tools.length - 1) * 14 }}
    >
      <AnimatePresence initial={false}>
        {tools.map((tool, index) => {
          const depth = tools.length - 1 - index;
          const x = -14 * depth;
          return (
            <m.span
              key={tool.id}
              data-slot="timeline-fold-tool"
              data-tool-id={tool.id}
              initial={animate ? { opacity: 0, x: 6, scale: 0.85 } : false}
              animate={{ opacity: 1, x, scale: 1 }}
              exit={animate ? { opacity: 0, x: x - 6, scale: 0.85 } : { opacity: 0 }}
              transition={animate ? { ...SPRING_VELVET_CARD, opacity: { duration: 0.15 } } : { duration: 0 }}
              className="absolute right-0 inline-flex size-5 items-center justify-center rounded-full bg-muted ring-1 ring-background"
              style={{ zIndex: 3 - depth }}
            >
              {renderVerbIcon(tool.activity.verb, false, tool.isError)}
            </m.span>
          );
        })}
      </AnimatePresence>
    </span>
  );
}

function renderSingleActivityNodeContent(
  node: ActivityTimelineNode,
  options: {
    readonly isThinkingActive: boolean;
    readonly isWaitingApproval: boolean;
    readonly railMode: 'legacy' | 'semantic';
    readonly showConnector: boolean;
    readonly expandedDetails?: Set<string>;
    readonly onOpenDiff?: (filePath?: string) => void;
    readonly onDetailSettled?: () => void;
  },
): React.ReactNode {
  if (node.kind === 'approval_resolved') {
    return (
      <ApprovalResolvedBanner
        item={node}
        variant="timeline"
        railMode={options.railMode}
        showConnector={options.showConnector}
      />
    );
  }
  if (node.kind === 'tool_call') {
    if (node.gitEvent) {
      return (
        <GitTimelineItem
          item={node}
          gitEvent={node.gitEvent}
          railMode={options.railMode}
          showConnector={options.showConnector}
          expandedDetails={options.expandedDetails}
          enterDelayMs={null}
        />
      );
    }
    return (
      <TimelineStep
        step={{ kind: 'tool_call', item: node }}
        railMode={options.railMode}
        isWaitingApproval={options.isWaitingApproval}
        showConnector={options.showConnector}
        expandedDetails={options.expandedDetails}
        enterDelayMs={null}
        onOpenDiff={options.onOpenDiff}
        onDetailSettled={options.onDetailSettled}
      />
    );
  }
  return (
    <TimelineStep
      step={{ kind: 'thinking', item: node, isActive: options.isThinkingActive }}
      railMode={options.railMode}
      showConnector={options.showConnector}
      expandedDetails={options.expandedDetails}
      enterDelayMs={null}
      onOpenDiff={options.onOpenDiff}
      onDetailSettled={options.onDetailSettled}
    />
  );
}

// ==============================
// 导出单层扁平块统一渲染组件
// ==============================

/**
 * `[Renderer]` 单层文档流扁平块渲染组件（经 `React.memo` 冻结不变块）。
 */
export const FlowTimelineBlockView: React.FC<FlowTimelineBlockViewProps> = React.memo(
  function FlowTimelineBlockView({
    block,
    isActiveTurn = false,
    isStreamingTail = false,
    isHydrated = true,
    chatStageStyle,
    livePhase,
    pendingApprovalToolIds,
    expandedDetails,
    onToggleSegment,
    onToggleToolGroup,
    onBlockSettled,
    onJumpToMarkerSource,
    providerDisplayNames,
    capabilities,
    canFork,
    onForkFromTurn,
    canRollback,
    canRollbackFiles,
    checkpointSummary,
    onRollbackToTurn,
    onOpenDiff,
    onOpenCheckpoints,
    insideRecentConveyor = false,
    markTurnAnchor = false,
  }) {
    const isQuiet = chatStageStyle === 'quiet-tactile';
    const isEditorial = chatStageStyle === 'editorial-study';
    const isPrecision = chatStageStyle === 'precision-workbench';
    const animateLive = Boolean(isActiveTurn && !isHydrated);

    const wrapTurnAnchor = (content: React.ReactNode, spacingClass?: string) => (
      <div
        data-turn-id={markTurnAnchor ? block.turnId : undefined}
        data-block-kind={block.kind}
        className={spacingClass}
      >
        {content}
      </div>
    );

    if (block.kind === 'continuation_marker') {
      return wrapTurnAnchor(
        <ContinuationMarkerRow
          marker={block.marker}
          providerDisplayNames={providerDisplayNames}
          onJumpToSource={onJumpToMarkerSource}
        />,
        'pb-5',
      );
    }

    const turnClock = formatTurnShortClock(block.turn.startedUnixMs);
    const assistantTag = resolvePrecisionAssistantTag(isActiveTurn, livePhase);

    if (block.kind === 'user_message') {
      return wrapTurnAnchor(
        <div className="flex flex-col gap-2">
          {block.isTurnHead && block.turn.requestedModel ? (
            <div
              data-slot="requested-model"
              className="select-text break-all text-xs text-muted-foreground"
            >
              请求模型：{block.turn.requestedModel.modelProvider} · {block.turn.requestedModel.modelId}
            </div>
          ) : null}
          <UserMessageBlock
            turn={block.turn}
            item={block.item}
            chatStageStyle={chatStageStyle}
            isActiveTurn={isActiveTurn}
            capabilities={capabilities}
            canFork={canFork}
            onForkFromTurn={onForkFromTurn}
            canRollback={canRollback}
            canRollbackFiles={canRollbackFiles}
            checkpointSummary={checkpointSummary}
            onRollbackToTurn={onRollbackToTurn}
            onOpenCheckpoints={onOpenCheckpoints}
          />
        </div>,
        'pt-3 pb-4',
      );
    }

    if (block.kind === 'ask_reply') {
      const deltaPrefix = parseContextDeltaPrefix(block.item.text);
      const receipt = (
        <AskQuestionReplyReceipt
          reply={block.reply}
          contextDelta={deltaPrefix}
          railMode={isQuiet ? 'semantic' : 'legacy'}
        />
      );
      const rendered = isQuiet ? (
        <SemanticRailItem
          rail={block.rail}
          isChainEnd={block.rail.toTone === null}
          animateCausal={animateLive}
          dataSlot="ask-reply-rail"
        >
          {receipt}
        </SemanticRailItem>
      ) : isPrecision ? (
        renderPrecisionRow(block.item.id, 'DONE', turnClock, receipt)
      ) : (
        <div className="py-1.5">{receipt}</div>
      );
      return wrapTurnAnchor(rendered);
    }

    if (block.kind === 'steer_or_followup') {
      return wrapTurnAnchor(
        <SteerOrFollowUpBlock
          turn={block.turn}
          item={block.item}
          subKind={block.subKind}
          chatStageStyle={chatStageStyle}
        />,
        'py-2',
      );
    }

    if (block.kind === 'final_prose' || block.kind === 'interim_prose') {
      const isFinalProse = block.kind === 'final_prose';
      const effectiveRail = isFinalProse ? UNCHAINED_PROSE_RAIL : block.rail;
      const prose = (
        <div
          data-slot={isFinalProse ? 'final-prose' : 'interim-prose'}
          data-chained={effectiveRail.chained ? 'true' : 'false'}
        >
          <AssistantProse text={block.cleanedText} isStreaming={isStreamingTail} />
        </div>
      );
      const rendered = isQuiet ? (
        <SemanticRailItem
          rail={effectiveRail}
          isChainEnd={isFinalProse || effectiveRail.toTone === null}
          itemGapPx={isFinalProse ? 0 : undefined}
          animateCausal={animateLive}
          dataSlot={isFinalProse ? 'final-prose-rail' : 'interim-prose-rail'}
        >
          {prose}
        </SemanticRailItem>
      ) : isPrecision ? (
        renderPrecisionRow(block.item.id, assistantTag, turnClock, prose)
      ) : (
        <div className={isFinalProse ? undefined : 'pb-3'}>{prose}</div>
      );

      return wrapTurnAnchor(
        <>
          {block.showAttribution ? (
            <TurnChannelAttribution
              turn={block.turn}
              chatStageStyle={chatStageStyle}
              providerDisplayNames={providerDisplayNames}
            />
          ) : null}
          {rendered}
        </>,
        isFinalProse ? 'pt-2.5 pb-2' : undefined,
      );
    }

    if (block.kind === 'activity_segment_toggle') {
      const { projection, mode, recentCount, allNodes, inlineHiddenNodes } = block;
      const segExpanded = projection.expanded;
      const isRecentMode = mode === 'recent';
      const hasInlineHidden = Boolean(inlineHiddenNodes && inlineHiddenNodes.length > 0);
      const primaryTitle = isRecentMode
        ? segExpanded
          ? '过程步骤'
          : `展开更早的 ${projection.hidden} 条`
        : '过程步骤';
      const countLabel = isRecentMode ? `共 ${projection.total} 项` : `共 ${projection.total} 条`;
      const actionHint = isRecentMode
        ? segExpanded
          ? `只显示最近 ${recentCount} 条`
          : '查看全部'
        : segExpanded
          ? '收起过程步骤'
          : '展开';

      const showFoldedTools = isRecentMode && !segExpanded;
      const agg = computeSegmentAggregateMeta(allNodes, showFoldedTools ? projection.hidden : 0);
      const isLiveCollapsed = mode === 'collapsed' && !segExpanded && (isActiveTurn || projection.running);
      const hasDiff = agg.added > 0 || agg.removed > 0;
      const hasFollowingChainNode = block.rail.toTone !== null;

      const handleClick: React.MouseEventHandler<HTMLButtonElement> = ({ currentTarget }) => {
        onToggleSegment?.(block.turnId, block.segmentId, currentTarget);
      };

      const toggleButton = (
        <button
          type="button"
          data-slot="timeline-display-toggle"
          data-segment-id={block.segmentId}
          data-display-mode={mode}
          data-live={isLiveCollapsed ? 'true' : 'false'}
          aria-expanded={segExpanded}
          aria-label={showFoldedTools ? `${primaryTitle}，${countLabel}${agg.summary ? `，${agg.summary}` : ''}` : undefined}
          onClick={handleClick}
          className={cn(
            'group relative flex w-full cursor-pointer items-center justify-between gap-2 overflow-hidden text-left text-[12.5px] text-muted-foreground tx-fast select-none hover:text-foreground',
            isQuiet
              ? 'min-h-6 rounded-md px-1.5 py-0.5 -ml-1.5 hover:bg-muted'
              : 'rounded-lg border border-border/65 bg-card/55 px-2.5 py-1.5 hover:border-border',
            isLiveCollapsed && isQuiet && 'verdor-group-head-live',
            !hasInlineHidden && segExpanded && 'sticky top-0 z-[var(--z-local-float)] bg-background',
          )}
        >
          <span className="relative z-[1] flex min-w-0 flex-1 items-center gap-1.5">
            <ChevronRight
              aria-hidden="true"
              className={cn(
                'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150',
                segExpanded && 'rotate-90',
              )}
              strokeWidth={1.75}
            />
            {showFoldedTools ? (
              <>
                <FoldedToolStack tools={agg.tools} live={animateLive} />
                <span data-slot="timeline-fold-summary" className="min-w-0 truncate font-medium text-foreground/90" title={agg.summary || primaryTitle}>
                  {agg.summary || primaryTitle}
                </span>
              </>
            ) : (
              <span className="shrink-0 font-medium text-foreground/90">{primaryTitle}</span>
            )}
            <TimelineFoldCountPill hiddenCount={projection.hidden} label={countLabel} />
            {isLiveCollapsed && agg.latestTickerText ? (
              <LiveCollapsedTicker tickerKey={agg.latestTickerKey} text={agg.latestTickerText} />
            ) : null}
            {projection.running ? (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10.5px] font-medium text-primary">
                <span aria-hidden="true" className="size-1.5 rounded-full bg-primary dot-running" />
                执行中
              </span>
            ) : null}
            {projection.failures > 0 ? (
              <span className="inline-flex shrink-0 items-center rounded-full bg-destructive/10 px-1.5 py-0.5 text-[10.5px] font-medium text-destructive">
                有 {projection.failures} 条失败
              </span>
            ) : null}
          </span>
          <span className="relative z-[1] inline-flex shrink-0 items-center gap-2 text-[11.5px]">
            {hasDiff && !segExpanded ? (
              <DiffFlipCounter added={agg.added} removed={agg.removed} asSpan hideZero />
            ) : null}
            <span className="text-[11px] text-muted-foreground/75 tx-fast group-hover:text-foreground/80">
              {actionHint}
            </span>
          </span>
        </button>
      );

      const lastSegNode = allNodes[allNodes.length - 1];
      const renderHiddenStepsBody = () => {
        if (!hasInlineHidden || !inlineHiddenNodes) return null;
        if (isQuiet) {
          return (
            <VelvetCollapse
              open={segExpanded}
              railAware
              lazyMount={!segExpanded}
              onSettled={() => onBlockSettled?.()}
              dataSlot="timeline-segment-hidden-collapse"
            >
              <div className="st-group-body-inner">
                {inlineHiddenNodes.map((child, idx) => {
                  const isThinkingActive =
                    Boolean(block.isLastActiveSegment) &&
                    child === lastSegNode &&
                    child.kind === 'thinking';
                  const isWaitingApproval =
                    child.kind === 'tool_call' &&
                    Boolean(pendingApprovalToolIds?.has(child.toolCallId));
                  const childRail = classifyActivityNodeRail(child, {
                    isThinkingActive,
                    pendingApprovalToolIds,
                  });
                  const prevChild = idx > 0 ? inlineHiddenNodes[idx - 1] : null;
                  const prevTone = prevChild
                    ? classifyActivityNodeRail(prevChild, { pendingApprovalToolIds }).tone
                    : block.rail.fromTone;
                  const nextChild =
                    idx + 1 < inlineHiddenNodes.length ? inlineHiddenNodes[idx + 1] : null;
                  const nextTone = nextChild
                    ? classifyActivityNodeRail(nextChild, {
                        isThinkingActive:
                          Boolean(block.isLastActiveSegment) &&
                          nextChild === lastSegNode &&
                          nextChild.kind === 'thinking',
                        pendingApprovalToolIds,
                      }).tone
                    : null;

                  const stepBody = (
                    <div data-timeline-node={child.id}>
                      {renderSingleActivityNodeContent(child, {
                        isThinkingActive,
                        isWaitingApproval,
                        railMode: 'semantic',
                        showConnector: false,
                        expandedDetails,
                        onOpenDiff,
                        onDetailSettled: onBlockSettled,
                      })}
                    </div>
                  );

                  return (
                    <SemanticSubStepItem
                      key={child.id}
                      dotKind={childRail.dotKind}
                      prevTone={prevTone}
                      fromTone={childRail.tone}
                      nextTone={nextTone}
                      isFirstStep={idx === 0}
                      isLastStep={idx === inlineHiddenNodes.length - 1}
                      groupHasFollowingNode={hasFollowingChainNode}
                    >
                      {stepBody}
                    </SemanticSubStepItem>
                  );
                })}
              </div>
            </VelvetCollapse>
          );
        }

        return (
          <VelvetCollapse
            open={segExpanded}
            lazyMount={!segExpanded}
            onSettled={() => onBlockSettled?.()}
            dataSlot="timeline-segment-hidden-collapse"
          >
            <div className="flex flex-col gap-1.5 pt-1.5">
              {inlineHiddenNodes.map((child) => {
                const isThinkingActive =
                  Boolean(block.isLastActiveSegment) &&
                  child === lastSegNode &&
                  child.kind === 'thinking';
                const isWaitingApproval =
                  child.kind === 'tool_call' &&
                  Boolean(pendingApprovalToolIds?.has(child.toolCallId));
                return (
                  <div key={child.id} data-timeline-node={child.id}>
                    {renderSingleActivityNodeContent(child, {
                      isThinkingActive,
                      isWaitingApproval,
                      railMode: 'legacy',
                      showConnector: false,
                      expandedDetails,
                      onOpenDiff,
                      onDetailSettled: onBlockSettled,
                    })}
                  </div>
                );
              })}
            </div>
          </VelvetCollapse>
        );
      };

      const hiddenBody = renderHiddenStepsBody();

      const rendered = isQuiet ? (
        <SemanticRailItem
          rail={block.rail}
          isGroupOpen={hasInlineHidden ? segExpanded : false}
          isChainEnd={!hasFollowingChainNode}
          neckTone={block.rail.fromTone}
          neckToTone={block.neckToTone ?? block.rail.fromTone}
          neckDashed={false}
          tailBridgeFromTone={block.tailBridgeFromTone ?? block.rail.fromTone}
          itemGapPx={hasFollowingChainNode ? 10 : 0}
          groupBody={hiddenBody}
          dataSlot="activity-segment-toggle-rail"
        >
          {toggleButton}
        </SemanticRailItem>
      ) : isPrecision ? (
        <>
          {renderPrecisionRow(block.key, assistantTag, turnClock, toggleButton)}
          {hiddenBody ? <div className="pl-20 pb-1.5">{hiddenBody}</div> : null}
        </>
      ) : (
        <div className="pb-1.5">
          {toggleButton}
          {hiddenBody}
        </div>
      );

      return wrapTurnAnchor(
        <>
          {block.showAttribution ? (
            <TurnChannelAttribution
              turn={block.turn}
              chatStageStyle={chatStageStyle}
              providerDisplayNames={providerDisplayNames}
            />
          ) : null}
          {rendered}
        </>,
      );
    }

    if (block.kind === 'tool_group_inline') {
      const { group, collapsed } = block;
      const hasGroupDiff = group.diffStats.added > 0 || group.diffStats.removed > 0;
      const open = !collapsed;
      const lastGroupNode = group.nodes[group.nodes.length - 1];

      if (isQuiet) {
        return wrapTurnAnchor(
          <>
            {block.showAttribution ? (
              <TurnChannelAttribution
                turn={block.turn}
                chatStageStyle={chatStageStyle}
                providerDisplayNames={providerDisplayNames}
              />
            ) : null}
            <div data-slot="timeline-tool-group" data-group-id={group.id} data-collapsed={collapsed ? 'true' : 'false'}>
              <SemanticCollapsibleGroup
                rail={block.rail}
                open={open}
                onToggle={(event) => {
                  onToggleToolGroup?.(block.turnId, group.id, event.currentTarget);
                }}
                title="过程步骤"
                countBadge={`${group.nodes.length} 项`}
                summarySlot={group.summary}
                isLive={group.hasRunning && collapsed}
                neckToTone={block.neckToTone}
                tailBridgeFromTone={block.tailBridgeFromTone}
                isChainEnd={block.rail.toTone === null}
                lazyMount={collapsed}
                onSettled={() => onBlockSettled?.()}
                trailingSlot={
                  <>
                    {collapsed && hasGroupDiff ? (
                      <DiffFlipCounter
                        added={group.diffStats.added}
                        removed={group.diffStats.removed}
                        asSpan
                        hideZero
                      />
                    ) : null}
                    <span className="text-[11px] text-muted-foreground/75">
                      {collapsed ? '展开' : '收起'}
                    </span>
                  </>
                }
              >
                {group.nodes.map((child, idx) => {
                  const isThinkingActive =
                    block.isLastActiveSegment && child === lastGroupNode && child.kind === 'thinking';
                  const isWaitingApproval =
                    child.kind === 'tool_call' &&
                    Boolean(pendingApprovalToolIds?.has(child.toolCallId));
                  const childRail = classifyActivityNodeRail(child, {
                    isThinkingActive,
                    pendingApprovalToolIds,
                  });
                  const prevChild = idx > 0 ? group.nodes[idx - 1] : null;
                  const prevTone = prevChild
                    ? classifyActivityNodeRail(prevChild, { pendingApprovalToolIds }).tone
                    : block.rail.fromTone;
                  const nextChild = idx + 1 < group.nodes.length ? group.nodes[idx + 1] : null;
                  const nextTone = nextChild
                    ? classifyActivityNodeRail(nextChild, {
                        isThinkingActive:
                          block.isLastActiveSegment &&
                          nextChild === lastGroupNode &&
                          nextChild.kind === 'thinking',
                        pendingApprovalToolIds,
                      }).tone
                    : null;

                  const stepBody = (
                    <div data-timeline-node={child.id}>
                      {renderSingleActivityNodeContent(child, {
                        isThinkingActive,
                        isWaitingApproval,
                        railMode: 'semantic',
                        showConnector: false,
                        expandedDetails,
                        onOpenDiff,
                        onDetailSettled: onBlockSettled,
                      })}
                    </div>
                  );

                  return (
                    <SemanticSubStepItem
                      key={child.id}
                      dotKind={childRail.dotKind}
                      prevTone={prevTone}
                      fromTone={childRail.tone}
                      nextTone={nextTone}
                      isFirstStep={idx === 0}
                      isLastStep={idx === group.nodes.length - 1}
                      groupHasFollowingNode={block.rail.toTone !== null}
                    >
                      {stepBody}
                    </SemanticSubStepItem>
                  );
                })}
              </SemanticCollapsibleGroup>
            </div>
          </>,
        );
      }

      // 书斋宣纸 / 精密手账模式保持各自视觉容器并复用零弹跳 TimelineCollapsibleGroup
      const groupContent = (
        <TimelineCollapsibleGroup
          groupId={group.id}
          collapsed={collapsed}
          onToggle={({ currentTarget }) => {
            onToggleToolGroup?.(block.turnId, group.id, currentTarget);
          }}
          title={isEditorial ? (isActiveTurn ? `正在推进 · 已记录 ${group.nodes.length} 项步骤` : `已执行 ${group.nodes.length} 项操作`) : '过程步骤'}
          countLabel={`${group.nodes.length} 项`}
          summary={group.summary}
          collapsedMeta={
            hasGroupDiff ? (
              <DiffFlipCounter
                added={group.diffStats.added}
                removed={group.diffStats.removed}
                asSpan
                hideZero
              />
            ) : null
          }
          className={isEditorial ? 'rounded-lg border border-border/75 bg-card/55 px-3 py-2' : undefined}
        >
          <div className={cn('flex flex-col', isPrecision && 'gap-1.5')}>
            {group.nodes.map((child, idx) => {
              const isThinkingActive =
                block.isLastActiveSegment && child === lastGroupNode && child.kind === 'thinking';
              const isWaitingApproval =
                child.kind === 'tool_call' &&
                Boolean(pendingApprovalToolIds?.has(child.toolCallId));
              const inner = renderSingleActivityNodeContent(child, {
                isThinkingActive,
                isWaitingApproval,
                railMode: 'legacy',
                showConnector: !isPrecision && idx < group.nodes.length - 1,
                expandedDetails,
                onOpenDiff,
                onDetailSettled: onBlockSettled,
              });
              return (
                <div key={child.id} data-timeline-node={child.id}>
                  {isPrecision ? (
                    <div
                      data-slot="precision-step-card"
                      className="flex items-start gap-2 rounded-lg border border-border/65 bg-card/55 px-2.5 py-1.5"
                    >
                      <span className="w-5 shrink-0 pt-0.5 font-mono text-[10.5px] text-muted-foreground/75 tabular">
                        {String(block.stepOffset + idx + 1).padStart(2, '0')}
                      </span>
                      <div className="min-w-0 flex-1">{inner}</div>
                    </div>
                  ) : (
                    inner
                  )}
                </div>
              );
            })}
          </div>
        </TimelineCollapsibleGroup>
      );

      return wrapTurnAnchor(
        <>
          {block.showAttribution ? (
            <TurnChannelAttribution
              turn={block.turn}
              chatStageStyle={chatStageStyle}
              providerDisplayNames={providerDisplayNames}
            />
          ) : null}
          {isPrecision ? renderPrecisionRow(block.key, assistantTag, turnClock, groupContent) : groupContent}
        </>,
        'pb-2',
      );
    }

    if (block.kind === 'tool_group_header') {
      // 超长展开过程组（> 30 步）拍平模式组头：支持实色 bg-background 单层吸顶，子步骤作为后续独立 activity_step 块纳入单层虚拟化！
      const { group, sticky } = block;
      const headerButton = (
        <button
          type="button"
          data-slot="timeline-tool-group-toggle"
          aria-expanded="true"
          onClick={({ currentTarget }) => {
            onToggleToolGroup?.(block.turnId, group.id, currentTarget);
          }}
          className={cn(
            'flex min-h-6 w-full cursor-pointer items-center justify-between gap-2 rounded-md px-1.5 py-0.5 -ml-1.5 text-left text-[12.5px] text-muted-foreground tx-fast select-none hover:bg-muted hover:text-foreground',
            sticky && 'sticky top-0 z-[var(--z-local-float)] bg-background pb-1.5',
          )}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <ChevronRight className="size-3.5 shrink-0 rotate-90 text-muted-foreground" strokeWidth={1.75} />
            <span className="shrink-0 font-medium text-foreground/90">过程步骤</span>
            <span className="inline-flex h-[18px] shrink-0 items-center rounded-full bg-muted px-1.5 font-mono text-[10px] leading-none text-muted-foreground tabular">
              {group.nodes.length} 项
            </span>
            <span className="truncate text-[12px] text-muted-foreground/85">{group.summary}</span>
          </span>
          <span className="shrink-0 text-[11px] text-muted-foreground/75">收起</span>
        </button>
      );

      const rendered = isQuiet ? (
        <div data-slot="timeline-tool-group" data-group-id={group.id} data-collapsed="false">
          <SemanticRailItem
            rail={block.rail}
            isGroupOpen
            neckTone={block.rail.fromTone}
            neckToTone={block.neckToTone}
            itemGapPx={6}
            dataSlot="tool-group-flat-header"
          >
            {headerButton}
          </SemanticRailItem>
        </div>
      ) : isPrecision ? (
        renderPrecisionRow(block.key, assistantTag, turnClock, headerButton)
      ) : (
        <div data-slot="timeline-tool-group" data-group-id={group.id} className="pb-1">
          {headerButton}
        </div>
      );

      return wrapTurnAnchor(
        <>
          {block.showAttribution ? (
            <TurnChannelAttribution
              turn={block.turn}
              chatStageStyle={chatStageStyle}
              providerDisplayNames={providerDisplayNames}
            />
          ) : null}
          {rendered}
        </>,
      );
    }

    if (block.kind === 'activity_step') {
      const innerNode = renderSingleActivityNodeContent(block.node, {
        isThinkingActive: block.isThinkingActive,
        isWaitingApproval: block.isWaitingApproval,
        railMode: isQuiet ? 'semantic' : 'legacy',
        showConnector: !isQuiet && !isPrecision && block.rail.toTone !== null,
        expandedDetails,
        onOpenDiff,
        onDetailSettled: onBlockSettled,
      });

      const stepEl = (
        <div
          data-timeline-node={block.node.id}
          data-timeline-suction={insideRecentConveyor ? 'true' : undefined}
          className={insideRecentConveyor ? 'verdor-conveyor-body' : undefined}
        >
          {isPrecision ? (
            <div
              data-slot="precision-step-card"
              className="flex items-start gap-2 rounded-lg border border-border/65 bg-card/55 px-2.5 py-1.5"
            >
              <span className="w-5 shrink-0 pt-0.5 font-mono text-[10.5px] text-muted-foreground/75 tabular">
                {String(block.stepIndex + 1).padStart(2, '0')}
              </span>
              <div className="min-w-0 flex-1">{innerNode}</div>
            </div>
          ) : (
            innerNode
          )}
        </div>
      );

      const rendered = isQuiet ? (
        <SemanticRailItem
          rail={block.rail}
          isChainEnd={block.rail.toTone === null}
          animateCausal={animateLive && isStreamingTail}
          itemGapPx={block.insideGroupId ? 10 : 12}
          dataSlot="activity-step-rail"
        >
          {stepEl}
        </SemanticRailItem>
      ) : isPrecision ? (
        renderPrecisionRow(block.key, assistantTag, turnClock, <div className="pb-1.5">{stepEl}</div>)
      ) : isEditorial ? (
        <div className="rounded-lg border border-border/75 bg-card/55 px-3 py-1.5 mb-1.5">{stepEl}</div>
      ) : (
        stepEl
      );

      return wrapTurnAnchor(
        <>
          {block.showAttribution ? (
            <TurnChannelAttribution
              turn={block.turn}
              chatStageStyle={chatStageStyle}
              providerDisplayNames={providerDisplayNames}
            />
          ) : null}
          {rendered}
        </>,
      );
    }

    if (block.kind === 'slash_output') {
      const slashNode = (
        <div
          data-slot="slash-output"
          className="space-y-1.5 rounded-lg border border-border/80 bg-muted/45 px-3.5 py-2.5 text-[13px]"
        >
          <div className="flex items-center gap-1.5 font-mono text-[12px] font-medium text-foreground">
            <Terminal className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
            <span>/{block.item.command || 'command'}</span>
            {block.item.isError ? <span className="text-destructive">执行失败</span> : null}
          </div>
          {block.item.text ? (
            <pre
              className={cn(
                'overflow-x-auto font-mono text-[12px] leading-[1.6] whitespace-pre-wrap select-text',
                block.item.isError ? 'text-destructive' : 'text-muted-foreground',
              )}
            >
              {block.item.text}
            </pre>
          ) : null}
        </div>
      );
      return wrapTurnAnchor(
        isPrecision ? renderPrecisionRow(block.item.id, 'SYS', turnClock, slashNode) : slashNode,
        'py-1.5',
      );
    }

    if (block.kind === 'system_notice') {
      const sysNode = (
        <div
          data-slot="system-notice"
          className={cn(
            'flex min-h-[22px] items-center gap-2 text-[12.5px]',
            block.item.isError ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {block.item.isError ? (
            <AlertCircle className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
          ) : null}
          <span>{block.item.text}</span>
        </div>
      );

      if (isQuiet && block.rail) {
        return wrapTurnAnchor(
          <SemanticRailItem
            rail={block.rail}
            isChainEnd={block.rail.toTone === null}
            dataSlot="system-notice-rail"
          >
            {sysNode}
          </SemanticRailItem>,
        );
      }
      return wrapTurnAnchor(
        isPrecision ? renderPrecisionRow(block.item.id, 'SYS', turnClock, sysNode) : sysNode,
        'py-1',
      );
    }

    // turn_footer_actions
    return wrapTurnAnchor(
      <TurnFooterActions
        turn={block.turn}
        assistantPlainText={block.assistantPlainText}
        chatStageStyle={chatStageStyle}
        capabilities={capabilities}
        canRollbackFiles={canRollbackFiles}
        onOpenCheckpoints={onOpenCheckpoints}
      />,
      'pb-4',
    );
  },
);

/**
 * `[Renderer]` 单层文档流扁平块统一渲染器（`design/0052` ADR · 三种展示模式唯一渲染真源）。
 *
 * @remarks
 * 同时服务于：
 * 1. `ChatTimeline` 的单层扁平块虚拟视口 {@link FlowTimelineViewport}（历史已提交轮次）；
 * 2. {@link MessageTurn}（活跃流式轮次 `ActiveTurnTail`、`SubagentConversationView` 与组件级测试）。
 *
 * 统一启用完整幽篁语义时间线左轨（`x = 12px`、全偶数 `8px` 五态圆点、`2px` 两段接力渐变、
 * 全折叠活态微型仪表头、一半展开虚线传送带、零弹跳 `VelvetCollapse` 与全 Lucide 中性色）。
 */

import * as React from 'react';
import { AnimatePresence, m } from 'motion/react';
import { AlertCircle, AlertTriangle, ChevronDown, ChevronRight, Terminal } from 'lucide-react';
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
import { VelvetCollapse } from '@/components/ui/velvet-collapse';
import {
  resolveLocalizedVerbLabel,
  tChat,
  type TimelineContinuationMarker,
  type TimelineTurn,
  type ToolCallTimelineItem,
} from '@/entities/timeline/index';
import { ApprovalResolvedBanner } from '@/features/approval/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { resolveSystemNoticeMessage } from '@/lib/presentError';
import { cn } from '@/lib/utils';
import { resolveEffectiveMotionMode, SPRING_VELVET_CARD } from '@/lib/motion';
import { useUiStore } from '@/stores/ui.store';
import {
  selectPluginToolProgress,
  usePluginToolProgressStore,
} from '@/stores/plugin-tool-progress.store';
import { useSessionStore } from '@/stores/session.store';
import {
  resolveAggregatableEditDiffStats,
  type ActivityTimelineNode,
} from './ActivityTimeline';
import { AssistantProse } from './AssistantProse';
import { ContinuationMarkerRow } from './ContinuationMarkerRow';
import { DiffFlipCounter } from './DiffFlipCounter';
import { QuickShellTimelineCard } from './QuickShellTimelineCard';
import { TimelineErrorCard } from './TimelineErrorCard';
import { GitTimelineItem } from './GitTimelineItem';
import { BrowserSequenceGroup } from './native-tools';
import {
  AskQuestionReplyReceipt,
  LiveCollapsedTicker,
  parseContextDeltaPrefix,
  SteerOrFollowUpBlock,
  TimelineFoldCountPill,
  TurnFooterActions,
  UserMessageBlock,
} from './MessageTurnParts';
import { renderVerbIcon, TimelineStep } from './TimelineStep';
import {
  classifyActivityNodeRail,
  type TimelineRenderBlock,
} from './timelineBlocks';

function TurnFailedNoticeBlockView({
  block,
  mode = 'expanded',
  canRollback,
  onRollbackToTurn,
  onRecoverFailedTurn,
  onRetryFailedTurn,
  retryFailedTurnDisabled,
}: {
  readonly block: Extract<TimelineRenderBlock, { kind: 'turn_failed_notice' }>;
  readonly mode?: 'expanded' | 'collapsed' | 'hidden';
  readonly canRollback?: boolean;
  readonly onRollbackToTurn?: (turn: TimelineTurn, mode?: RollbackMode) => void;
  readonly onRecoverFailedTurn?: (turn: TimelineTurn) => void;
  readonly onRetryFailedTurn?: (turn: TimelineTurn) => Promise<boolean> | boolean;
  readonly retryFailedTurnDisabled?: boolean;
}) {
  const { t } = useAppTranslation('chat');
  const [manuallyExpanded, setManuallyExpanded] = React.useState(false);

  React.useEffect(() => {
    setManuallyExpanded(false);
  }, [mode, block.turnId]);

  if (mode === 'hidden') {
    return null;
  }

  const hasUserText = block.turn.items.some(
    (item) => item.kind === 'user' && item.text.trim().length > 0,
  );
  const cardTitle = block.undelivered
    ? t('errors.turnFailed.undelivered')
    : block.interrupted
      ? t('errors.turnFailed.interrupted')
      : t('errors.turnFailed.failed');

  if (mode === 'collapsed' && !manuallyExpanded) {
    const LeadingIcon = block.interrupted ? AlertTriangle : AlertCircle;
    return (
      <div
        role="status"
        data-slot="turn-failed-notice-collapsed"
        data-turn-failed-id={block.turnId}
        data-undelivered={block.undelivered ? 'true' : 'false'}
        className="flex w-full items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/35 px-3 py-1.5 text-[12px] text-muted-foreground select-none"
      >
        <div className="flex min-w-0 items-center gap-2">
          <LeadingIcon
            className={cn(
              'size-3.5 shrink-0',
              block.interrupted ? 'text-amber' : 'text-destructive/80',
            )}
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <span className="truncate text-foreground/80">{cardTitle}</span>
        </div>
        <button
          type="button"
          data-slot="turn-failed-expand-btn"
          aria-expanded="false"
          onClick={() => setManuallyExpanded(true)}
          className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-muted-foreground tx-fast hover:bg-accent hover:text-foreground"
        >
          <span>{t('errors.card.expandFailedTurn')}</span>
          <ChevronDown className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <TimelineErrorCard
      dataSlot="turn-failed-notice"
      turnFailedId={block.turnId}
      undelivered={block.undelivered}
      title={cardTitle}
      errorMessage={block.errorMessage}
      errorReason={block.errorReason}
      errorMetadata={block.errorMetadata}
      tone={block.interrupted ? 'amber' : 'destructive'}
      icon={block.interrupted ? 'warning' : 'error'}
      onCollapse={mode === 'collapsed' ? () => setManuallyExpanded(false) : undefined}
      onRetryDirect={
        onRetryFailedTurn && hasUserText
          ? () => onRetryFailedTurn(block.turn)
          : undefined
      }
      retryDirectDisabled={retryFailedTurnDisabled}
      onFillComposer={
        onRecoverFailedTurn && hasUserText
          ? () => onRecoverFailedTurn(block.turn)
          : undefined
      }
      onRollback={
        canRollback && onRollbackToTurn
          ? () => onRollbackToTurn(block.turn, 'ROLLBACK_MODE_CONVERSATION_ONLY')
          : undefined
      }
    />
  );
}

/**
 * 仅为处于活跃运行期的开放插件步骤订阅瞬时进度 `tone` + `spinning`，实时更新左侧语义轨道圆点与转圈态；
 * 非插件或已终态节点直接短路返回原 `rail`，零额外重渲染开销。
 */
const LivePluginRailStep: React.FC<{
  readonly node: ActivityTimelineNode;
  readonly isThinkingActive: boolean;
  readonly pendingApprovalToolIds?: ReadonlySet<string>;
  readonly baseRail: SemanticRailMeta;
  readonly isChainEnd: boolean;
  readonly animateCausal: boolean;
  readonly children: React.ReactNode;
}> = React.memo(function LivePluginRailStep({
  node,
  isThinkingActive,
  pendingApprovalToolIds,
  baseRail,
  isChainEnd,
  animateCausal,
  children,
}) {
  const isActivePluginTool =
    node.kind === 'tool_call' &&
    node.toolMeta?.detail === 'plugin' &&
    (node.status === 'running' ||
      node.toolMeta.phase === 'NATIVE_TOOL_PHASE_PREPARING' ||
      node.toolMeta.phase === 'NATIVE_TOOL_PHASE_RUNNING' ||
      node.toolMeta.phase === 'NATIVE_TOOL_PHASE_WAITING_HUMAN');

  const nodeId = useSessionStore((s) => (isActivePluginTool ? s.activeSessionKey?.nodeId ?? '' : ''));
  const sessionId = useSessionStore((s) =>
    isActivePluginTool ? s.view.session?.sessionId ?? s.activeSessionId ?? '' : '',
  );
  const executionId = isActivePluginTool ? (node.toolMeta?.nativeExecutionId || '').trim() : '';
  const toolCallId = isActivePluginTool ? (node.toolCallId || '').trim() : '';

  const liveEntry = usePluginToolProgressStore((s) =>
    isActivePluginTool
      ? selectPluginToolProgress(s, {
          nodeId: nodeId || 'default',
          sessionId,
          executionId,
          toolCallId,
        })
      : null,
  );

  const effectiveRail = React.useMemo<SemanticRailMeta>(() => {
    if (!isActivePluginTool || !liveEntry?.progress) return baseRail;
    const next = classifyActivityNodeRail(node, {
      isThinkingActive,
      pendingApprovalToolIds,
      livePluginProgress: liveEntry.progress,
    });
    if (next.dotKind === baseRail.dotKind && next.tone === baseRail.fromTone) {
      return baseRail;
    }
    return {
      ...baseRail,
      dotKind: next.dotKind,
      fromTone: next.tone,
    };
  }, [baseRail, isActivePluginTool, isThinkingActive, liveEntry?.progress, node, pendingApprovalToolIds]);

  return (
    <SemanticRailItem
      rail={effectiveRail}
      isChainEnd={isChainEnd}
      animateCausal={animateCausal}
      itemGapPx={6}
      dataSlot="activity-step-rail"
    >
      {children}
    </SemanticRailItem>
  );
});

const LivePluginSubStep: React.FC<{
  readonly node: ActivityTimelineNode;
  readonly isThinkingActive: boolean;
  readonly pendingApprovalToolIds?: ReadonlySet<string>;
  readonly baseDotKind: SemanticRailMeta['dotKind'];
  readonly prevTone: SemanticRailMeta['fromTone'];
  readonly baseFromTone: SemanticRailMeta['fromTone'];
  readonly nextTone: SemanticRailMeta['toTone'];
  readonly isFirstStep: boolean;
  readonly isLastStep: boolean;
  readonly groupHasFollowingNode: boolean;
  readonly children: React.ReactNode;
}> = React.memo(function LivePluginSubStep({
  node,
  isThinkingActive,
  pendingApprovalToolIds,
  baseDotKind,
  prevTone,
  baseFromTone,
  nextTone,
  isFirstStep,
  isLastStep,
  groupHasFollowingNode,
  children,
}) {
  const isActivePluginTool =
    node.kind === 'tool_call' &&
    node.toolMeta?.detail === 'plugin' &&
    (node.status === 'running' ||
      node.toolMeta.phase === 'NATIVE_TOOL_PHASE_PREPARING' ||
      node.toolMeta.phase === 'NATIVE_TOOL_PHASE_RUNNING' ||
      node.toolMeta.phase === 'NATIVE_TOOL_PHASE_WAITING_HUMAN');

  const nodeId = useSessionStore((s) => (isActivePluginTool ? s.activeSessionKey?.nodeId ?? '' : ''));
  const sessionId = useSessionStore((s) =>
    isActivePluginTool ? s.view.session?.sessionId ?? s.activeSessionId ?? '' : '',
  );
  const executionId = isActivePluginTool ? (node.toolMeta?.nativeExecutionId || '').trim() : '';
  const toolCallId = isActivePluginTool ? (node.toolCallId || '').trim() : '';

  const liveEntry = usePluginToolProgressStore((s) =>
    isActivePluginTool
      ? selectPluginToolProgress(s, {
          nodeId: nodeId || 'default',
          sessionId,
          executionId,
          toolCallId,
        })
      : null,
  );

  let dotKind = baseDotKind;
  let fromTone = baseFromTone;
  if (isActivePluginTool && liveEntry?.progress) {
    const next = classifyActivityNodeRail(node, {
      isThinkingActive,
      pendingApprovalToolIds,
      livePluginProgress: liveEntry.progress,
    });
    dotKind = next.dotKind;
    fromTone = next.tone;
  }

  return (
    <SemanticSubStepItem
      dotKind={dotKind}
      prevTone={prevTone}
      fromTone={fromTone}
      nextTone={nextTone}
      isFirstStep={isFirstStep}
      isLastStep={isLastStep}
      groupHasFollowingNode={groupHasFollowingNode}
    >
      {children}
    </SemanticSubStepItem>
  );
});

function SystemNoticeText({
  code,
  params,
  fallbackMessage,
  rawText,
}: {
  readonly code?: string;
  readonly params?: Readonly<Record<string, string>>;
  readonly fallbackMessage?: string;
  readonly rawText: string;
}) {
  const { t, i18n } = useAppTranslation(['chat', 'errors', 'notifications']);
  const displayText = React.useMemo(() => {
    if (code === 'turn_aborted') {
      return params?.reason
        ? t('errors.turnInterruptedWithReason', { reason: params.reason })
        : t('errors.turnInterrupted');
    }
    if (!code) return rawText;
    const resolved = resolveSystemNoticeMessage({
      code,
      params,
      fallbackMessage: fallbackMessage ?? rawText,
    });
    return resolved || rawText;
  }, [code, fallbackMessage, i18n.language, params, rawText, t]);
  return <span>{displayText}</span>;
}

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
  /** 快照水合同步代次（与 `isHydrated` 配合供 `VerdorMarkdown` 静默落定快照补齐的已有正文，不重播高斯模糊）。 */
  readonly hydratedSyncEpoch?: number;
  /** 当前等待用户在输入舱 `DockedRim` 审批的 `toolCallId` 集合。 */
  readonly pendingApprovalToolIds?: ReadonlySet<string>;
  /** 本轮步骤详情展开状态集合（跨虚拟窗口回收持久留存）。 */
  readonly expandedDetails?: Set<string>;
  /** 切换段级展示折叠（`collapsed` / `recent` 模式控制头）。 */
  readonly onToggleSegment?: (turnId: string, segmentId: string, buttonEl: HTMLElement) => void;
  /** 切换 `all` 模式下常规过程步骤组展开/收起。 */
  readonly onToggleToolGroup?: (turnId: string, groupId: string, buttonEl: HTMLElement) => void;
  /** 切换浏览器操作轨（`browser_group`）展开/收起（正向 `expandedBrowserGroups` 集合）。 */
  readonly onToggleBrowserGroup?: (
    turnId: string,
    groupId: string,
    isLiveTail: boolean,
    buttonEl: HTMLElement,
  ) => void;
  /** 会话级已动画步骤 ID 集合（用于 `browser_group` 首步锚点去重免二次模糊）。 */
  readonly animatedStepIds?: ReadonlySet<string>;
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
  /** 将失败或未送达轮次的用户内容填回输入框重试回调（BUG 0159）。 */
  readonly onRecoverFailedTurn?: (turn: TimelineTurn) => void;
  /** 一键直接重发失败或意外中断轮次的用户内容回调。 */
  readonly onRetryFailedTurn?: (turn: TimelineTurn) => Promise<boolean> | boolean;
  /** 外部阻断态下禁用直接重试按钮。 */
  readonly retryFailedTurnDisabled?: boolean;
  /** 打开右侧 Diff 回调。 */
  readonly onOpenDiff?: (filePath?: string) => void;
  /** 打开右侧检查点回调。 */
  readonly onOpenCheckpoints?: () => void;
  /** 若当前块处于 `recent` 展示模式的传送带滑窗内，标记 `data-timeline-suction="true"`。 */
  readonly insideRecentConveyor?: boolean;
  /** 供外层在块级标注轮次边界（`isTurnStart` 块挂载 `data-turn-id` 便于锚点定位）。 */
  readonly markTurnAnchor?: boolean;
  /** 正在高亮的快捷终端任务 ID（用于引用芯片跳转回源卡片）。 */
  readonly highlightedQuickShellTaskId?: string | null;
  /** 当前会话 ID（供快捷终端卡片续答与插入芯片使用）。 */
  readonly activeSessionId?: string | null;
  /** 当前目标设备节点 ID。 */
  readonly activeNodeId?: string;
  /** 当前会话是否允许写入操作。 */
  readonly isSessionWritable?: boolean;
  /**
   * 仅作用于 `turn_failed_notice` 块的呈现模式：
   * - `'expanded'`（默认）：完整展示为核心错误卡片；
   * - `'collapsed'`：默认收起为单行紧凑条，用户点击后按需展开；
   * - `'hidden'`：已被更新的底部核心报错吸收覆盖，原位隐藏。
   */
  readonly errorPresentationMode?: 'expanded' | 'collapsed' | 'hidden';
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
      // 摘要只描述已折叠的前缀，右侧 Diff 汇总整段成功（或进行中）的代码编辑，排除 git_commit 与失败/中止编辑。按调用而非动词保留最近三个图标。
      if (index < hiddenCount) {
        tools.push(node);
        if (tools.length > 3) tools.shift();
        if (node.status === 'completed' && !node.isError) {
          const label = resolveLocalizedVerbLabel(node.activity.verb, node.activity.verbLabel).done;
          counts.set(label, (counts.get(label) ?? 0) + 1);
        }
      }
      const stats = resolveAggregatableEditDiffStats(node);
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
      latestTickerText = tChat('timeline.latestThinkingTicker');
    } else if (latest.kind === 'tool_call') {
      const localized = resolveLocalizedVerbLabel(latest.activity.verb, latest.activity.verbLabel);
      const verb = latest.status === 'running' ? localized.active : localized.done;
      const target = latest.activity.target || latest.toolName;
      latestTickerText = target ? `${verb} ${target}` : verb;
    } else {
      latestTickerText = tChat('timeline.latestApprovalTicker');
    }
  }
  const summary = Array.from(counts, ([label, count]) =>
    tChat('timeline.stepSummaryCount', { label, count }),
  ).join(' · ');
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
    hydratedSyncEpoch,
    pendingApprovalToolIds,
    expandedDetails,
    onToggleSegment,
    onToggleToolGroup,
    onToggleBrowserGroup,
    animatedStepIds,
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
    onRecoverFailedTurn,
    onRetryFailedTurn,
    retryFailedTurnDisabled = false,
    onOpenDiff,
    onOpenCheckpoints,
    insideRecentConveyor = false,
    markTurnAnchor = false,
    highlightedQuickShellTaskId,
    activeSessionId,
    activeNodeId,
    isSessionWritable = true,
    errorPresentationMode = 'expanded',
  }) {
    const { t } = useAppTranslation('chat');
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

    if (block.kind === 'user_message') {
      return wrapTurnAnchor(
        <div className="flex flex-col gap-2">
          {block.isTurnHead && block.turn.requestedModel ? (
            <div
              data-slot="requested-model"
              className="select-text break-all text-xs text-muted-foreground"
            >
              {t('timeline.requestedModel', {
                provider: block.turn.requestedModel.modelProvider,
                model: block.turn.requestedModel.modelId,
              })}
            </div>
          ) : null}
          <UserMessageBlock
            turn={block.turn}
            item={block.item}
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

    if (block.kind === 'quick_shell_card') {
      return wrapTurnAnchor(
        <QuickShellTimelineCard
          item={block.item}
          sessionId={activeSessionId ?? undefined}
          nodeId={activeNodeId}
          isSessionWritable={isSessionWritable}
          highlighted={Boolean(
            highlightedQuickShellTaskId &&
              block.item.block.taskId === highlightedQuickShellTaskId,
          )}
          onLayoutSettled={onBlockSettled}
        />,
        'py-2',
      );
    }

    if (block.kind === 'ask_reply') {
      const deltaPrefix = parseContextDeltaPrefix(block.item.text);
      const receipt = (
        <AskQuestionReplyReceipt
          reply={block.reply}
          contextDelta={deltaPrefix}
          railMode="semantic"
        />
      );
      if (block.standalone) {
        return wrapTurnAnchor(receipt, 'pt-1.5 pb-3');
      }
      return wrapTurnAnchor(
        <SemanticRailItem
          rail={block.rail}
          isChainEnd={block.rail.toTone === null}
          animateCausal={animateLive}
          dataSlot="ask-reply-rail"
        >
          {receipt}
        </SemanticRailItem>,
      );
    }

    if (block.kind === 'steer_or_followup') {
      return wrapTurnAnchor(
        <SteerOrFollowUpBlock
          item={block.item}
          subKind={block.subKind}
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
          <AssistantProse
            text={block.cleanedText}
            isStreaming={isStreamingTail}
            skipInitialStreamingMotion={isHydrated}
            hydratedSyncEpoch={hydratedSyncEpoch}
            scopeDocKey={`${block.turnId}:${block.item.id}`}
            sourceMessageId={block.item.id}
            onBlockLayoutSettled={onBlockSettled}
          />
        </div>
      );
      const rendered = (
        <SemanticRailItem
          rail={effectiveRail}
          isChainEnd={isFinalProse || effectiveRail.toTone === null}
          itemGapPx={isFinalProse ? 0 : undefined}
          animateCausal={animateLive}
          dataSlot={isFinalProse ? 'final-prose-rail' : 'interim-prose-rail'}
        >
          {prose}
        </SemanticRailItem>
      );

      return wrapTurnAnchor(rendered, isFinalProse ? 'pt-2.5 pb-2' : undefined);
    }

    if (block.kind === 'activity_segment_toggle') {
      const { projection, mode, recentCount, allNodes, inlineHiddenNodes } = block;
      const segExpanded = projection.expanded;
      const isRecentMode = mode === 'recent';
      const hasInlineHidden = Boolean(inlineHiddenNodes && inlineHiddenNodes.length > 0);
      const primaryTitle = isRecentMode
        ? segExpanded
          ? t('timeline.processSteps')
          : t('timeline.expandEarlier', { count: projection.hidden })
        : t('timeline.processSteps');
      const countLabel = isRecentMode
        ? t('timeline.totalItems', { count: projection.total })
        : t('timeline.totalSteps', { count: projection.total });
      const actionHint = isRecentMode
        ? segExpanded
          ? t('timeline.showRecentOnly', { count: recentCount })
          : t('timeline.viewAll')
        : segExpanded
          ? t('timeline.collapseProcessSteps')
          : t('timeline.expand');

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
          data-timeline-hover-row={!hasInlineHidden && segExpanded ? undefined : 'true'}
          aria-expanded={segExpanded}
          aria-label={showFoldedTools ? `${primaryTitle}，${countLabel}${agg.summary ? `，${agg.summary}` : ''}` : undefined}
          onClick={handleClick}
          className={cn(
            'group relative flex min-h-6 w-[calc(100%+0.5rem)] cursor-pointer items-center justify-between gap-2 overflow-hidden rounded-md px-1.5 py-0.5 -ml-1.5 text-left text-[12.5px] text-muted-foreground tx-fast select-none hover:bg-muted hover:text-foreground',
            isLiveCollapsed && 'verdor-group-head-live',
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
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emphasis/10 px-1.5 py-0.5 text-[10.5px] font-medium text-emphasis">
                <span aria-hidden="true" className="size-1.5 rounded-full bg-primary dot-running" />
                {t('timeline.inProgress')}
              </span>
            ) : null}
            {projection.failures > 0 ? (
              <span className="inline-flex shrink-0 items-center rounded-full bg-destructive/10 px-1.5 py-0.5 text-[10.5px] font-medium text-destructive">
                {t('timeline.failureCount', { count: projection.failures })}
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
                  <LivePluginSubStep
                    key={child.id}
                    node={child}
                    isThinkingActive={isThinkingActive}
                    pendingApprovalToolIds={pendingApprovalToolIds}
                    baseDotKind={childRail.dotKind}
                    prevTone={prevTone}
                    baseFromTone={childRail.tone}
                    nextTone={nextTone}
                    isFirstStep={idx === 0}
                    isLastStep={idx === inlineHiddenNodes.length - 1}
                    groupHasFollowingNode={hasFollowingChainNode}
                  >
                    {stepBody}
                  </LivePluginSubStep>
                );
              })}
            </div>
          </VelvetCollapse>
        );
      };

      const hiddenBody = renderHiddenStepsBody();

      const rendered = (
        <SemanticRailItem
          rail={block.rail}
          isGroupOpen={hasInlineHidden ? segExpanded : false}
          isChainEnd={!hasFollowingChainNode}
          neckTone={block.rail.fromTone}
          neckToTone={block.neckToTone ?? block.rail.fromTone}
          neckDashed={false}
          tailBridgeFromTone={block.tailBridgeFromTone ?? block.rail.fromTone}
          itemGapPx={hasFollowingChainNode ? 6 : 0}
          groupBody={hiddenBody}
          dataSlot="activity-segment-toggle-rail"
        >
          {toggleButton}
        </SemanticRailItem>
      );

      return wrapTurnAnchor(rendered);
    }

    if (block.kind === 'tool_group_inline') {
      const { group, collapsed } = block;
      const hasGroupDiff = group.diffStats.added > 0 || group.diffStats.removed > 0;
      const open = !collapsed;
      const lastGroupNode = group.nodes[group.nodes.length - 1];

      return wrapTurnAnchor(
        <div data-slot="timeline-tool-group" data-group-id={group.id} data-collapsed={collapsed ? 'true' : 'false'}>
          <SemanticCollapsibleGroup
            rail={block.rail}
            open={open}
            onToggle={(event) => {
              onToggleToolGroup?.(block.turnId, group.id, event.currentTarget);
            }}
            title={t('timeline.processSteps')}
            countBadge={t('timeline.itemCount', { count: group.nodes.length })}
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
                    {collapsed ? t('timeline.expand') : t('timeline.collapse')}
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
                  <LivePluginSubStep
                    key={child.id}
                    node={child}
                    isThinkingActive={isThinkingActive}
                    pendingApprovalToolIds={pendingApprovalToolIds}
                    baseDotKind={childRail.dotKind}
                    prevTone={prevTone}
                    baseFromTone={childRail.tone}
                    nextTone={nextTone}
                    isFirstStep={idx === 0}
                    isLastStep={idx === group.nodes.length - 1}
                    groupHasFollowingNode={block.rail.toTone !== null}
                  >
                    {stepBody}
                  </LivePluginSubStep>
                );
              })}
          </SemanticCollapsibleGroup>
        </div>,
      );
    }

    if (block.kind === 'browser_group') {
      return wrapTurnAnchor(
        <BrowserSequenceGroup
          group={block.group}
          expanded={block.expanded}
          isLiveTail={block.isLiveTail}
          skipEnterAnimation={Boolean(animatedStepIds?.has(block.group.firstNodeId))}
          rail={block.rail}
          neckToTone={block.neckToTone}
          tailBridgeFromTone={block.tailBridgeFromTone}
          pendingApprovalToolIds={pendingApprovalToolIds}
          expandedDetails={expandedDetails}
          onToggle={(event) => {
            onToggleBrowserGroup?.(
              block.turnId,
              block.group.id,
              block.isLiveTail,
              event.currentTarget,
            );
          }}
          onSettled={() => onBlockSettled?.()}
        />,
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
          data-timeline-hover-row={sticky ? undefined : 'true'}
          onClick={({ currentTarget }) => {
            onToggleToolGroup?.(block.turnId, group.id, currentTarget);
          }}
          className={cn(
            'flex min-h-6 w-[calc(100%+0.5rem)] cursor-pointer items-center justify-between gap-2 rounded-md px-1.5 py-0.5 -ml-1.5 text-left text-[12.5px] text-muted-foreground tx-fast select-none hover:bg-muted hover:text-foreground',
            sticky && 'sticky top-0 z-[var(--z-local-float)] bg-background pb-1.5',
          )}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <ChevronRight className="size-3.5 shrink-0 rotate-90 text-muted-foreground" strokeWidth={1.75} />
            <span className="shrink-0 font-medium text-foreground/90">{t('timeline.processSteps')}</span>
            <span className="inline-flex h-[18px] shrink-0 items-center rounded-full bg-muted px-1.5 font-mono text-[10px] leading-none text-muted-foreground tabular">
              {t('timeline.itemCount', { count: group.nodes.length })}
            </span>
            <span className="truncate text-[12px] text-muted-foreground/85">{group.summary}</span>
          </span>
          <span className="shrink-0 text-[11px] text-muted-foreground/75">{t('timeline.collapse')}</span>
        </button>
      );

      const rendered = (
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
      );

      return wrapTurnAnchor(rendered);
    }

    if (block.kind === 'activity_step') {
      const innerNode = renderSingleActivityNodeContent(block.node, {
        isThinkingActive: block.isThinkingActive,
        isWaitingApproval: block.isWaitingApproval,
        railMode: 'semantic',
        showConnector: false,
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
          {innerNode}
        </div>
      );

      const rendered = (
        <LivePluginRailStep
          node={block.node}
          isThinkingActive={block.isThinkingActive}
          pendingApprovalToolIds={pendingApprovalToolIds}
          baseRail={block.rail}
          isChainEnd={block.rail.toTone === null}
          animateCausal={animateLive && isStreamingTail}
        >
          {stepEl}
        </LivePluginRailStep>
      );

      return wrapTurnAnchor(rendered);
    }

    if (block.kind === 'slash_output') {
      const normalizedSlashCmd = (block.item.command || '').trim().replace(/^\/+/, '');
      const slashNode = (
        <div
          data-slot="slash-output"
          className="space-y-1.5 rounded-lg border border-border/80 bg-muted/45 px-3.5 py-2.5 text-[13px]"
        >
          <div className="flex items-center gap-1.5 font-mono text-[12px] font-medium text-foreground">
            <Terminal className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
            <span>/{normalizedSlashCmd || 'command'}</span>
            {block.item.isError ? (
              <span className="text-destructive">{t('timeline.slashFailed')}</span>
            ) : null}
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
      return wrapTurnAnchor(slashNode, 'py-1.5');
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
          <SystemNoticeText
            code={block.item.noticeCode}
            params={block.item.noticeParams}
            fallbackMessage={block.item.noticeFallbackMessage}
            rawText={block.item.text}
          />
        </div>
      );

      if (block.rail) {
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
      return wrapTurnAnchor(sysNode, 'py-1');
    }

    if (block.kind === 'turn_failed_notice') {
      if (errorPresentationMode === 'hidden') {
        return null;
      }
      return wrapTurnAnchor(
        <TurnFailedNoticeBlockView
          block={block}
          mode={errorPresentationMode}
          canRollback={canRollback}
          onRollbackToTurn={onRollbackToTurn}
          onRecoverFailedTurn={onRecoverFailedTurn}
          onRetryFailedTurn={onRetryFailedTurn}
          retryFailedTurnDisabled={retryFailedTurnDisabled}
        />,
        errorPresentationMode === 'collapsed' ? 'pb-2' : 'pb-3',
      );
    }

    // turn_footer_actions
    return wrapTurnAnchor(
      <TurnFooterActions
        turn={block.turn}
        assistantPlainText={block.assistantPlainText}
        capabilities={capabilities}
        canRollbackFiles={canRollbackFiles}
        onOpenCheckpoints={onOpenCheckpoints}
      />,
      'pb-4',
    );
  },
);

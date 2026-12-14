/**
 * `[Renderer]` 对话时间轴中的思考、工具调用折叠组与里程碑渲染组件。
 *
 * @remarks
 * 对应设计与规范见 `design/0006`（§5.2 动效与模糊预算）、`design/0007`、`spec/0007` 与 `spec/0008`。
 */

import * as React from 'react';
import { AnimatePresence, m } from 'motion/react';
import { ChevronRight } from 'lucide-react';
import { TimelineCollapsibleGroup } from '@/components/ui/timeline-rail';
import type {
  ApprovalResolvedBannerItem,
  MessageTimelineItem,
  ToolCallTimelineItem,
} from '@/entities/timeline/index';
import { ApprovalResolvedBanner } from '@/features/approval/index';
import {
  CHOREO_STAGGER_MAX_SPAN_SEC,
  clearInlineMotionFilter,
  createTimelineNodeMotionPreset,
  createTimelineSuctionCollapsePreset,
  resolveEffectiveMotionMode,
} from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore, type ChatStageStyle, type ResolvedMotionMode } from '@/stores/ui.store';
import { DiffFlipCounter } from './DiffFlipCounter';
import { GitTimelineItem } from './GitTimelineItem';
import { TimelineWindow } from './TimelineWindow';
import { useTimelinePosition, VIRTUALIZATION_ITEM_THRESHOLD } from './timelineDisplay';
import { TimelineStep, isCompactToolCall } from './TimelineStep';

// ==============================
// 导出类型、动画常量与时间轴组件
// ==============================

/** 思考阶段时间轴条目类型约束（`kind` 固定为 `'thinking'`）。 */
export type ThinkingTimelineItem = MessageTimelineItem & { readonly kind: 'thinking' };

/** 可归入 {@link ActivityTimeline} 垂直时间轴渲染的活动节点联合类型。 */
export type ActivityTimelineNode =
  | ThinkingTimelineItem
  | ToolCallTimelineItem
  | ApprovalResolvedBannerItem;

/** 连续常规思考/工具调用聚合成的可折叠时间轴段落。 */
export interface ActivityTimelineToolGroupSegment {
  readonly kind: 'tool_group';
  readonly id: string;
  readonly nodes: readonly (ThinkingTimelineItem | ToolCallTimelineItem)[];
  readonly summary: string;
  readonly diffStats: { readonly added: number; readonly removed: number };
  readonly hasError: boolean;
  readonly hasRunning: boolean;
}

/** 单个不可归组或独立的活动时间轴段落（`milestone` 恒不可折叠，如 Git / 压缩 / 已裁决审批）。 */
export interface ActivityTimelineSingleSegment {
  readonly kind: 'node' | 'milestone';
  readonly id: string;
  readonly node: ActivityTimelineNode;
}

/** {@link partitionActivityTimelineNodes} 输出的分段联合类型。 */
export type ActivityTimelineSegment =
  | ActivityTimelineToolGroupSegment
  | ActivityTimelineSingleSegment;

/** 单批允许并发调度渐进模糊入场动画的最多步骤数上限。 */
export const MAX_ANIMATED_STEPS_PER_BATCH = 10;

/** 同批连续入场节点之间的交错递增延迟步长（毫秒）。 */
export const TIMELINE_STAGGER_STEP_MS = 55;

function isRoutineFoldableNode(
  node: ActivityTimelineNode,
): node is ThinkingTimelineItem | ToolCallTimelineItem {
  if (node.kind === 'thinking') return true;
  if (node.kind === 'tool_call') {
    if (node.gitEvent || isCompactToolCall(node)) return false;
    const verb = node.activity.verb;
    if (
      verb === 'git_commit' ||
      verb === 'git_push' ||
      verb === 'git_switch_repo' ||
      verb === 'approval' ||
      verb === 'question'
    ) {
      return false;
    }
    return true;
  }
  return false;
}

function buildToolGroupSummary(
  groupNodes: readonly (ThinkingTimelineItem | ToolCallTimelineItem)[],
): string {
  let thinking = 0;
  let read = 0;
  let search = 0;
  let edit = 0;
  let exec = 0;
  let subagent = 0;
  let subsession = 0;
  let other = 0;

  for (const node of groupNodes) {
    if (node.kind === 'thinking') {
      thinking += 1;
      continue;
    }
    switch (node.activity.verb) {
      case 'read':
        read += 1;
        break;
      case 'search':
        search += 1;
        break;
      case 'edit':
        edit += 1;
        break;
      case 'exec':
        exec += 1;
        break;
      case 'subagent':
        subagent += 1;
        break;
      case 'subsession':
        subsession += 1;
        break;
      default:
        other += 1;
        break;
    }
  }

  const parts: string[] = [];
  if (thinking > 0) parts.push(thinking > 1 ? `思考 ${thinking}` : '思考');
  if (read > 0) parts.push(read > 1 ? `读取 ${read}` : '读取');
  if (search > 0) parts.push(search > 1 ? `检索 ${search}` : '检索');
  if (edit > 0) parts.push(edit > 1 ? `编辑 ${edit}` : '编辑');
  if (exec > 0) parts.push(exec > 1 ? `命令 ${exec}` : '命令');
  if (subagent > 0) parts.push(subagent > 1 ? `子代理 ${subagent}` : '子代理');
  if (subsession > 0) parts.push(subsession > 1 ? `子会话 ${subsession}` : '子会话');
  if (other > 0) parts.push(other > 1 ? `调用 ${other}` : '调用');
  return parts.join(' · ');
}

/**
 * 将线性的 {@link ActivityTimelineNode} 序列切分为「可折叠常规工具调用组」与「不可折叠里程碑」段落。
 *
 * @remarks
 * - 连续 `>= 2` 个常规节点（思考、读取、检索、编辑、普通命令/工具调用）合并为一个 `tool_group`；
 * - 单个孤立常规节点保留为独立 `node`，避免为单步强套折叠壳；
 * - Git 语义事件（`git_commit` / `git_push` / `git_switch_repo`）、上下文压缩（`isCompactToolCall`）、
 *   已裁决审批横幅（`approval_resolved`）及提问/审批类工具调用恒为不可折叠 `milestone`，且会自然截断前后常规组。
 */
export function partitionActivityTimelineNodes(
  nodes: readonly ActivityTimelineNode[],
): ActivityTimelineSegment[] {
  const segments: ActivityTimelineSegment[] = [];
  let routineBuffer: (ThinkingTimelineItem | ToolCallTimelineItem)[] = [];

  const flushRoutine = () => {
    if (routineBuffer.length === 0) return;
    if (routineBuffer.length === 1) {
      const only = routineBuffer[0];
      segments.push({ kind: 'node', id: only.id, node: only });
    } else {
      let added = 0;
      let removed = 0;
      let hasError = false;
      let hasRunning = false;
      for (const item of routineBuffer) {
        if (item.kind === 'tool_call') {
          const stats = item.diffStats ?? item.activity.diffStats;
          if (stats) {
            added += stats.added;
            removed += stats.removed;
          }
          if (item.isError) hasError = true;
          if (item.status === 'running') hasRunning = true;
        }
      }
      segments.push({
        kind: 'tool_group',
        id: `tool-group:${routineBuffer[0].id}`,
        nodes: routineBuffer,
        summary: buildToolGroupSummary(routineBuffer),
        diffStats: { added, removed },
        hasError,
        hasRunning,
      });
    }
    routineBuffer = [];
  };

  for (const node of nodes) {
    if (isRoutineFoldableNode(node)) {
      routineBuffer.push(node);
    } else {
      flushRoutine();
      segments.push({ kind: 'milestone', id: node.id, node });
    }
  }
  flushRoutine();

  return segments;
}

/**
 * {@link ActivityTimeline} 组件的输入属性。
 */
export interface ActivityTimelineProps {
  /** 按执行顺序排列的活动时间轴节点数组（思考、工具调用、Git 事件、已裁决审批）。 */
  nodes: readonly ActivityTimelineNode[];
  /**
   * 所属对话轮次是否仍处于实时流式运行中，用于控制末尾思考节点是否显示运行态。
   *
   * @defaultValue false
   */
  isTurnActive?: boolean;
  /**
   * 是否属于快照恢复的历史轮次或虚拟列表复用节点。
   * 设为 `true` 时严格禁用渐进模糊入场动画，防止翻页回放闪烁。
   *
   * @defaultValue false
   */
  isHydrated?: boolean;
  /** 会话级共享已呈现步骤 ID 集合；传入后可跨越虚拟滚动卸载/重挂载阻止动画重播。 */
  animatedStepIds?: Set<string>;
  /** 按整轮而非单组判定是否使用步骤窗口。 */
  windowed?: boolean;
  /** 最近模式裁掉的段内前缀，不重排精密手账序号。 */
  offset?: number;
  /** 已有轮级展开控件时避免嵌套第二个日志开关。 */
  controlled?: boolean;
  /** 是否启用部分折叠「向上吸入」退场动效（`recent` / `collapsed` 模式）。 */
  suctionFold?: boolean;
  /** 随轮次保存的工具详情和分组开关。 */
  details?: Set<string>;
  collapsedGroups?: Set<string>;
  /** 点击 Diff 计数或编辑步骤图标时触发的自定义跳转回调。 */
  onOpenDiff?: (filePath?: string) => void;
  /** 纯对话主区当前生效的视觉风格（`design/0019`）。 */
  chatStageStyle?: ChatStageStyle;
  /** 附加到时间轴根容器的样式类名。 */
  className?: string;
}

/**
 * `[Renderer]` 统一的无卡片垂直执行时间轴组件。
 *
 * @remarks
 * 以单条 `1px bg-border` 垂直引线串联思考过程（{@link TimelineStep}）、普通工具调用、
 * 语义化 Git 事件（{@link GitTimelineItem}）与已裁决审批历史记录（`ApprovalResolvedBanner`），
 * 避免堆砌独立大卡片；全部进行中的阻塞式权限审批统一收口至 `ComposerBar` 顶沿融合式 `DockedRim` 托盘，
 * 不在此时间轴内联插入。
 *
 * 按逻辑范围分组，在视口窗口内才创建步骤。入场动画由整轮统一分配（设计 0052）。
 */
export const ActivityTimeline = React.memo(function ActivityTimeline({
  nodes,
  isTurnActive = false,
  windowed = nodes.length > VIRTUALIZATION_ITEM_THRESHOLD,
  offset = 0,
  controlled = false,
  isHydrated = false,
  animatedStepIds,
  suctionFold = controlled,
  collapsedGroups,
  details,
  onOpenDiff,
  chatStageStyle = 'quiet-tactile',
  className,
}: ActivityTimelineProps) {
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const localGroups = React.useRef(new Set<string>());
  const groups = collapsedGroups ?? localGroups.current;
  const [revision, refresh] = React.useReducer(value => value + 1, 0);
  const position = useTimelinePosition();
  const journalId = `journal:${nodes[0]?.id}`;
  const editorialExpanded = controlled || !groups.has(journalId);
  const editorialBodyRef = React.useRef<HTMLDivElement | null>(null);
  const editorialCollapsePreset = React.useMemo(
    () => createTimelineSuctionCollapsePreset(resolvedMotionMode, isWindowVisible),
    [resolvedMotionMode, isWindowVisible],
  );

  // 追踪本时间轴已展示过的节点 ID：历史/水合轮次首次挂载直接登记全部节点（零重播）；
  // 实时活跃轮次仅对尚未动画过的新增节点赋予自下而上高斯模糊淡入（spec/0020 条款 6）。
  const localSeenIdsRef = React.useRef<Set<string> | null>(null);
  if (localSeenIdsRef.current === null) {
    localSeenIdsRef.current = new Set<string>(
      isHydrated || !isTurnActive ? nodes.map((n) => n.id) : [],
    );
  }
  const seenIds = localSeenIdsRef.current;

  const freshDelayById = React.useMemo(() => {
    const delays = new Map<string, number>();
    if (windowed || isHydrated || !isTurnActive || effectiveMotionMode === 'off') {
      return delays;
    }
    const freshNodes = nodes.filter(
      (node) => !seenIds.has(node.id) && !animatedStepIds?.has(node.id),
    );
    const capped = freshNodes.slice(-MAX_ANIMATED_STEPS_PER_BATCH);
    const maxSpanMs = Math.round(CHOREO_STAGGER_MAX_SPAN_SEC * 1000);
    capped.forEach((node, index) => {
      delays.set(node.id, Math.min(index * TIMELINE_STAGGER_STEP_MS, maxSpanMs));
    });
    return delays;
  }, [windowed, isHydrated, isTurnActive, effectiveMotionMode, nodes, seenIds, animatedStepIds]);

  React.useEffect(() => {
    for (const node of nodes) {
      seenIds.add(node.id);
      if (!windowed) {
        animatedStepIds?.add(node.id);
      }
    }
  }, [nodes, seenIds, animatedStepIds, windowed]);
  const isQuiet = chatStageStyle === 'quiet-tactile';
  // 当本轮已由轮级展示控制栏（collapsed / recent）接管范围时，quiet-tactile 不再套第二层「过程步骤」折叠头（bugs/0089）
  const shouldGroupRoutine = isQuiet && !controlled;
  const segments = React.useMemo(
    () => (shouldGroupRoutine ? partitionActivityTimelineNodes(nodes) : []),
    [nodes, shouldGroupRoutine],
  );
  const toggle = (button: HTMLElement, scope: HTMLElement, key: string, endId?: string) => {
    const opening = groups.has(key);
    position(button, scope, opening, endId ? { id: endId, edge: 'end' } : undefined);
    if (opening) groups.delete(key);
    else groups.add(key);
    refresh();
  };

  const aggregatedDiff = React.useMemo(() => {
    if (chatStageStyle !== 'editorial-study' || controlled) return { added: 0, removed: 0 };
    let added = 0;
    let removed = 0;
    for (const node of nodes) {
      if (node.kind === 'tool_call') {
        const stats = node.diffStats ?? node.activity.diffStats;
        if (stats) {
          added += stats.added;
          removed += stats.removed;
        }
      }
    }
    return { added, removed };
  }, [nodes, chatStageStyle, controlled]);

  // 独立长组保留组头，混合里程碑时把组头和子行按原顺序交给同一个窗口。
  const singleGroup = segments.length === 1 && segments[0].kind === 'tool_group' ? segments[0] : null;
  const rows = React.useMemo(() => {
    if (!shouldGroupRoutine || singleGroup) return nodes;
    const result: (ActivityTimelineNode | ActivityTimelineToolGroupSegment)[] = [];
    for (const segment of segments) {
      if (segment.kind !== 'tool_group') result.push(segment.node);
      else {
        result.push(segment);
        if (segment.hasError || !groups.has(segment.id)) {
          for (const child of segment.nodes) result.push(child);
        }
      }
    }
    return result;
  }, [shouldGroupRoutine, singleGroup, nodes, segments, groups, revision]);

  if (nodes.length === 0) return null;

  const isEditorial = chatStageStyle === 'editorial-study' && nodes.length > 0;
  const isPrecision = chatStageStyle === 'precision-workbench';

  // 同一轮中不同思考段可能复用上游 itemId；只认当前片段真正的末节点。
  const lastNode = nodes[nodes.length - 1];

  const renderTimelineNode = (
    node: ActivityTimelineNode,
    showConnector: boolean,
  ): React.ReactNode => {
    const enterDelayMs = null;

    if (node.kind === 'approval_resolved') {
      return (
        <ApprovalResolvedBanner
          key={node.id}
          item={node}
          variant="timeline"
          showConnector={showConnector}
        />
      );
    }
    if (node.kind === 'tool_call') {
      if (node.gitEvent) {
        return (
          <GitTimelineItem
            key={node.id}
            item={node}
            gitEvent={node.gitEvent}
            expandedDetails={details}
            showConnector={showConnector}
            enterDelayMs={enterDelayMs}
          />
        );
      }
      return (
        <TimelineStep
          key={node.id}
          step={{ kind: 'tool_call', item: node }}
          expandedDetails={details}
          showConnector={showConnector}
          enterDelayMs={enterDelayMs}
          onOpenDiff={onOpenDiff}
        />
      );
    }
    if (node.kind === 'thinking') {
      const isThinkingActive = isTurnActive && node === lastNode;
      return (
        <TimelineStep
          key={node.id}
          step={{ kind: 'thinking', item: node, isActive: isThinkingActive }}
          expandedDetails={details}
          showConnector={showConnector}
          enterDelayMs={enterDelayMs}
          onOpenDiff={onOpenDiff}
        />
      );
    }
    return null;
  };

  const renderRow = (node: ActivityTimelineNode | ActivityTimelineToolGroupSegment, idx: number) => {
    if (node.kind === 'tool_group') return renderGroup(node, idx < rows.length - 1);
    const showConnector = !isPrecision && idx < rows.length - 1;
    const inner = renderTimelineNode(node, showConnector);
    if (!inner) return null;

    const wrappedContent = isPrecision ? (
      <div
        data-slot="precision-step-card"
        className="flex items-start gap-2 rounded-lg border border-border/65 bg-card/55 px-2.5 py-1.5"
      >
        <span className="w-5 shrink-0 pt-0.5 font-mono text-[10.5px] text-muted-foreground/75 tabular">
          {String(offset + idx + 1).padStart(2, '0')}
        </span>
        <div className="min-w-0 flex-1">{inner}</div>
      </div>
    ) : (
      inner
    );

    if (windowed) {
      return (
        <div key={node.id} data-timeline-node={node.id} className={isPrecision && idx > 0 ? 'pt-1.5' : undefined}>
          {wrappedContent}
        </div>
      );
    }

    const enterDelay = freshDelayById.get(node.id);
    return (
      <TimelineAnimatedRow
        key={node.id}
        nodeId={node.id}
        animateEnter={enterDelay !== undefined}
        enterDelayMs={enterDelay ?? 0}
        suctionExit={suctionFold}
        motionMode={resolvedMotionMode}
        isWindowVisible={isWindowVisible}
      >
        {wrappedContent}
      </TimelineAnimatedRow>
    );
  };

  const renderRows = () =>
    windowed ? (
      <TimelineWindow rows={rows} getKey={rowKey} renderRow={renderRow} estimateSize={isPrecision ? 46 : 30} />
    ) : (
      <AnimatePresence initial={isTurnActive && !isHydrated}>{rows.map(renderRow)}</AnimatePresence>
    );

  const renderGroup = (segment: ActivityTimelineToolGroupSegment, hasTrailingAfterSegment: boolean) => {
    const isCollapsed = groups.has(segment.id) && !segment.hasError;
    const hasGroupDiff = segment.diffStats.added > 0 || segment.diffStats.removed > 0;

    return (
      <TimelineCollapsibleGroup
        key={segment.id}
        groupId={segment.id}
        collapsed={isCollapsed}
        sticky={windowed && !!singleGroup && !controlled}
        onToggle={({ currentTarget }) => {
          if (segment.hasError) return;
          const owner = singleGroup ? '[data-group-id]' : '[data-slot="activity-timeline"]';
          toggle(currentTarget, currentTarget.closest<HTMLElement>(owner)!, segment.id,
            singleGroup ? undefined : segment.nodes.at(-1)?.id);
        }}
        showTrailingConnector={hasTrailingAfterSegment}
        title="过程步骤"
        countLabel={`${segment.nodes.length} 项`}
        summary={segment.summary}
        collapsedMeta={
          hasGroupDiff ? (
            <DiffFlipCounter
              added={segment.diffStats.added}
              removed={segment.diffStats.removed}
              asSpan
              hideZero
            />
          ) : null
        }
      >
        {singleGroup && !isCollapsed ? renderRows() : null}
      </TimelineCollapsibleGroup>
    );
  };

  if (isEditorial) {
    return (
      <div
        role="list"
        aria-label="执行时间轴"
        data-slot="activity-timeline"
        data-editorial-journal="true"
        className={cn(
          'rounded-lg border border-border/75 bg-card/55 px-3 py-2',
          className,
        )}
      >
        {!controlled && <button
          type="button"
          aria-expanded={editorialExpanded}
          data-slot="editorial-journal-toggle"
          onClick={({ currentTarget }) => toggle(currentTarget, currentTarget.parentElement!, journalId)}
          className="sticky top-0 z-10 flex w-full items-center justify-between gap-2 bg-card py-0.5 text-left text-[12px] text-muted-foreground tx-fast cursor-pointer hover:text-foreground"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <ChevronRight
              className={cn(
                'size-3.5 shrink-0 transition-transform duration-150',
                editorialExpanded && 'rotate-90',
              )}
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <span className="truncate font-medium text-foreground/85">
              {isTurnActive ? `正在推进 · 已记录 ${nodes.length} 项步骤` : `已执行 ${nodes.length} 项操作`}
            </span>
          </span>
          {aggregatedDiff.added > 0 || aggregatedDiff.removed > 0 ? (
            <DiffFlipCounter asSpan added={aggregatedDiff.added} removed={aggregatedDiff.removed} />
          ) : null}
        </button>}

        <AnimatePresence initial={false}>
          {editorialExpanded ? (
            <m.div
              key="editorial-journal-body"
              ref={editorialBodyRef}
              initial={editorialCollapsePreset.initial}
              animate={editorialCollapsePreset.animate}
              exit={editorialCollapsePreset.exit}
              transition={editorialCollapsePreset.transition}
              style={editorialCollapsePreset.style}
              onAnimationComplete={() => clearInlineMotionFilter(editorialBodyRef.current)}
              className={cn('flex flex-col', !controlled && 'mt-2 border-t border-border/55 pt-2')}
            >
              {renderRows()}
            </m.div>
          ) : null}
        </AnimatePresence>
      </div>
    );
  }

  return (
    <div
      role="list"
      aria-label="执行时间轴"
      data-slot="activity-timeline"
      className={cn('flex flex-col', isPrecision && 'gap-1.5', className)}
    >
      {singleGroup ? renderGroup(singleGroup, false) : renderRows()}
    </div>
  );
});

interface TimelineAnimatedRowProps {
  readonly nodeId: string;
  readonly animateEnter: boolean;
  readonly enterDelayMs: number;
  readonly suctionExit: boolean;
  readonly motionMode: ResolvedMotionMode;
  readonly isWindowVisible: boolean;
  readonly children: React.ReactNode;
}

/**
 * 单条非虚拟化时间轴节点的声明式动效外壳：
 * - 实时新增时执行自下而上高斯模糊淡入（首帧即处于模糊态，零闪现）；
 * - 处于部分折叠模式退场时向上收束吸入上方折叠栏（`spec/0020` 条款 6）。
 */
const TimelineAnimatedRow = React.memo(function TimelineAnimatedRow({
  nodeId,
  animateEnter,
  enterDelayMs,
  suctionExit,
  motionMode,
  isWindowVisible,
  children,
}: TimelineAnimatedRowProps) {
  const rowRef = React.useRef<HTMLDivElement | null>(null);
  const [shouldEnter] = React.useState<boolean>(() => animateEnter);
  const [initialDelayMs] = React.useState<number>(() => enterDelayMs);

  const preset = React.useMemo(
    () =>
      createTimelineNodeMotionPreset(motionMode, {
        animateEnter: shouldEnter,
        suctionExit,
        delayMs: initialDelayMs,
        isWindowVisible,
      }),
    [motionMode, shouldEnter, suctionExit, initialDelayMs, isWindowVisible],
  );

  const handleComplete = React.useCallback(() => {
    clearInlineMotionFilter(rowRef.current);
  }, []);

  return (
    <m.div
      ref={rowRef}
      data-timeline-node={nodeId}
      data-timeline-declarative-motion="true"
      data-timeline-suction={suctionExit ? 'true' : undefined}
      initial={preset.initial}
      animate={preset.animate}
      exit={preset.exit}
      transition={preset.transition}
      style={preset.style}
      onAnimationComplete={handleComplete}
    >
      {children}
    </m.div>
  );
});

function rowKey(row: ActivityTimelineNode | ActivityTimelineToolGroupSegment) {
  return row.id;
}

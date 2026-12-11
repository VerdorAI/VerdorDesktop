/**
 * `[Renderer]` 对话时间轴中的思考、工具调用折叠组与里程碑渲染组件。
 *
 * @remarks
 * 对应设计与规范见 `design/0006`（§5.2 动效与模糊预算）、`design/0007`、`spec/0007` 与 `spec/0008`。
 */

import * as React from 'react';
import { ChevronRight } from 'lucide-react';
import { TimelineCollapsibleGroup } from '@/components/ui/timeline-rail';
import type { PendingApproval__Output } from '@shared/types/index';
import type {
  ApprovalResolvedBannerItem,
  MessageTimelineItem,
  ToolCallTimelineItem,
} from '@/entities/timeline/index';
import { ApprovalDock, ApprovalResolvedBanner } from '@/features/approval/index';
import { cn } from '@/lib/utils';
import type { ChatStageStyle } from '@/stores/ui.store';
import { DiffFlipCounter } from './DiffFlipCounter';
import { GitTimelineItem } from './GitTimelineItem';
import {
  TIMELINE_MAX_DELAY_MS,
  TimelineStep,
  isCompactToolCall,
} from './TimelineStep';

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
  if (subagent > 0) parts.push(subagent > 1 ? `委派 ${subagent}` : '委派');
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
  /** 锚定在本活动时间轴末端的待审批权限请求列表。 */
  pendingApprovals?: readonly PendingApproval__Output[];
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
 * 语义化 Git 事件（{@link GitTimelineItem}）、已裁决审批（`ApprovalResolvedBanner`）与尾部
 * 待审批面板（`ApprovalDock`），避免堆砌独立大卡片。
 *
 * 入场动画调度遵循性能约束：单批最多为 {@link MAX_ANIMATED_STEPS_PER_BATCH} 个新节点分配
 * {@link TIMELINE_STAGGER_STEP_MS} 毫秒递增延迟（封顶 {@link TIMELINE_MAX_DELAY_MS} 毫秒），
 * 并在 `useEffect` 完成首帧挂载后将 `delayMapRef` 置空、把节点 ID 记入 `seenSet`，保证历史快照
 * 与后续重渲染永不重复触发模糊入场。
 */
export const ActivityTimeline = React.memo(function ActivityTimeline({
  nodes,
  pendingApprovals,
  isTurnActive = false,
  isHydrated = false,
  animatedStepIds,
  onOpenDiff,
  chatStageStyle = 'quiet-tactile',
  className,
}: ActivityTimelineProps) {
  const localAnimatedRef = React.useRef<Set<string>>(new Set());
  const seenSet = animatedStepIds ?? localAnimatedRef.current;

  // 为每个新观测节点计算一次性入场延迟；历史回放或已观测节点恒为 null。
  const delayMapRef = React.useRef<Map<string, number | null>>(new Map());
  const hasPendingApprovals = Boolean(pendingApprovals && pendingApprovals.length > 0);
  const [editorialExpanded, setEditorialExpanded] = React.useState(
    isTurnActive || hasPendingApprovals,
  );
  // 常规连续工具调用折叠组状态表（默认展开以保证首屏信息直达与可检索性，用户可一键收起/展开）。
  const [collapsedGroups, setCollapsedGroups] = React.useState<Record<string, boolean>>({});

  React.useEffect(() => {
    if (isTurnActive || hasPendingApprovals) {
      setEditorialExpanded(true);
    }
  }, [hasPendingApprovals, isTurnActive]);

  const segments = React.useMemo(() => partitionActivityTimelineNodes(nodes), [nodes]);

  // 折叠组内若出现错误节点，自动展开保障异常可见。
  React.useEffect(() => {
    setCollapsedGroups((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const seg of segments) {
        if (seg.kind === 'tool_group' && seg.hasError && next[seg.id]) {
          next[seg.id] = false;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [segments]);

  const toggleGroupCollapsed = React.useCallback((groupId: string) => {
    setCollapsedGroups((prev) => ({
      ...prev,
      [groupId]: !prev[groupId],
    }));
  }, []);

  const aggregatedDiff = React.useMemo(() => {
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
  }, [nodes]);

  const stepDelays = React.useMemo(() => {
    const delays = new Map<string, number | null>();
    let batchAnimatedCount = 0;

    for (const node of nodes) {
      if (seenSet.has(node.id)) {
        // 已在历史渲染或虚拟复用中出现过：沿用当前映射且永不重播动画。
        delays.set(node.id, delayMapRef.current.get(node.id) ?? null);
        continue;
      }

      seenSet.add(node.id);

      if (isHydrated) {
        delayMapRef.current.set(node.id, null);
        delays.set(node.id, null);
        continue;
      }

      if (batchAnimatedCount < MAX_ANIMATED_STEPS_PER_BATCH) {
        const delayMs = Math.min(
          batchAnimatedCount * TIMELINE_STAGGER_STEP_MS,
          TIMELINE_MAX_DELAY_MS,
        );
        batchAnimatedCount += 1;
        delayMapRef.current.set(node.id, delayMs);
        delays.set(node.id, delayMs);
      } else {
        delayMapRef.current.set(node.id, null);
        delays.set(node.id, null);
      }
    }

    return delays;
  }, [nodes, isHydrated, seenSet]);

  // 挂载完成后将节点初始延迟清为 null，确保后续因增量更新导致的重渲染不重放动画。
  React.useEffect(() => {
    for (const node of nodes) {
      delayMapRef.current.set(node.id, null);
    }
  }, [nodes]);

  if (nodes.length === 0 && !hasPendingApprovals) return null;

  const isEditorial = chatStageStyle === 'editorial-study' && nodes.length > 0;
  const isPrecision = chatStageStyle === 'precision-workbench';

  const lastNodeId = nodes.length > 0 ? nodes[nodes.length - 1].id : null;

  const renderTimelineNode = (
    node: ActivityTimelineNode,
    showConnector: boolean,
  ): React.ReactNode => {
    const enterDelayMs = stepDelays.get(node.id) ?? null;
    const isLastOverallNode = node.id === lastNodeId;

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
            showConnector={showConnector}
            enterDelayMs={enterDelayMs}
          />
        );
      }
      return (
        <TimelineStep
          key={node.id}
          step={{ kind: 'tool_call', item: node }}
          showConnector={showConnector}
          enterDelayMs={enterDelayMs}
          onOpenDiff={onOpenDiff}
        />
      );
    }
    if (node.kind === 'thinking') {
      const isThinkingActive = isTurnActive && isLastOverallNode && !hasPendingApprovals;
      return (
        <TimelineStep
          key={node.id}
          step={{ kind: 'thinking', item: node, isActive: isThinkingActive }}
          showConnector={showConnector}
          enterDelayMs={enterDelayMs}
          onOpenDiff={onOpenDiff}
        />
      );
    }
    return null;
  };

  const renderedFlatNodes = nodes.map((node, idx) => {
    const isLastNode = idx === nodes.length - 1;
    const showConnector = !isPrecision && (!isLastNode || hasPendingApprovals);
    const inner = renderTimelineNode(node, showConnector);
    if (!inner) return null;

    if (isPrecision) {
      return (
        <div
          key={node.id}
          data-slot="precision-step-card"
          className="flex items-start gap-2 rounded-lg border border-border/65 bg-card/55 px-2.5 py-1.5"
        >
          <span className="w-5 shrink-0 pt-0.5 font-mono text-[10.5px] text-muted-foreground/75 tabular">
            {String(idx + 1).padStart(2, '0')}
          </span>
          <div className="min-w-0 flex-1">{inner}</div>
        </div>
      );
    }

    return inner;
  });

  const renderedQuietSegments = segments.map((segment, segIdx) => {
    const isLastSegment = segIdx === segments.length - 1;
    const hasTrailingAfterSegment = !isLastSegment || hasPendingApprovals;

    if (segment.kind !== 'tool_group') {
      return renderTimelineNode(segment.node, hasTrailingAfterSegment);
    }

    const isCollapsed = Boolean(collapsedGroups[segment.id]) && !segment.hasError;
    const hasGroupDiff = segment.diffStats.added > 0 || segment.diffStats.removed > 0;

    return (
      <TimelineCollapsibleGroup
        key={segment.id}
        groupId={segment.id}
        collapsed={isCollapsed}
        onToggle={() => toggleGroupCollapsed(segment.id)}
        showTrailingConnector={hasTrailingAfterSegment}
        title="过程步骤"
        countLabel={`${segment.nodes.length} 项`}
        summary={segment.summary}
        collapsedMeta={
          hasGroupDiff ? (
            <DiffFlipCounter
              added={segment.diffStats.added}
              removed={segment.diffStats.removed}
              hideZero
            />
          ) : null
        }
      >
        {segment.nodes.map((childNode, childIdx) => {
          const isLastChild = childIdx === segment.nodes.length - 1;
          const showChildConnector = !isLastChild || hasTrailingAfterSegment;
          return renderTimelineNode(childNode, showChildConnector);
        })}
      </TimelineCollapsibleGroup>
    );
  });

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
        <button
          type="button"
          aria-expanded={editorialExpanded}
          data-slot="editorial-journal-toggle"
          onClick={() => setEditorialExpanded((prev) => !prev)}
          className="flex w-full items-center justify-between gap-2 py-0.5 text-left text-[12px] text-muted-foreground tx-fast cursor-pointer hover:text-foreground"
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
            <DiffFlipCounter added={aggregatedDiff.added} removed={aggregatedDiff.removed} />
          ) : null}
        </button>

        {editorialExpanded ? (
          <div className="mt-2 flex flex-col border-t border-border/55 pt-2">
            {renderedFlatNodes}
            {hasPendingApprovals && pendingApprovals ? (
              <ApprovalDock approvals={pendingApprovals} variant="timeline" />
            ) : null}
          </div>
        ) : hasPendingApprovals && pendingApprovals ? (
          <div className="mt-2 border-t border-border/55 pt-2">
            <ApprovalDock approvals={pendingApprovals} variant="timeline" />
          </div>
        ) : null}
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
      {isPrecision ? renderedFlatNodes : renderedQuietSegments}

      {hasPendingApprovals && pendingApprovals ? (
        <ApprovalDock approvals={pendingApprovals} variant="timeline" />
      ) : null}
    </div>
  );
});

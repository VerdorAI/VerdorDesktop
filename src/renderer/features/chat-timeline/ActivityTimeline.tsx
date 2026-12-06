import * as React from 'react';
import { ChevronRight } from 'lucide-react';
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
import { TIMELINE_MAX_DELAY_MS, TimelineStep } from './TimelineStep';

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

/** 单批允许并发调度渐进模糊入场动画的最多步骤数上限。 */
export const MAX_ANIMATED_STEPS_PER_BATCH = 10;

/** 同批连续入场节点之间的交错递增延迟步长（毫秒）。 */
export const TIMELINE_STAGGER_STEP_MS = 55;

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

  React.useEffect(() => {
    if (isTurnActive || hasPendingApprovals) {
      setEditorialExpanded(true);
    }
  }, [hasPendingApprovals, isTurnActive]);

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

  const renderedNodes = nodes.map((node, idx) => {
    const isLastNode = idx === nodes.length - 1;
    const showConnector = !isPrecision && (!isLastNode || hasPendingApprovals);
    const enterDelayMs = stepDelays.get(node.id) ?? null;

    let inner: React.ReactNode = null;
    if (node.kind === 'approval_resolved') {
      inner = (
        <ApprovalResolvedBanner
          key={node.id}
          item={node}
          variant="timeline"
          showConnector={showConnector}
        />
      );
    } else if (node.kind === 'tool_call') {
      if (node.gitEvent) {
        inner = (
          <GitTimelineItem
            key={node.id}
            item={node}
            gitEvent={node.gitEvent}
            showConnector={showConnector}
            enterDelayMs={enterDelayMs}
          />
        );
      } else {
        inner = (
          <TimelineStep
            key={node.id}
            step={{ kind: 'tool_call', item: node }}
            showConnector={showConnector}
            enterDelayMs={enterDelayMs}
            onOpenDiff={onOpenDiff}
          />
        );
      }
    } else if (node.kind === 'thinking') {
      const isThinkingActive = isTurnActive && isLastNode && !hasPendingApprovals;
      inner = (
        <TimelineStep
          key={node.id}
          step={{ kind: 'thinking', item: node, isActive: isThinkingActive }}
          showConnector={showConnector}
          enterDelayMs={enterDelayMs}
          onOpenDiff={onOpenDiff}
        />
      );
    }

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
            {renderedNodes}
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
      {renderedNodes}

      {hasPendingApprovals && pendingApprovals ? (
        <ApprovalDock approvals={pendingApprovals} variant="timeline" />
      ) : null}
    </div>
  );
});

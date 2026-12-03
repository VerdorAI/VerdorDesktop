import * as React from 'react';
import type { PendingApproval__Output } from '@shared/types/index';
import type {
  ApprovalResolvedBannerItem,
  MessageTimelineItem,
  ToolCallTimelineItem,
} from '@/entities/timeline/index';
import { ApprovalDock, ApprovalResolvedBanner } from '@/features/approval/index';
import { cn } from '@/lib/utils';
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
  className,
}: ActivityTimelineProps) {
  const localAnimatedRef = React.useRef<Set<string>>(new Set());
  const seenSet = animatedStepIds ?? localAnimatedRef.current;

  // 为每个新观测节点计算一次性入场延迟；历史回放或已观测节点恒为 null。
  const delayMapRef = React.useRef<Map<string, number | null>>(new Map());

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

  const hasPendingApprovals = Boolean(pendingApprovals && pendingApprovals.length > 0);
  if (nodes.length === 0 && !hasPendingApprovals) return null;

  return (
    <div
      role="list"
      aria-label="执行时间轴"
      data-slot="activity-timeline"
      className={cn('flex flex-col', className)}
    >
      {nodes.map((node, idx) => {
        const isLastNode = idx === nodes.length - 1;
        const showConnector = !isLastNode || hasPendingApprovals;
        const enterDelayMs = stepDelays.get(node.id) ?? null;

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
          const isThinkingActive = isTurnActive && isLastNode && !hasPendingApprovals;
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
      })}

      {hasPendingApprovals && pendingApprovals ? (
        <ApprovalDock approvals={pendingApprovals} variant="timeline" />
      ) : null}
    </div>
  );
});

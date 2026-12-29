/**
 * `[Renderer]` 对话时间轴中的思考、工具调用折叠组与里程碑渲染组件。
 *
 * @remarks
 * 对应设计与规范见 `design/0006`（§5.2 动效与模糊预算）、`design/0007`、`spec/0007` 与 `spec/0008`。
 */

import * as React from 'react';
import { AnimatePresence, m } from 'motion/react';
import { TimelineCollapsibleGroup } from '@/components/ui/timeline-rail';
import type {
  ApprovalResolvedBannerItem,
  DiffStats,
  MessageTimelineItem,
  ToolCallTimelineItem,
} from '@/entities/timeline/index';
import { ApprovalResolvedBanner } from '@/features/approval/index';
import { useAppTranslation } from '@/i18n/useAppTranslation';
import { getActiveRendererLocale, rendererI18n } from '@/i18n';
import {
  CHOREO_STAGGER_MAX_SPAN_SEC,
  clearInlineMotionFilter,
  createTimelineNodeMotionPreset,
  resolveEffectiveMotionMode,
} from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useUiStore, type ResolvedMotionMode } from '@/stores/ui.store';
import { extractArtifactSessionCardData } from '@/features/right-side/artifacts/ArtifactSessionCard';
import { DiffFlipCounter } from './DiffFlipCounter';
import { GitTimelineItem } from './GitTimelineItem';
import { BrowserSequenceGroup, type BrowserSequenceSegment } from './native-tools';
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

/** 连续 `>= 3` 步常规浏览器步骤聚合形成的操作轨段落（`design/0093` §6.1）。 */
export type ActivityTimelineBrowserGroupSegment = BrowserSequenceSegment;

/** 单个不可归组或独立的活动时间轴段落（`milestone` 恒不可折叠，如 Git / 压缩 / 交付产物 / 人工接力 / 已裁决审批）。 */
export interface ActivityTimelineSingleSegment {
  readonly kind: 'node' | 'milestone';
  readonly id: string;
  readonly node: ActivityTimelineNode;
}

/** {@link partitionActivityTimelineNodes} 输出的分段联合类型。 */
export type ActivityTimelineSegment =
  | ActivityTimelineToolGroupSegment
  | ActivityTimelineBrowserGroupSegment
  | ActivityTimelineSingleSegment;

/** 单批允许并发调度渐进模糊入场动画的最多步骤数上限。 */
export const MAX_ANIMATED_STEPS_PER_BATCH = 10;

/** 同批连续入场节点之间的交错递增延迟步长（毫秒）。 */
export const TIMELINE_STAGGER_STEP_MS = 55;

/**
 * 提取工具调用可计入时间线过程段/过程组汇总的行级编辑 Diff 统计。
 *
 * @remarks
 * 仅统计未失败、未中止的代码编辑步骤（`activity.verb === 'edit'` 且非 Git 专项事件），
 * 排除 `git_commit` 等提交记录（避免将跨轮累积提交量算入当前段编辑量，或同段「先编辑再提交」重复叠加）
 * 以及执行失败/已中止的编辑调用。
 *
 * @param item - 待参与汇总的工具调用时间轴节点
 * @returns 可累加的编辑 {@link DiffStats}；不满足条件或无统计时返回 `null`
 */
export function resolveAggregatableEditDiffStats(
  item: ToolCallTimelineItem,
): DiffStats | null {
  if (item.gitEvent || item.activity.verb !== 'edit') return null;
  if (item.isError || item.status === 'aborted') return null;
  return item.diffStats ?? item.activity.diffStats ?? null;
}

/**
 * 判断工具调用是否属于不可折叠的交付态或高信号里程碑（`design/0093` §6.1）：
 * - 产物写/导入/恢复/删除交付卡（强类型或历史降级）；
 * - 审阅批注回复/解决写卡；
 * - 浏览器 `temporary_release`、`WAITING_HUMAN`、`WAITING_APPROVAL`、`FAILED`、`DENIED` 或错误步。
 */
export function isMilestoneNativeToolNode(node: ToolCallTimelineItem): boolean {
  const meta = node.toolMeta;
  if (meta) {
    if (meta.detail === 'artifact' && meta.artifact) {
      const a = meta.artifact.action;
      if (
        a === 'ARTIFACT_TOOL_ACTION_CREATE' ||
        a === 'ARTIFACT_TOOL_ACTION_UPDATE' ||
        a === 'ARTIFACT_TOOL_ACTION_IMPORT' ||
        a === 'ARTIFACT_TOOL_ACTION_RESTORE' ||
        a === 'ARTIFACT_TOOL_ACTION_DELETE'
      ) {
        return true;
      }
    }
    if (meta.detail === 'comment' && meta.comment) {
      const a = meta.comment.action;
      if (a === 'COMMENT_TOOL_ACTION_REPLY' || a === 'COMMENT_TOOL_ACTION_RESOLVE') {
        return true;
      }
    }
    if (meta.detail === 'browser' || meta.nativeDomain === 'NATIVE_TOOL_DOMAIN_BROWSER') {
      if (
        meta.browser?.action === 'BROWSER_TOOL_ACTION_TEMPORARY_RELEASE' ||
        meta.phase === 'NATIVE_TOOL_PHASE_WAITING_HUMAN' ||
        meta.phase === 'NATIVE_TOOL_PHASE_WAITING_APPROVAL' ||
        meta.phase === 'NATIVE_TOOL_PHASE_FAILED' ||
        meta.phase === 'NATIVE_TOOL_PHASE_DENIED' ||
        node.isError
      ) {
        return true;
      }
    }
    if (meta.detail === 'plugin' || meta.origin === 'TOOL_ORIGIN_VERDOR_PLUGIN') {
      if (
        meta.phase === 'NATIVE_TOOL_PHASE_WAITING_HUMAN' ||
        meta.phase === 'NATIVE_TOOL_PHASE_WAITING_APPROVAL' ||
        meta.phase === 'NATIVE_TOOL_PHASE_FAILED' ||
        meta.phase === 'NATIVE_TOOL_PHASE_DENIED' ||
        node.isError
      ) {
        return true;
      }
      const p = meta.plugin;
      if (
        p &&
        (p.cardSchemaVersion ?? 0) >= 1 &&
        (p.actions.length > 0 || p.fields.length > 0 || Boolean(p.compactSduiJson.trim()))
      ) {
        return true;
      }
    }
    return false;
  }

  return extractArtifactSessionCardData(node) !== null;
}

function isRoutineBrowserToolCall(node: ToolCallTimelineItem): boolean {
  const meta = node.toolMeta;
  if (!meta) return false;
  if (meta.detail !== 'browser' && meta.nativeDomain !== 'NATIVE_TOOL_DOMAIN_BROWSER') {
    return false;
  }
  return !isMilestoneNativeToolNode(node);
}

/**
 * 判断时间轴节点是否属于可参与连续 `>= 3` 步操作轨聚合的常规浏览器步骤（排除里程碑步）。
 */
export function isRoutineBrowserNode(node: ActivityTimelineNode): node is ToolCallTimelineItem {
  return node.kind === 'tool_call' && isRoutineBrowserToolCall(node);
}

function isRoutineFoldableNode(
  node: ActivityTimelineNode,
): node is ThinkingTimelineItem | ToolCallTimelineItem {
  if (node.kind === 'thinking') return true;
  if (node.kind === 'tool_call') {
    if (node.gitEvent || isCompactToolCall(node)) return false;
    if (isMilestoneNativeToolNode(node) || isRoutineBrowserToolCall(node)) return false;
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
  let plan = 0;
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
      case 'plan':
        plan += 1;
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

  const tGroup = (key: string, options?: Record<string, unknown>) =>
    String(
      rendererI18n.t(key, {
        ns: 'chat',
        lng: getActiveRendererLocale(),
        ...(options ?? {}),
      }),
    );
  const parts: string[] = [];
  if (thinking > 0) parts.push(thinking > 1 ? tGroup('activity.groupSummary.thinkingCount', { count: thinking }) : tGroup('activity.groupSummary.thinking'));
  if (read > 0) parts.push(read > 1 ? tGroup('activity.groupSummary.readCount', { count: read }) : tGroup('activity.groupSummary.read'));
  if (search > 0) parts.push(search > 1 ? tGroup('activity.groupSummary.searchCount', { count: search }) : tGroup('activity.groupSummary.search'));
  if (edit > 0) parts.push(edit > 1 ? tGroup('activity.groupSummary.editCount', { count: edit }) : tGroup('activity.groupSummary.edit'));
  if (exec > 0) parts.push(exec > 1 ? tGroup('activity.groupSummary.execCount', { count: exec }) : tGroup('activity.groupSummary.exec'));
  if (plan > 0) parts.push(plan > 1 ? tGroup('activity.groupSummary.planCount', { count: plan }) : tGroup('activity.groupSummary.plan'));
  if (subagent > 0) parts.push(subagent > 1 ? tGroup('activity.groupSummary.subagentCount', { count: subagent }) : tGroup('activity.groupSummary.subagent'));
  if (subsession > 0) parts.push(subsession > 1 ? tGroup('activity.groupSummary.subsessionCount', { count: subsession }) : tGroup('activity.groupSummary.subsession'));
  if (other > 0) parts.push(other > 1 ? tGroup('activity.groupSummary.otherCount', { count: other }) : tGroup('activity.groupSummary.other'));
  return parts.join(' · ');
}

/**
 * 将线性的 {@link ActivityTimelineNode} 序列切分为「可折叠常规工具调用组」、
 * 「连续 `>= 3` 步浏览器操作轨（`browser_group`）」与「不可折叠里程碑」段落。
 *
 * @remarks
 * - 连续 `>= 2` 个普通思考/读写/检索节点合并为 `tool_group`；
 * - 连续常规浏览器步骤（无里程碑阻断）：`1–2` 步保持独立单行 `node`，`>= 3` 步聚合为 `browser_group`
 *   （`id` 固定锚定首步 `browser-seq:${firstNode.id}`）；
 * - 交付态产物/评论写卡、浏览器 `WAITING_HUMAN`/`WAITING_APPROVAL`/错误步、Git、上下文压缩与已裁决审批
 *   恒为不可折叠 `milestone`，且自然截断前后常规组与浏览器组。
 */
export function partitionActivityTimelineNodes(
  nodes: readonly ActivityTimelineNode[],
): ActivityTimelineSegment[] {
  const segments: ActivityTimelineSegment[] = [];
  let routineBuffer: (ThinkingTimelineItem | ToolCallTimelineItem)[] = [];
  let browserBuffer: ToolCallTimelineItem[] = [];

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
          const stats = resolveAggregatableEditDiffStats(item);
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

  const flushBrowser = () => {
    if (browserBuffer.length === 0) return;
    if (browserBuffer.length < 3) {
      for (const step of browserBuffer) {
        segments.push({ kind: 'node', id: step.id, node: step });
      }
    } else {
      const firstNode = browserBuffer[0]!;
      let displayHost = '';
      let hasRunning = false;
      let hasError = false;
      for (const step of browserBuffer) {
        const host = step.toolMeta?.browser?.displayHost?.trim();
        if (host) displayHost = host;
        if (step.isError) hasError = true;
        const phase = step.toolMeta?.phase;
        if (
          step.status === 'running' ||
          phase === 'NATIVE_TOOL_PHASE_PREPARING' ||
          phase === 'NATIVE_TOOL_PHASE_RUNNING'
        ) {
          hasRunning = true;
        }
      }
      segments.push({
        kind: 'browser_group',
        id: `browser-seq:${firstNode.id}`,
        firstNodeId: firstNode.id,
        nodes: browserBuffer,
        displayHost,
        hasRunning,
        hasError,
      });
    }
    browserBuffer = [];
  };

  for (const node of nodes) {
    if (isRoutineBrowserNode(node)) {
      flushRoutine();
      browserBuffer.push(node);
    } else if (isRoutineFoldableNode(node)) {
      flushBrowser();
      routineBuffer.push(node);
    } else {
      flushRoutine();
      flushBrowser();
      segments.push({ kind: 'milestone', id: node.id, node });
    }
  }
  flushRoutine();
  flushBrowser();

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
  /** 最近模式裁掉的段内前缀偏移量。 */
  offset?: number;
  /** 已有轮级展开控件时避免嵌套第二个日志开关。 */
  controlled?: boolean;
  /** 是否启用部分折叠「向上吸入」退场动效（`recent` / `collapsed` 模式）。 */
  suctionFold?: boolean;
  /** 随轮次保存的工具详情、普通分组折叠集与浏览器操作轨正向展开集。 */
  details?: Set<string>;
  collapsedGroups?: Set<string>;
  expandedBrowserGroups?: Set<string>;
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
  controlled = false,
  isHydrated = false,
  animatedStepIds,
  suctionFold = controlled,
  collapsedGroups,
  expandedBrowserGroups,
  details,
  onOpenDiff,
  className,
}: ActivityTimelineProps) {
  const { t, locale } = useAppTranslation('chat');
  const resolvedMotionMode = useUiStore((s) => s.resolvedMotionMode);
  const isWindowVisible = useUiStore((s) => s.isWindowVisible);
  const effectiveMotionMode = resolveEffectiveMotionMode(resolvedMotionMode, isWindowVisible);
  const localGroups = React.useRef(new Set<string>());
  const groups = collapsedGroups ?? localGroups.current;
  const localBrowserGroups = React.useRef(new Set<string>());
  const browserGroups = expandedBrowserGroups ?? localBrowserGroups.current;
  const [revision, refresh] = React.useReducer(value => value + 1, 0);
  const position = useTimelinePosition();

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
  // 当本轮已由轮级展示控制栏（collapsed / recent）接管范围时，不再套第二层「过程步骤」折叠头（bugs/0089）
  const shouldGroupRoutine = !controlled;
  const segments = React.useMemo(
    () => (shouldGroupRoutine ? partitionActivityTimelineNodes(nodes) : []),
    [nodes, shouldGroupRoutine, locale],
  );
  const toggle = (button: HTMLElement, scope: HTMLElement, key: string, endId?: string) => {
    const opening = groups.has(key);
    position(button, scope, opening, endId ? { id: endId, edge: 'end' } : undefined);
    if (opening) groups.delete(key);
    else groups.add(key);
    refresh();
  };

  // 独立长组保留组头，混合里程碑时把组头和子行按原顺序交给同一个窗口。
  const singleGroup = segments.length === 1 && segments[0].kind === 'tool_group' ? segments[0] : null;
  const lastSegment = segments[segments.length - 1];
  const rows = React.useMemo(() => {
    if (!shouldGroupRoutine || singleGroup) return nodes;
    const result: (
      | ActivityTimelineNode
      | ActivityTimelineToolGroupSegment
      | ActivityTimelineBrowserGroupSegment
    )[] = [];
    for (const segment of segments) {
      if (segment.kind === 'browser_group') {
        result.push(segment);
      } else if (segment.kind !== 'tool_group') {
        result.push(segment.node);
      } else {
        result.push(segment);
        if (!groups.has(segment.id)) {
          for (const child of segment.nodes) result.push(child);
        }
      }
    }
    return result;
  }, [shouldGroupRoutine, singleGroup, nodes, segments, groups, revision]);

  if (nodes.length === 0) return null;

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

  const renderRow = (
    node:
      | ActivityTimelineNode
      | ActivityTimelineToolGroupSegment
      | ActivityTimelineBrowserGroupSegment,
    idx: number,
  ) => {
    if (node.kind === 'tool_group') return renderGroup(node, idx < rows.length - 1);
    if (node.kind === 'browser_group') {
      const isLiveTail = Boolean(isTurnActive && node === lastSegment);
      const isExpanded = isLiveTail ? !groups.has(node.id) : browserGroups.has(node.id);
      const skipEnterAnimation =
        seenIds.has(node.firstNodeId) || Boolean(animatedStepIds?.has(node.firstNodeId));
      return (
        <BrowserSequenceGroup
          key={node.id}
          group={node}
          expanded={isExpanded}
          isLiveTail={isLiveTail}
          skipEnterAnimation={skipEnterAnimation}
          showTrailingConnector={idx < rows.length - 1}
          expandedDetails={details}
          onToggle={() => {
            if (isLiveTail) {
              if (groups.has(node.id)) groups.delete(node.id);
              else groups.add(node.id);
            } else if (browserGroups.has(node.id)) {
              browserGroups.delete(node.id);
            } else {
              browserGroups.add(node.id);
            }
            refresh();
          }}
        />
      );
    }
    const showConnector = idx < rows.length - 1;
    const inner = renderTimelineNode(node, showConnector);
    if (!inner) return null;

    if (windowed) {
      return (
        <div key={node.id} data-timeline-node={node.id}>
          {inner}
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
        {inner}
      </TimelineAnimatedRow>
    );
  };

  // 彻底退役内层 TimelineWindow（design/0052 · 关闭 BUG 0128）：长会话裁剪统一由外层单层 FlowTimelineViewport 承接。
  const renderRows = () =>
    windowed ? (
      <div className="flex flex-col">{rows.map(renderRow)}</div>
    ) : (
      <AnimatePresence initial={isTurnActive && !isHydrated}>{rows.map(renderRow)}</AnimatePresence>
    );

  const renderGroup = (segment: ActivityTimelineToolGroupSegment, hasTrailingAfterSegment: boolean) => {
    const isCollapsed = groups.has(segment.id);
    const hasGroupDiff = segment.diffStats.added > 0 || segment.diffStats.removed > 0;

    return (
      <TimelineCollapsibleGroup
        key={segment.id}
        groupId={segment.id}
        collapsed={isCollapsed}
        sticky={windowed && !!singleGroup && !controlled}
        onToggle={({ currentTarget }) => {
          const owner = singleGroup ? '[data-group-id]' : '[data-slot="activity-timeline"]';
          toggle(currentTarget, currentTarget.closest<HTMLElement>(owner)!, segment.id,
            singleGroup ? undefined : segment.nodes.at(-1)?.id);
        }}
        showTrailingConnector={hasTrailingAfterSegment}
        title={t('timeline.processSteps')}
        countLabel={t('timeline.itemCount', { count: segment.nodes.length })}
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

  return (
    <div
      role="list"
      aria-label={t('timeline.executionTimelineAriaLabel')}
      data-slot="activity-timeline"
      className={cn('flex flex-col', className)}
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

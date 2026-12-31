/**
 * `[Renderer]` 对话时间线四段单向纯函数派生管线：分段归并、展示模式投影、扁平块拍平与语义轨道着色（`design/0052`）。
 *
 * @remarks
 * 严格遵循 `design/0052`（ADR）§3.2 架构：
 * `TimelineTurn[] → groupTurnSegments → projectActivities → flattenTurnToBlocks → attachSemanticRailMeta`。
 * - 按 `TimelineTurn` 对象引用做 `WeakMap` 记忆化缓存，高频流式更新 `activeTurn` 时历史轮次块数组引用 100% 稳定（守住 `BUG 0100`）；
 * - 按助手正文 / `steer` / `follow_up` / `slash` 自然隔离各 `activity` 过程段（守住 `BUG 0104`）；
 * - 展开过程组 `<= 30` 步保持 `tool_group_inline` 享受 `VelvetCollapse` 动画，`> 30` 步自动拍平为 `tool_group_header` + 连续 `activity_step` 直接纳入单层虚拟化；
 * - 孤立单块与最终正常回复恒为 `chained: false`（贴左 `x = 0`），中间回复按整块单点化（`neutral-ring`）。
 */

import type { PluginToolProgressCallback__Output } from '@shared/types/index';
import type { TimelineDisplayMode } from '@shared/types/preferences';
import type {
  SemanticRailDotKind,
  SemanticRailMeta,
  SemanticRailTone,
} from '@/components/ui/semantic-timeline-rail';
import {
  isGitToolCall,
  type MessageTimelineItem,
  type QuickShellTimelineItem,
  type TimelineContinuationMarker,
  type TimelineItem,
  type TimelineTurn,
  type ToolCallTimelineItem,
} from '@/entities/timeline/index';
import { isPlanTrackingToolCall } from '@/entities/timeline/classifier';
import {
  isApprovalAllowed,
  isAskUserQuestionToolName,
  isUndeliveredFailedTurn,
  parseAskUserQuestionInput,
  parseAskUserQuestionReplyMessage,
  stripRedundantAskQuestionFallbackText,
  type ParsedAskQuestionReply,
} from '@/features/approval/index';
import {
  partitionActivityTimelineNodes,
  type ActivityTimelineBrowserGroupSegment,
  type ActivityTimelineNode,
  type ActivityTimelineToolGroupSegment,
} from './ActivityTimeline';
import { isCompactToolCall } from './TimelineStep';
import { projectActivities, type ActivitySegmentProjection } from './timelineDisplay';
import { normalizeErrorComparisonText } from './timelineErrorState';

// ==============================
// 导出常量、分段类型与扁平渲染块契约
// ==============================

/** 单层文档流虚拟化启用阈值：总扁平块数 `<= 60` 走全量文档流快路径（`design/0052` §2.4B）。 */
export const FLOW_VIRTUAL_THRESHOLD = 60;

/** 展开过程组拍平阈值：`<= 30` 步走 `tool_group_inline`（丝绒折叠动画），`> 30` 步拍平进入单层虚拟索引。 */
export const FLAT_TOOL_GROUP_STEP_THRESHOLD = 30;

/** 轮内分段归并结果联合类型。 */
export type TurnSegment =
  | { readonly kind: 'user'; readonly item: MessageTimelineItem }
  | { readonly kind: 'quick_shell'; readonly item: QuickShellTimelineItem }
  | { readonly kind: 'steer'; readonly item: MessageTimelineItem }
  | { readonly kind: 'follow_up'; readonly item: MessageTimelineItem }
  | { readonly kind: 'assistant'; readonly item: MessageTimelineItem }
  | { readonly kind: 'slash'; readonly item: MessageTimelineItem }
  | { readonly kind: 'system'; readonly item: MessageTimelineItem }
  | { readonly kind: 'activity'; readonly id: string; readonly nodes: readonly ActivityTimelineNode[] };

/** {@link groupTurnSegments} 的可选判定上下文。 */
export interface GroupTurnSegmentsOptions {
  readonly turnStatus?: TimelineTurn['status'];
  readonly isLatestTurn?: boolean;
  readonly hasSubsequentAskReply?: boolean;
}

/** 单层文档流扁平块联合类型（每个块均有跨重渲染稳定的确定性 `key`，对齐 `design/0052` §3.2）。 */
export type TimelineRenderBlock =
  | {
      readonly kind: 'continuation_marker';
      readonly key: string;
      readonly turnId: string;
      readonly marker: TimelineContinuationMarker;
    }
  | {
      readonly kind: 'user_message';
      readonly key: string;
      readonly turnId: string;
      readonly turn: TimelineTurn;
      readonly item: MessageTimelineItem;
      readonly isTurnHead: boolean;
    }
  | {
      readonly kind: 'quick_shell_card';
      readonly key: string;
      readonly turnId: string;
      readonly turn: TimelineTurn;
      readonly item: QuickShellTimelineItem;
    }
  | {
      readonly kind: 'ask_reply';
      readonly key: string;
      readonly turnId: string;
      readonly turn: TimelineTurn;
      readonly item: MessageTimelineItem;
      readonly reply: ParsedAskQuestionReply;
      readonly rail: SemanticRailMeta;
      /** 上方存在 AI 正文回复时作为独立新发回执展示，不接入语义左轨竖线。 */
      readonly standalone?: boolean;
    }
  | {
      readonly kind: 'steer_or_followup';
      readonly key: string;
      readonly turnId: string;
      readonly turn: TimelineTurn;
      readonly item: MessageTimelineItem;
      readonly subKind: 'steer' | 'follow_up';
    }
  | {
      readonly kind: 'interim_prose';
      readonly key: string;
      readonly turnId: string;
      readonly turn: TimelineTurn;
      readonly item: MessageTimelineItem;
      readonly cleanedText: string;
      readonly rail: SemanticRailMeta;
    }
  | {
      readonly kind: 'final_prose';
      readonly key: string;
      readonly turnId: string;
      readonly turn: TimelineTurn;
      readonly item: MessageTimelineItem;
      readonly cleanedText: string;
    }
  | {
      readonly kind: 'activity_segment_toggle';
      readonly key: string;
      readonly turnId: string;
      readonly turn: TimelineTurn;
      readonly segmentId: string;
      readonly mode: TimelineDisplayMode;
      readonly recentCount: number;
      readonly projection: ActivitySegmentProjection;
      readonly allNodes: readonly ActivityTimelineNode[];
      readonly rail: SemanticRailMeta;
      readonly neckToTone?: SemanticRailTone;
      readonly tailBridgeFromTone?: SemanticRailTone;
      /** 当隐藏步骤数 <= 30 时由折叠头内嵌 VelvetCollapse 零弹跳展开，保持下方可见步骤锚点与左轨连贯。 */
      readonly inlineHiddenNodes?: readonly ActivityTimelineNode[];
      readonly isLastActiveSegment?: boolean;
    }
  | {
      readonly kind: 'tool_group_inline';
      readonly key: string;
      readonly turnId: string;
      readonly turn: TimelineTurn;
      readonly segmentId: string;
      readonly group: ActivityTimelineToolGroupSegment;
      readonly collapsed: boolean;
      readonly stepOffset: number;
      readonly isLastActiveSegment: boolean;
      readonly rail: SemanticRailMeta;
      readonly neckToTone: SemanticRailTone;
      readonly tailBridgeFromTone: SemanticRailTone;
    }
  | {
      readonly kind: 'tool_group_header';
      readonly key: string;
      readonly turnId: string;
      readonly turn: TimelineTurn;
      readonly segmentId: string;
      readonly group: ActivityTimelineToolGroupSegment;
      readonly collapsed: boolean;
      readonly sticky: boolean;
      readonly rail: SemanticRailMeta;
      readonly neckToTone: SemanticRailTone;
    }
  | {
      readonly kind: 'browser_group';
      readonly key: string;
      readonly turnId: string;
      readonly turn: TimelineTurn;
      readonly segmentId: string;
      readonly group: ActivityTimelineBrowserGroupSegment;
      readonly expanded: boolean;
      readonly isLiveTail: boolean;
      readonly stepOffset: number;
      readonly rail: SemanticRailMeta;
      readonly neckToTone: SemanticRailTone;
      readonly tailBridgeFromTone: SemanticRailTone;
    }
  | {
      readonly kind: 'activity_step';
      readonly key: string;
      readonly turnId: string;
      readonly turn: TimelineTurn;
      readonly segmentId: string;
      readonly node: ActivityTimelineNode;
      readonly stepIndex: number;
      readonly isThinkingActive: boolean;
      readonly isWaitingApproval: boolean;
      readonly rail: SemanticRailMeta;
      readonly insideGroupId?: string;
    }
  | {
      readonly kind: 'slash_output';
      readonly key: string;
      readonly turnId: string;
      readonly turn: TimelineTurn;
      readonly item: MessageTimelineItem;
    }
  | {
      readonly kind: 'system_notice';
      readonly key: string;
      readonly turnId: string;
      readonly turn: TimelineTurn;
      readonly item: MessageTimelineItem;
      readonly rail?: SemanticRailMeta;
    }
  | {
      readonly kind: 'turn_failed_notice';
      readonly key: string;
      readonly turnId: string;
      readonly turn: TimelineTurn;
      readonly errorMessage: string;
      readonly errorReason?: string;
      readonly errorMetadata?: Readonly<Record<string, string>>;
      readonly undelivered: boolean;
      readonly interrupted?: boolean;
    }
  | {
      readonly kind: 'turn_footer_actions';
      readonly key: string;
      readonly turnId: string;
      readonly turn: TimelineTurn;
      readonly assistantPlainText: string;
    };

/** {@link flattenTurnToBlocks} 的派生参数。 */
export interface FlattenTurnOptions {
  /** 当前展示模式（`all` / `collapsed` / `recent`）。 */
  readonly mode: TimelineDisplayMode;
  /** `recent` 模式下每段保留的最近步骤数（`5..50`）。 */
  readonly recentCount: number;
  /** 本轮已手动展开的 `activity` 段 ID 集合（仅 `collapsed` / `recent` 生效）。 */
  readonly expandedSegments?: ReadonlySet<string>;
  /** 本轮已手动折叠的 `tool_group` ID 集合（`all` 模式下生效）。 */
  readonly collapsedGroups?: ReadonlySet<string>;
  /** 本轮已手动正向展开的 `browser_group` ID 集合（`design/0093` §6.1）。 */
  readonly expandedBrowserGroups?: ReadonlySet<string>;
  /** 本轮是否为实时运行中的活跃轮次。 */
  readonly isActiveTurn?: boolean;
  /** 本轮是否为对话最末一轮。 */
  readonly isLatestTurn?: boolean;
  /** 下一轮是否直接以交互式问答回执开场（`BUG 0092`）。 */
  readonly hasSubsequentAskReply?: boolean;
  /** 上一轮末尾链内节点向下接力给本轮首节点（如跨轮 `ask_reply`）的语义轨色。 */
  readonly leadingChainTone?: SemanticRailTone | null;
  /** 上一轮末尾是否以 AI 正常正文（`final_prose`）收尾；为 `true` 时本轮首条 `ask_reply` 当做新发内容独立脱轨展示。 */
  readonly precededByAssistantProse?: boolean;
  /** 本轮末尾链内节点向下接力给下一轮首节点（如 `hasSubsequentAskReply` 时的 `'lapis'`）的语义轨色。 */
  readonly trailingChainTone?: SemanticRailTone | null;
  /** 当前等待用户在输入舱 `DockedRim` 审批的 `toolCallId` 集合（用于呈现 `amber-spin`）。 */
  readonly pendingApprovalToolIds?: ReadonlySet<string>;
  /** 本轮前置的跨渠道接续标记（可选）。 */
  readonly continuationMarker?: TimelineContinuationMarker | null;
  /** 若活跃轮次底部挂接 `SemanticTailOrb`，传入尾徽章语义色以保持末尾下出线连贯。 */
  readonly liveTailTone?: SemanticRailTone | null;
  /** 是否强制开启语义左轨入链（例如活跃轮次底部挂着 `SemanticTailOrb` 时，即使仅 1 步也已与尾徽章成链）。 */
  readonly forceChainedForLiveTail?: boolean;
}

// ==============================
// 私有辅助：前置上下文解析、节点语义分类与缓存键
// ==============================

const CONTEXT_DELTA_PREFIX_RE =
  /^[ \t]*【本轮上下文变更[：:]\s*([^】]+)】(?:[ \t]*\r?\n+([\s\S]*)|[ \t]*)$/;

function stripContextDeltaForAskCheck(text: string): string {
  const match = CONTEXT_DELTA_PREFIX_RE.exec(text);
  return match ? (match[2] ?? '') : text;
}

function isActivityItem(item: TimelineItem): item is ActivityTimelineNode {
  return item.kind === 'thinking' || item.kind === 'tool_call' || item.kind === 'approval_resolved';
}

function isQuestionToolItem(item: TimelineItem): item is ToolCallTimelineItem {
  return (
    item.kind === 'tool_call' &&
    (item.activity.verb === 'question' || isAskUserQuestionToolName(item.toolName))
  );
}

const AGENT_SELF_ACTION_TOOL_NAMES = new Set([
  'message_subsession',
  'cancel_subsession',
  'list_subsessions',
  'wait_subsessions',
  'read_subsession',
  'create_new_session',
  'define_subagent',
  'manage_subagents',
  'send_message',
  'update_steps',
  'set_steps',
  'update_plan',
  'plan_update',
  'todo_write',
  'write_todos',
  'todowrite',
  'set_plan',
  'taskcreate',
  'task_create',
  'taskupdate',
  'task_update',
  'tasklist',
  'task_list',
  'taskget',
  'task_get',
  'todo',
  'todos',
]);

function extractNormalizedToolBaseName(toolName: string): string {
  let candidate = (toolName || '').trim().toLowerCase();
  if (!candidate) return '';
  candidate = candidate.replace(
    /^(?:(?:default_api|functions):)?mcp_verdor-core(?:-[a-z0-9-]+)?_(?:[0-9a-f]{6,}_)?/i,
    '',
  );
  const doubleUnderscoreIdx = candidate.lastIndexOf('__');
  if (doubleUnderscoreIdx >= 0 && doubleUnderscoreIdx + 2 < candidate.length) {
    candidate = candidate.slice(doubleUnderscoreIdx + 2);
  }
  const sepIdx = Math.max(
    candidate.lastIndexOf('.'),
    candidate.lastIndexOf(':'),
    candidate.lastIndexOf('/'),
  );
  if (sepIdx >= 0 && sepIdx + 1 < candidate.length) {
    candidate = candidate.slice(sepIdx + 1);
  }
  return candidate.trim();
}

/**
 * 判断工具调用是否属于 Agent 自身编排行为或已专门展示优化的操作（成功态标为实心蓝点 `lapis-solid`，`BUG 0146`）。
 */
function isAgentOrOptimizedToolCall(node: ToolCallTimelineItem): boolean {
  if (isCompactToolCall(node)) return true;
  if (
    node.activity.verb === 'plan' ||
    node.activity.verb === 'subagent' ||
    node.activity.verb === 'subsession' ||
    node.activity.verb === 'question' ||
    Boolean(node.linkedSubagentId) ||
    isPlanTrackingToolCall(node.toolName)
  ) {
    return true;
  }
  const baseName = extractNormalizedToolBaseName(node.toolName);
  return AGENT_SELF_ACTION_TOOL_NAMES.has(baseName);
}

/** 将开放插件语义色阶（`done` / `primary` / `amber` / `destructive` / `muted`）映射为时间线左轨语义色键。 */
export function mapPluginToneToSemanticRailTone(rawTone?: string | null): SemanticRailTone {
  switch ((rawTone ?? '').trim().toLowerCase()) {
    case 'destructive':
    case 'danger':
    case 'error':
      return 'cinnabar';
    case 'amber':
    case 'warning':
      return 'amber';
    case 'primary':
    case 'info':
      return 'lapis';
    case 'muted':
      return 'neutral';
    default:
      return 'bamboo';
  }
}

/**
 * 将单个 {@link ActivityTimelineNode} 分类为五态语义圆点与对应轨道线色（`design/0052` §2.1C）。
 */
export function classifyActivityNodeRail(
  node: ActivityTimelineNode,
  options?: {
    readonly isThinkingActive?: boolean;
    readonly pendingApprovalToolIds?: ReadonlySet<string>;
    readonly livePluginProgress?: PluginToolProgressCallback__Output | null;
  },
): { readonly dotKind: SemanticRailDotKind; readonly tone: SemanticRailTone } {
  if (node.kind === 'thinking') {
    if (options?.isThinkingActive) {
      return { dotKind: 'running-spin', tone: 'bamboo' };
    }
    return { dotKind: 'bamboo-solid', tone: 'bamboo' };
  }

  if (node.kind === 'approval_resolved') {
    if (isApprovalAllowed(node.decision)) {
      return { dotKind: 'bamboo-solid', tone: 'bamboo' };
    }
    return { dotKind: 'cinnabar-solid', tone: 'cinnabar' };
  }

  // 运行时沿用成功态配色，待审批、人工协助、中断和失败仍优先显示各自的状态色。
  const nativePhase = node.toolMeta?.phase;
  const waitingApproval =
    Boolean(options?.pendingApprovalToolIds?.has(node.toolCallId)) ||
    nativePhase === 'NATIVE_TOOL_PHASE_WAITING_APPROVAL';
  if (waitingApproval) {
    return { dotKind: 'amber-spin', tone: 'amber' };
  }
  if (node.status === 'aborted' || nativePhase === 'NATIVE_TOOL_PHASE_CANCELLED') {
    return { dotKind: 'neutral-solid', tone: 'neutral' };
  }
  if (
    node.isError ||
    nativePhase === 'NATIVE_TOOL_PHASE_FAILED' ||
    nativePhase === 'NATIVE_TOOL_PHASE_DENIED'
  ) {
    return { dotKind: 'cinnabar-solid', tone: 'cinnabar' };
  }

  const isWaitingHuman =
    nativePhase === 'NATIVE_TOOL_PHASE_WAITING_HUMAN' ||
    options?.livePluginProgress?.phase === 'NATIVE_TOOL_PHASE_WAITING_HUMAN';
  const isRunning =
    node.status === 'running' ||
    nativePhase === 'NATIVE_TOOL_PHASE_PREPARING' ||
    nativePhase === 'NATIVE_TOOL_PHASE_RUNNING' ||
    isWaitingHuman;

  // 开放插件步骤卡片（design/0097）：
  // - 运行期实时进度支持全 5 色 tone + 显式 spinning 开关驱动左轨转圈；
  // - 终态卡片工具结束即停转，仅保留 tone 实心语义色点。
  if (node.toolMeta?.detail === 'plugin') {
    if (!isRunning) {
      const tone = mapPluginToneToSemanticRailTone(node.toolMeta.plugin?.tone);
      return { dotKind: `${tone}-solid`, tone };
    }
    const live = options?.livePluginProgress;
    if (live) {
      const rawLiveTone = (live.tone ?? '').trim().toLowerCase();
      const tone: SemanticRailTone =
        rawLiveTone && rawLiveTone !== 'default'
          ? mapPluginToneToSemanticRailTone(rawLiveTone)
          : isWaitingHuman
            ? 'amber'
            : 'bamboo';
      const shouldSpin = typeof live.spinning === 'boolean' ? live.spinning : true;
      if (!shouldSpin) {
        return { dotKind: `${tone}-solid`, tone };
      }
      if (isWaitingHuman && tone === 'amber') {
        return { dotKind: 'amber-spin', tone: 'amber' };
      }
      return { dotKind: 'running-spin', tone };
    }
    if (isWaitingHuman) {
      return { dotKind: 'amber-spin', tone: 'amber' };
    }
    return { dotKind: 'running-spin', tone: 'bamboo' };
  }

  if (isWaitingHuman) {
    return { dotKind: 'amber-spin', tone: 'amber' };
  }

  const isSpecializedNative = Boolean(
    node.toolMeta &&
      (node.toolMeta.detail === 'browser' ||
        node.toolMeta.detail === 'artifact' ||
        node.toolMeta.detail === 'comment' ||
        node.toolMeta.detail === 'computer' ||
        node.toolMeta.origin === 'TOOL_ORIGIN_VERDOR_NATIVE'),
  );
  const tone =
    isGitToolCall(node) || isAgentOrOptimizedToolCall(node) || isSpecializedNative
      ? 'lapis'
      : 'bamboo';
  return {
    dotKind: isRunning ? 'running-spin' : `${tone}-solid`,
    tone,
  };
}

/**
 * 根据过程组或过程段摘要状态计算组头圆点形态与线色。
 */
export function classifyGroupHeadRail(options: {
  readonly hasRunning: boolean;
  readonly hasError: boolean;
  readonly hasPendingApproval?: boolean;
  readonly nodes?: readonly ActivityTimelineNode[];
}): { readonly dotKind: SemanticRailDotKind; readonly tone: SemanticRailTone } {
  if (options.hasPendingApproval) {
    return { dotKind: 'amber-spin', tone: 'amber' };
  }
  if (options.hasRunning) {
    // 并行工具以最近仍在执行的那一步为准，不让已完成的特殊工具染蓝后续步骤。
    const nodes = options.nodes ?? [];
    for (let i = nodes.length - 1; i >= 0; i--) {
      const node = nodes[i]!;
      if (node.kind === 'tool_call' && node.status === 'running') return classifyActivityNodeRail(node);
    }
    return { dotKind: 'running-spin', tone: 'bamboo' };
  }
  if (options.hasError) {
    return { dotKind: 'cinnabar-solid', tone: 'cinnabar' };
  }
  return { dotKind: 'bamboo-solid', tone: 'bamboo' };
}

function defaultRailMeta(
  dotKind: SemanticRailDotKind,
  fromTone: SemanticRailTone,
  dotTopPx = 11,
  indentKind: 'text' | 'card' = 'text',
): SemanticRailMeta {
  return {
    chained: false,
    indentKind,
    dotTopPx,
    dotKind,
    prevTone: null,
    fromTone,
    toTone: null,
  };
}

function isChainableBlock(
  block: TimelineRenderBlock,
): block is Extract<
  TimelineRenderBlock,
  | { kind: 'ask_reply' }
  | { kind: 'interim_prose' }
  | { kind: 'activity_segment_toggle' }
  | { kind: 'tool_group_inline' }
  | { kind: 'tool_group_header' }
  | { kind: 'browser_group' }
  | { kind: 'activity_step' }
  | { kind: 'system_notice'; rail: SemanticRailMeta }
> {
  if (block.kind === 'system_notice') {
    return block.rail !== undefined;
  }
  if (block.kind === 'ask_reply') {
    return !block.standalone;
  }
  return (
    block.kind === 'interim_prose' ||
    block.kind === 'activity_segment_toggle' ||
    block.kind === 'tool_group_inline' ||
    block.kind === 'tool_group_header' ||
    block.kind === 'browser_group' ||
    block.kind === 'activity_step'
  );
}

/** 判断单个过程组块当前是否展开呈现多条可见步骤（折叠成单行时视作孤立单行，不单独显示前置轨道圆点）。 */
function isExpandedMultiStepGroupBlock(block: TimelineRenderBlock): boolean {
  if (block.kind === 'tool_group_inline' || block.kind === 'tool_group_header') {
    return !block.collapsed && block.group.nodes.length >= 2;
  }
  if (block.kind === 'browser_group') {
    return block.expanded && block.group.nodes.length >= 2;
  }
  if (block.kind === 'activity_segment_toggle') {
    return block.projection.expanded && Boolean(block.inlineHiddenNodes && block.inlineHiddenNodes.length >= 1);
  }
  return false;
}

/** 返回某个链内块向下一个外部块交接时使用的真实尾部语义色（展开过程组取末子步色，其余取本块 `fromTone`）。 */
function resolveBlockOutgoingTone(block: TimelineRenderBlock): SemanticRailTone {
  if (block.kind === 'tool_group_inline' && !block.collapsed) {
    return block.tailBridgeFromTone;
  }
  if (block.kind === 'browser_group' && block.expanded) {
    return block.tailBridgeFromTone;
  }
  if (block.kind === 'activity_segment_toggle' && block.projection.expanded && block.tailBridgeFromTone) {
    return block.tailBridgeFromTone;
  }
  if ('rail' in block && block.rail) {
    return block.rail.fromTone;
  }
  return 'neutral';
}

/**
 * 为用户消息、问答回执与插入消息生成跨「乐观占位 → ACK 绑定真实 `turnId` → 服务端落盘替换 `messageId`」
 * 全程稳定的 React 渲染键：携带唯一 `clientCmdId` 时锚定 `cmd:<clientCmdId>`，避免原位升级触发组件卸载重挂载与动画重播。
 */
function resolveStableUserBlockKey(
  prefix: 'ask-reply' | 'user' | 'steer' | 'follow_up',
  turnId: string,
  item: MessageTimelineItem,
  usedStableKeys: Set<string>,
): string {
  const cleanCmdId = (item.clientCmdId ?? '').trim();
  if (cleanCmdId) {
    const stableKey = `${prefix}:cmd:${cleanCmdId}`;
    if (!usedStableKeys.has(stableKey)) {
      usedStableKeys.add(stableKey);
      return stableKey;
    }
  }
  return `${prefix}:${turnId}:${item.id}`;
}

// ==============================
// 导出阶段一：分段归并（唯一源）
// ==============================

/**
 * 将单轮原始 {@link TimelineItem} 序列按语义边界归并为有序 {@link TurnSegment} 列表。
 *
 * @remarks
 * - 连续的思考、工具调用与已裁决审批归入同一 `activity` 段；
 * - 助手正文、用户发言、`steer` / `follow_up`、`slash` 与系统提示自然切开前后 `activity` 段（守住 `BUG 0104`）；
 * - 自动执行已允许审批原位合入操作行（`BUG 0066` / `BUG 0086`）与冗余 `AskUserQuestion` 步骤收敛（`BUG 0092`）。
 */
export function groupTurnSegments(
  items: readonly TimelineItem[],
  options?: GroupTurnSegmentsOptions,
): TurnSegment[] {
  const segments: TurnSegment[] = [];
  let currentActivity: ActivityTimelineNode[] | null = null;

  const flushActivity = () => {
    if (currentActivity && currentActivity.length > 0) {
      segments.push({
        kind: 'activity',
        id: `act-${currentActivity[0]!.id}`,
        nodes: currentActivity,
      });
      currentActivity = null;
    }
  };

  const hasInlineAskReply = items.some((item) => {
    if (item.kind === 'user') {
      if (item.attachments?.length) return false;
      return Boolean(parseAskUserQuestionReplyMessage(stripContextDeltaForAskCheck(item.text)));
    }
    if (item.kind === 'steer' || item.kind === 'follow_up') {
      return Boolean(parseAskUserQuestionReplyMessage(item.text));
    }
    return false;
  });
  const suppressQuestionTools = hasInlineAskReply || Boolean(options?.hasSubsequentAskReply);

  const callCounts = new Map<string, number>();
  const granted = new Set<string>();
  const suppressedQuestionToolIds = new Set<string>();
  const lastQuestionIdxByCallId = new Map<string, number>();

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]!;
    if (isQuestionToolItem(item)) {
      if (item.toolCallId.trim()) {
        lastQuestionIdxByCallId.set(item.toolCallId, i);
      }
      const isPendingLatest = Boolean(options?.isLatestTurn && item.status === 'running');
      if (suppressQuestionTools || isPendingLatest) {
        if (item.toolCallId.trim()) {
          suppressedQuestionToolIds.add(item.toolCallId);
        }
        continue;
      }
    }
    if (item.kind === 'tool_call' && item.toolCallId.trim()) {
      callCounts.set(item.toolCallId, (callCounts.get(item.toolCallId) ?? 0) + 1);
    }
    if (item.kind === 'approval_resolved' && isApprovalAllowed(item.decision) && item.toolCallId) {
      granted.add(item.toolCallId);
    }
  }

  for (const id of granted) {
    if (callCounts.get(id) !== 1) granted.delete(id);
  }

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]!;
    if (item.kind === 'approval_resolved') {
      if (item.toolCallId && suppressedQuestionToolIds.has(item.toolCallId)) continue;
      if (granted.has(item.toolCallId) && isApprovalAllowed(item.decision)) continue;
    }
    if (isQuestionToolItem(item)) {
      if (suppressQuestionTools) continue;
      if (options?.isLatestTurn && item.status === 'running') continue;
      if (item.toolCallId.trim() && lastQuestionIdxByCallId.get(item.toolCallId) !== i) continue;
    }

    if (isActivityItem(item)) {
      if (!currentActivity) {
        currentActivity = [];
      }
      let normalized: ActivityTimelineNode =
        item.kind === 'tool_call' && granted.has(item.toolCallId)
          ? { ...item, approvalGranted: true }
          : item;
      if (
        normalized.kind === 'tool_call' &&
        isQuestionToolItem(normalized) &&
        normalized.status === 'running' &&
        options?.turnStatus !== 'running'
      ) {
        normalized = { ...normalized, status: 'completed' };
      }
      currentActivity.push(normalized);
      continue;
    }

    flushActivity();

    switch (item.kind) {
      case 'user':
        segments.push({ kind: 'user', item });
        break;
      case 'quick_shell':
        segments.push({ kind: 'quick_shell', item });
        break;
      case 'steer':
        segments.push({ kind: 'steer', item });
        break;
      case 'follow_up':
        segments.push({ kind: 'follow_up', item });
        break;
      case 'assistant':
        segments.push({ kind: 'assistant', item });
        break;
      case 'slash':
        segments.push({ kind: 'slash', item });
        break;
      case 'system':
        segments.push({ kind: 'system', item });
        break;
    }
  }

  flushActivity();
  return segments;
}

// ==============================
// 导出阶段四：语义轨道拓扑着色纯函数
// ==============================

/**
 * 为同一轮内的扁平块列表计算链内拓扑（孤立态判定 + `prevTone` / `fromTone` / `toTone` 接力色）。
 *
 * @remarks
 * - 链内节点总数 `<= 1` 且未要求挂接活态尾徽章时，全部保持 `chained: false`（贴左 `x = 0`、无点无线）；
 * - 链内节点总数 `>= 2`（或活跃轮底部挂接 `SemanticTailOrb`）时，依次贯通两段零负溢出竖线；
 * - 若前驱为展开态过程组，后继块的 `prevTone` 自动取该过程组末子步的语义色，实现零色差接力。
 */
export function attachSemanticRailMeta(
  blocks: readonly TimelineRenderBlock[],
  options?: {
    readonly forceChainedForLiveTail?: boolean;
    readonly liveTailTone?: SemanticRailTone | null;
    readonly leadingChainTone?: SemanticRailTone | null;
    readonly trailingChainTone?: SemanticRailTone | null;
  },
): readonly TimelineRenderBlock[] {
  let firstContentIdx = -1;
  let lastContentIdx = -1;
  const runs: number[][] = [];
  let currentRun: number[] | null = null;

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i]!;
    if (
      block.kind === 'continuation_marker' ||
      block.kind === 'turn_failed_notice' ||
      block.kind === 'turn_footer_actions'
    ) {
      continue;
    }
    if (firstContentIdx === -1) firstContentIdx = i;
    lastContentIdx = i;

    if (isChainableBlock(block)) {
      if (!currentRun) {
        currentRun = [];
        runs.push(currentRun);
      }
      currentRun.push(i);
    } else {
      // 普通用户气泡、插入消息、最终正文、斜杠输出等非链内块自然切断语义轨道，
      // 严禁竖线跨越用户气泡或常规正文留下悬空断头线。
      currentRun = null;
    }
  }

  if (runs.length === 0) {
    return blocks;
  }

  const next = blocks.slice();
  for (const run of runs) {
    const isFirstRunAtHead = run[0] === firstContentIdx;
    const isLastRunAtTail = run[run.length - 1] === lastContentIdx;

    // 仅当链首/链尾恰好是本轮首个/末个内容块时才承接跨轮/尾徽章接力色，严防竖线跨越普通用户气泡或结项正文
    const effectiveLeadingTone =
      isFirstRunAtHead && options?.leadingChainTone ? options.leadingChainTone : null;
    const effectiveTrailingTone = isLastRunAtTail
      ? (options?.liveTailTone ?? options?.trailingChainTone ?? null)
      : null;
    const forceChained = isLastRunAtTail && Boolean(options?.forceChainedForLiveTail);

    // 仅当当前连续链段内可见行数 > 1（>= 2 个链内块，或单个已展开的多步过程组，或存在跨轮/尾徽章接力）时才展示左侧语义轨道与圆点；
    // 折叠或隔离后仅剩单行且无其他链内节点时回归孤立态（chained: false，贴左 x=0 无点无线）。
    const hasExpandedMultiStepGroup = run.some((idx) =>
      isExpandedMultiStepGroupBlock(blocks[idx]!),
    );
    const shouldChain =
      run.length >= 2 ||
      hasExpandedMultiStepGroup ||
      (run.length === 1 &&
        Boolean(forceChained || effectiveLeadingTone || effectiveTrailingTone));

    for (let pos = 0; pos < run.length; pos += 1) {
      const idx = run[pos]!;
      const current = next[idx]!;
      if (!isChainableBlock(current)) continue;

      if (!shouldChain) {
        next[idx] = {
          ...current,
          rail: {
            ...current.rail,
            chained: false,
            prevTone: null,
            toTone: null,
          },
        };
        continue;
      }

      const prevBlock = pos > 0 ? next[run[pos - 1]!]! : null;
      const nextBlock = pos + 1 < run.length ? next[run[pos + 1]!]! : null;

      const prevTone = prevBlock ? resolveBlockOutgoingTone(prevBlock) : effectiveLeadingTone;
      const toTone = nextBlock
        ? isChainableBlock(nextBlock)
          ? nextBlock.rail.fromTone
          : null
        : effectiveTrailingTone;

      next[idx] = {
        ...current,
        rail: {
          ...current.rail,
          chained: true,
          prevTone,
          toTone,
        },
      };
    }
  }

  return next;
}

/**
 * 若某轮最后一个可见内容块处于语义左轨链中，返回其向下交接色（供跨轮 `ask_reply` 接力）。
 */
export function resolveTurnTrailingRailTone(
  blocks: readonly TimelineRenderBlock[],
): SemanticRailTone | null {
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const block = blocks[i]!;
    if (block.kind === 'turn_footer_actions' || block.kind === 'turn_failed_notice') continue;
    if (isChainableBlock(block) && block.rail.chained) {
      return resolveBlockOutgoingTone(block);
    }
    return null;
  }
  return null;
}

/**
 * 判断某轮最后一个可见内容块是否为贴左的 AI 结项正文（`final_prose`），
 * 供下一轮以 `ask_reply` 开场时区分「上方有文字 → 独立新发」与「上方无文字 → 语义轨连贯」。
 */
export function resolveTurnEndsWithFinalProse(
  blocks: readonly TimelineRenderBlock[],
): boolean {
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const block = blocks[i]!;
    if (block.kind === 'turn_footer_actions' || block.kind === 'turn_failed_notice') continue;
    return block.kind === 'final_prose';
  }
  return false;
}

// ==============================
// 导出阶段三：轮次拍平与 WeakMap 记忆化缓存
// ==============================

const turnBlockCache = new WeakMap<TimelineTurn, Map<string, readonly TimelineRenderBlock[]>>();

function serializeSet(set: ReadonlySet<string> | undefined): string {
  if (!set || set.size === 0) return '';
  if (set.size === 1) {
    for (const v of set) return v;
  }
  return Array.from(set).sort().join('\u0001');
}

function buildFlattenCacheKey(options: FlattenTurnOptions): string {
  return [
    options.mode,
    options.recentCount,
    options.isActiveTurn ? '1' : '0',
    options.isLatestTurn ? '1' : '0',
    options.hasSubsequentAskReply ? '1' : '0',
    options.leadingChainTone ?? '',
    options.precededByAssistantProse ? '1' : '0',
    options.trailingChainTone ?? '',
    options.forceChainedForLiveTail ? '1' : '0',
    options.liveTailTone ?? '',
    options.continuationMarker?.operationId ?? '',
    serializeSet(options.expandedSegments),
    serializeSet(options.collapsedGroups),
    serializeSet(options.expandedBrowserGroups),
    serializeSet(options.pendingApprovalToolIds),
  ].join('|');
}

/**
 * 将单个 {@link TimelineTurn} 完整派生并拍平为带语义轨道元信息的有序 {@link TimelineRenderBlock} 序列。
 *
 * @remarks
 * - 对历史冻结轮次按 `TimelineTurn` 引用做 `WeakMap` 记忆化，确保流式输出期间历史轮次块数组引用 100% 不变；
 * - 严守按助手正文自然隔离 `activity` 段（`BUG 0104`）、`recent` 模式不叠加二层「过程步骤」折叠头（`BUG 0089`）、
 *   最终正常回复永不入链、中间回复整块单点（`neutral-ring`）与超长组（`> 30` 步）自动拍平进入单层虚拟化。
 */
export function flattenTurnToBlocks(
  turn: TimelineTurn,
  options: FlattenTurnOptions,
): readonly TimelineRenderBlock[] {
  const cacheKey = buildFlattenCacheKey(options);
  let perTurn = turnBlockCache.get(turn);
  const cached = perTurn?.get(cacheKey);
  if (cached) {
    return cached;
  }

  const segments = groupTurnSegments(turn.items, {
    turnStatus: turn.status,
    isLatestTurn: options.isLatestTurn,
    hasSubsequentAskReply: options.hasSubsequentAskReply,
  });

  if (segments.length === 0) {
    const empty: readonly TimelineRenderBlock[] = options.continuationMarker
      ? [
          {
            kind: 'continuation_marker',
            key: `marker:${turn.turnId}:${options.continuationMarker.operationId}`,
            turnId: turn.turnId,
            marker: options.continuationMarker,
          },
        ]
      : [];
    if (!perTurn) {
      perTurn = new Map();
      turnBlockCache.set(turn, perTurn);
    }
    perTurn.set(cacheKey, empty);
    return empty;
  }

  const expandedSegments = options.expandedSegments ?? new Set<string>();
  const collapsedGroups = options.collapsedGroups ?? new Set<string>();
  const expandedBrowserGroups = options.expandedBrowserGroups ?? new Set<string>();
  const pendingApprovalToolIds = options.pendingApprovalToolIds;
  const activity = projectActivities(segments, options.mode, options.recentCount, expandedSegments);

  const turnAskQuestions = [];
  for (const item of turn.items) {
    if (item.kind !== 'tool_call') continue;
    const parsed = parseAskUserQuestionInput(item.toolName, item.inputJson);
    if (parsed) turnAskQuestions.push(parsed);
  }

  // 判断哪些助手正文应作为常规贴左结项文本（final_prose）：
  // 1) 乐观结项：同一子段内（至下一个普通用户/插入消息边界或本轮末尾之前）若其后没有 activity/system/ask_reply，
  //    无论位于插入消息之前还是连续两段纯文本，均按 final_prose 贴左（x=0、无圆点无竖线）展示；
  // 2) 因果升级：仅当同一子段内其后真有工具/思考/系统/问答回执节点接续时，同一 key（assistant:<turnId>:<itemId>）原位升级为
  //    interim_prose，整块文本平滑右移 30px 并弹出空心灰点与连线接上后续步骤。
  const finalAssistantIndices = new Set<number>();
  const cleanedAssistantByIdx = new Map<number, string>();
  const assistantTexts: string[] = [];

  const isAskReplySegment = (seg: TurnSegment): boolean => {
    if (seg.kind === 'user') {
      if (seg.item.attachments?.length) return false;
      return Boolean(parseAskUserQuestionReplyMessage(stripContextDeltaForAskCheck(seg.item.text)));
    }
    if (seg.kind === 'steer' || seg.kind === 'follow_up') {
      return Boolean(parseAskUserQuestionReplyMessage(seg.item.text));
    }
    return false;
  };

  const isSubTurnUserBarrier = (seg: TurnSegment): boolean => {
    if (seg.kind === 'quick_shell') return true;
    if (seg.kind === 'user' || seg.kind === 'steer' || seg.kind === 'follow_up') {
      return !isAskReplySegment(seg);
    }
    return false;
  };

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    if (seg.kind !== 'assistant') continue;
    const cleaned =
      turnAskQuestions.length > 0
        ? stripRedundantAskQuestionFallbackText(seg.item.text, turnAskQuestions)
        : seg.item.text;
    cleanedAssistantByIdx.set(i, cleaned);
    if (cleaned.trim().length > 0) {
      assistantTexts.push(cleaned);
    }
  }

  // AskQuestion 规则：
  // - 若 AskQuestion / ask_reply 上方紧邻有效 AI 正文（同轮前驱非空 assistant，或位于轮首且上一轮以正文收尾），
  //   则该正文不得默认连上 Timeline（保持 final_prose），且该 ask_reply 当做独立新发内容不接入语义左轨；
  // - 若 AskQuestion / ask_reply 上方无正文（上面是工具/思考），则当做连贯内容接入语义左轨。
  const standaloneAskReplyIndices = new Set<number>();
  const questionAfterProseBarrierIndices = new Set<number>();
  let prevVisibleKind: 'none' | 'assistant' | 'other' = 'none';
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    if (seg.kind === 'assistant') {
      const cleaned = cleanedAssistantByIdx.get(i) ?? '';
      if (cleaned.trim().length > 0) {
        prevVisibleKind = 'assistant';
      }
      continue;
    }
    if (isAskReplySegment(seg)) {
      const precededByProse =
        prevVisibleKind === 'assistant' ||
        (prevVisibleKind === 'none' && Boolean(options.precededByAssistantProse));
      if (precededByProse) {
        standaloneAskReplyIndices.add(i);
      }
      prevVisibleKind = 'other';
      continue;
    }
    if (
      seg.kind === 'activity' &&
      seg.nodes.length > 0 &&
      isQuestionToolItem(seg.nodes[0]!) &&
      prevVisibleKind === 'assistant'
    ) {
      questionAfterProseBarrierIndices.add(i);
      prevVisibleKind = 'other';
      continue;
    }
    prevVisibleKind = 'other';
  }

  let hasChainNodeAfter = false;
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    const seg = segments[i]!;
    if (isSubTurnUserBarrier(seg) || standaloneAskReplyIndices.has(i)) {
      hasChainNodeAfter = false;
      continue;
    }
    if (questionAfterProseBarrierIndices.has(i)) {
      // 未被抑制的 AskQuestion 工具位于正文之后：绝不将上方正文默认拽入 Timeline
      hasChainNodeAfter = false;
      continue;
    }
    if (seg.kind === 'activity' || seg.kind === 'system') {
      hasChainNodeAfter = true;
      continue;
    }
    if (seg.kind === 'user' || seg.kind === 'steer' || seg.kind === 'follow_up') {
      // 非屏障 ask_reply（上方无正文）：连贯接入语义左轨
      hasChainNodeAfter = true;
      continue;
    }
    if (seg.kind === 'assistant') {
      const cleaned = cleanedAssistantByIdx.get(i) ?? '';
      if (cleaned.trim().length > 0 && !hasChainNodeAfter) {
        finalAssistantIndices.add(i);
      }
    }
  }

  let seenUserHead = false;
  const usedStableUserKeys = new Set<string>();
  const rawBlocks: TimelineRenderBlock[] = [];

  if (options.continuationMarker) {
    rawBlocks.push({
      kind: 'continuation_marker',
      key: `marker:${turn.turnId}:${options.continuationMarker.operationId}`,
      turnId: turn.turnId,
      marker: options.continuationMarker,
    });
  }

  const isStandaloneSlashTurn =
    turn.items.length > 0 && turn.items.every((item) => item.kind === 'slash');
  const unexpectedAbortReason =
    !options.isActiveTurn && !isStandaloneSlashTurn && turn.status === 'aborted'
      ? extractUnexpectedAbortErrorMessage(turn)
      : null;
  const willEmitTurnFailedNotice =
    !options.isActiveTurn &&
    !isStandaloneSlashTurn &&
    (turn.status === 'failed' || unexpectedAbortReason !== null);
  const normalizedTurnFailedMsg = willEmitTurnFailedNotice
    ? normalizeErrorComparisonText(
        turn.status === 'failed' ? turn.errorMessage : unexpectedAbortReason,
      )
    : '';
  const turnFailedReasonCode =
    willEmitTurnFailedNotice && turn.status === 'failed' ? (turn.errorReason ?? '').trim() : '';

  for (let segIdx = 0; segIdx < segments.length; segIdx += 1) {
    const seg = segments[segIdx]!;

    if (seg.kind === 'user') {
      const askReply = !seg.item.attachments?.length
        ? parseAskUserQuestionReplyMessage(stripContextDeltaForAskCheck(seg.item.text))
        : null;
      if (askReply) {
        const standalone = standaloneAskReplyIndices.has(segIdx);
        rawBlocks.push({
          kind: 'ask_reply',
          key: resolveStableUserBlockKey('ask-reply', turn.turnId, seg.item, usedStableUserKeys),
          turnId: turn.turnId,
          turn,
          item: seg.item,
          reply: askReply,
          rail: defaultRailMeta('lapis-solid', 'lapis', 11, 'text'),
          ...(standalone ? { standalone: true } : {}),
        });
        continue;
      }
      const isTurnHead = !seenUserHead;
      seenUserHead = true;
      rawBlocks.push({
        kind: 'user_message',
        key: resolveStableUserBlockKey('user', turn.turnId, seg.item, usedStableUserKeys),
        turnId: turn.turnId,
        turn,
        item: seg.item,
        isTurnHead,
      });
      continue;
    }

    if (seg.kind === 'quick_shell') {
      rawBlocks.push({
        kind: 'quick_shell_card',
        key: `qs-card:${seg.item.block.taskId || seg.item.id}`,
        turnId: turn.turnId,
        turn,
        item: seg.item,
      });
      continue;
    }

    if (seg.kind === 'steer' || seg.kind === 'follow_up') {
      const askReply = parseAskUserQuestionReplyMessage(seg.item.text);
      if (askReply) {
        const standalone = standaloneAskReplyIndices.has(segIdx);
        rawBlocks.push({
          kind: 'ask_reply',
          key: resolveStableUserBlockKey('ask-reply', turn.turnId, seg.item, usedStableUserKeys),
          turnId: turn.turnId,
          turn,
          item: seg.item,
          reply: askReply,
          rail: defaultRailMeta('lapis-solid', 'lapis', 11, 'text'),
          ...(standalone ? { standalone: true } : {}),
        });
        continue;
      }
      rawBlocks.push({
        kind: 'steer_or_followup',
        key: resolveStableUserBlockKey(seg.kind, turn.turnId, seg.item, usedStableUserKeys),
        turnId: turn.turnId,
        turn,
        item: seg.item,
        subKind: seg.kind,
      });
      continue;
    }

    if (seg.kind === 'assistant') {
      const cleanedText = cleanedAssistantByIdx.get(segIdx) ?? seg.item.text;
      if (!cleanedText.trim()) continue;

      // 统一使用 `assistant:<turnId>:<itemId>` 作为确定性 key：
      // 当流式结项文本后面突然接续工具时，React 复用同一 DOM 与 AssistantProse 实例，触发平滑右移 + 弹点 + 绘线而零闪烁。
      const stableAssistantKey = `assistant:${turn.turnId}:${seg.item.id}`;
      if (finalAssistantIndices.has(segIdx)) {
        rawBlocks.push({
          kind: 'final_prose',
          key: stableAssistantKey,
          turnId: turn.turnId,
          turn,
          item: seg.item,
          cleanedText,
        });
      } else {
        rawBlocks.push({
          kind: 'interim_prose',
          key: stableAssistantKey,
          turnId: turn.turnId,
          turn,
          item: seg.item,
          cleanedText,
          rail: defaultRailMeta('neutral-ring', 'neutral', 11, 'text'),
        });
      }
      continue;
    }

    if (seg.kind === 'activity') {
      const projection = activity.slices.get(seg.nodes)!;
      const visibleNodes = projection.nodes;
      const showToggle = projection.hidden > 0;
      if (!showToggle && visibleNodes.length === 0) continue;

      const isLastSegActive = Boolean(options.isActiveTurn && segIdx === segments.length - 1);
      const lastVisibleNode = visibleNodes[visibleNodes.length - 1];

      if (showToggle) {
        const hiddenNodes = seg.nodes.slice(0, projection.hidden);
        const useInlineVelvetHidden =
          hiddenNodes.length > 0 && hiddenNodes.length <= FLAT_TOOL_GROUP_STEP_THRESHOLD;
        // 采用内联 VelvetCollapse 时，下方保留的最近步骤（trailingNodes）始终以稳定 key 原位留在文档流中，
        // 展开/收起只在折叠头内部平滑伸缩，避免硬切突变并支持精确锁定下方可视化范围向上排布。
        const flatVisibleNodes = useInlineVelvetHidden
          ? seg.nodes.slice(projection.hidden)
          : visibleNodes;
        const flatOffset = useInlineVelvetHidden ? projection.hidden : projection.offset;

        // 半折叠头只代表折进去的步骤，最近仍在显示的工具自行呈现运行、审批与失败状态。
        const headRailInfo = classifyGroupHeadRail({
          nodes: hiddenNodes,
          hasPendingApproval: hiddenNodes.some(
            (node) => node.kind === 'tool_call' && Boolean(pendingApprovalToolIds?.has(node.toolCallId)),
          ),
          hasRunning: projection.running || (!projection.expanded && isLastSegActive &&
            projection.hidden === seg.nodes.length && hiddenNodes.at(-1)?.kind === 'thinking'),
          hasError: projection.failures > 0 || (!projection.expanded && hiddenNodes.some(
            (node) => node.kind === 'approval_resolved' && !isApprovalAllowed(node.decision),
          )),
        });
        const firstInnerNode = useInlineVelvetHidden ? hiddenNodes[0] : visibleNodes[0];
        const lastInnerNode = useInlineVelvetHidden
          ? hiddenNodes[hiddenNodes.length - 1]
          : lastVisibleNode;
        const firstInnerRail = firstInnerNode
          ? classifyActivityNodeRail(firstInnerNode, {
              isThinkingActive: isLastSegActive && firstInnerNode === lastVisibleNode,
              pendingApprovalToolIds,
            })
          : null;
        const lastInnerRail = lastInnerNode
          ? classifyActivityNodeRail(lastInnerNode, {
              isThinkingActive: isLastSegActive && lastInnerNode === lastVisibleNode,
              pendingApprovalToolIds,
            })
          : null;

        rawBlocks.push({
          kind: 'activity_segment_toggle',
          key: `toggle:${turn.turnId}:${seg.id}`,
          turnId: turn.turnId,
          turn,
          segmentId: seg.id,
          mode: options.mode,
          recentCount: options.recentCount,
          projection,
          allNodes: seg.nodes,
          rail: defaultRailMeta(headRailInfo.dotKind, headRailInfo.tone, 12, 'text'),
          neckToTone: firstInnerRail?.tone,
          tailBridgeFromTone: lastInnerRail?.tone,
          ...(useInlineVelvetHidden
            ? {
                inlineHiddenNodes: hiddenNodes,
                isLastActiveSegment: isLastSegActive,
              }
            : {}),
        });

        // 在段级控制头已接管的模式（collapsed 展开后 / recent）下，剩余单层步骤块直接平铺，不叠加二层「过程步骤」折叠头（BUG 0089）
        for (let i = 0; i < flatVisibleNodes.length; i += 1) {
          const node = flatVisibleNodes[i]!;
          const isThinkingActive = isLastSegActive && node === lastVisibleNode && node.kind === 'thinking';
          const isWaitingApproval =
            node.kind === 'tool_call' && Boolean(pendingApprovalToolIds?.has(node.toolCallId));
          const nodeRail = classifyActivityNodeRail(node, {
            isThinkingActive,
            pendingApprovalToolIds,
          });
          rawBlocks.push({
            kind: 'activity_step',
            key: `step:${turn.turnId}:${seg.id}:${node.id}`,
            turnId: turn.turnId,
            turn,
            segmentId: seg.id,
            node,
            stepIndex: flatOffset + i,
            isThinkingActive,
            isWaitingApproval,
            rail: defaultRailMeta(nodeRail.dotKind, nodeRail.tone, 11, 'text'),
          });
        }
        continue;
      }

      // `all` 展示模式：按连续常规节点分组，里程碑独立成块
      const partitioned = partitionActivityTimelineNodes(visibleNodes);
      let runningStepCursor = projection.offset;

      for (const part of partitioned) {
        if (part.kind === 'browser_group') {
          const isLiveTail = Boolean(
            isLastSegActive && part === partitioned[partitioned.length - 1],
          );
          const expanded = isLiveTail
            ? !collapsedGroups.has(part.id)
            : expandedBrowserGroups.has(part.id);
          const groupPendingApproval = part.nodes.some((n) =>
            Boolean(pendingApprovalToolIds?.has(n.toolCallId)),
          );
          const headRailInfo = classifyGroupHeadRail({
            nodes: part.nodes,
            hasPendingApproval: groupPendingApproval,
            hasRunning: part.hasRunning,
            hasError: part.hasError,
          });
          const resolvedHeadDot =
            headRailInfo.dotKind === 'bamboo-solid' ? 'lapis-solid' : headRailInfo.dotKind;
          const resolvedHeadTone =
            headRailInfo.tone === 'bamboo' ? 'lapis' : headRailInfo.tone;
          const firstChild = part.nodes[0]!;
          const lastChild = part.nodes[part.nodes.length - 1]!;
          const firstChildRail = classifyActivityNodeRail(firstChild, {
            pendingApprovalToolIds,
          });
          const lastChildRail = classifyActivityNodeRail(lastChild, {
            pendingApprovalToolIds,
          });

          rawBlocks.push({
            kind: 'browser_group',
            key: `browser-seq:${turn.turnId}:${seg.id}:${part.firstNodeId}`,
            turnId: turn.turnId,
            turn,
            segmentId: seg.id,
            group: part,
            expanded,
            isLiveTail,
            stepOffset: runningStepCursor,
            rail: defaultRailMeta(resolvedHeadDot, resolvedHeadTone, 12, 'text'),
            neckToTone: firstChildRail.tone,
            tailBridgeFromTone: lastChildRail.tone,
          });
          runningStepCursor += part.nodes.length;
          continue;
        }

        if (part.kind !== 'tool_group') {
          const node = part.node;
          const isThinkingActive = isLastSegActive && node === lastVisibleNode && node.kind === 'thinking';
          const isWaitingApproval =
            node.kind === 'tool_call' && Boolean(pendingApprovalToolIds?.has(node.toolCallId));
          const nodeRail = classifyActivityNodeRail(node, {
            isThinkingActive,
            pendingApprovalToolIds,
          });
          rawBlocks.push({
            kind: 'activity_step',
            key: `step:${turn.turnId}:${seg.id}:${node.id}`,
            turnId: turn.turnId,
            turn,
            segmentId: seg.id,
            node,
            stepIndex: runningStepCursor,
            isThinkingActive,
            isWaitingApproval,
            rail: defaultRailMeta(nodeRail.dotKind, nodeRail.tone, 11, 'text'),
          });
          runningStepCursor += 1;
          continue;
        }

        const groupPendingApproval = part.nodes.some(
          (n) => n.kind === 'tool_call' && Boolean(pendingApprovalToolIds?.has(n.toolCallId)),
        );
        const isLastPartitionInActiveSeg =
          isLastSegActive && part === partitioned[partitioned.length - 1];
        const groupHasActiveThinking =
          isLastPartitionInActiveSeg &&
          part.nodes[part.nodes.length - 1] === lastVisibleNode &&
          lastVisibleNode?.kind === 'thinking';
        const isGroupCollapsed = collapsedGroups.has(part.id);
        const headRailInfo = classifyGroupHeadRail({
          nodes: part.nodes,
          hasPendingApproval: groupPendingApproval,
          hasRunning: part.hasRunning || groupHasActiveThinking,
          hasError: part.hasError,
        });
        const firstChild = part.nodes[0]!;
        const lastChild = part.nodes[part.nodes.length - 1]!;
        const firstChildRail = classifyActivityNodeRail(firstChild, {
          isThinkingActive: isLastSegActive && firstChild === lastVisibleNode,
          pendingApprovalToolIds,
        });
        const lastChildRail = classifyActivityNodeRail(lastChild, {
          isThinkingActive: isLastSegActive && lastChild === lastVisibleNode,
          pendingApprovalToolIds,
        });

        // 子步骤 > 30 且处于展开态时：拍平为 group_header + 连续 activity_step 块进入单层虚拟化，零双层嵌套！
        if (!isGroupCollapsed && part.nodes.length > FLAT_TOOL_GROUP_STEP_THRESHOLD) {
          rawBlocks.push({
            kind: 'tool_group_header',
            key: `group-head:${turn.turnId}:${part.id}`,
            turnId: turn.turnId,
            turn,
            segmentId: seg.id,
            group: part,
            collapsed: false,
            sticky: !showToggle,
            rail: defaultRailMeta(headRailInfo.dotKind, headRailInfo.tone, 12, 'text'),
            neckToTone: firstChildRail.tone,
          });
          for (let j = 0; j < part.nodes.length; j += 1) {
            const child = part.nodes[j]!;
            const isThinkingActive = isLastSegActive && child === lastVisibleNode && child.kind === 'thinking';
            const isWaitingApproval =
              child.kind === 'tool_call' && Boolean(pendingApprovalToolIds?.has(child.toolCallId));
            const childRail = classifyActivityNodeRail(child, {
              isThinkingActive,
              pendingApprovalToolIds,
            });
            rawBlocks.push({
              kind: 'activity_step',
              key: `step:${turn.turnId}:${seg.id}:${child.id}`,
              turnId: turn.turnId,
              turn,
              segmentId: seg.id,
              node: child,
              stepIndex: runningStepCursor + j,
              isThinkingActive,
              isWaitingApproval,
              rail: defaultRailMeta(childRail.dotKind, childRail.tone, 11, 'text'),
              insideGroupId: part.id,
            });
          }
        } else {
          rawBlocks.push({
            kind: 'tool_group_inline',
            key: `group:${turn.turnId}:${part.id}`,
            turnId: turn.turnId,
            turn,
            segmentId: seg.id,
            group: part,
            collapsed: isGroupCollapsed,
            stepOffset: runningStepCursor,
            isLastActiveSegment: isLastPartitionInActiveSeg,
            rail: defaultRailMeta(headRailInfo.dotKind, headRailInfo.tone, 12, 'text'),
            neckToTone: firstChildRail.tone,
            tailBridgeFromTone: lastChildRail.tone,
          });
        }
        runningStepCursor += part.nodes.length;
      }
      continue;
    }

    if (seg.kind === 'slash') {
      rawBlocks.push({
        kind: 'slash_output',
        key: `slash:${turn.turnId}:${seg.item.id}`,
        turnId: turn.turnId,
        turn,
        item: seg.item,
      });
      continue;
    }

    // 若本轮收尾即将展示 turn_failed_notice，则跳过与该失败/意外中断卡片语义重复的 system_notice，避免同一轮双重报错。
    if (willEmitTurnFailedNotice) {
      const normalizedSysText = normalizeErrorComparisonText(seg.item.text);
      const isDuplicateAbortNotice =
        turn.status === 'aborted' &&
        (seg.item.noticeCode === 'turn_aborted' ||
          /^(?:轮次已中断|Turn interrupted)/i.test(seg.item.text.trim()) ||
          (seg.item.isError &&
            Boolean(normalizedTurnFailedMsg) &&
            normalizedSysText === normalizedTurnFailedMsg));
      const isDuplicateFailureNotice =
        turn.status === 'failed' &&
        Boolean(seg.item.isError) &&
        ((Boolean(turnFailedReasonCode) && seg.item.noticeCode === turnFailedReasonCode) ||
          (Boolean(normalizedTurnFailedMsg) && normalizedSysText === normalizedTurnFailedMsg));
      if (isDuplicateAbortNotice || isDuplicateFailureNotice) {
        continue;
      }
    }

    // system_notice：若本轮已有过程/中间回复且属于中断或错误收尾，挂入左轨以无色/朱砂实心点干净收尾
    const isAbortedOrTerminalInChain =
      turn.status === 'aborted' ||
      seg.item.isError ||
      seg.item.noticeCode === 'turn_aborted' ||
      /轮次已中断|Turn interrupted/i.test(seg.item.text);
    rawBlocks.push({
      kind: 'system_notice',
      key: `sys:${turn.turnId}:${seg.item.id}`,
      turnId: turn.turnId,
      turn,
      item: seg.item,
      ...(isAbortedOrTerminalInChain
        ? {
            rail: defaultRailMeta(
              seg.item.isError ? 'cinnabar-solid' : 'neutral-solid',
              seg.item.isError ? 'cinnabar' : 'neutral',
              11,
              'text',
            ),
          }
        : {}),
    });
  }

  if (willEmitTurnFailedNotice) {
    if (turn.status === 'failed') {
      rawBlocks.push({
        kind: 'turn_failed_notice',
        key: `turn-failed:${turn.turnId}`,
        turnId: turn.turnId,
        turn,
        errorMessage: turn.errorMessage?.trim() ?? '',
        ...(turn.errorReason ? { errorReason: turn.errorReason } : {}),
        ...(turn.errorMetadata ? { errorMetadata: turn.errorMetadata } : {}),
        undelivered: isUndeliveredFailedTurn(turn),
      });
    } else if (unexpectedAbortReason !== null) {
      rawBlocks.push({
        kind: 'turn_failed_notice',
        key: `turn-failed:${turn.turnId}`,
        turnId: turn.turnId,
        turn,
        errorMessage: unexpectedAbortReason,
        undelivered: isUndeliveredFailedTurn(turn),
        interrupted: true,
      });
    }
  }

  let lastContentBlock: TimelineRenderBlock | undefined;
  for (let i = rawBlocks.length - 1; i >= 0; i -= 1) {
    const candidate = rawBlocks[i]!;
    if (
      candidate.kind === 'continuation_marker' ||
      candidate.kind === 'turn_failed_notice' ||
      candidate.kind === 'turn_footer_actions'
    ) {
      continue;
    }
    lastContentBlock = candidate;
    break;
  }
  // 当本轮末尾没有结项正文（仍为可入链的过程节点）且紧接跨轮 ask_reply 时，
  // 上下两轮属于连贯过程流，绝不在中间插入复制/检查点底栏劈断语义竖线。
  const chainsContinuouslyIntoNextAskReply = Boolean(
    options.hasSubsequentAskReply &&
      lastContentBlock !== undefined &&
      isChainableBlock(lastContentBlock),
  );

  const assistantPlainText = assistantTexts.join('\n\n').trim();
  if (
    !options.isActiveTurn &&
    assistantPlainText.length > 0 &&
    !chainsContinuouslyIntoNextAskReply
  ) {
    rawBlocks.push({
      kind: 'turn_footer_actions',
      key: `footer:${turn.turnId}`,
      turnId: turn.turnId,
      turn,
      assistantPlainText,
    });
  }

  const attached = attachSemanticRailMeta(rawBlocks, {
    forceChainedForLiveTail: options.forceChainedForLiveTail,
    liveTailTone: options.liveTailTone,
    leadingChainTone: options.leadingChainTone,
    trailingChainTone: options.trailingChainTone,
  });

  if (!perTurn) {
    perTurn = new Map();
    turnBlockCache.set(turn, perTurn);
  }
  // 单轮缓存槽上限保护，防止极端场景下用户高频切换展开状态造成 Map 增长
  if (perTurn.size >= 8) {
    perTurn.clear();
  }
  perTurn.set(cacheKey, attached);
  return attached;
}

function extractUnexpectedAbortErrorMessage(turn: TimelineTurn): string | null {
  const direct = (turn.errorMessage ?? '').trim();
  let candidate = direct;
  if (!candidate) {
    for (let i = turn.items.length - 1; i >= 0; i -= 1) {
      const item = turn.items[i];
      if (item.kind !== 'system') continue;
      const text = item.text.trim();
      if (item.isError && text) {
        candidate = text;
        break;
      }
      if (item.noticeCode === 'turn_aborted' && item.noticeParams?.reason?.trim()) {
        candidate = item.noticeParams.reason.trim();
        break;
      }
      const match = /^(?:轮次已中断|Turn interrupted)\s*[（(]([^）)]+)[）)]/.exec(text);
      if (match?.[1]?.trim()) {
        candidate = match[1].trim();
        break;
      }
    }
  }
  if (!candidate) {
    return null;
  }
  // 用户主动停止/取消回合属于正常操作，不弹出异常重试卡片。
  if (
    /^(?:user_requested|user_abort|user_cancel|cancelled_by_user|canceled_by_user|manual|client_abort|stop_requested)$/i.test(
      candidate,
    ) ||
    /用户主动|用户取消|用户中止|手动停止|手动中断/.test(candidate)
  ) {
    return null;
  }
  return candidate;
}

function estimateProseBlockHeight(text: string, minPx: number, maxPx: number, paddingPx: number): number {
  const len = text.length;
  if (len === 0) return minPx;
  let explicitLines = 1;
  let fenceMarkers = 0;
  for (let i = 0; i < len; i += 1) {
    const ch = text.charCodeAt(i);
    if (ch === 10) {
      explicitLines += 1;
    } else if (ch === 96 && text.charCodeAt(i + 1) === 96 && text.charCodeAt(i + 2) === 96) {
      fenceMarkers += 1;
      i += 2;
    }
  }
  const wrappedLines = Math.max(explicitLines, Math.ceil(len / 44));
  const codeBlockAllowance = Math.floor(fenceMarkers / 2) * 44;
  return Math.min(maxPx, Math.max(minPx, wrappedLines * 24 + codeBlockAllowance + paddingPx));
}

/**
 * 为 {@link TimelineHeightIndex} 提供贴合块类型的初始估高（px），降低长会话首次定位偏移。
 *
 * @remarks
 * BUG 0207 (P0-B)：长分析正文/代码块/表格回复静态估高须计入换行与围栏密度并放宽封顶，
 * 避免末尾块真实高度大幅高于估高导致虚拟视口置底瞬时越界。
 */
export function estimateTimelineBlockHeight(block: TimelineRenderBlock): number {
  switch (block.kind) {
    case 'continuation_marker':
      return 48;
    case 'user_message':
      return 74;
    case 'quick_shell_card': {
      const isRunning = block.item.block.status === 'TASK_STATUS_RUNNING';
      const hasPreview = Boolean(
        block.item.block.outputPreview.trim() || block.item.block.binaryOmitted,
      );
      return isRunning || hasPreview ? 308 : 92;
    }
    case 'ask_reply':
      return 76;
    case 'steer_or_followup':
      return 64;
    case 'interim_prose':
      return estimateProseBlockHeight(block.cleanedText, 44, 1200, 20);
    case 'final_prose':
      return estimateProseBlockHeight(block.cleanedText, 48, 1800, 24);
    case 'activity_segment_toggle':
      return block.projection.expanded && block.inlineHiddenNodes?.length
        ? 30 + block.inlineHiddenNodes.length * 28
        : 30;
    case 'tool_group_header':
      return 30;
    case 'tool_group_inline':
      return block.collapsed ? 30 : 30 + block.group.nodes.length * 28;
    case 'browser_group':
      return block.expanded ? 30 + block.group.nodes.length * 28 : 30;
    case 'activity_step':
      return 28;
    case 'slash_output':
      return 84;
    case 'system_notice':
      return 28;
    case 'turn_failed_notice':
      return 64;
    case 'turn_footer_actions':
      return 36;
  }
}

/**
 * `[Renderer]` 幽篁桌面端无气泡对话时间轴、语义左轨单层流式虚拟化、原生强类型工具卡片、节点保活与子代理回溯模块。
 *
 * @remarks
 * 本模块运行于 `[Renderer]` 渲染进程，承载会话详情主对话区、实时活动心跳、渠道切换接续、
 * 原生第一方工具卡片族与子代理回溯渲染。
 * 对应设计与规范见 `spec/0007`、`spec/0008`、`spec/0020`、`design/0006`（§5.2 动效预算）、
 * `design/0007`、`design/0019`、`design/0022`、`design/0023`、`design/0050`（跨渠道接续分隔行）、
 * `design/0052`（语义左轨与单层文档流虚拟化）、`design/0067`（对话回顾与下一步推荐）、
 * `design/0075`（任务计划进度胶囊）、`design/0086`（用户消息气泡上方媒体堆叠与 Quick Look）、
 * `design/0093`（幽篁内置工具强类型卡片族）与 `design/0094`（节点级 Daemon 保活监控与会话活跃态解耦）；
 * 性能与渲染热点防线见 `incidents/0015`、`incidents/0016` 与 `incidents/0017`。
 *
 * @packageDocumentation
 */

export {
  ActiveTurnTail,
  type ActiveTurnTailProps,
} from './ActiveTurnTail';
export {
  ActivityTimeline,
  MAX_ANIMATED_STEPS_PER_BATCH,
  TIMELINE_STAGGER_STEP_MS,
  isMilestoneNativeToolNode,
  isRoutineBrowserNode,
  partitionActivityTimelineNodes,
  type ActivityTimelineBrowserGroupSegment,
  type ActivityTimelineNode,
  type ActivityTimelineProps,
  type ActivityTimelineSegment,
  type ActivityTimelineSingleSegment,
  type ActivityTimelineToolGroupSegment,
  type ThinkingTimelineItem,
} from './ActivityTimeline';
export {
  BrowserSequenceGroup,
  BrowserToolCard,
  ComputerToolCard,
  GenericNativeToolCard,
  NativeToolStepCard,
  resolveBrowserActionI18nKey,
  shouldRenderNativeToolCard,
  type BrowserSequenceGroupProps,
  type BrowserSequenceSegment,
  type BrowserToolCardProps,
  type ComputerToolCardProps,
  type GenericNativeToolCardProps,
  type NativeToolStepCardProps,
} from './native-tools';
export {
  AssistantProse,
  type AssistantProseProps,
} from './AssistantProse';
export {
  BootstrapTimeline,
  resolveBootstrapStepCopy,
  sanitizeBootstrapCopyText,
  type BootstrapTimelineProps,
} from './BootstrapTimeline';
export {
  ChatTimeline,
  VIRTUALIZATION_ITEM_THRESHOLD,
  type ChatTimelineProps,
} from './ChatTimeline';
export {
  FlowTimelineViewport,
  TIMELINE_RIM_PSEUDO_PLACEHOLDER_CLASS,
  type FlowTimelineViewportHandle,
  type FlowTimelineViewportProps,
} from './FlowTimelineViewport';
export {
  FlowTimelineBlockView,
  type FlowTimelineBlockViewProps,
} from './FlowTimelineBlockView';
export {
  FLOW_VIRTUAL_THRESHOLD,
  FLAT_TOOL_GROUP_STEP_THRESHOLD,
  attachSemanticRailMeta,
  classifyActivityNodeRail,
  classifyGroupHeadRail,
  estimateTimelineBlockHeight,
  flattenTurnToBlocks,
  groupTurnSegments,
  type FlattenTurnOptions,
  type TimelineRenderBlock,
  type TurnSegment,
} from './timelineBlocks';
export {
  ContinuationMarkerRow,
  resolveContinuationChannelLabel,
  type ContinuationMarkerRowProps,
} from './ContinuationMarkerRow';
export {
  DiffFlipCounter,
  type DiffFlipCounterProps,
} from './DiffFlipCounter';
export {
  ContextStripPlanPill,
  DockedPlanRimBar,
  FloatingPlanListContent,
  FloatingPlanPill,
  extractSessionPlanEntries,
  mapServerPlanToFloatingEntries,
  selectPrimaryChecklistPlan,
  type ContextStripPlanPillProps,
  type DockedPlanRimBarProps,
  type FloatingPlanEntry,
  type FloatingPlanEntryStatus,
  type FloatingPlanListContentProps,
  type FloatingPlanPillProps,
  type MappedFloatingPlan,
} from './FloatingPlanPill';
export {
  GitTimelineItem,
  type GitTimelineItemProps,
} from './GitTimelineItem';
export {
  LiveActivitySvg,
  type LiveActivitySvgProps,
} from './LiveActivitySvg';
export {
  MessageTurn,
  parseContextDeltaPrefix,
  type MessageTurnProps,
  type ParsedContextDeltaPrefix,
} from './MessageTurn';
export {
  FALLBACK_EXPANDED_QUEUE_RIM_OVERHANG_PX,
  FALLBACK_SINGLE_COLLAPSED_RIM_OVERHANG_PX,
  FALLBACK_STACKED_COLLAPSED_RIM_OVERHANG_PX,
  MAX_SCROLL_TO_BOTTOM_RIM_OFFSET_PX,
  RIM_AUTO_COLLAPSE_MIN_WHEEL_DELTA_PX,
  RIM_WHEEL_BOTTOM_TOLERANCE_PX,
  estimateFallbackFloatingRimOverhangPx,
  resolveEffectiveRimBottomOffsetPx,
  shouldAutoCollapseRimOnWheel,
  type FloatingRimPresenceSummary,
  type RimWheelCollapseInput,
} from './rimScrollPolicy';
export {
  SessionChatPage,
  buildPendingAuthSnapshot,
  resolveLastTurnTerminalStatus,
  type PendingAuthSubmissionSnapshot,
  type SessionAuthPromptState,
  type SessionChatPageProps,
} from './SessionChatPage';
export {
  SessionRecapBar,
  buildSessionRecapIdentityKey,
  computeRecapExitCompensateYPx,
  hasSessionRecapContent,
  shouldShowTimelineSessionRecap,
  type RecapExitCompensateYInput,
  type SessionRecapBarProps,
  type TimelineSessionRecapVisibility,
  type TimelineSessionRecapVisibilityInput,
} from './SessionRecapBar';
export {
  TimelineHoverPlateHost,
  TIMELINE_HOVER_CONTINUOUS_MAX_GAP_PX,
  TIMELINE_HOVER_GAP_GRACE_MS,
  TIMELINE_HOVER_ROW_SELECTOR,
  shouldGlideBetweenTimelineRows,
  type TimelineHoverPlateHostProps,
  type VerticalBounds,
} from './TimelineHoverPlateHost';
export {
  SubagentConversationView,
  type SubagentConversationViewProps,
} from './SubagentConversationView';
export {
  useLiveTurnClock,
  type LiveTurnClockState,
} from './useLiveTurnClock';
export {
  WorkRimBar,
  type WorkRimBarProps,
} from './WorkRimBar';
export {
  TIMELINE_MAX_DELAY_MS,
  TimelineStep,
  extractPatchFromToolCall,
  isCompactToolCall,
  useTimelineEnterMotion,
  type TimelineEnterMotionResult,
  type TimelineStepItem,
  type TimelineStepProps,
} from './TimelineStep';

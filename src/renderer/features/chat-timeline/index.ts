/**
 * `[Renderer]` 幽篁桌面端无气泡对话时间轴、顶部悬浮计划胶囊、流式模糊正文与工具活动渲染模块。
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
  partitionActivityTimelineNodes,
  type ActivityTimelineNode,
  type ActivityTimelineProps,
  type ActivityTimelineSegment,
  type ActivityTimelineSingleSegment,
  type ActivityTimelineToolGroupSegment,
  type ThinkingTimelineItem,
} from './ActivityTimeline';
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
  DiffFlipCounter,
  type DiffFlipCounterProps,
} from './DiffFlipCounter';
export {
  DockedPlanRimBar,
  FloatingPlanListContent,
  FloatingPlanPill,
  extractSessionPlanEntries,
  type DockedPlanRimBarProps,
  type FloatingPlanEntry,
  type FloatingPlanEntryStatus,
  type FloatingPlanListContentProps,
  type FloatingPlanPillProps,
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
  LivingHeartbeatCard,
  type LivingHeartbeatCardProps,
} from './LivingHeartbeatCard';
export {
  MessageTurn,
  parseContextDeltaPrefix,
  type MessageTurnProps,
  type ParsedContextDeltaPrefix,
} from './MessageTurn';
export {
  SessionChatPage,
  buildPendingAuthSnapshot,
  resolveLastTurnTerminalStatus,
  type PendingAuthSubmissionSnapshot,
  type SessionAuthPromptState,
  type SessionChatPageProps,
} from './SessionChatPage';
export {
  TelemetryCapsule,
  type TelemetryCapsuleProps,
} from './TelemetryCapsule';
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

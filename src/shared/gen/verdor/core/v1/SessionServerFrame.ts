// Original file: proto/verdor/core/v1/session.proto

import type { WatchAttachedEvent as _verdor_core_v1_WatchAttachedEvent, WatchAttachedEvent__Output as _verdor_core_v1_WatchAttachedEvent__Output } from '../../../verdor/core/v1/WatchAttachedEvent';
import type { SessionHeartbeatEvent as _verdor_core_v1_SessionHeartbeatEvent, SessionHeartbeatEvent__Output as _verdor_core_v1_SessionHeartbeatEvent__Output } from '../../../verdor/core/v1/SessionHeartbeatEvent';
import type { StreamGapEvent as _verdor_core_v1_StreamGapEvent, StreamGapEvent__Output as _verdor_core_v1_StreamGapEvent__Output } from '../../../verdor/core/v1/StreamGapEvent';
import type { UserTurnCommittedEvent as _verdor_core_v1_UserTurnCommittedEvent, UserTurnCommittedEvent__Output as _verdor_core_v1_UserTurnCommittedEvent__Output } from '../../../verdor/core/v1/UserTurnCommittedEvent';
import type { SteerCommittedEvent as _verdor_core_v1_SteerCommittedEvent, SteerCommittedEvent__Output as _verdor_core_v1_SteerCommittedEvent__Output } from '../../../verdor/core/v1/SteerCommittedEvent';
import type { FollowUpCommittedEvent as _verdor_core_v1_FollowUpCommittedEvent, FollowUpCommittedEvent__Output as _verdor_core_v1_FollowUpCommittedEvent__Output } from '../../../verdor/core/v1/FollowUpCommittedEvent';
import type { TurnAbortedEvent as _verdor_core_v1_TurnAbortedEvent, TurnAbortedEvent__Output as _verdor_core_v1_TurnAbortedEvent__Output } from '../../../verdor/core/v1/TurnAbortedEvent';
import type { TextDeltaEvent as _verdor_core_v1_TextDeltaEvent, TextDeltaEvent__Output as _verdor_core_v1_TextDeltaEvent__Output } from '../../../verdor/core/v1/TextDeltaEvent';
import type { ThinkingDeltaEvent as _verdor_core_v1_ThinkingDeltaEvent, ThinkingDeltaEvent__Output as _verdor_core_v1_ThinkingDeltaEvent__Output } from '../../../verdor/core/v1/ThinkingDeltaEvent';
import type { ToolCallStartedEvent as _verdor_core_v1_ToolCallStartedEvent, ToolCallStartedEvent__Output as _verdor_core_v1_ToolCallStartedEvent__Output } from '../../../verdor/core/v1/ToolCallStartedEvent';
import type { ToolCallDeltaEvent as _verdor_core_v1_ToolCallDeltaEvent, ToolCallDeltaEvent__Output as _verdor_core_v1_ToolCallDeltaEvent__Output } from '../../../verdor/core/v1/ToolCallDeltaEvent';
import type { ToolCallCompletedEvent as _verdor_core_v1_ToolCallCompletedEvent, ToolCallCompletedEvent__Output as _verdor_core_v1_ToolCallCompletedEvent__Output } from '../../../verdor/core/v1/ToolCallCompletedEvent';
import type { ApprovalRequestedEvent as _verdor_core_v1_ApprovalRequestedEvent, ApprovalRequestedEvent__Output as _verdor_core_v1_ApprovalRequestedEvent__Output } from '../../../verdor/core/v1/ApprovalRequestedEvent';
import type { ApprovalResolvedEvent as _verdor_core_v1_ApprovalResolvedEvent, ApprovalResolvedEvent__Output as _verdor_core_v1_ApprovalResolvedEvent__Output } from '../../../verdor/core/v1/ApprovalResolvedEvent';
import type { UsageUpdatedEvent as _verdor_core_v1_UsageUpdatedEvent, UsageUpdatedEvent__Output as _verdor_core_v1_UsageUpdatedEvent__Output } from '../../../verdor/core/v1/UsageUpdatedEvent';
import type { TurnSettledEvent as _verdor_core_v1_TurnSettledEvent, TurnSettledEvent__Output as _verdor_core_v1_TurnSettledEvent__Output } from '../../../verdor/core/v1/TurnSettledEvent';
import type { SlashCommandOutputEvent as _verdor_core_v1_SlashCommandOutputEvent, SlashCommandOutputEvent__Output as _verdor_core_v1_SlashCommandOutputEvent__Output } from '../../../verdor/core/v1/SlashCommandOutputEvent';
import type { SystemNoticeEvent as _verdor_core_v1_SystemNoticeEvent, SystemNoticeEvent__Output as _verdor_core_v1_SystemNoticeEvent__Output } from '../../../verdor/core/v1/SystemNoticeEvent';
import type { ConfigOptionsUpdatedEvent as _verdor_core_v1_ConfigOptionsUpdatedEvent, ConfigOptionsUpdatedEvent__Output as _verdor_core_v1_ConfigOptionsUpdatedEvent__Output } from '../../../verdor/core/v1/ConfigOptionsUpdatedEvent';
import type { QueueUpdatedEvent as _verdor_core_v1_QueueUpdatedEvent, QueueUpdatedEvent__Output as _verdor_core_v1_QueueUpdatedEvent__Output } from '../../../verdor/core/v1/QueueUpdatedEvent';
import type { Long } from '@grpc/proto-loader';

export interface SessionServerFrame {
  'sessionId'?: (string);
  'seq'?: (number | string | Long);
  'timestampUnixMs'?: (number | string | Long);
  'turnId'?: (string);
  'watchAttached'?: (_verdor_core_v1_WatchAttachedEvent | null);
  'heartbeat'?: (_verdor_core_v1_SessionHeartbeatEvent | null);
  'streamGap'?: (_verdor_core_v1_StreamGapEvent | null);
  'userTurnCommitted'?: (_verdor_core_v1_UserTurnCommittedEvent | null);
  'steerCommitted'?: (_verdor_core_v1_SteerCommittedEvent | null);
  'followUpCommitted'?: (_verdor_core_v1_FollowUpCommittedEvent | null);
  'turnAborted'?: (_verdor_core_v1_TurnAbortedEvent | null);
  'textDelta'?: (_verdor_core_v1_TextDeltaEvent | null);
  'thinkingDelta'?: (_verdor_core_v1_ThinkingDeltaEvent | null);
  'toolCallStarted'?: (_verdor_core_v1_ToolCallStartedEvent | null);
  'toolCallDelta'?: (_verdor_core_v1_ToolCallDeltaEvent | null);
  'toolCallCompleted'?: (_verdor_core_v1_ToolCallCompletedEvent | null);
  'approvalRequested'?: (_verdor_core_v1_ApprovalRequestedEvent | null);
  'approvalResolved'?: (_verdor_core_v1_ApprovalResolvedEvent | null);
  'usageUpdated'?: (_verdor_core_v1_UsageUpdatedEvent | null);
  'turnSettled'?: (_verdor_core_v1_TurnSettledEvent | null);
  'slashCommandOutput'?: (_verdor_core_v1_SlashCommandOutputEvent | null);
  'systemNotice'?: (_verdor_core_v1_SystemNoticeEvent | null);
  'configOptionsUpdated'?: (_verdor_core_v1_ConfigOptionsUpdatedEvent | null);
  'queueUpdated'?: (_verdor_core_v1_QueueUpdatedEvent | null);
  'event'?: "watchAttached"|"heartbeat"|"streamGap"|"userTurnCommitted"|"steerCommitted"|"followUpCommitted"|"turnAborted"|"textDelta"|"thinkingDelta"|"toolCallStarted"|"toolCallDelta"|"toolCallCompleted"|"approvalRequested"|"approvalResolved"|"usageUpdated"|"turnSettled"|"slashCommandOutput"|"systemNotice"|"configOptionsUpdated"|"queueUpdated";
}

export interface SessionServerFrame__Output {
  'sessionId': (string);
  'seq': (string);
  'timestampUnixMs': (string);
  'turnId': (string);
  'watchAttached'?: (_verdor_core_v1_WatchAttachedEvent__Output | null);
  'heartbeat'?: (_verdor_core_v1_SessionHeartbeatEvent__Output | null);
  'streamGap'?: (_verdor_core_v1_StreamGapEvent__Output | null);
  'userTurnCommitted'?: (_verdor_core_v1_UserTurnCommittedEvent__Output | null);
  'steerCommitted'?: (_verdor_core_v1_SteerCommittedEvent__Output | null);
  'followUpCommitted'?: (_verdor_core_v1_FollowUpCommittedEvent__Output | null);
  'turnAborted'?: (_verdor_core_v1_TurnAbortedEvent__Output | null);
  'textDelta'?: (_verdor_core_v1_TextDeltaEvent__Output | null);
  'thinkingDelta'?: (_verdor_core_v1_ThinkingDeltaEvent__Output | null);
  'toolCallStarted'?: (_verdor_core_v1_ToolCallStartedEvent__Output | null);
  'toolCallDelta'?: (_verdor_core_v1_ToolCallDeltaEvent__Output | null);
  'toolCallCompleted'?: (_verdor_core_v1_ToolCallCompletedEvent__Output | null);
  'approvalRequested'?: (_verdor_core_v1_ApprovalRequestedEvent__Output | null);
  'approvalResolved'?: (_verdor_core_v1_ApprovalResolvedEvent__Output | null);
  'usageUpdated'?: (_verdor_core_v1_UsageUpdatedEvent__Output | null);
  'turnSettled'?: (_verdor_core_v1_TurnSettledEvent__Output | null);
  'slashCommandOutput'?: (_verdor_core_v1_SlashCommandOutputEvent__Output | null);
  'systemNotice'?: (_verdor_core_v1_SystemNoticeEvent__Output | null);
  'configOptionsUpdated'?: (_verdor_core_v1_ConfigOptionsUpdatedEvent__Output | null);
  'queueUpdated'?: (_verdor_core_v1_QueueUpdatedEvent__Output | null);
  'event'?: "watchAttached"|"heartbeat"|"streamGap"|"userTurnCommitted"|"steerCommitted"|"followUpCommitted"|"turnAborted"|"textDelta"|"thinkingDelta"|"toolCallStarted"|"toolCallDelta"|"toolCallCompleted"|"approvalRequested"|"approvalResolved"|"usageUpdated"|"turnSettled"|"slashCommandOutput"|"systemNotice"|"configOptionsUpdated"|"queueUpdated";
}

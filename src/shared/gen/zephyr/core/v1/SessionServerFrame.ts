// Original file: proto/zephyr/core/v1/session.proto

import type { WatchAttachedEvent as _zephyr_core_v1_WatchAttachedEvent, WatchAttachedEvent__Output as _zephyr_core_v1_WatchAttachedEvent__Output } from '../../../zephyr/core/v1/WatchAttachedEvent';
import type { SessionHeartbeatEvent as _zephyr_core_v1_SessionHeartbeatEvent, SessionHeartbeatEvent__Output as _zephyr_core_v1_SessionHeartbeatEvent__Output } from '../../../zephyr/core/v1/SessionHeartbeatEvent';
import type { StreamGapEvent as _zephyr_core_v1_StreamGapEvent, StreamGapEvent__Output as _zephyr_core_v1_StreamGapEvent__Output } from '../../../zephyr/core/v1/StreamGapEvent';
import type { UserTurnCommittedEvent as _zephyr_core_v1_UserTurnCommittedEvent, UserTurnCommittedEvent__Output as _zephyr_core_v1_UserTurnCommittedEvent__Output } from '../../../zephyr/core/v1/UserTurnCommittedEvent';
import type { SteerCommittedEvent as _zephyr_core_v1_SteerCommittedEvent, SteerCommittedEvent__Output as _zephyr_core_v1_SteerCommittedEvent__Output } from '../../../zephyr/core/v1/SteerCommittedEvent';
import type { FollowUpCommittedEvent as _zephyr_core_v1_FollowUpCommittedEvent, FollowUpCommittedEvent__Output as _zephyr_core_v1_FollowUpCommittedEvent__Output } from '../../../zephyr/core/v1/FollowUpCommittedEvent';
import type { TurnAbortedEvent as _zephyr_core_v1_TurnAbortedEvent, TurnAbortedEvent__Output as _zephyr_core_v1_TurnAbortedEvent__Output } from '../../../zephyr/core/v1/TurnAbortedEvent';
import type { TextDeltaEvent as _zephyr_core_v1_TextDeltaEvent, TextDeltaEvent__Output as _zephyr_core_v1_TextDeltaEvent__Output } from '../../../zephyr/core/v1/TextDeltaEvent';
import type { ThinkingDeltaEvent as _zephyr_core_v1_ThinkingDeltaEvent, ThinkingDeltaEvent__Output as _zephyr_core_v1_ThinkingDeltaEvent__Output } from '../../../zephyr/core/v1/ThinkingDeltaEvent';
import type { ToolCallStartedEvent as _zephyr_core_v1_ToolCallStartedEvent, ToolCallStartedEvent__Output as _zephyr_core_v1_ToolCallStartedEvent__Output } from '../../../zephyr/core/v1/ToolCallStartedEvent';
import type { ToolCallDeltaEvent as _zephyr_core_v1_ToolCallDeltaEvent, ToolCallDeltaEvent__Output as _zephyr_core_v1_ToolCallDeltaEvent__Output } from '../../../zephyr/core/v1/ToolCallDeltaEvent';
import type { ToolCallCompletedEvent as _zephyr_core_v1_ToolCallCompletedEvent, ToolCallCompletedEvent__Output as _zephyr_core_v1_ToolCallCompletedEvent__Output } from '../../../zephyr/core/v1/ToolCallCompletedEvent';
import type { ApprovalRequestedEvent as _zephyr_core_v1_ApprovalRequestedEvent, ApprovalRequestedEvent__Output as _zephyr_core_v1_ApprovalRequestedEvent__Output } from '../../../zephyr/core/v1/ApprovalRequestedEvent';
import type { ApprovalResolvedEvent as _zephyr_core_v1_ApprovalResolvedEvent, ApprovalResolvedEvent__Output as _zephyr_core_v1_ApprovalResolvedEvent__Output } from '../../../zephyr/core/v1/ApprovalResolvedEvent';
import type { UsageUpdatedEvent as _zephyr_core_v1_UsageUpdatedEvent, UsageUpdatedEvent__Output as _zephyr_core_v1_UsageUpdatedEvent__Output } from '../../../zephyr/core/v1/UsageUpdatedEvent';
import type { TurnSettledEvent as _zephyr_core_v1_TurnSettledEvent, TurnSettledEvent__Output as _zephyr_core_v1_TurnSettledEvent__Output } from '../../../zephyr/core/v1/TurnSettledEvent';
import type { SlashCommandOutputEvent as _zephyr_core_v1_SlashCommandOutputEvent, SlashCommandOutputEvent__Output as _zephyr_core_v1_SlashCommandOutputEvent__Output } from '../../../zephyr/core/v1/SlashCommandOutputEvent';
import type { SystemNoticeEvent as _zephyr_core_v1_SystemNoticeEvent, SystemNoticeEvent__Output as _zephyr_core_v1_SystemNoticeEvent__Output } from '../../../zephyr/core/v1/SystemNoticeEvent';
import type { Long } from '@grpc/proto-loader';

export interface SessionServerFrame {
  'sessionId'?: (string);
  'seq'?: (number | string | Long);
  'timestampUnixMs'?: (number | string | Long);
  'turnId'?: (string);
  'watchAttached'?: (_zephyr_core_v1_WatchAttachedEvent | null);
  'heartbeat'?: (_zephyr_core_v1_SessionHeartbeatEvent | null);
  'streamGap'?: (_zephyr_core_v1_StreamGapEvent | null);
  'userTurnCommitted'?: (_zephyr_core_v1_UserTurnCommittedEvent | null);
  'steerCommitted'?: (_zephyr_core_v1_SteerCommittedEvent | null);
  'followUpCommitted'?: (_zephyr_core_v1_FollowUpCommittedEvent | null);
  'turnAborted'?: (_zephyr_core_v1_TurnAbortedEvent | null);
  'textDelta'?: (_zephyr_core_v1_TextDeltaEvent | null);
  'thinkingDelta'?: (_zephyr_core_v1_ThinkingDeltaEvent | null);
  'toolCallStarted'?: (_zephyr_core_v1_ToolCallStartedEvent | null);
  'toolCallDelta'?: (_zephyr_core_v1_ToolCallDeltaEvent | null);
  'toolCallCompleted'?: (_zephyr_core_v1_ToolCallCompletedEvent | null);
  'approvalRequested'?: (_zephyr_core_v1_ApprovalRequestedEvent | null);
  'approvalResolved'?: (_zephyr_core_v1_ApprovalResolvedEvent | null);
  'usageUpdated'?: (_zephyr_core_v1_UsageUpdatedEvent | null);
  'turnSettled'?: (_zephyr_core_v1_TurnSettledEvent | null);
  'slashCommandOutput'?: (_zephyr_core_v1_SlashCommandOutputEvent | null);
  'systemNotice'?: (_zephyr_core_v1_SystemNoticeEvent | null);
  'event'?: "watchAttached"|"heartbeat"|"streamGap"|"userTurnCommitted"|"steerCommitted"|"followUpCommitted"|"turnAborted"|"textDelta"|"thinkingDelta"|"toolCallStarted"|"toolCallDelta"|"toolCallCompleted"|"approvalRequested"|"approvalResolved"|"usageUpdated"|"turnSettled"|"slashCommandOutput"|"systemNotice";
}

export interface SessionServerFrame__Output {
  'sessionId': (string);
  'seq': (string);
  'timestampUnixMs': (string);
  'turnId': (string);
  'watchAttached'?: (_zephyr_core_v1_WatchAttachedEvent__Output | null);
  'heartbeat'?: (_zephyr_core_v1_SessionHeartbeatEvent__Output | null);
  'streamGap'?: (_zephyr_core_v1_StreamGapEvent__Output | null);
  'userTurnCommitted'?: (_zephyr_core_v1_UserTurnCommittedEvent__Output | null);
  'steerCommitted'?: (_zephyr_core_v1_SteerCommittedEvent__Output | null);
  'followUpCommitted'?: (_zephyr_core_v1_FollowUpCommittedEvent__Output | null);
  'turnAborted'?: (_zephyr_core_v1_TurnAbortedEvent__Output | null);
  'textDelta'?: (_zephyr_core_v1_TextDeltaEvent__Output | null);
  'thinkingDelta'?: (_zephyr_core_v1_ThinkingDeltaEvent__Output | null);
  'toolCallStarted'?: (_zephyr_core_v1_ToolCallStartedEvent__Output | null);
  'toolCallDelta'?: (_zephyr_core_v1_ToolCallDeltaEvent__Output | null);
  'toolCallCompleted'?: (_zephyr_core_v1_ToolCallCompletedEvent__Output | null);
  'approvalRequested'?: (_zephyr_core_v1_ApprovalRequestedEvent__Output | null);
  'approvalResolved'?: (_zephyr_core_v1_ApprovalResolvedEvent__Output | null);
  'usageUpdated'?: (_zephyr_core_v1_UsageUpdatedEvent__Output | null);
  'turnSettled'?: (_zephyr_core_v1_TurnSettledEvent__Output | null);
  'slashCommandOutput'?: (_zephyr_core_v1_SlashCommandOutputEvent__Output | null);
  'systemNotice'?: (_zephyr_core_v1_SystemNoticeEvent__Output | null);
  'event'?: "watchAttached"|"heartbeat"|"streamGap"|"userTurnCommitted"|"steerCommitted"|"followUpCommitted"|"turnAborted"|"textDelta"|"thinkingDelta"|"toolCallStarted"|"toolCallDelta"|"toolCallCompleted"|"approvalRequested"|"approvalResolved"|"usageUpdated"|"turnSettled"|"slashCommandOutput"|"systemNotice";
}

// Original file: proto/verdor/core/v1/session.proto

import type { SessionSummary as _verdor_core_v1_SessionSummary, SessionSummary__Output as _verdor_core_v1_SessionSummary__Output } from '../../../verdor/core/v1/SessionSummary';
import type { StoredMessage as _verdor_core_v1_StoredMessage, StoredMessage__Output as _verdor_core_v1_StoredMessage__Output } from '../../../verdor/core/v1/StoredMessage';
import type { PendingApproval as _verdor_core_v1_PendingApproval, PendingApproval__Output as _verdor_core_v1_PendingApproval__Output } from '../../../verdor/core/v1/PendingApproval';
import type { SessionServerFrame as _verdor_core_v1_SessionServerFrame, SessionServerFrame__Output as _verdor_core_v1_SessionServerFrame__Output } from '../../../verdor/core/v1/SessionServerFrame';
import type { ExternalSubagentSnapshot as _verdor_core_v1_ExternalSubagentSnapshot, ExternalSubagentSnapshot__Output as _verdor_core_v1_ExternalSubagentSnapshot__Output } from '../../../verdor/core/v1/ExternalSubagentSnapshot';
import type { SlashCommandInfo as _verdor_core_v1_SlashCommandInfo, SlashCommandInfo__Output as _verdor_core_v1_SlashCommandInfo__Output } from '../../../verdor/core/v1/SlashCommandInfo';
import type { SessionRecap as _verdor_core_v1_SessionRecap, SessionRecap__Output as _verdor_core_v1_SessionRecap__Output } from '../../../verdor/core/v1/SessionRecap';
import type { QueueUpdatedEvent as _verdor_core_v1_QueueUpdatedEvent, QueueUpdatedEvent__Output as _verdor_core_v1_QueueUpdatedEvent__Output } from '../../../verdor/core/v1/QueueUpdatedEvent';
import type { ContinuationMarker as _verdor_core_v1_ContinuationMarker, ContinuationMarker__Output as _verdor_core_v1_ContinuationMarker__Output } from '../../../verdor/core/v1/ContinuationMarker';
import type { ContinuationOperation as _verdor_core_v1_ContinuationOperation, ContinuationOperation__Output as _verdor_core_v1_ContinuationOperation__Output } from '../../../verdor/core/v1/ContinuationOperation';
import type { ApprovalExecution as _verdor_core_v1_ApprovalExecution, ApprovalExecution__Output as _verdor_core_v1_ApprovalExecution__Output } from '../../../verdor/core/v1/ApprovalExecution';
import type { SessionRuntimeState as _verdor_core_v1_SessionRuntimeState, SessionRuntimeState__Output as _verdor_core_v1_SessionRuntimeState__Output } from '../../../verdor/core/v1/SessionRuntimeState';
import type { ComposerDraft as _verdor_core_v1_ComposerDraft, ComposerDraft__Output as _verdor_core_v1_ComposerDraft__Output } from '../../../verdor/core/v1/ComposerDraft';
import type { SessionRightSideState as _verdor_core_v1_SessionRightSideState, SessionRightSideState__Output as _verdor_core_v1_SessionRightSideState__Output } from '../../../verdor/core/v1/SessionRightSideState';
import type { SessionRecapStatus as _verdor_core_v1_SessionRecapStatus, SessionRecapStatus__Output as _verdor_core_v1_SessionRecapStatus__Output } from '../../../verdor/core/v1/SessionRecapStatus';
import type { SessionPlanSnapshot as _verdor_core_v1_SessionPlanSnapshot, SessionPlanSnapshot__Output as _verdor_core_v1_SessionPlanSnapshot__Output } from '../../../verdor/core/v1/SessionPlanSnapshot';
import type { BackgroundTaskSummary as _verdor_core_v1_BackgroundTaskSummary, BackgroundTaskSummary__Output as _verdor_core_v1_BackgroundTaskSummary__Output } from '../../../verdor/core/v1/BackgroundTaskSummary';
import type { ContextWindowMetrics as _verdor_core_v1_ContextWindowMetrics, ContextWindowMetrics__Output as _verdor_core_v1_ContextWindowMetrics__Output } from '../../../verdor/core/v1/ContextWindowMetrics';
import type { Long } from '@grpc/proto-loader';

export interface GetSessionSnapshotResponse {
  'session'?: (_verdor_core_v1_SessionSummary | null);
  'latestSeq'?: (number | string | Long);
  'messages'?: (_verdor_core_v1_StoredMessage)[];
  'pendingApprovals'?: (_verdor_core_v1_PendingApproval)[];
  'recentEvents'?: (_verdor_core_v1_SessionServerFrame)[];
  'hasMoreMessages'?: (boolean);
  'oldestMessageSeq'?: (number | string | Long);
  'externalSubagents'?: (_verdor_core_v1_ExternalSubagentSnapshot)[];
  'availableCommands'?: (_verdor_core_v1_SlashCommandInfo)[];
  'recap'?: (_verdor_core_v1_SessionRecap | null);
  'deliveryQueue'?: (_verdor_core_v1_QueueUpdatedEvent | null);
  'continuationMarkers'?: (_verdor_core_v1_ContinuationMarker)[];
  'activeContinuation'?: (_verdor_core_v1_ContinuationOperation | null);
  'approvalExecutions'?: (_verdor_core_v1_ApprovalExecution)[];
  'runtimeState'?: (_verdor_core_v1_SessionRuntimeState | null);
  'composerDraft'?: (_verdor_core_v1_ComposerDraft | null);
  'rightSideState'?: (_verdor_core_v1_SessionRightSideState | null);
  'recapStatus'?: (_verdor_core_v1_SessionRecapStatus | null);
  'plans'?: (_verdor_core_v1_SessionPlanSnapshot)[];
  'sessionTasks'?: (_verdor_core_v1_BackgroundTaskSummary)[];
  'latestContextWindow'?: (_verdor_core_v1_ContextWindowMetrics | null);
}

export interface GetSessionSnapshotResponse__Output {
  'session': (_verdor_core_v1_SessionSummary__Output | null);
  'latestSeq': (string);
  'messages': (_verdor_core_v1_StoredMessage__Output)[];
  'pendingApprovals': (_verdor_core_v1_PendingApproval__Output)[];
  'recentEvents': (_verdor_core_v1_SessionServerFrame__Output)[];
  'hasMoreMessages': (boolean);
  'oldestMessageSeq': (string);
  'externalSubagents': (_verdor_core_v1_ExternalSubagentSnapshot__Output)[];
  'availableCommands': (_verdor_core_v1_SlashCommandInfo__Output)[];
  'recap': (_verdor_core_v1_SessionRecap__Output | null);
  'deliveryQueue': (_verdor_core_v1_QueueUpdatedEvent__Output | null);
  'continuationMarkers': (_verdor_core_v1_ContinuationMarker__Output)[];
  'activeContinuation': (_verdor_core_v1_ContinuationOperation__Output | null);
  'approvalExecutions': (_verdor_core_v1_ApprovalExecution__Output)[];
  'runtimeState': (_verdor_core_v1_SessionRuntimeState__Output | null);
  'composerDraft': (_verdor_core_v1_ComposerDraft__Output | null);
  'rightSideState': (_verdor_core_v1_SessionRightSideState__Output | null);
  'recapStatus': (_verdor_core_v1_SessionRecapStatus__Output | null);
  'plans': (_verdor_core_v1_SessionPlanSnapshot__Output)[];
  'sessionTasks': (_verdor_core_v1_BackgroundTaskSummary__Output)[];
  'latestContextWindow': (_verdor_core_v1_ContextWindowMetrics__Output | null);
}

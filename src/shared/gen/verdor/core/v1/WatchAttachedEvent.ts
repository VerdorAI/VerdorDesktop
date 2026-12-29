// Original file: proto/verdor/core/v1/session.proto

import type { HarnessKind as _verdor_core_v1_HarnessKind, HarnessKind__Output as _verdor_core_v1_HarnessKind__Output } from '../../../verdor/core/v1/HarnessKind';
import type { HarnessCapabilities as _verdor_core_v1_HarnessCapabilities, HarnessCapabilities__Output as _verdor_core_v1_HarnessCapabilities__Output } from '../../../verdor/core/v1/HarnessCapabilities';
import type { TurnStatus as _verdor_core_v1_TurnStatus, TurnStatus__Output as _verdor_core_v1_TurnStatus__Output } from '../../../verdor/core/v1/TurnStatus';
import type { PendingApproval as _verdor_core_v1_PendingApproval, PendingApproval__Output as _verdor_core_v1_PendingApproval__Output } from '../../../verdor/core/v1/PendingApproval';
import type { SessionConfigOption as _verdor_core_v1_SessionConfigOption, SessionConfigOption__Output as _verdor_core_v1_SessionConfigOption__Output } from '../../../verdor/core/v1/SessionConfigOption';
import type { ExternalSubagentSnapshot as _verdor_core_v1_ExternalSubagentSnapshot, ExternalSubagentSnapshot__Output as _verdor_core_v1_ExternalSubagentSnapshot__Output } from '../../../verdor/core/v1/ExternalSubagentSnapshot';
import type { SlashCommandInfo as _verdor_core_v1_SlashCommandInfo, SlashCommandInfo__Output as _verdor_core_v1_SlashCommandInfo__Output } from '../../../verdor/core/v1/SlashCommandInfo';
import type { SessionControlMode as _verdor_core_v1_SessionControlMode, SessionControlMode__Output as _verdor_core_v1_SessionControlMode__Output } from '../../../verdor/core/v1/SessionControlMode';
import type { QueueUpdatedEvent as _verdor_core_v1_QueueUpdatedEvent, QueueUpdatedEvent__Output as _verdor_core_v1_QueueUpdatedEvent__Output } from '../../../verdor/core/v1/QueueUpdatedEvent';
import type { StreamRecoveryInfo as _verdor_core_v1_StreamRecoveryInfo, StreamRecoveryInfo__Output as _verdor_core_v1_StreamRecoveryInfo__Output } from '../../../verdor/core/v1/StreamRecoveryInfo';
import type { SessionRuntimeState as _verdor_core_v1_SessionRuntimeState, SessionRuntimeState__Output as _verdor_core_v1_SessionRuntimeState__Output } from '../../../verdor/core/v1/SessionRuntimeState';
import type { SessionPlanSnapshot as _verdor_core_v1_SessionPlanSnapshot, SessionPlanSnapshot__Output as _verdor_core_v1_SessionPlanSnapshot__Output } from '../../../verdor/core/v1/SessionPlanSnapshot';
import type { BackgroundTaskSummary as _verdor_core_v1_BackgroundTaskSummary, BackgroundTaskSummary__Output as _verdor_core_v1_BackgroundTaskSummary__Output } from '../../../verdor/core/v1/BackgroundTaskSummary';
import type { ContextWindowMetrics as _verdor_core_v1_ContextWindowMetrics, ContextWindowMetrics__Output as _verdor_core_v1_ContextWindowMetrics__Output } from '../../../verdor/core/v1/ContextWindowMetrics';
import type { Long } from '@grpc/proto-loader';

export interface WatchAttachedEvent {
  'daemonEpoch'?: (string);
  'latestSeq'?: (number | string | Long);
  'replayFromSeq'?: (number | string | Long);
  'harnessKind'?: (_verdor_core_v1_HarnessKind);
  'harnessCapabilities'?: (_verdor_core_v1_HarnessCapabilities | null);
  'activeTurnId'?: (string);
  'turnStatus'?: (_verdor_core_v1_TurnStatus);
  'pendingApprovals'?: (_verdor_core_v1_PendingApproval)[];
  'configOptions'?: (_verdor_core_v1_SessionConfigOption)[];
  'externalSubagents'?: (_verdor_core_v1_ExternalSubagentSnapshot)[];
  'availableCommands'?: (_verdor_core_v1_SlashCommandInfo)[];
  'controlMode'?: (_verdor_core_v1_SessionControlMode);
  'providerId'?: (string);
  'deliveryQueue'?: (_verdor_core_v1_QueueUpdatedEvent | null);
  'recovery'?: (_verdor_core_v1_StreamRecoveryInfo | null);
  'runtimeState'?: (_verdor_core_v1_SessionRuntimeState | null);
  'accountId'?: (string);
  'accountLabel'?: (string);
  'plans'?: (_verdor_core_v1_SessionPlanSnapshot)[];
  'sessionTasks'?: (_verdor_core_v1_BackgroundTaskSummary)[];
  'latestContextWindow'?: (_verdor_core_v1_ContextWindowMetrics | null);
}

export interface WatchAttachedEvent__Output {
  'daemonEpoch': (string);
  'latestSeq': (string);
  'replayFromSeq': (string);
  'harnessKind': (_verdor_core_v1_HarnessKind__Output);
  'harnessCapabilities': (_verdor_core_v1_HarnessCapabilities__Output | null);
  'activeTurnId': (string);
  'turnStatus': (_verdor_core_v1_TurnStatus__Output);
  'pendingApprovals': (_verdor_core_v1_PendingApproval__Output)[];
  'configOptions': (_verdor_core_v1_SessionConfigOption__Output)[];
  'externalSubagents': (_verdor_core_v1_ExternalSubagentSnapshot__Output)[];
  'availableCommands': (_verdor_core_v1_SlashCommandInfo__Output)[];
  'controlMode': (_verdor_core_v1_SessionControlMode__Output);
  'providerId': (string);
  'deliveryQueue': (_verdor_core_v1_QueueUpdatedEvent__Output | null);
  'recovery': (_verdor_core_v1_StreamRecoveryInfo__Output | null);
  'runtimeState': (_verdor_core_v1_SessionRuntimeState__Output | null);
  'accountId': (string);
  'accountLabel': (string);
  'plans': (_verdor_core_v1_SessionPlanSnapshot__Output)[];
  'sessionTasks': (_verdor_core_v1_BackgroundTaskSummary__Output)[];
  'latestContextWindow': (_verdor_core_v1_ContextWindowMetrics__Output | null);
}

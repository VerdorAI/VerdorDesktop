// Original file: proto/verdor/core/v1/session.proto

import type { TurnStatus as _verdor_core_v1_TurnStatus, TurnStatus__Output as _verdor_core_v1_TurnStatus__Output } from '../../../verdor/core/v1/TurnStatus';
import type { HarnessRuntimeState as _verdor_core_v1_HarnessRuntimeState, HarnessRuntimeState__Output as _verdor_core_v1_HarnessRuntimeState__Output } from '../../../verdor/core/v1/HarnessRuntimeState';
import type { QueueUpdatedEvent as _verdor_core_v1_QueueUpdatedEvent, QueueUpdatedEvent__Output as _verdor_core_v1_QueueUpdatedEvent__Output } from '../../../verdor/core/v1/QueueUpdatedEvent';
import type { ApprovalExecution as _verdor_core_v1_ApprovalExecution, ApprovalExecution__Output as _verdor_core_v1_ApprovalExecution__Output } from '../../../verdor/core/v1/ApprovalExecution';
import type { ArchiveWorktreeAction as _verdor_core_v1_ArchiveWorktreeAction, ArchiveWorktreeAction__Output as _verdor_core_v1_ArchiveWorktreeAction__Output } from '../../../verdor/core/v1/ArchiveWorktreeAction';
import type { SessionForegroundPhase as _verdor_core_v1_SessionForegroundPhase, SessionForegroundPhase__Output as _verdor_core_v1_SessionForegroundPhase__Output } from '../../../verdor/core/v1/SessionForegroundPhase';
import type { SessionAsyncWaitSummary as _verdor_core_v1_SessionAsyncWaitSummary, SessionAsyncWaitSummary__Output as _verdor_core_v1_SessionAsyncWaitSummary__Output } from '../../../verdor/core/v1/SessionAsyncWaitSummary';
import type { Long } from '@grpc/proto-loader';

export interface SessionRuntimeState {
  'revision'?: (number | string | Long);
  'activeTurnId'?: (string);
  'turnStatus'?: (_verdor_core_v1_TurnStatus);
  'waitingForDecision'?: (boolean);
  'waitingDecisionTurnId'?: (string);
  'harnessState'?: (_verdor_core_v1_HarnessRuntimeState);
  'modeSwitchPending'?: (boolean);
  'workspaceSyncPending'?: (boolean);
  'interruptPending'?: (boolean);
  'queue'?: (_verdor_core_v1_QueueUpdatedEvent | null);
  'approvalExecutions'?: (_verdor_core_v1_ApprovalExecution)[];
  'turnEndArchivePending'?: (boolean);
  'turnEndArchiveAction'?: (_verdor_core_v1_ArchiveWorktreeAction);
  'promptSuggestion'?: (string);
  'promptSuggestionTurnId'?: (string);
  'foregroundPhase'?: (_verdor_core_v1_SessionForegroundPhase);
  'asyncWait'?: (_verdor_core_v1_SessionAsyncWaitSummary | null);
  'lastMainActivityUnixMs'?: (number | string | Long);
}

export interface SessionRuntimeState__Output {
  'revision': (string);
  'activeTurnId': (string);
  'turnStatus': (_verdor_core_v1_TurnStatus__Output);
  'waitingForDecision': (boolean);
  'waitingDecisionTurnId': (string);
  'harnessState': (_verdor_core_v1_HarnessRuntimeState__Output);
  'modeSwitchPending': (boolean);
  'workspaceSyncPending': (boolean);
  'interruptPending': (boolean);
  'queue': (_verdor_core_v1_QueueUpdatedEvent__Output | null);
  'approvalExecutions': (_verdor_core_v1_ApprovalExecution__Output)[];
  'turnEndArchivePending': (boolean);
  'turnEndArchiveAction': (_verdor_core_v1_ArchiveWorktreeAction__Output);
  'promptSuggestion': (string);
  'promptSuggestionTurnId': (string);
  'foregroundPhase': (_verdor_core_v1_SessionForegroundPhase__Output);
  'asyncWait': (_verdor_core_v1_SessionAsyncWaitSummary__Output | null);
  'lastMainActivityUnixMs': (string);
}

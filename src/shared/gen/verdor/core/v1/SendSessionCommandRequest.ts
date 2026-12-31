// Original file: proto/verdor/core/v1/session.proto

import type { SubmitTurnCommand as _verdor_core_v1_SubmitTurnCommand, SubmitTurnCommand__Output as _verdor_core_v1_SubmitTurnCommand__Output } from '../../../verdor/core/v1/SubmitTurnCommand';
import type { SteerCommand as _verdor_core_v1_SteerCommand, SteerCommand__Output as _verdor_core_v1_SteerCommand__Output } from '../../../verdor/core/v1/SteerCommand';
import type { FollowUpCommand as _verdor_core_v1_FollowUpCommand, FollowUpCommand__Output as _verdor_core_v1_FollowUpCommand__Output } from '../../../verdor/core/v1/FollowUpCommand';
import type { InterruptCommand as _verdor_core_v1_InterruptCommand, InterruptCommand__Output as _verdor_core_v1_InterruptCommand__Output } from '../../../verdor/core/v1/InterruptCommand';
import type { ResolveApprovalCommand as _verdor_core_v1_ResolveApprovalCommand, ResolveApprovalCommand__Output as _verdor_core_v1_ResolveApprovalCommand__Output } from '../../../verdor/core/v1/ResolveApprovalCommand';
import type { SlashCommand as _verdor_core_v1_SlashCommand, SlashCommand__Output as _verdor_core_v1_SlashCommand__Output } from '../../../verdor/core/v1/SlashCommand';
import type { SetSessionConfigOptionCommand as _verdor_core_v1_SetSessionConfigOptionCommand, SetSessionConfigOptionCommand__Output as _verdor_core_v1_SetSessionConfigOptionCommand__Output } from '../../../verdor/core/v1/SetSessionConfigOptionCommand';
import type { ClearQueueCommand as _verdor_core_v1_ClearQueueCommand, ClearQueueCommand__Output as _verdor_core_v1_ClearQueueCommand__Output } from '../../../verdor/core/v1/ClearQueueCommand';
import type { CancelSubagentCommand as _verdor_core_v1_CancelSubagentCommand, CancelSubagentCommand__Output as _verdor_core_v1_CancelSubagentCommand__Output } from '../../../verdor/core/v1/CancelSubagentCommand';
import type { ManageDeliveryCommand as _verdor_core_v1_ManageDeliveryCommand, ManageDeliveryCommand__Output as _verdor_core_v1_ManageDeliveryCommand__Output } from '../../../verdor/core/v1/ManageDeliveryCommand';
import type { TakeoverSessionCommand as _verdor_core_v1_TakeoverSessionCommand, TakeoverSessionCommand__Output as _verdor_core_v1_TakeoverSessionCommand__Output } from '../../../verdor/core/v1/TakeoverSessionCommand';
import type { ReleaseSessionControlCommand as _verdor_core_v1_ReleaseSessionControlCommand, ReleaseSessionControlCommand__Output as _verdor_core_v1_ReleaseSessionControlCommand__Output } from '../../../verdor/core/v1/ReleaseSessionControlCommand';
import type { DeliverTurnCommand as _verdor_core_v1_DeliverTurnCommand, DeliverTurnCommand__Output as _verdor_core_v1_DeliverTurnCommand__Output } from '../../../verdor/core/v1/DeliverTurnCommand';
import type { CancelPendingArchiveCommand as _verdor_core_v1_CancelPendingArchiveCommand, CancelPendingArchiveCommand__Output as _verdor_core_v1_CancelPendingArchiveCommand__Output } from '../../../verdor/core/v1/CancelPendingArchiveCommand';
import type { RunQuickShellCommand as _verdor_core_v1_RunQuickShellCommand, RunQuickShellCommand__Output as _verdor_core_v1_RunQuickShellCommand__Output } from '../../../verdor/core/v1/RunQuickShellCommand';
import type { ContinueQuickShellCommand as _verdor_core_v1_ContinueQuickShellCommand, ContinueQuickShellCommand__Output as _verdor_core_v1_ContinueQuickShellCommand__Output } from '../../../verdor/core/v1/ContinueQuickShellCommand';
import type { Long } from '@grpc/proto-loader';

export interface SendSessionCommandRequest {
  'sessionId'?: (string);
  'clientCmdId'?: (string);
  'expectedSegmentId'?: (number | string | Long);
  'submitTurn'?: (_verdor_core_v1_SubmitTurnCommand | null);
  'steer'?: (_verdor_core_v1_SteerCommand | null);
  'followUp'?: (_verdor_core_v1_FollowUpCommand | null);
  'interrupt'?: (_verdor_core_v1_InterruptCommand | null);
  'resolveApproval'?: (_verdor_core_v1_ResolveApprovalCommand | null);
  'slashCommand'?: (_verdor_core_v1_SlashCommand | null);
  'setConfigOption'?: (_verdor_core_v1_SetSessionConfigOptionCommand | null);
  'clearQueue'?: (_verdor_core_v1_ClearQueueCommand | null);
  'cancelSubagent'?: (_verdor_core_v1_CancelSubagentCommand | null);
  'manageDelivery'?: (_verdor_core_v1_ManageDeliveryCommand | null);
  'takeoverSession'?: (_verdor_core_v1_TakeoverSessionCommand | null);
  'releaseSessionControl'?: (_verdor_core_v1_ReleaseSessionControlCommand | null);
  'deliverTurn'?: (_verdor_core_v1_DeliverTurnCommand | null);
  'cancelPendingArchive'?: (_verdor_core_v1_CancelPendingArchiveCommand | null);
  'runQuickShell'?: (_verdor_core_v1_RunQuickShellCommand | null);
  'continueQuickShell'?: (_verdor_core_v1_ContinueQuickShellCommand | null);
  'command'?: "submitTurn"|"steer"|"followUp"|"interrupt"|"resolveApproval"|"slashCommand"|"setConfigOption"|"clearQueue"|"cancelSubagent"|"manageDelivery"|"takeoverSession"|"releaseSessionControl"|"deliverTurn"|"cancelPendingArchive"|"runQuickShell"|"continueQuickShell";
}

export interface SendSessionCommandRequest__Output {
  'sessionId': (string);
  'clientCmdId': (string);
  'expectedSegmentId': (string);
  'submitTurn'?: (_verdor_core_v1_SubmitTurnCommand__Output | null);
  'steer'?: (_verdor_core_v1_SteerCommand__Output | null);
  'followUp'?: (_verdor_core_v1_FollowUpCommand__Output | null);
  'interrupt'?: (_verdor_core_v1_InterruptCommand__Output | null);
  'resolveApproval'?: (_verdor_core_v1_ResolveApprovalCommand__Output | null);
  'slashCommand'?: (_verdor_core_v1_SlashCommand__Output | null);
  'setConfigOption'?: (_verdor_core_v1_SetSessionConfigOptionCommand__Output | null);
  'clearQueue'?: (_verdor_core_v1_ClearQueueCommand__Output | null);
  'cancelSubagent'?: (_verdor_core_v1_CancelSubagentCommand__Output | null);
  'manageDelivery'?: (_verdor_core_v1_ManageDeliveryCommand__Output | null);
  'takeoverSession'?: (_verdor_core_v1_TakeoverSessionCommand__Output | null);
  'releaseSessionControl'?: (_verdor_core_v1_ReleaseSessionControlCommand__Output | null);
  'deliverTurn'?: (_verdor_core_v1_DeliverTurnCommand__Output | null);
  'cancelPendingArchive'?: (_verdor_core_v1_CancelPendingArchiveCommand__Output | null);
  'runQuickShell'?: (_verdor_core_v1_RunQuickShellCommand__Output | null);
  'continueQuickShell'?: (_verdor_core_v1_ContinueQuickShellCommand__Output | null);
  'command'?: "submitTurn"|"steer"|"followUp"|"interrupt"|"resolveApproval"|"slashCommand"|"setConfigOption"|"clearQueue"|"cancelSubagent"|"manageDelivery"|"takeoverSession"|"releaseSessionControl"|"deliverTurn"|"cancelPendingArchive"|"runQuickShell"|"continueQuickShell";
}

// Original file: proto/zephyr/core/v1/session.proto

import type { SubmitTurnCommand as _zephyr_core_v1_SubmitTurnCommand, SubmitTurnCommand__Output as _zephyr_core_v1_SubmitTurnCommand__Output } from '../../../zephyr/core/v1/SubmitTurnCommand';
import type { SteerCommand as _zephyr_core_v1_SteerCommand, SteerCommand__Output as _zephyr_core_v1_SteerCommand__Output } from '../../../zephyr/core/v1/SteerCommand';
import type { FollowUpCommand as _zephyr_core_v1_FollowUpCommand, FollowUpCommand__Output as _zephyr_core_v1_FollowUpCommand__Output } from '../../../zephyr/core/v1/FollowUpCommand';
import type { InterruptCommand as _zephyr_core_v1_InterruptCommand, InterruptCommand__Output as _zephyr_core_v1_InterruptCommand__Output } from '../../../zephyr/core/v1/InterruptCommand';
import type { ResolveApprovalCommand as _zephyr_core_v1_ResolveApprovalCommand, ResolveApprovalCommand__Output as _zephyr_core_v1_ResolveApprovalCommand__Output } from '../../../zephyr/core/v1/ResolveApprovalCommand';
import type { SlashCommand as _zephyr_core_v1_SlashCommand, SlashCommand__Output as _zephyr_core_v1_SlashCommand__Output } from '../../../zephyr/core/v1/SlashCommand';

export interface SendSessionCommandRequest {
  'sessionId'?: (string);
  'clientCmdId'?: (string);
  'submitTurn'?: (_zephyr_core_v1_SubmitTurnCommand | null);
  'steer'?: (_zephyr_core_v1_SteerCommand | null);
  'followUp'?: (_zephyr_core_v1_FollowUpCommand | null);
  'interrupt'?: (_zephyr_core_v1_InterruptCommand | null);
  'resolveApproval'?: (_zephyr_core_v1_ResolveApprovalCommand | null);
  'slashCommand'?: (_zephyr_core_v1_SlashCommand | null);
  'command'?: "submitTurn"|"steer"|"followUp"|"interrupt"|"resolveApproval"|"slashCommand";
}

export interface SendSessionCommandRequest__Output {
  'sessionId': (string);
  'clientCmdId': (string);
  'submitTurn'?: (_zephyr_core_v1_SubmitTurnCommand__Output | null);
  'steer'?: (_zephyr_core_v1_SteerCommand__Output | null);
  'followUp'?: (_zephyr_core_v1_FollowUpCommand__Output | null);
  'interrupt'?: (_zephyr_core_v1_InterruptCommand__Output | null);
  'resolveApproval'?: (_zephyr_core_v1_ResolveApprovalCommand__Output | null);
  'slashCommand'?: (_zephyr_core_v1_SlashCommand__Output | null);
  'command'?: "submitTurn"|"steer"|"followUp"|"interrupt"|"resolveApproval"|"slashCommand";
}

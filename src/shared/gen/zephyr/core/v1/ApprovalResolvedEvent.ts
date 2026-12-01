// Original file: proto/zephyr/core/v1/session.proto

import type { ApprovalDecisionKind as _zephyr_core_v1_ApprovalDecisionKind, ApprovalDecisionKind__Output as _zephyr_core_v1_ApprovalDecisionKind__Output } from '../../../zephyr/core/v1/ApprovalDecisionKind';

export interface ApprovalResolvedEvent {
  'approvalId'?: (string);
  'toolCallId'?: (string);
  'decision'?: (_zephyr_core_v1_ApprovalDecisionKind);
  'updatedInputJson'?: (string);
  'reason'?: (string);
  'resolvedByClientId'?: (string);
}

export interface ApprovalResolvedEvent__Output {
  'approvalId': (string);
  'toolCallId': (string);
  'decision': (_zephyr_core_v1_ApprovalDecisionKind__Output);
  'updatedInputJson': (string);
  'reason': (string);
  'resolvedByClientId': (string);
}

// Original file: proto/verdor/core/v1/session.proto

import type { ApprovalDecisionKind as _verdor_core_v1_ApprovalDecisionKind, ApprovalDecisionKind__Output as _verdor_core_v1_ApprovalDecisionKind__Output } from '../../../verdor/core/v1/ApprovalDecisionKind';

export interface ApprovalResolvedEvent {
  'approvalId'?: (string);
  'toolCallId'?: (string);
  'decision'?: (_verdor_core_v1_ApprovalDecisionKind);
  'updatedInputJson'?: (string);
  'reason'?: (string);
  'resolvedByClientId'?: (string);
  'toolName'?: (string);
}

export interface ApprovalResolvedEvent__Output {
  'approvalId': (string);
  'toolCallId': (string);
  'decision': (_verdor_core_v1_ApprovalDecisionKind__Output);
  'updatedInputJson': (string);
  'reason': (string);
  'resolvedByClientId': (string);
  'toolName': (string);
}

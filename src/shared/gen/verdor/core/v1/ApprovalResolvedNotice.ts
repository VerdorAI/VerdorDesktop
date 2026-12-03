// Original file: proto/verdor/core/v1/notice.proto

import type { ApprovalDecisionKind as _verdor_core_v1_ApprovalDecisionKind, ApprovalDecisionKind__Output as _verdor_core_v1_ApprovalDecisionKind__Output } from '../../../verdor/core/v1/ApprovalDecisionKind';

export interface ApprovalResolvedNotice {
  'sessionId'?: (string);
  'approvalId'?: (string);
  'decision'?: (_verdor_core_v1_ApprovalDecisionKind);
  'resolvedByClientId'?: (string);
}

export interface ApprovalResolvedNotice__Output {
  'sessionId': (string);
  'approvalId': (string);
  'decision': (_verdor_core_v1_ApprovalDecisionKind__Output);
  'resolvedByClientId': (string);
}

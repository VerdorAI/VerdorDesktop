// Original file: proto/zephyr/core/v1/notice.proto

import type { ApprovalDecisionKind as _zephyr_core_v1_ApprovalDecisionKind, ApprovalDecisionKind__Output as _zephyr_core_v1_ApprovalDecisionKind__Output } from '../../../zephyr/core/v1/ApprovalDecisionKind';

export interface ApprovalResolvedNotice {
  'sessionId'?: (string);
  'approvalId'?: (string);
  'decision'?: (_zephyr_core_v1_ApprovalDecisionKind);
  'resolvedByClientId'?: (string);
}

export interface ApprovalResolvedNotice__Output {
  'sessionId': (string);
  'approvalId': (string);
  'decision': (_zephyr_core_v1_ApprovalDecisionKind__Output);
  'resolvedByClientId': (string);
}

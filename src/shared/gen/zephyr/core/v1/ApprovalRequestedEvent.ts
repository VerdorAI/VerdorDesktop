// Original file: proto/zephyr/core/v1/session.proto

import type { PendingApproval as _zephyr_core_v1_PendingApproval, PendingApproval__Output as _zephyr_core_v1_PendingApproval__Output } from '../../../zephyr/core/v1/PendingApproval';

export interface ApprovalRequestedEvent {
  'approval'?: (_zephyr_core_v1_PendingApproval | null);
}

export interface ApprovalRequestedEvent__Output {
  'approval': (_zephyr_core_v1_PendingApproval__Output | null);
}

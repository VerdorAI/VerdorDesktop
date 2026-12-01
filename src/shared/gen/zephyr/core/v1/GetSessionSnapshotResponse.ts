// Original file: proto/zephyr/core/v1/session.proto

import type { SessionSummary as _zephyr_core_v1_SessionSummary, SessionSummary__Output as _zephyr_core_v1_SessionSummary__Output } from '../../../zephyr/core/v1/SessionSummary';
import type { StoredMessage as _zephyr_core_v1_StoredMessage, StoredMessage__Output as _zephyr_core_v1_StoredMessage__Output } from '../../../zephyr/core/v1/StoredMessage';
import type { PendingApproval as _zephyr_core_v1_PendingApproval, PendingApproval__Output as _zephyr_core_v1_PendingApproval__Output } from '../../../zephyr/core/v1/PendingApproval';
import type { SessionServerFrame as _zephyr_core_v1_SessionServerFrame, SessionServerFrame__Output as _zephyr_core_v1_SessionServerFrame__Output } from '../../../zephyr/core/v1/SessionServerFrame';
import type { Long } from '@grpc/proto-loader';

export interface GetSessionSnapshotResponse {
  'session'?: (_zephyr_core_v1_SessionSummary | null);
  'latestSeq'?: (number | string | Long);
  'messages'?: (_zephyr_core_v1_StoredMessage)[];
  'pendingApprovals'?: (_zephyr_core_v1_PendingApproval)[];
  'recentEvents'?: (_zephyr_core_v1_SessionServerFrame)[];
}

export interface GetSessionSnapshotResponse__Output {
  'session': (_zephyr_core_v1_SessionSummary__Output | null);
  'latestSeq': (string);
  'messages': (_zephyr_core_v1_StoredMessage__Output)[];
  'pendingApprovals': (_zephyr_core_v1_PendingApproval__Output)[];
  'recentEvents': (_zephyr_core_v1_SessionServerFrame__Output)[];
}

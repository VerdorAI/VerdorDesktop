// Original file: proto/verdor/core/v1/session.proto

import type { SessionSummary as _verdor_core_v1_SessionSummary, SessionSummary__Output as _verdor_core_v1_SessionSummary__Output } from '../../../verdor/core/v1/SessionSummary';
import type { StoredMessage as _verdor_core_v1_StoredMessage, StoredMessage__Output as _verdor_core_v1_StoredMessage__Output } from '../../../verdor/core/v1/StoredMessage';
import type { PendingApproval as _verdor_core_v1_PendingApproval, PendingApproval__Output as _verdor_core_v1_PendingApproval__Output } from '../../../verdor/core/v1/PendingApproval';
import type { SessionServerFrame as _verdor_core_v1_SessionServerFrame, SessionServerFrame__Output as _verdor_core_v1_SessionServerFrame__Output } from '../../../verdor/core/v1/SessionServerFrame';
import type { Long } from '@grpc/proto-loader';

export interface GetSessionSnapshotResponse {
  'session'?: (_verdor_core_v1_SessionSummary | null);
  'latestSeq'?: (number | string | Long);
  'messages'?: (_verdor_core_v1_StoredMessage)[];
  'pendingApprovals'?: (_verdor_core_v1_PendingApproval)[];
  'recentEvents'?: (_verdor_core_v1_SessionServerFrame)[];
  'hasMoreMessages'?: (boolean);
  'oldestMessageSeq'?: (number | string | Long);
}

export interface GetSessionSnapshotResponse__Output {
  'session': (_verdor_core_v1_SessionSummary__Output | null);
  'latestSeq': (string);
  'messages': (_verdor_core_v1_StoredMessage__Output)[];
  'pendingApprovals': (_verdor_core_v1_PendingApproval__Output)[];
  'recentEvents': (_verdor_core_v1_SessionServerFrame__Output)[];
  'hasMoreMessages': (boolean);
  'oldestMessageSeq': (string);
}

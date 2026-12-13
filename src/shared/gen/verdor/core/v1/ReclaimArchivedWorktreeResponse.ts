// Original file: proto/verdor/core/v1/session.proto

import type { SessionSummary as _verdor_core_v1_SessionSummary, SessionSummary__Output as _verdor_core_v1_SessionSummary__Output } from '../../../verdor/core/v1/SessionSummary';
import type { Long } from '@grpc/proto-loader';

export interface ReclaimArchivedWorktreeResponse {
  'reclaimed'?: (boolean);
  'freedWorktreeCount'?: (number | string | Long);
  'session'?: (_verdor_core_v1_SessionSummary | null);
}

export interface ReclaimArchivedWorktreeResponse__Output {
  'reclaimed': (boolean);
  'freedWorktreeCount': (string);
  'session': (_verdor_core_v1_SessionSummary__Output | null);
}

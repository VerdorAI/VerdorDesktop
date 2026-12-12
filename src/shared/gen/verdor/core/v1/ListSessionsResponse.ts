// Original file: proto/verdor/core/v1/session.proto

import type { SessionSummary as _verdor_core_v1_SessionSummary, SessionSummary__Output as _verdor_core_v1_SessionSummary__Output } from '../../../verdor/core/v1/SessionSummary';

export interface ListSessionsResponse {
  'sessions'?: (_verdor_core_v1_SessionSummary)[];
  'total'?: (number);
  'archiveSupported'?: (boolean);
}

export interface ListSessionsResponse__Output {
  'sessions': (_verdor_core_v1_SessionSummary__Output)[];
  'total': (number);
  'archiveSupported': (boolean);
}

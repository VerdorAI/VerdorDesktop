// Original file: proto/zephyr/core/v1/session.proto

import type { SessionSummary as _zephyr_core_v1_SessionSummary, SessionSummary__Output as _zephyr_core_v1_SessionSummary__Output } from '../../../zephyr/core/v1/SessionSummary';

export interface ListSessionsResponse {
  'sessions'?: (_zephyr_core_v1_SessionSummary)[];
  'total'?: (number);
}

export interface ListSessionsResponse__Output {
  'sessions': (_zephyr_core_v1_SessionSummary__Output)[];
  'total': (number);
}

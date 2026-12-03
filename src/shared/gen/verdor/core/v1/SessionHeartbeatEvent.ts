// Original file: proto/verdor/core/v1/session.proto

import type { Long } from '@grpc/proto-loader';

export interface SessionHeartbeatEvent {
  'daemonEpoch'?: (string);
  'latestSeq'?: (number | string | Long);
}

export interface SessionHeartbeatEvent__Output {
  'daemonEpoch': (string);
  'latestSeq': (string);
}

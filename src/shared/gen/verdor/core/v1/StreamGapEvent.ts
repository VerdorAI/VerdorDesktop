// Original file: proto/verdor/core/v1/session.proto

import type { Long } from '@grpc/proto-loader';

export interface StreamGapEvent {
  'requestedAfterSeq'?: (number | string | Long);
  'earliestAvailableSeq'?: (number | string | Long);
  'latestSeq'?: (number | string | Long);
  'reason'?: (string);
}

export interface StreamGapEvent__Output {
  'requestedAfterSeq': (string);
  'earliestAvailableSeq': (string);
  'latestSeq': (string);
  'reason': (string);
}

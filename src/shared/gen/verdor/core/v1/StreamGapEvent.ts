// Original file: proto/verdor/core/v1/session.proto

import type { StreamRecoveryInfo as _verdor_core_v1_StreamRecoveryInfo, StreamRecoveryInfo__Output as _verdor_core_v1_StreamRecoveryInfo__Output } from '../../../verdor/core/v1/StreamRecoveryInfo';
import type { Long } from '@grpc/proto-loader';

export interface StreamGapEvent {
  'requestedAfterSeq'?: (number | string | Long);
  'earliestAvailableSeq'?: (number | string | Long);
  'latestSeq'?: (number | string | Long);
  'reason'?: (string);
  'recovery'?: (_verdor_core_v1_StreamRecoveryInfo | null);
}

export interface StreamGapEvent__Output {
  'requestedAfterSeq': (string);
  'earliestAvailableSeq': (string);
  'latestSeq': (string);
  'reason': (string);
  'recovery': (_verdor_core_v1_StreamRecoveryInfo__Output | null);
}

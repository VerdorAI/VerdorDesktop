// Original file: proto/verdor/core/v1/common.proto

import type { Long } from '@grpc/proto-loader';

export interface StreamRecoveryInfo {
  'daemonEpoch'?: (string);
  'earliestAvailableSeq'?: (number | string | Long);
  'latestSeq'?: (number | string | Long);
  'replayComplete'?: (boolean);
  'snapshotRequired'?: (boolean);
}

export interface StreamRecoveryInfo__Output {
  'daemonEpoch': (string);
  'earliestAvailableSeq': (string);
  'latestSeq': (string);
  'replayComplete': (boolean);
  'snapshotRequired': (boolean);
}

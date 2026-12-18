// Original file: proto/verdor/core/v1/session.proto

import type { SessionRecapState as _verdor_core_v1_SessionRecapState, SessionRecapState__Output as _verdor_core_v1_SessionRecapState__Output } from '../../../verdor/core/v1/SessionRecapState';
import type { Long } from '@grpc/proto-loader';

export interface SessionRecapStatus {
  'state'?: (_verdor_core_v1_SessionRecapState);
  'updatedUnixMs'?: (number | string | Long);
  'errorCode'?: (string);
  'errorMessage'?: (string);
}

export interface SessionRecapStatus__Output {
  'state': (_verdor_core_v1_SessionRecapState__Output);
  'updatedUnixMs': (string);
  'errorCode': (string);
  'errorMessage': (string);
}

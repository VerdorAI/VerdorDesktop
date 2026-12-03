// Original file: proto/verdor/core/v1/session.proto

import type { Long } from '@grpc/proto-loader';

export interface WatchSessionRequest {
  'sessionId'?: (string);
  'afterSeq'?: (number | string | Long);
}

export interface WatchSessionRequest__Output {
  'sessionId': (string);
  'afterSeq': (string);
}

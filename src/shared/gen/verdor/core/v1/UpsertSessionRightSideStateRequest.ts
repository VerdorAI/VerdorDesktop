// Original file: proto/verdor/core/v1/session.proto

import type { Long } from '@grpc/proto-loader';

export interface UpsertSessionRightSideStateRequest {
  'sessionId'?: (string);
  'schemaVersion'?: (number);
  'expectedRevision'?: (number | string | Long);
  'stateJson'?: (string);
  'clientId'?: (string);
}

export interface UpsertSessionRightSideStateRequest__Output {
  'sessionId': (string);
  'schemaVersion': (number);
  'expectedRevision': (string);
  'stateJson': (string);
  'clientId': (string);
}

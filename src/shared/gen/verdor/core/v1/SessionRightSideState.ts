// Original file: proto/verdor/core/v1/session.proto

import type { Long } from '@grpc/proto-loader';

export interface SessionRightSideState {
  'sessionId'?: (string);
  'schemaVersion'?: (number);
  'revision'?: (number | string | Long);
  'stateJson'?: (string);
  'updatedByClientId'?: (string);
  'updatedUnixMs'?: (number | string | Long);
}

export interface SessionRightSideState__Output {
  'sessionId': (string);
  'schemaVersion': (number);
  'revision': (string);
  'stateJson': (string);
  'updatedByClientId': (string);
  'updatedUnixMs': (string);
}

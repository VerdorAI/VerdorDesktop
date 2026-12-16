// Original file: proto/verdor/core/v1/notice.proto

import type { Long } from '@grpc/proto-loader';

export interface SessionRightSideChangedNotice {
  'sessionId'?: (string);
  'revision'?: (number | string | Long);
  'updatedByClientId'?: (string);
  'updatedUnixMs'?: (number | string | Long);
}

export interface SessionRightSideChangedNotice__Output {
  'sessionId': (string);
  'revision': (string);
  'updatedByClientId': (string);
  'updatedUnixMs': (string);
}

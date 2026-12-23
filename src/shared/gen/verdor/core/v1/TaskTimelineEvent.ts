// Original file: proto/verdor/core/v1/background.proto

import type { Long } from '@grpc/proto-loader';

export interface TaskTimelineEvent {
  'eventId'?: (string);
  'kind'?: (string);
  'summary'?: (string);
  'detail'?: (string);
  'linkedSessionId'?: (string);
  'timestampUnixMs'?: (number | string | Long);
}

export interface TaskTimelineEvent__Output {
  'eventId': (string);
  'kind': (string);
  'summary': (string);
  'detail': (string);
  'linkedSessionId': (string);
  'timestampUnixMs': (string);
}

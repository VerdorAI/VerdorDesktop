// Original file: proto/verdor/core/v1/notice.proto

import type { Long } from '@grpc/proto-loader';

export interface AutomationChangedNotice {
  'scheduleId'?: (string);
  'runId'?: (string);
  'action'?: (string);
  'revision'?: (number | string | Long);
  'state'?: (string);
  'scheduleTitle'?: (string);
  'sessionId'?: (string);
}

export interface AutomationChangedNotice__Output {
  'scheduleId': (string);
  'runId': (string);
  'action': (string);
  'revision': (string);
  'state': (string);
  'scheduleTitle': (string);
  'sessionId': (string);
}

// Original file: proto/verdor/core/v1/common.proto

import type { Long } from '@grpc/proto-loader';

export interface SessionAsyncWaitSummary {
  'activeSubagentCount'?: (number);
  'activeScheduleCount'?: (number);
  'activeCommandCount'?: (number);
  'primarySubagentId'?: (string);
  'primaryTaskId'?: (string);
  'primaryTitle'?: (string);
  'waitingSinceUnixMs'?: (number | string | Long);
}

export interface SessionAsyncWaitSummary__Output {
  'activeSubagentCount': (number);
  'activeScheduleCount': (number);
  'activeCommandCount': (number);
  'primarySubagentId': (string);
  'primaryTaskId': (string);
  'primaryTitle': (string);
  'waitingSinceUnixMs': (string);
}

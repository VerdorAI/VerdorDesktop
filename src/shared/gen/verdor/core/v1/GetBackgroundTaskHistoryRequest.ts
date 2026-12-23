// Original file: proto/verdor/core/v1/background.proto

import type { Long } from '@grpc/proto-loader';

export interface GetBackgroundTaskHistoryRequest {
  'taskId'?: (string);
  'tailBytes'?: (number | string | Long);
  'beforeOffset'?: (number | string | Long);
  'afterOffset'?: (number | string | Long);
  'eventLimit'?: (number);
}

export interface GetBackgroundTaskHistoryRequest__Output {
  'taskId': (string);
  'tailBytes': (string);
  'beforeOffset': (string);
  'afterOffset': (string);
  'eventLimit': (number);
}

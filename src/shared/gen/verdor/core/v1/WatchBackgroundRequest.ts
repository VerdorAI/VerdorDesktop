// Original file: proto/verdor/core/v1/background.proto

import type { Long } from '@grpc/proto-loader';

export interface WatchBackgroundRequest {
  'taskId'?: (string);
  'afterOffset'?: (number | string | Long);
}

export interface WatchBackgroundRequest__Output {
  'taskId': (string);
  'afterOffset': (string);
}

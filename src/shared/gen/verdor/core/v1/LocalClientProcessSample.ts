// Original file: proto/verdor/core/v1/node.proto

import type { Long } from '@grpc/proto-loader';

export interface LocalClientProcessSample {
  'pid'?: (number);
  'cpuPercent'?: (number | string);
  'memoryBytes'?: (number | string | Long);
  'cpuSampleReady'?: (boolean);
  'startTimeMarker'?: (string);
  'startedUnixMs'?: (number | string | Long);
  'memoryMetricKind'?: (string);
  'memoryAvailable'?: (boolean);
}

export interface LocalClientProcessSample__Output {
  'pid': (number);
  'cpuPercent': (number);
  'memoryBytes': (string);
  'cpuSampleReady': (boolean);
  'startTimeMarker': (string);
  'startedUnixMs': (string);
  'memoryMetricKind': (string);
  'memoryAvailable': (boolean);
}

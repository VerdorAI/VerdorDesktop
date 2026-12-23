// Original file: proto/verdor/core/v1/background.proto

import type { Long } from '@grpc/proto-loader';

export interface TaskScheduleMeta {
  'kind'?: (string);
  'expression'?: (string);
  'timezone'?: (string);
  'promptSummary'?: (string);
  'recurring'?: (boolean);
  'durable'?: (boolean);
  'nextFireUnixMs'?: (number | string | Long);
  'fireCount'?: (number);
  'maxIterations'?: (number);
  'automationId'?: (string);
}

export interface TaskScheduleMeta__Output {
  'kind': (string);
  'expression': (string);
  'timezone': (string);
  'promptSummary': (string);
  'recurring': (boolean);
  'durable': (boolean);
  'nextFireUnixMs': (string);
  'fireCount': (number);
  'maxIterations': (number);
  'automationId': (string);
}

// Original file: proto/verdor/core/v1/node.proto

import type { Long } from '@grpc/proto-loader';

export interface HostResourceSummary {
  'os'?: (string);
  'arch'?: (string);
  'logicalCpuCores'?: (number);
  'totalMemoryBytes'?: (number | string | Long);
  'verdorTotalCpuPercent'?: (number | string);
  'verdorTotalRssBytes'?: (number | string | Long);
  'cpuSampleReady'?: (boolean);
  'memoryLimitBytes'?: (number | string | Long);
  'memoryMetricKind'?: (string);
  'samplePartial'?: (boolean);
}

export interface HostResourceSummary__Output {
  'os': (string);
  'arch': (string);
  'logicalCpuCores': (number);
  'totalMemoryBytes': (string);
  'verdorTotalCpuPercent': (number);
  'verdorTotalRssBytes': (string);
  'cpuSampleReady': (boolean);
  'memoryLimitBytes': (string);
  'memoryMetricKind': (string);
  'samplePartial': (boolean);
}

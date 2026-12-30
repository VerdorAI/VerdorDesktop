// Original file: proto/verdor/core/v1/node.proto

import type { LocalClientProcessSample as _verdor_core_v1_LocalClientProcessSample, LocalClientProcessSample__Output as _verdor_core_v1_LocalClientProcessSample__Output } from '../../../verdor/core/v1/LocalClientProcessSample';
import type { Long } from '@grpc/proto-loader';

export interface SampleLocalClientProcessesResponse {
  'sampledUnixMs'?: (number | string | Long);
  'os'?: (string);
  'logicalCpuCores'?: (number);
  'memoryMetricKind'?: (string);
  'samples'?: (_verdor_core_v1_LocalClientProcessSample)[];
}

export interface SampleLocalClientProcessesResponse__Output {
  'sampledUnixMs': (string);
  'os': (string);
  'logicalCpuCores': (number);
  'memoryMetricKind': (string);
  'samples': (_verdor_core_v1_LocalClientProcessSample__Output)[];
}

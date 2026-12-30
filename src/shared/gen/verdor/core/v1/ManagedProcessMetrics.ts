// Original file: proto/verdor/core/v1/node.proto

import type { ManagedProcessCategory as _verdor_core_v1_ManagedProcessCategory, ManagedProcessCategory__Output as _verdor_core_v1_ManagedProcessCategory__Output } from '../../../verdor/core/v1/ManagedProcessCategory';
import type { Long } from '@grpc/proto-loader';

export interface ManagedProcessMetrics {
  'pid'?: (number);
  'pgid'?: (number);
  'ppid'?: (number);
  'category'?: (_verdor_core_v1_ManagedProcessCategory);
  'label'?: (string);
  'providerId'?: (string);
  'relatedInstanceId'?: (string);
  'sessionIds'?: (string)[];
  'cpuPercent'?: (number | string);
  'rssBytes'?: (number | string | Long);
  'openFds'?: (number);
  'threadCount'?: (number);
  'descendantProcessCount'?: (number);
  'startedUnixMs'?: (number | string | Long);
  'stateLabel'?: (string);
  'cpuSampleReady'?: (boolean);
  'startTimeMarker'?: (string);
  'metricsUnavailable'?: (boolean);
}

export interface ManagedProcessMetrics__Output {
  'pid': (number);
  'pgid': (number);
  'ppid': (number);
  'category': (_verdor_core_v1_ManagedProcessCategory__Output);
  'label': (string);
  'providerId': (string);
  'relatedInstanceId': (string);
  'sessionIds': (string)[];
  'cpuPercent': (number);
  'rssBytes': (string);
  'openFds': (number);
  'threadCount': (number);
  'descendantProcessCount': (number);
  'startedUnixMs': (string);
  'stateLabel': (string);
  'cpuSampleReady': (boolean);
  'startTimeMarker': (string);
  'metricsUnavailable': (boolean);
}

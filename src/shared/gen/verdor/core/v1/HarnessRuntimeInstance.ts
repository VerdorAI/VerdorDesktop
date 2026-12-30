// Original file: proto/verdor/core/v1/node.proto

import type { HarnessKind as _verdor_core_v1_HarnessKind, HarnessKind__Output as _verdor_core_v1_HarnessKind__Output } from '../../../verdor/core/v1/HarnessKind';
import type { HarnessTopologyKind as _verdor_core_v1_HarnessTopologyKind, HarnessTopologyKind__Output as _verdor_core_v1_HarnessTopologyKind__Output } from '../../../verdor/core/v1/HarnessTopologyKind';
import type { HarnessRuntimeLifecycle as _verdor_core_v1_HarnessRuntimeLifecycle, HarnessRuntimeLifecycle__Output as _verdor_core_v1_HarnessRuntimeLifecycle__Output } from '../../../verdor/core/v1/HarnessRuntimeLifecycle';
import type { HarnessSessionBinding as _verdor_core_v1_HarnessSessionBinding, HarnessSessionBinding__Output as _verdor_core_v1_HarnessSessionBinding__Output } from '../../../verdor/core/v1/HarnessSessionBinding';
import type { Long } from '@grpc/proto-loader';

export interface HarnessRuntimeInstance {
  'instanceId'?: (string);
  'harnessKind'?: (_verdor_core_v1_HarnessKind);
  'providerId'?: (string);
  'displayName'?: (string);
  'accountLabel'?: (string);
  'topology'?: (_verdor_core_v1_HarnessTopologyKind);
  'lifecycle'?: (_verdor_core_v1_HarnessRuntimeLifecycle);
  'pid'?: (number);
  'pgid'?: (number);
  'descendantProcessCount'?: (number);
  'cpuPercent'?: (number | string);
  'rssBytes'?: (number | string | Long);
  'openFds'?: (number);
  'softMaxFds'?: (number);
  'bucketScopeLabel'?: (string);
  'startedUnixMs'?: (number | string | Long);
  'idleSinceUnixMs'?: (number | string | Long);
  'cumulativeSessions'?: (number);
  'sessions'?: (_verdor_core_v1_HarnessSessionBinding)[];
  'isEphemeralPlatformPool'?: (boolean);
  'cpuSampleReady'?: (boolean);
  'metricsUnavailable'?: (boolean);
}

export interface HarnessRuntimeInstance__Output {
  'instanceId': (string);
  'harnessKind': (_verdor_core_v1_HarnessKind__Output);
  'providerId': (string);
  'displayName': (string);
  'accountLabel': (string);
  'topology': (_verdor_core_v1_HarnessTopologyKind__Output);
  'lifecycle': (_verdor_core_v1_HarnessRuntimeLifecycle__Output);
  'pid': (number);
  'pgid': (number);
  'descendantProcessCount': (number);
  'cpuPercent': (number);
  'rssBytes': (string);
  'openFds': (number);
  'softMaxFds': (number);
  'bucketScopeLabel': (string);
  'startedUnixMs': (string);
  'idleSinceUnixMs': (string);
  'cumulativeSessions': (number);
  'sessions': (_verdor_core_v1_HarnessSessionBinding__Output)[];
  'isEphemeralPlatformPool': (boolean);
  'cpuSampleReady': (boolean);
  'metricsUnavailable': (boolean);
}

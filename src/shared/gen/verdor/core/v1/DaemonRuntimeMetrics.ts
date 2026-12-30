// Original file: proto/verdor/core/v1/node.proto

import type { GoroutineCategoryCount as _verdor_core_v1_GoroutineCategoryCount, GoroutineCategoryCount__Output as _verdor_core_v1_GoroutineCategoryCount__Output } from '../../../verdor/core/v1/GoroutineCategoryCount';
import type { Long } from '@grpc/proto-loader';

export interface DaemonRuntimeMetrics {
  'pid'?: (number);
  'daemonVersion'?: (string);
  'daemonEpoch'?: (string);
  'startedUnixMs'?: (number | string | Long);
  'uptimeSec'?: (number | string | Long);
  'goroutinesTotal'?: (number);
  'goroutineBreakdown'?: (_verdor_core_v1_GoroutineCategoryCount)[];
  'goMaxProcs'?: (number);
  'heapAllocBytes'?: (number | string | Long);
  'heapInuseBytes'?: (number | string | Long);
  'heapSysBytes'?: (number | string | Long);
  'stackInuseBytes'?: (number | string | Long);
  'numGc'?: (number);
  'lastGcPauseNs'?: (number | string | Long);
  'rssBytes'?: (number | string | Long);
  'cpuPercent'?: (number | string);
  'openFds'?: (number);
  'activeSessionActors'?: (number);
  'dormantSessionCount'?: (number);
  'activeTurnCount'?: (number);
  'runningBackgroundTasks'?: (number);
  'watchStreamCount'?: (number);
}

export interface DaemonRuntimeMetrics__Output {
  'pid': (number);
  'daemonVersion': (string);
  'daemonEpoch': (string);
  'startedUnixMs': (string);
  'uptimeSec': (string);
  'goroutinesTotal': (number);
  'goroutineBreakdown': (_verdor_core_v1_GoroutineCategoryCount__Output)[];
  'goMaxProcs': (number);
  'heapAllocBytes': (string);
  'heapInuseBytes': (string);
  'heapSysBytes': (string);
  'stackInuseBytes': (string);
  'numGc': (number);
  'lastGcPauseNs': (string);
  'rssBytes': (string);
  'cpuPercent': (number);
  'openFds': (number);
  'activeSessionActors': (number);
  'dormantSessionCount': (number);
  'activeTurnCount': (number);
  'runningBackgroundTasks': (number);
  'watchStreamCount': (number);
}

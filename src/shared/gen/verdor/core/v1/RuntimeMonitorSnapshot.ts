// Original file: proto/verdor/core/v1/node.proto

import type { HostResourceSummary as _verdor_core_v1_HostResourceSummary, HostResourceSummary__Output as _verdor_core_v1_HostResourceSummary__Output } from '../../../verdor/core/v1/HostResourceSummary';
import type { DaemonRuntimeMetrics as _verdor_core_v1_DaemonRuntimeMetrics, DaemonRuntimeMetrics__Output as _verdor_core_v1_DaemonRuntimeMetrics__Output } from '../../../verdor/core/v1/DaemonRuntimeMetrics';
import type { HarnessRuntimeInstance as _verdor_core_v1_HarnessRuntimeInstance, HarnessRuntimeInstance__Output as _verdor_core_v1_HarnessRuntimeInstance__Output } from '../../../verdor/core/v1/HarnessRuntimeInstance';
import type { ManagedProcessMetrics as _verdor_core_v1_ManagedProcessMetrics, ManagedProcessMetrics__Output as _verdor_core_v1_ManagedProcessMetrics__Output } from '../../../verdor/core/v1/ManagedProcessMetrics';
import type { Long } from '@grpc/proto-loader';

export interface RuntimeMonitorSnapshot {
  'sampledUnixMs'?: (number | string | Long);
  'intervalMs'?: (number);
  'host'?: (_verdor_core_v1_HostResourceSummary | null);
  'daemon'?: (_verdor_core_v1_DaemonRuntimeMetrics | null);
  'harnesses'?: (_verdor_core_v1_HarnessRuntimeInstance)[];
  'processes'?: (_verdor_core_v1_ManagedProcessMetrics)[];
  'pooledSavedProcessCount'?: (number);
  'truncated'?: (boolean);
  'harnessesTruncated'?: (boolean);
  'processesTruncated'?: (boolean);
  'totalExternalHarnessCount'?: (number);
}

export interface RuntimeMonitorSnapshot__Output {
  'sampledUnixMs': (string);
  'intervalMs': (number);
  'host': (_verdor_core_v1_HostResourceSummary__Output | null);
  'daemon': (_verdor_core_v1_DaemonRuntimeMetrics__Output | null);
  'harnesses': (_verdor_core_v1_HarnessRuntimeInstance__Output)[];
  'processes': (_verdor_core_v1_ManagedProcessMetrics__Output)[];
  'pooledSavedProcessCount': (number);
  'truncated': (boolean);
  'harnessesTruncated': (boolean);
  'processesTruncated': (boolean);
  'totalExternalHarnessCount': (number);
}

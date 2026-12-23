// Original file: proto/verdor/core/v1/session.proto

import type { BootstrapStepStatus as _verdor_core_v1_BootstrapStepStatus, BootstrapStepStatus__Output as _verdor_core_v1_BootstrapStepStatus__Output } from '../../../verdor/core/v1/BootstrapStepStatus';
import type { Long } from '@grpc/proto-loader';

export interface BootstrapStepEvent {
  'phase'?: (string);
  'status'?: (_verdor_core_v1_BootstrapStepStatus);
  'target'?: (string);
  'detail'?: (string);
  'durationMs'?: (number | string | Long);
  'errorMessage'?: (string);
  'errorReason'?: (string);
  'errorMetadata'?: ({[key: string]: string});
}

export interface BootstrapStepEvent__Output {
  'phase': (string);
  'status': (_verdor_core_v1_BootstrapStepStatus__Output);
  'target': (string);
  'detail': (string);
  'durationMs': (string);
  'errorMessage': (string);
  'errorReason': (string);
  'errorMetadata': ({[key: string]: string});
}

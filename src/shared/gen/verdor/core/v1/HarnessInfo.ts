// Original file: proto/verdor/core/v1/common.proto

import type { HarnessKind as _verdor_core_v1_HarnessKind, HarnessKind__Output as _verdor_core_v1_HarnessKind__Output } from '../../../verdor/core/v1/HarnessKind';
import type { HarnessCapabilities as _verdor_core_v1_HarnessCapabilities, HarnessCapabilities__Output as _verdor_core_v1_HarnessCapabilities__Output } from '../../../verdor/core/v1/HarnessCapabilities';

export interface HarnessInfo {
  'kind'?: (_verdor_core_v1_HarnessKind);
  'id'?: (string);
  'displayName'?: (string);
  'available'?: (boolean);
  'version'?: (string);
  'unavailableReason'?: (string);
  'capabilities'?: (_verdor_core_v1_HarnessCapabilities | null);
  'protocol'?: (string);
}

export interface HarnessInfo__Output {
  'kind': (_verdor_core_v1_HarnessKind__Output);
  'id': (string);
  'displayName': (string);
  'available': (boolean);
  'version': (string);
  'unavailableReason': (string);
  'capabilities': (_verdor_core_v1_HarnessCapabilities__Output | null);
  'protocol': (string);
}

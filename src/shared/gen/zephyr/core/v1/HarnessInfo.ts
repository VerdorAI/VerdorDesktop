// Original file: proto/zephyr/core/v1/common.proto

import type { HarnessKind as _zephyr_core_v1_HarnessKind, HarnessKind__Output as _zephyr_core_v1_HarnessKind__Output } from '../../../zephyr/core/v1/HarnessKind';
import type { HarnessCapabilities as _zephyr_core_v1_HarnessCapabilities, HarnessCapabilities__Output as _zephyr_core_v1_HarnessCapabilities__Output } from '../../../zephyr/core/v1/HarnessCapabilities';

export interface HarnessInfo {
  'kind'?: (_zephyr_core_v1_HarnessKind);
  'id'?: (string);
  'displayName'?: (string);
  'available'?: (boolean);
  'version'?: (string);
  'unavailableReason'?: (string);
  'capabilities'?: (_zephyr_core_v1_HarnessCapabilities | null);
  'protocol'?: (string);
}

export interface HarnessInfo__Output {
  'kind': (_zephyr_core_v1_HarnessKind__Output);
  'id': (string);
  'displayName': (string);
  'available': (boolean);
  'version': (string);
  'unavailableReason': (string);
  'capabilities': (_zephyr_core_v1_HarnessCapabilities__Output | null);
  'protocol': (string);
}

// Original file: proto/zephyr/core/v1/config.proto

import type { HarnessKind as _zephyr_core_v1_HarnessKind, HarnessKind__Output as _zephyr_core_v1_HarnessKind__Output } from '../../../zephyr/core/v1/HarnessKind';

export interface HarnessConfigSummary {
  'kind'?: (_zephyr_core_v1_HarnessKind);
  'enabled'?: (boolean);
  'binaryPath'?: (string);
  'defaultPermissionMode'?: (string);
  'injectZephyrApi'?: (boolean);
  'options'?: ({[key: string]: string});
}

export interface HarnessConfigSummary__Output {
  'kind': (_zephyr_core_v1_HarnessKind__Output);
  'enabled': (boolean);
  'binaryPath': (string);
  'defaultPermissionMode': (string);
  'injectZephyrApi': (boolean);
  'options': ({[key: string]: string});
}

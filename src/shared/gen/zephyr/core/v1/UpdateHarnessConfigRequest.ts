// Original file: proto/zephyr/core/v1/config.proto

import type { HarnessKind as _zephyr_core_v1_HarnessKind, HarnessKind__Output as _zephyr_core_v1_HarnessKind__Output } from '../../../zephyr/core/v1/HarnessKind';

export interface UpdateHarnessConfigRequest {
  'kind'?: (_zephyr_core_v1_HarnessKind);
  'enabled'?: (boolean);
  'binaryPath'?: (string);
  'defaultPermissionMode'?: (string);
  'injectZephyrApi'?: (boolean);
  'options'?: ({[key: string]: string});
  '_enabled'?: "enabled";
  '_binaryPath'?: "binaryPath";
  '_defaultPermissionMode'?: "defaultPermissionMode";
  '_injectZephyrApi'?: "injectZephyrApi";
}

export interface UpdateHarnessConfigRequest__Output {
  'kind': (_zephyr_core_v1_HarnessKind__Output);
  'enabled'?: (boolean);
  'binaryPath'?: (string);
  'defaultPermissionMode'?: (string);
  'injectZephyrApi'?: (boolean);
  'options': ({[key: string]: string});
  '_enabled'?: "enabled";
  '_binaryPath'?: "binaryPath";
  '_defaultPermissionMode'?: "defaultPermissionMode";
  '_injectZephyrApi'?: "injectZephyrApi";
}

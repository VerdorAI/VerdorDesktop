// Original file: proto/verdor/core/v1/config.proto

import type { HarnessKind as _verdor_core_v1_HarnessKind, HarnessKind__Output as _verdor_core_v1_HarnessKind__Output } from '../../../verdor/core/v1/HarnessKind';
import type { HarnessIsolationMode as _verdor_core_v1_HarnessIsolationMode, HarnessIsolationMode__Output as _verdor_core_v1_HarnessIsolationMode__Output } from '../../../verdor/core/v1/HarnessIsolationMode';

export interface UpdateHarnessConfigRequest {
  'kind'?: (_verdor_core_v1_HarnessKind);
  'enabled'?: (boolean);
  'binaryPath'?: (string);
  'defaultPermissionMode'?: (string);
  'injectVerdorApi'?: (boolean);
  'options'?: ({[key: string]: string});
  'isolationMode'?: (_verdor_core_v1_HarnessIsolationMode);
  'providerId'?: (string);
  '_enabled'?: "enabled";
  '_binaryPath'?: "binaryPath";
  '_defaultPermissionMode'?: "defaultPermissionMode";
  '_injectVerdorApi'?: "injectVerdorApi";
  '_isolationMode'?: "isolationMode";
}

export interface UpdateHarnessConfigRequest__Output {
  'kind': (_verdor_core_v1_HarnessKind__Output);
  'enabled'?: (boolean);
  'binaryPath'?: (string);
  'defaultPermissionMode'?: (string);
  'injectVerdorApi'?: (boolean);
  'options': ({[key: string]: string});
  'isolationMode'?: (_verdor_core_v1_HarnessIsolationMode__Output);
  'providerId': (string);
  '_enabled'?: "enabled";
  '_binaryPath'?: "binaryPath";
  '_defaultPermissionMode'?: "defaultPermissionMode";
  '_injectVerdorApi'?: "injectVerdorApi";
  '_isolationMode'?: "isolationMode";
}

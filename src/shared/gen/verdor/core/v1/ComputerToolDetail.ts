// Original file: proto/verdor/core/v1/native_tool.proto

import type { ComputerToolAction as _verdor_core_v1_ComputerToolAction, ComputerToolAction__Output as _verdor_core_v1_ComputerToolAction__Output } from '../../../verdor/core/v1/ComputerToolAction';

export interface ComputerToolDetail {
  'action'?: (_verdor_core_v1_ComputerToolAction);
  'actCategory'?: (string);
  'appDisplayName'?: (string);
  'delivery'?: (string);
  'redacted'?: (boolean);
}

export interface ComputerToolDetail__Output {
  'action': (_verdor_core_v1_ComputerToolAction__Output);
  'actCategory': (string);
  'appDisplayName': (string);
  'delivery': (string);
  'redacted': (boolean);
}

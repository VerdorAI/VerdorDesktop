// Original file: proto/verdor/core/v1/computer.proto

import type { ComputerCapabilities as _verdor_core_v1_ComputerCapabilities, ComputerCapabilities__Output as _verdor_core_v1_ComputerCapabilities__Output } from '../../../verdor/core/v1/ComputerCapabilities';
import type { ComputerControlState as _verdor_core_v1_ComputerControlState, ComputerControlState__Output as _verdor_core_v1_ComputerControlState__Output } from '../../../verdor/core/v1/ComputerControlState';
import type { Long } from '@grpc/proto-loader';

export interface GetComputerControlStatusResponse {
  'computerUseEnabled'?: (boolean);
  'imagesEnabled'?: (boolean);
  'localClientAttached'?: (boolean);
  'capabilities'?: (_verdor_core_v1_ComputerCapabilities | null);
  'activeLeaseId'?: (string);
  'activeSessionId'?: (string);
  'activeTurnId'?: (string);
  'state'?: (_verdor_core_v1_ComputerControlState);
  'controlEpoch'?: (number | string | Long);
  'targetAlias'?: (string);
  'allowedApps'?: (string)[];
}

export interface GetComputerControlStatusResponse__Output {
  'computerUseEnabled': (boolean);
  'imagesEnabled': (boolean);
  'localClientAttached': (boolean);
  'capabilities': (_verdor_core_v1_ComputerCapabilities__Output | null);
  'activeLeaseId': (string);
  'activeSessionId': (string);
  'activeTurnId': (string);
  'state': (_verdor_core_v1_ComputerControlState__Output);
  'controlEpoch': (string);
  'targetAlias': (string);
  'allowedApps': (string)[];
}

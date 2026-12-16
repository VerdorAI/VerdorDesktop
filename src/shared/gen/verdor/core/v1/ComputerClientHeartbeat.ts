// Original file: proto/verdor/core/v1/computer.proto

import type { ComputerControlState as _verdor_core_v1_ComputerControlState, ComputerControlState__Output as _verdor_core_v1_ComputerControlState__Output } from '../../../verdor/core/v1/ComputerControlState';
import type { Long } from '@grpc/proto-loader';

export interface ComputerClientHeartbeat {
  'connectionGeneration'?: (number | string | Long);
  'activeLeaseId'?: (string);
  'controlEpoch'?: (number | string | Long);
  'state'?: (_verdor_core_v1_ComputerControlState);
  'independentStopReady'?: (boolean);
  'screenLocked'?: (boolean);
}

export interface ComputerClientHeartbeat__Output {
  'connectionGeneration': (string);
  'activeLeaseId': (string);
  'controlEpoch': (string);
  'state': (_verdor_core_v1_ComputerControlState__Output);
  'independentStopReady': (boolean);
  'screenLocked': (boolean);
}

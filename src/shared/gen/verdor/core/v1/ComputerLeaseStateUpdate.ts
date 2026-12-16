// Original file: proto/verdor/core/v1/computer.proto

import type { ComputerControlState as _verdor_core_v1_ComputerControlState, ComputerControlState__Output as _verdor_core_v1_ComputerControlState__Output } from '../../../verdor/core/v1/ComputerControlState';
import type { Long } from '@grpc/proto-loader';

export interface ComputerLeaseStateUpdate {
  'leaseId'?: (string);
  'sessionId'?: (string);
  'turnId'?: (string);
  'controlEpoch'?: (number | string | Long);
  'state'?: (_verdor_core_v1_ComputerControlState);
  'reason'?: (string);
  'targetAlive'?: (boolean);
}

export interface ComputerLeaseStateUpdate__Output {
  'leaseId': (string);
  'sessionId': (string);
  'turnId': (string);
  'controlEpoch': (string);
  'state': (_verdor_core_v1_ComputerControlState__Output);
  'reason': (string);
  'targetAlive': (boolean);
}

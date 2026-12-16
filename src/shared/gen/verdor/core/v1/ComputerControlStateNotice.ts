// Original file: proto/verdor/core/v1/notice.proto

import type { ComputerControlState as _verdor_core_v1_ComputerControlState, ComputerControlState__Output as _verdor_core_v1_ComputerControlState__Output } from '../../../verdor/core/v1/ComputerControlState';
import type { Long } from '@grpc/proto-loader';

export interface ComputerControlStateNotice {
  'leaseId'?: (string);
  'sessionId'?: (string);
  'turnId'?: (string);
  'state'?: (_verdor_core_v1_ComputerControlState);
  'controlEpoch'?: (number | string | Long);
  'targetAlias'?: (string);
  'reason'?: (string);
  'stateRevision'?: (number | string | Long);
}

export interface ComputerControlStateNotice__Output {
  'leaseId': (string);
  'sessionId': (string);
  'turnId': (string);
  'state': (_verdor_core_v1_ComputerControlState__Output);
  'controlEpoch': (string);
  'targetAlias': (string);
  'reason': (string);
  'stateRevision': (string);
}

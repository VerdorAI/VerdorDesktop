// Original file: proto/verdor/core/v1/session.proto

import type { CommandAckStatus as _verdor_core_v1_CommandAckStatus, CommandAckStatus__Output as _verdor_core_v1_CommandAckStatus__Output } from '../../../verdor/core/v1/CommandAckStatus';
import type { Long } from '@grpc/proto-loader';

export interface SendSessionCommandResponse {
  'status'?: (_verdor_core_v1_CommandAckStatus);
  'seq'?: (number | string | Long);
  'turnId'?: (string);
  'message'?: (string);
  'resolvedByClientId'?: (string);
  'clearedSteering'?: (string)[];
  'clearedFollowUp'?: (string)[];
}

export interface SendSessionCommandResponse__Output {
  'status': (_verdor_core_v1_CommandAckStatus__Output);
  'seq': (string);
  'turnId': (string);
  'message': (string);
  'resolvedByClientId': (string);
  'clearedSteering': (string)[];
  'clearedFollowUp': (string)[];
}

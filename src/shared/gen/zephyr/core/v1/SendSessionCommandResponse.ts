// Original file: proto/zephyr/core/v1/session.proto

import type { CommandAckStatus as _zephyr_core_v1_CommandAckStatus, CommandAckStatus__Output as _zephyr_core_v1_CommandAckStatus__Output } from '../../../zephyr/core/v1/CommandAckStatus';
import type { Long } from '@grpc/proto-loader';

export interface SendSessionCommandResponse {
  'status'?: (_zephyr_core_v1_CommandAckStatus);
  'seq'?: (number | string | Long);
  'turnId'?: (string);
  'message'?: (string);
  'resolvedByClientId'?: (string);
}

export interface SendSessionCommandResponse__Output {
  'status': (_zephyr_core_v1_CommandAckStatus__Output);
  'seq': (string);
  'turnId': (string);
  'message': (string);
  'resolvedByClientId': (string);
}

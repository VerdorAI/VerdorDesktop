// Original file: proto/verdor/core/v1/computer.proto

import type { ComputerDeliveryOutcome as _verdor_core_v1_ComputerDeliveryOutcome, ComputerDeliveryOutcome__Output as _verdor_core_v1_ComputerDeliveryOutcome__Output } from '../../../verdor/core/v1/ComputerDeliveryOutcome';
import type { Long } from '@grpc/proto-loader';

export interface ComputerCommandResponse {
  'requestId'?: (string);
  'leaseId'?: (string);
  'controlEpoch'?: (number | string | Long);
  'ok'?: (boolean);
  'delivery'?: (_verdor_core_v1_ComputerDeliveryOutcome);
  'errorCode'?: (string);
  'errorMessage'?: (string);
  'resultJson'?: (string);
  'imagePng'?: (Buffer | Uint8Array | string);
  'imageMimeType'?: (string);
}

export interface ComputerCommandResponse__Output {
  'requestId': (string);
  'leaseId': (string);
  'controlEpoch': (string);
  'ok': (boolean);
  'delivery': (_verdor_core_v1_ComputerDeliveryOutcome__Output);
  'errorCode': (string);
  'errorMessage': (string);
  'resultJson': (string);
  'imagePng': (Buffer);
  'imageMimeType': (string);
}

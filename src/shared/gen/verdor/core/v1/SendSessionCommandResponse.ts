// Original file: proto/verdor/core/v1/session.proto

import type { CommandAckStatus as _verdor_core_v1_CommandAckStatus, CommandAckStatus__Output as _verdor_core_v1_CommandAckStatus__Output } from '../../../verdor/core/v1/CommandAckStatus';
import type { DeliveryDisposition as _verdor_core_v1_DeliveryDisposition, DeliveryDisposition__Output as _verdor_core_v1_DeliveryDisposition__Output } from '../../../verdor/core/v1/DeliveryDisposition';
import type { CommandOperationState as _verdor_core_v1_CommandOperationState, CommandOperationState__Output as _verdor_core_v1_CommandOperationState__Output } from '../../../verdor/core/v1/CommandOperationState';
import type { ApprovalExecution as _verdor_core_v1_ApprovalExecution, ApprovalExecution__Output as _verdor_core_v1_ApprovalExecution__Output } from '../../../verdor/core/v1/ApprovalExecution';
import type { TurnAttachment as _verdor_core_v1_TurnAttachment, TurnAttachment__Output as _verdor_core_v1_TurnAttachment__Output } from '../../../verdor/core/v1/TurnAttachment';
import type { Long } from '@grpc/proto-loader';

export interface SendSessionCommandResponse {
  'status'?: (_verdor_core_v1_CommandAckStatus);
  'seq'?: (number | string | Long);
  'turnId'?: (string);
  'message'?: (string);
  'resolvedByClientId'?: (string);
  'clearedSteering'?: (string)[];
  'clearedFollowUp'?: (string)[];
  'operationId'?: (string);
  'deliveryId'?: (string);
  'disposition'?: (_verdor_core_v1_DeliveryDisposition);
  'operationState'?: (_verdor_core_v1_CommandOperationState);
  'stateRevision'?: (number | string | Long);
  'clientCmdId'?: (string);
  'approvalExecution'?: (_verdor_core_v1_ApprovalExecution | null);
  'restoredAttachments'?: (_verdor_core_v1_TurnAttachment)[];
}

export interface SendSessionCommandResponse__Output {
  'status': (_verdor_core_v1_CommandAckStatus__Output);
  'seq': (string);
  'turnId': (string);
  'message': (string);
  'resolvedByClientId': (string);
  'clearedSteering': (string)[];
  'clearedFollowUp': (string)[];
  'operationId': (string);
  'deliveryId': (string);
  'disposition': (_verdor_core_v1_DeliveryDisposition__Output);
  'operationState': (_verdor_core_v1_CommandOperationState__Output);
  'stateRevision': (string);
  'clientCmdId': (string);
  'approvalExecution': (_verdor_core_v1_ApprovalExecution__Output | null);
  'restoredAttachments': (_verdor_core_v1_TurnAttachment__Output)[];
}

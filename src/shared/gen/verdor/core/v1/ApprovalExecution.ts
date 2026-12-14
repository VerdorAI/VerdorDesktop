// Original file: proto/verdor/core/v1/session.proto

import type { ApprovalExecutionState as _verdor_core_v1_ApprovalExecutionState, ApprovalExecutionState__Output as _verdor_core_v1_ApprovalExecutionState__Output } from '../../../verdor/core/v1/ApprovalExecutionState';
import type { Long } from '@grpc/proto-loader';

export interface ApprovalExecution {
  'approvalId'?: (string);
  'operationId'?: (string);
  'state'?: (_verdor_core_v1_ApprovalExecutionState);
  'failureReason'?: (string);
  'revision'?: (number | string | Long);
  'updatedUnixMs'?: (number | string | Long);
  'toolCallId'?: (string);
  'toolName'?: (string);
}

export interface ApprovalExecution__Output {
  'approvalId': (string);
  'operationId': (string);
  'state': (_verdor_core_v1_ApprovalExecutionState__Output);
  'failureReason': (string);
  'revision': (string);
  'updatedUnixMs': (string);
  'toolCallId': (string);
  'toolName': (string);
}

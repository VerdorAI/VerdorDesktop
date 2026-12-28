// Original file: proto/verdor/core/v1/session.proto

import type { ToolInvocationMeta as _verdor_core_v1_ToolInvocationMeta, ToolInvocationMeta__Output as _verdor_core_v1_ToolInvocationMeta__Output } from '../../../verdor/core/v1/ToolInvocationMeta';
import type { Long } from '@grpc/proto-loader';

export interface ToolCallCompletedEvent {
  'toolCallId'?: (string);
  'toolName'?: (string);
  'output'?: (string);
  'isError'?: (boolean);
  'durationMs'?: (number | string | Long);
  'subagentId'?: (string);
  'linkedSubagentId'?: (string);
  'toolMeta'?: (_verdor_core_v1_ToolInvocationMeta | null);
}

export interface ToolCallCompletedEvent__Output {
  'toolCallId': (string);
  'toolName': (string);
  'output': (string);
  'isError': (boolean);
  'durationMs': (string);
  'subagentId': (string);
  'linkedSubagentId': (string);
  'toolMeta': (_verdor_core_v1_ToolInvocationMeta__Output | null);
}

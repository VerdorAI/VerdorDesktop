// Original file: proto/verdor/core/v1/session.proto

import type { ToolInvocationMeta as _verdor_core_v1_ToolInvocationMeta, ToolInvocationMeta__Output as _verdor_core_v1_ToolInvocationMeta__Output } from '../../../verdor/core/v1/ToolInvocationMeta';

export interface ToolCallStartedEvent {
  'toolCallId'?: (string);
  'toolName'?: (string);
  'inputJson'?: (string);
  'subagentId'?: (string);
  'parentToolCallId'?: (string);
  'linkedSubagentId'?: (string);
  'recognitionTier'?: (string);
  'toolMeta'?: (_verdor_core_v1_ToolInvocationMeta | null);
}

export interface ToolCallStartedEvent__Output {
  'toolCallId': (string);
  'toolName': (string);
  'inputJson': (string);
  'subagentId': (string);
  'parentToolCallId': (string);
  'linkedSubagentId': (string);
  'recognitionTier': (string);
  'toolMeta': (_verdor_core_v1_ToolInvocationMeta__Output | null);
}

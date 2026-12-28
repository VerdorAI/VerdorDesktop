// Original file: proto/verdor/core/v1/native_tool.proto

import type { ToolInvocationMeta as _verdor_core_v1_ToolInvocationMeta, ToolInvocationMeta__Output as _verdor_core_v1_ToolInvocationMeta__Output } from '../../../verdor/core/v1/ToolInvocationMeta';

export interface NativeToolUpdatedEvent {
  'toolCallId'?: (string);
  'nativeExecutionId'?: (string);
  'subagentId'?: (string);
  'toolMeta'?: (_verdor_core_v1_ToolInvocationMeta | null);
}

export interface NativeToolUpdatedEvent__Output {
  'toolCallId': (string);
  'nativeExecutionId': (string);
  'subagentId': (string);
  'toolMeta': (_verdor_core_v1_ToolInvocationMeta__Output | null);
}

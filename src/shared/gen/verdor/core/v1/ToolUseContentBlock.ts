// Original file: proto/verdor/core/v1/session.proto

import type { ToolInvocationMeta as _verdor_core_v1_ToolInvocationMeta, ToolInvocationMeta__Output as _verdor_core_v1_ToolInvocationMeta__Output } from '../../../verdor/core/v1/ToolInvocationMeta';

export interface ToolUseContentBlock {
  'toolCallId'?: (string);
  'toolName'?: (string);
  'inputJson'?: (string);
  'toolMeta'?: (_verdor_core_v1_ToolInvocationMeta | null);
}

export interface ToolUseContentBlock__Output {
  'toolCallId': (string);
  'toolName': (string);
  'inputJson': (string);
  'toolMeta': (_verdor_core_v1_ToolInvocationMeta__Output | null);
}

// Original file: proto/verdor/core/v1/session.proto

import type { ToolInvocationMeta as _verdor_core_v1_ToolInvocationMeta, ToolInvocationMeta__Output as _verdor_core_v1_ToolInvocationMeta__Output } from '../../../verdor/core/v1/ToolInvocationMeta';

export interface ToolResultContentBlock {
  'toolCallId'?: (string);
  'toolName'?: (string);
  'output'?: (string);
  'isError'?: (boolean);
  'toolMeta'?: (_verdor_core_v1_ToolInvocationMeta | null);
}

export interface ToolResultContentBlock__Output {
  'toolCallId': (string);
  'toolName': (string);
  'output': (string);
  'isError': (boolean);
  'toolMeta': (_verdor_core_v1_ToolInvocationMeta__Output | null);
}

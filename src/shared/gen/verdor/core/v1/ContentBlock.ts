// Original file: proto/verdor/core/v1/session.proto

import type { TextContentBlock as _verdor_core_v1_TextContentBlock, TextContentBlock__Output as _verdor_core_v1_TextContentBlock__Output } from '../../../verdor/core/v1/TextContentBlock';
import type { ThinkingContentBlock as _verdor_core_v1_ThinkingContentBlock, ThinkingContentBlock__Output as _verdor_core_v1_ThinkingContentBlock__Output } from '../../../verdor/core/v1/ThinkingContentBlock';
import type { ToolUseContentBlock as _verdor_core_v1_ToolUseContentBlock, ToolUseContentBlock__Output as _verdor_core_v1_ToolUseContentBlock__Output } from '../../../verdor/core/v1/ToolUseContentBlock';
import type { ToolResultContentBlock as _verdor_core_v1_ToolResultContentBlock, ToolResultContentBlock__Output as _verdor_core_v1_ToolResultContentBlock__Output } from '../../../verdor/core/v1/ToolResultContentBlock';

export interface ContentBlock {
  'text'?: (_verdor_core_v1_TextContentBlock | null);
  'thinking'?: (_verdor_core_v1_ThinkingContentBlock | null);
  'toolUse'?: (_verdor_core_v1_ToolUseContentBlock | null);
  'toolResult'?: (_verdor_core_v1_ToolResultContentBlock | null);
  'block'?: "text"|"thinking"|"toolUse"|"toolResult";
}

export interface ContentBlock__Output {
  'text'?: (_verdor_core_v1_TextContentBlock__Output | null);
  'thinking'?: (_verdor_core_v1_ThinkingContentBlock__Output | null);
  'toolUse'?: (_verdor_core_v1_ToolUseContentBlock__Output | null);
  'toolResult'?: (_verdor_core_v1_ToolResultContentBlock__Output | null);
  'block'?: "text"|"thinking"|"toolUse"|"toolResult";
}

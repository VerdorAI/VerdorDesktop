// Original file: proto/zephyr/core/v1/session.proto

import type { TextContentBlock as _zephyr_core_v1_TextContentBlock, TextContentBlock__Output as _zephyr_core_v1_TextContentBlock__Output } from '../../../zephyr/core/v1/TextContentBlock';
import type { ThinkingContentBlock as _zephyr_core_v1_ThinkingContentBlock, ThinkingContentBlock__Output as _zephyr_core_v1_ThinkingContentBlock__Output } from '../../../zephyr/core/v1/ThinkingContentBlock';
import type { ToolUseContentBlock as _zephyr_core_v1_ToolUseContentBlock, ToolUseContentBlock__Output as _zephyr_core_v1_ToolUseContentBlock__Output } from '../../../zephyr/core/v1/ToolUseContentBlock';
import type { ToolResultContentBlock as _zephyr_core_v1_ToolResultContentBlock, ToolResultContentBlock__Output as _zephyr_core_v1_ToolResultContentBlock__Output } from '../../../zephyr/core/v1/ToolResultContentBlock';

export interface ContentBlock {
  'text'?: (_zephyr_core_v1_TextContentBlock | null);
  'thinking'?: (_zephyr_core_v1_ThinkingContentBlock | null);
  'toolUse'?: (_zephyr_core_v1_ToolUseContentBlock | null);
  'toolResult'?: (_zephyr_core_v1_ToolResultContentBlock | null);
  'block'?: "text"|"thinking"|"toolUse"|"toolResult";
}

export interface ContentBlock__Output {
  'text'?: (_zephyr_core_v1_TextContentBlock__Output | null);
  'thinking'?: (_zephyr_core_v1_ThinkingContentBlock__Output | null);
  'toolUse'?: (_zephyr_core_v1_ToolUseContentBlock__Output | null);
  'toolResult'?: (_zephyr_core_v1_ToolResultContentBlock__Output | null);
  'block'?: "text"|"thinking"|"toolUse"|"toolResult";
}

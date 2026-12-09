// Original file: proto/verdor/core/v1/session.proto


export interface ToolCallDeltaEvent {
  'toolCallId'?: (string);
  'toolName'?: (string);
  'outputDelta'?: (string);
  'isStderr'?: (boolean);
  'subagentId'?: (string);
}

export interface ToolCallDeltaEvent__Output {
  'toolCallId': (string);
  'toolName': (string);
  'outputDelta': (string);
  'isStderr': (boolean);
  'subagentId': (string);
}

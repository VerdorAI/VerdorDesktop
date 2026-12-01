// Original file: proto/zephyr/core/v1/session.proto


export interface ToolCallDeltaEvent {
  'toolCallId'?: (string);
  'toolName'?: (string);
  'outputDelta'?: (string);
  'isStderr'?: (boolean);
}

export interface ToolCallDeltaEvent__Output {
  'toolCallId': (string);
  'toolName': (string);
  'outputDelta': (string);
  'isStderr': (boolean);
}

// Original file: proto/verdor/core/v1/session.proto


export interface ToolCallStartedEvent {
  'toolCallId'?: (string);
  'toolName'?: (string);
  'inputJson'?: (string);
  'subagentId'?: (string);
  'parentToolCallId'?: (string);
  'linkedSubagentId'?: (string);
  'recognitionTier'?: (string);
}

export interface ToolCallStartedEvent__Output {
  'toolCallId': (string);
  'toolName': (string);
  'inputJson': (string);
  'subagentId': (string);
  'parentToolCallId': (string);
  'linkedSubagentId': (string);
  'recognitionTier': (string);
}

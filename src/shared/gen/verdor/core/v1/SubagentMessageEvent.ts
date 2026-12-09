// Original file: proto/verdor/core/v1/session.proto


export interface SubagentMessageEvent {
  'messageId'?: (string);
  'senderSubagentId'?: (string);
  'recipientSubagentId'?: (string);
  'content'?: (string);
  'isChunk'?: (boolean);
}

export interface SubagentMessageEvent__Output {
  'messageId': (string);
  'senderSubagentId': (string);
  'recipientSubagentId': (string);
  'content': (string);
  'isChunk': (boolean);
}

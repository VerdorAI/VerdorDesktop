// Original file: proto/verdor/core/v1/notice.proto


export interface ApprovalPendingNotice {
  'sessionId'?: (string);
  'approvalId'?: (string);
  'toolCallId'?: (string);
  'toolName'?: (string);
  'summary'?: (string);
  'originSessionId'?: (string);
  'parentSessionId'?: (string);
  'expandsParentScope'?: (boolean);
  'subagentId'?: (string);
  'subagentTitle'?: (string);
  'interactionKind'?: (string);
}

export interface ApprovalPendingNotice__Output {
  'sessionId': (string);
  'approvalId': (string);
  'toolCallId': (string);
  'toolName': (string);
  'summary': (string);
  'originSessionId': (string);
  'parentSessionId': (string);
  'expandsParentScope': (boolean);
  'subagentId': (string);
  'subagentTitle': (string);
  'interactionKind': (string);
}

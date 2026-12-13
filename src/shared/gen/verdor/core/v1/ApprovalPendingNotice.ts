// Original file: proto/verdor/core/v1/notice.proto

import type { HarnessKind as _verdor_core_v1_HarnessKind, HarnessKind__Output as _verdor_core_v1_HarnessKind__Output } from '../../../verdor/core/v1/HarnessKind';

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
  'originHarnessKind'?: (_verdor_core_v1_HarnessKind);
  'originModelId'?: (string);
  'originTitle'?: (string);
  'decisionContext'?: (string);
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
  'originHarnessKind': (_verdor_core_v1_HarnessKind__Output);
  'originModelId': (string);
  'originTitle': (string);
  'decisionContext': (string);
}

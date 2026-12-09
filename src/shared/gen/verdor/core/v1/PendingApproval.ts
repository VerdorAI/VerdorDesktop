// Original file: proto/verdor/core/v1/session.proto

import type { Long } from '@grpc/proto-loader';

export interface PendingApproval {
  'approvalId'?: (string);
  'sessionId'?: (string);
  'turnId'?: (string);
  'toolCallId'?: (string);
  'toolName'?: (string);
  'inputJson'?: (string);
  'reason'?: (string);
  'supportsRewrite'?: (boolean);
  'createdUnixMs'?: (number | string | Long);
  'originSessionId'?: (string);
  'syncProjectIds'?: (string)[];
  'expandsParentScope'?: (boolean);
  'interactionKind'?: (string);
  'options'?: (string)[];
  'placeholder'?: (string);
  'prefill'?: (string);
  'subagentId'?: (string);
  'subagentTitle'?: (string);
  'elicitationId'?: (string);
  'elicitationUrl'?: (string);
}

export interface PendingApproval__Output {
  'approvalId': (string);
  'sessionId': (string);
  'turnId': (string);
  'toolCallId': (string);
  'toolName': (string);
  'inputJson': (string);
  'reason': (string);
  'supportsRewrite': (boolean);
  'createdUnixMs': (string);
  'originSessionId': (string);
  'syncProjectIds': (string)[];
  'expandsParentScope': (boolean);
  'interactionKind': (string);
  'options': (string)[];
  'placeholder': (string);
  'prefill': (string);
  'subagentId': (string);
  'subagentTitle': (string);
  'elicitationId': (string);
  'elicitationUrl': (string);
}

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
}

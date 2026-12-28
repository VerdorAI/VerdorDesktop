// Original file: proto/verdor/core/v1/session.proto

import type { HarnessKind as _verdor_core_v1_HarnessKind, HarnessKind__Output as _verdor_core_v1_HarnessKind__Output } from '../../../verdor/core/v1/HarnessKind';
import type { ToolInvocationMeta as _verdor_core_v1_ToolInvocationMeta, ToolInvocationMeta__Output as _verdor_core_v1_ToolInvocationMeta__Output } from '../../../verdor/core/v1/ToolInvocationMeta';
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
  'originHarnessKind'?: (_verdor_core_v1_HarnessKind);
  'originModelId'?: (string);
  'originTitle'?: (string);
  'decisionContext'?: (string);
  'toolMeta'?: (_verdor_core_v1_ToolInvocationMeta | null);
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
  'originHarnessKind': (_verdor_core_v1_HarnessKind__Output);
  'originModelId': (string);
  'originTitle': (string);
  'decisionContext': (string);
  'toolMeta': (_verdor_core_v1_ToolInvocationMeta__Output | null);
}

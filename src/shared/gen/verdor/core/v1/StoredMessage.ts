// Original file: proto/verdor/core/v1/session.proto

import type { MessageRole as _verdor_core_v1_MessageRole, MessageRole__Output as _verdor_core_v1_MessageRole__Output } from '../../../verdor/core/v1/MessageRole';
import type { ContentBlock as _verdor_core_v1_ContentBlock, ContentBlock__Output as _verdor_core_v1_ContentBlock__Output } from '../../../verdor/core/v1/ContentBlock';
import type { RequestedModel as _verdor_core_v1_RequestedModel, RequestedModel__Output as _verdor_core_v1_RequestedModel__Output } from '../../../verdor/core/v1/RequestedModel';
import type { HarnessKind as _verdor_core_v1_HarnessKind, HarnessKind__Output as _verdor_core_v1_HarnessKind__Output } from '../../../verdor/core/v1/HarnessKind';
import type { Long } from '@grpc/proto-loader';

export interface StoredMessage {
  'messageId'?: (string);
  'sessionId'?: (string);
  'turnId'?: (string);
  'role'?: (_verdor_core_v1_MessageRole);
  'blocks'?: (_verdor_core_v1_ContentBlock)[];
  'seq'?: (number | string | Long);
  'createdUnixMs'?: (number | string | Long);
  'requestedModel'?: (_verdor_core_v1_RequestedModel | null);
  'segmentId'?: (number | string | Long);
  'segmentProviderId'?: (string);
  'segmentHarnessKind'?: (_verdor_core_v1_HarnessKind);
  'segmentAccountId'?: (string);
}

export interface StoredMessage__Output {
  'messageId': (string);
  'sessionId': (string);
  'turnId': (string);
  'role': (_verdor_core_v1_MessageRole__Output);
  'blocks': (_verdor_core_v1_ContentBlock__Output)[];
  'seq': (string);
  'createdUnixMs': (string);
  'requestedModel': (_verdor_core_v1_RequestedModel__Output | null);
  'segmentId': (string);
  'segmentProviderId': (string);
  'segmentHarnessKind': (_verdor_core_v1_HarnessKind__Output);
  'segmentAccountId': (string);
}

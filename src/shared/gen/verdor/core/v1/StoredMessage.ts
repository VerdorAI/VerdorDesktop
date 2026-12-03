// Original file: proto/verdor/core/v1/session.proto

import type { MessageRole as _verdor_core_v1_MessageRole, MessageRole__Output as _verdor_core_v1_MessageRole__Output } from '../../../verdor/core/v1/MessageRole';
import type { ContentBlock as _verdor_core_v1_ContentBlock, ContentBlock__Output as _verdor_core_v1_ContentBlock__Output } from '../../../verdor/core/v1/ContentBlock';
import type { Long } from '@grpc/proto-loader';

export interface StoredMessage {
  'messageId'?: (string);
  'sessionId'?: (string);
  'turnId'?: (string);
  'role'?: (_verdor_core_v1_MessageRole);
  'blocks'?: (_verdor_core_v1_ContentBlock)[];
  'seq'?: (number | string | Long);
  'createdUnixMs'?: (number | string | Long);
}

export interface StoredMessage__Output {
  'messageId': (string);
  'sessionId': (string);
  'turnId': (string);
  'role': (_verdor_core_v1_MessageRole__Output);
  'blocks': (_verdor_core_v1_ContentBlock__Output)[];
  'seq': (string);
  'createdUnixMs': (string);
}

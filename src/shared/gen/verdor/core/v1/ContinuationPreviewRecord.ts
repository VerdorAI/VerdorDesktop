// Original file: proto/verdor/core/v1/session.proto

import type { MessageRole as _verdor_core_v1_MessageRole, MessageRole__Output as _verdor_core_v1_MessageRole__Output } from '../../../verdor/core/v1/MessageRole';

export interface ContinuationPreviewRecord {
  'turnNumber'?: (number);
  'messageId'?: (string);
  'role'?: (_verdor_core_v1_MessageRole);
  'authorLabel'?: (string);
  'purifiedText'?: (string);
  'interrupted'?: (boolean);
  'toolSummaries'?: (string)[];
  'omittedAttachments'?: (string)[];
}

export interface ContinuationPreviewRecord__Output {
  'turnNumber': (number);
  'messageId': (string);
  'role': (_verdor_core_v1_MessageRole__Output);
  'authorLabel': (string);
  'purifiedText': (string);
  'interrupted': (boolean);
  'toolSummaries': (string)[];
  'omittedAttachments': (string)[];
}

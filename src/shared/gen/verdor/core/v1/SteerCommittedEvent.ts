// Original file: proto/verdor/core/v1/session.proto

import type { AttachmentContentBlock as _verdor_core_v1_AttachmentContentBlock, AttachmentContentBlock__Output as _verdor_core_v1_AttachmentContentBlock__Output } from '../../../verdor/core/v1/AttachmentContentBlock';

export interface SteerCommittedEvent {
  'clientCmdId'?: (string);
  'clientId'?: (string);
  'text'?: (string);
  'messageId'?: (string);
  'mentions'?: (string)[];
  'attachments'?: (_verdor_core_v1_AttachmentContentBlock)[];
}

export interface SteerCommittedEvent__Output {
  'clientCmdId': (string);
  'clientId': (string);
  'text': (string);
  'messageId': (string);
  'mentions': (string)[];
  'attachments': (_verdor_core_v1_AttachmentContentBlock__Output)[];
}

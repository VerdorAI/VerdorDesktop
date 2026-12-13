// Original file: proto/verdor/core/v1/session.proto

import type { AttachmentContentBlock as _verdor_core_v1_AttachmentContentBlock, AttachmentContentBlock__Output as _verdor_core_v1_AttachmentContentBlock__Output } from '../../../verdor/core/v1/AttachmentContentBlock';

export interface UserTurnCommittedEvent {
  'messageId'?: (string);
  'clientCmdId'?: (string);
  'clientId'?: (string);
  'prompt'?: (string);
  'mentions'?: (string)[];
  'attachments'?: (_verdor_core_v1_AttachmentContentBlock)[];
  'sourceDeliveryIds'?: (string)[];
}

export interface UserTurnCommittedEvent__Output {
  'messageId': (string);
  'clientCmdId': (string);
  'clientId': (string);
  'prompt': (string);
  'mentions': (string)[];
  'attachments': (_verdor_core_v1_AttachmentContentBlock__Output)[];
  'sourceDeliveryIds': (string)[];
}

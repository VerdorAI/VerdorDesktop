// Original file: proto/verdor/core/v1/session.proto

import type { TurnAttachment as _verdor_core_v1_TurnAttachment, TurnAttachment__Output as _verdor_core_v1_TurnAttachment__Output } from '../../../verdor/core/v1/TurnAttachment';
import type { Long } from '@grpc/proto-loader';

export interface ComposerDraft {
  'draftKey'?: (string);
  'sessionId'?: (string);
  'markup'?: (string);
  'attachments'?: (_verdor_core_v1_TurnAttachment)[];
  'payloadJson'?: (string);
  'updatedUnixMs'?: (number | string | Long);
}

export interface ComposerDraft__Output {
  'draftKey': (string);
  'sessionId': (string);
  'markup': (string);
  'attachments': (_verdor_core_v1_TurnAttachment__Output)[];
  'payloadJson': (string);
  'updatedUnixMs': (string);
}

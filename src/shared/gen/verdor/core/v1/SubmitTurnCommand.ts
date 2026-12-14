// Original file: proto/verdor/core/v1/session.proto

import type { TurnAttachment as _verdor_core_v1_TurnAttachment, TurnAttachment__Output as _verdor_core_v1_TurnAttachment__Output } from '../../../verdor/core/v1/TurnAttachment';

export interface SubmitTurnCommand {
  'prompt'?: (string);
  'mentions'?: (string)[];
  'modelProvider'?: (string);
  'modelId'?: (string);
  'attachments'?: (_verdor_core_v1_TurnAttachment)[];
  'isDecisionReply'?: (boolean);
}

export interface SubmitTurnCommand__Output {
  'prompt': (string);
  'mentions': (string)[];
  'modelProvider': (string);
  'modelId': (string);
  'attachments': (_verdor_core_v1_TurnAttachment__Output)[];
  'isDecisionReply': (boolean);
}

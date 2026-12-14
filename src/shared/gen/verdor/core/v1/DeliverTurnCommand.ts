// Original file: proto/verdor/core/v1/session.proto

import type { SubmitTurnCommand as _verdor_core_v1_SubmitTurnCommand, SubmitTurnCommand__Output as _verdor_core_v1_SubmitTurnCommand__Output } from '../../../verdor/core/v1/SubmitTurnCommand';
import type { DeliveryIntent as _verdor_core_v1_DeliveryIntent, DeliveryIntent__Output as _verdor_core_v1_DeliveryIntent__Output } from '../../../verdor/core/v1/DeliveryIntent';

export interface DeliverTurnCommand {
  'content'?: (_verdor_core_v1_SubmitTurnCommand | null);
  'intent'?: (_verdor_core_v1_DeliveryIntent);
  'replyToQuestionId'?: (string);
  'expectedTurnId'?: (string);
  '_expectedTurnId'?: "expectedTurnId";
}

export interface DeliverTurnCommand__Output {
  'content': (_verdor_core_v1_SubmitTurnCommand__Output | null);
  'intent': (_verdor_core_v1_DeliveryIntent__Output);
  'replyToQuestionId': (string);
  'expectedTurnId'?: (string);
  '_expectedTurnId'?: "expectedTurnId";
}

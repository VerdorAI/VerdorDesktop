// Original file: proto/verdor/core/v1/session.proto

import type { DeliveryIssue as _verdor_core_v1_DeliveryIssue, DeliveryIssue__Output as _verdor_core_v1_DeliveryIssue__Output } from '../../../verdor/core/v1/DeliveryIssue';

export interface QueueUpdatedEvent {
  'steering'?: (string)[];
  'followUp'?: (string)[];
  'paused'?: (boolean);
  'deliveryId'?: (string);
  'deliveryState'?: (string);
  'reason'?: (string);
  'followUpIds'?: (string)[];
  'issues'?: (_verdor_core_v1_DeliveryIssue)[];
  'issuesComplete'?: (boolean);
  'steeringIds'?: (string)[];
}

export interface QueueUpdatedEvent__Output {
  'steering': (string)[];
  'followUp': (string)[];
  'paused': (boolean);
  'deliveryId': (string);
  'deliveryState': (string);
  'reason': (string);
  'followUpIds': (string)[];
  'issues': (_verdor_core_v1_DeliveryIssue__Output)[];
  'issuesComplete': (boolean);
  'steeringIds': (string)[];
}

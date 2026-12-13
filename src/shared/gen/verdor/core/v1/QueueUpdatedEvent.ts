// Original file: proto/verdor/core/v1/session.proto


export interface QueueUpdatedEvent {
  'steering'?: (string)[];
  'followUp'?: (string)[];
  'paused'?: (boolean);
  'deliveryId'?: (string);
  'deliveryState'?: (string);
  'reason'?: (string);
  'followUpIds'?: (string)[];
}

export interface QueueUpdatedEvent__Output {
  'steering': (string)[];
  'followUp': (string)[];
  'paused': (boolean);
  'deliveryId': (string);
  'deliveryState': (string);
  'reason': (string);
  'followUpIds': (string)[];
}

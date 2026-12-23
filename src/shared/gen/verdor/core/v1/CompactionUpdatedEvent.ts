// Original file: proto/verdor/core/v1/session.proto


export interface CompactionUpdatedEvent {
  'compactionId'?: (string);
  'status'?: (string);
  'summary'?: (string);
  'errorMessage'?: (string);
  'errorReason'?: (string);
  'errorMetadata'?: ({[key: string]: string});
}

export interface CompactionUpdatedEvent__Output {
  'compactionId': (string);
  'status': (string);
  'summary': (string);
  'errorMessage': (string);
  'errorReason': (string);
  'errorMetadata': ({[key: string]: string});
}

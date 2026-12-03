// Original file: proto/verdor/core/v1/session.proto


export interface UserTurnCommittedEvent {
  'messageId'?: (string);
  'clientCmdId'?: (string);
  'clientId'?: (string);
  'prompt'?: (string);
  'mentions'?: (string)[];
}

export interface UserTurnCommittedEvent__Output {
  'messageId': (string);
  'clientCmdId': (string);
  'clientId': (string);
  'prompt': (string);
  'mentions': (string)[];
}

// Original file: proto/verdor/core/v1/session.proto


export interface TakeoverSessionCommand {
  'interruptActiveTurn'?: (boolean);
  'reason'?: (string);
}

export interface TakeoverSessionCommand__Output {
  'interruptActiveTurn': (boolean);
  'reason': (string);
}

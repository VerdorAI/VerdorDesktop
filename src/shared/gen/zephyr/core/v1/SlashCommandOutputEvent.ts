// Original file: proto/zephyr/core/v1/session.proto


export interface SlashCommandOutputEvent {
  'command'?: (string);
  'output'?: (string);
  'isError'?: (boolean);
  'undoCount'?: (number);
}

export interface SlashCommandOutputEvent__Output {
  'command': (string);
  'output': (string);
  'isError': (boolean);
  'undoCount': (number);
}

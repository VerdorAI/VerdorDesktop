// Original file: proto/zephyr/core/v1/session.proto


export interface SubmitTurnCommand {
  'prompt'?: (string);
  'mentions'?: (string)[];
  'modelProvider'?: (string);
  'modelId'?: (string);
}

export interface SubmitTurnCommand__Output {
  'prompt': (string);
  'mentions': (string)[];
  'modelProvider': (string);
  'modelId': (string);
}

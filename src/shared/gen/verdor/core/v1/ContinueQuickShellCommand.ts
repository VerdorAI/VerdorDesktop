// Original file: proto/verdor/core/v1/session.proto


export interface ContinueQuickShellCommand {
  'taskId'?: (string);
  'userNote'?: (string);
  'detachIfRunning'?: (boolean);
  'modelProvider'?: (string);
  'modelId'?: (string);
}

export interface ContinueQuickShellCommand__Output {
  'taskId': (string);
  'userNote': (string);
  'detachIfRunning': (boolean);
  'modelProvider': (string);
  'modelId': (string);
}

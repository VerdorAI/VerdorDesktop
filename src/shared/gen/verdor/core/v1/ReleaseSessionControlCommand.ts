// Original file: proto/verdor/core/v1/session.proto


export interface ReleaseSessionControlCommand {
  'interruptIfRunning'?: (boolean);
  'handbackNote'?: (string);
}

export interface ReleaseSessionControlCommand__Output {
  'interruptIfRunning': (boolean);
  'handbackNote': (string);
}

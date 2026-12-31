// Original file: proto/verdor/core/v1/background.proto


export interface GetQuickShellTranscriptRequest {
  'taskId'?: (string);
  'startLine'?: (number);
  'endLine'?: (number);
  'tailLines'?: (number);
  'grep'?: (string);
  'contextLines'?: (number);
  'maxBytes'?: (number);
}

export interface GetQuickShellTranscriptRequest__Output {
  'taskId': (string);
  'startLine': (number);
  'endLine': (number);
  'tailLines': (number);
  'grep': (string);
  'contextLines': (number);
  'maxBytes': (number);
}

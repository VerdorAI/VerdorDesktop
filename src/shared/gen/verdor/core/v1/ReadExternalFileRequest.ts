// Original file: proto/verdor/core/v1/workspace.proto


export interface ReadExternalFileRequest {
  'path'?: (string);
  'offsetBytes'?: (number);
  'maxBytes'?: (number);
  'allowBinaryImage'?: (boolean);
}

export interface ReadExternalFileRequest__Output {
  'path': (string);
  'offsetBytes': (number);
  'maxBytes': (number);
  'allowBinaryImage': (boolean);
}

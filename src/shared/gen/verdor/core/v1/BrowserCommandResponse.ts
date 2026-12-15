// Original file: proto/verdor/core/v1/browser.proto


export interface BrowserCommandResponse {
  'requestId'?: (string);
  'ok'?: (boolean);
  'errorCode'?: (string);
  'errorMessage'?: (string);
  'resultJson'?: (string);
  'imagePng'?: (Buffer | Uint8Array | string);
}

export interface BrowserCommandResponse__Output {
  'requestId': (string);
  'ok': (boolean);
  'errorCode': (string);
  'errorMessage': (string);
  'resultJson': (string);
  'imagePng': (Buffer);
}

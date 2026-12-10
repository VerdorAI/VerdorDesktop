// Original file: proto/verdor/core/v1/plugin.proto


export interface BrowserControlRequest {
  'tabId'?: (string);
  'action'?: (string);
  'viewportWidth'?: (number);
  'viewportHeight'?: (number);
  'viewportPreset'?: (string);
}

export interface BrowserControlRequest__Output {
  'tabId': (string);
  'action': (string);
  'viewportWidth': (number);
  'viewportHeight': (number);
  'viewportPreset': (string);
}

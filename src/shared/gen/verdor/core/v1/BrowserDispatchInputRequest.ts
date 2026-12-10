// Original file: proto/verdor/core/v1/plugin.proto


export interface BrowserDispatchInputRequest {
  'tabId'?: (string);
  'kind'?: (string);
  'x'?: (number | string);
  'y'?: (number | string);
  'deltaX'?: (number | string);
  'deltaY'?: (number | string);
  'button'?: (string);
  'clickCount'?: (number);
  'key'?: (string);
  'code'?: (string);
  'text'?: (string);
  'modifiers'?: (number);
}

export interface BrowserDispatchInputRequest__Output {
  'tabId': (string);
  'kind': (string);
  'x': (number);
  'y': (number);
  'deltaX': (number);
  'deltaY': (number);
  'button': (string);
  'clickCount': (number);
  'key': (string);
  'code': (string);
  'text': (string);
  'modifiers': (number);
}

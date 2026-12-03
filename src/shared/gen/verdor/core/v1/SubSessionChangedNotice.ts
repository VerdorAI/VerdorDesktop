// Original file: proto/verdor/core/v1/notice.proto


export interface SubSessionChangedNotice {
  'sessionId'?: (string);
  'parentSessionId'?: (string);
  'action'?: (string);
  'subsessionState'?: (string);
  'title'?: (string);
}

export interface SubSessionChangedNotice__Output {
  'sessionId': (string);
  'parentSessionId': (string);
  'action': (string);
  'subsessionState': (string);
  'title': (string);
}

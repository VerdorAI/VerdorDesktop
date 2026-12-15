// Original file: proto/verdor/core/v1/browser.proto

import type { Long } from '@grpc/proto-loader';

export interface BrowserCommandRequest {
  'requestId'?: (string);
  'sessionId'?: (string);
  'tabId'?: (string);
  'action'?: (string);
  'payloadJson'?: (string);
  'timeoutMs'?: (number);
  'expectedControlEpoch'?: (number | string | Long);
}

export interface BrowserCommandRequest__Output {
  'requestId': (string);
  'sessionId': (string);
  'tabId': (string);
  'action': (string);
  'payloadJson': (string);
  'timeoutMs': (number);
  'expectedControlEpoch': (string);
}

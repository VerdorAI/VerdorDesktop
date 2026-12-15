// Original file: proto/verdor/core/v1/browser.proto

import type { Long } from '@grpc/proto-loader';

export interface BrowserClientHello {
  'clientId'?: (string);
  'clientKind'?: (string);
  'activeSessionId'?: (string);
  'capabilities'?: (string)[];
  'maxSurfaces'?: (number);
  'connectionGeneration'?: (number | string | Long);
}

export interface BrowserClientHello__Output {
  'clientId': (string);
  'clientKind': (string);
  'activeSessionId': (string);
  'capabilities': (string)[];
  'maxSurfaces': (number);
  'connectionGeneration': (string);
}

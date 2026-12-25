// Original file: proto/verdor/core/v1/browser.proto

import type { BrowserTabBinding as _verdor_core_v1_BrowserTabBinding, BrowserTabBinding__Output as _verdor_core_v1_BrowserTabBinding__Output } from '../../../verdor/core/v1/BrowserTabBinding';
import type { Long } from '@grpc/proto-loader';

export interface BrowserClientHello {
  'clientId'?: (string);
  'clientKind'?: (string);
  'activeSessionId'?: (string);
  'capabilities'?: (string)[];
  'maxSurfaces'?: (number);
  'connectionGeneration'?: (number | string | Long);
  'initialTabs'?: (_verdor_core_v1_BrowserTabBinding)[];
}

export interface BrowserClientHello__Output {
  'clientId': (string);
  'clientKind': (string);
  'activeSessionId': (string);
  'capabilities': (string)[];
  'maxSurfaces': (number);
  'connectionGeneration': (string);
  'initialTabs': (_verdor_core_v1_BrowserTabBinding__Output)[];
}

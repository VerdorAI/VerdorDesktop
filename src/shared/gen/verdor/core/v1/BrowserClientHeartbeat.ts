// Original file: proto/verdor/core/v1/browser.proto

import type { BrowserTabBinding as _verdor_core_v1_BrowserTabBinding, BrowserTabBinding__Output as _verdor_core_v1_BrowserTabBinding__Output } from '../../../verdor/core/v1/BrowserTabBinding';
import type { Long } from '@grpc/proto-loader';

export interface BrowserClientHeartbeat {
  'activeSessionId'?: (string);
  'tabs'?: (_verdor_core_v1_BrowserTabBinding)[];
  'connectionGeneration'?: (number | string | Long);
}

export interface BrowserClientHeartbeat__Output {
  'activeSessionId': (string);
  'tabs': (_verdor_core_v1_BrowserTabBinding__Output)[];
  'connectionGeneration': (string);
}

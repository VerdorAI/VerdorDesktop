// Original file: proto/verdor/core/v1/browser.proto

import type { BrowserControlState as _verdor_core_v1_BrowserControlState, BrowserControlState__Output as _verdor_core_v1_BrowserControlState__Output } from '../../../verdor/core/v1/BrowserControlState';
import type { Long } from '@grpc/proto-loader';

export interface BrowserTabBinding {
  'tabId'?: (string);
  'ownerSessionId'?: (string);
  'handedOffFromUser'?: (boolean);
  'controlState'?: (_verdor_core_v1_BrowserControlState);
  'controlEpoch'?: (number | string | Long);
  'displayHost'?: (string);
  'title'?: (string);
  'pauseReason'?: (string);
}

export interface BrowserTabBinding__Output {
  'tabId': (string);
  'ownerSessionId': (string);
  'handedOffFromUser': (boolean);
  'controlState': (_verdor_core_v1_BrowserControlState__Output);
  'controlEpoch': (string);
  'displayHost': (string);
  'title': (string);
  'pauseReason': (string);
}

// Original file: proto/verdor/core/v1/notice.proto

import type { BrowserControlState as _verdor_core_v1_BrowserControlState, BrowserControlState__Output as _verdor_core_v1_BrowserControlState__Output } from '../../../verdor/core/v1/BrowserControlState';
import type { Long } from '@grpc/proto-loader';

export interface BrowserControlStateNotice {
  'sessionId'?: (string);
  'tabId'?: (string);
  'controlState'?: (_verdor_core_v1_BrowserControlState);
  'controlEpoch'?: (number | string | Long);
  'stateRevision'?: (number | string | Long);
  'displayHost'?: (string);
  'pauseReason'?: (string);
}

export interface BrowserControlStateNotice__Output {
  'sessionId': (string);
  'tabId': (string);
  'controlState': (_verdor_core_v1_BrowserControlState__Output);
  'controlEpoch': (string);
  'stateRevision': (string);
  'displayHost': (string);
  'pauseReason': (string);
}

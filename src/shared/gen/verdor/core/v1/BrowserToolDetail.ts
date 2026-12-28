// Original file: proto/verdor/core/v1/native_tool.proto

import type { BrowserToolAction as _verdor_core_v1_BrowserToolAction, BrowserToolAction__Output as _verdor_core_v1_BrowserToolAction__Output } from '../../../verdor/core/v1/BrowserToolAction';
import type { BrowserControlState as _verdor_core_v1_BrowserControlState, BrowserControlState__Output as _verdor_core_v1_BrowserControlState__Output } from '../../../verdor/core/v1/BrowserControlState';
import type { Long } from '@grpc/proto-loader';

export interface BrowserToolDetail {
  'action'?: (_verdor_core_v1_BrowserToolAction);
  'tabId'?: (string);
  'displayHost'?: (string);
  'pageTitle'?: (string);
  'urlSummary'?: (string);
  'targetLabel'?: (string);
  'controlState'?: (_verdor_core_v1_BrowserControlState);
  'releaseReason'?: (string);
  'errorCode'?: (string);
  'hasScreenshot'?: (boolean);
  'tabCount'?: (number);
  'controlEpoch'?: (number | string | Long);
  'subAction'?: (string);
  'previewOnly'?: (boolean);
}

export interface BrowserToolDetail__Output {
  'action': (_verdor_core_v1_BrowserToolAction__Output);
  'tabId': (string);
  'displayHost': (string);
  'pageTitle': (string);
  'urlSummary': (string);
  'targetLabel': (string);
  'controlState': (_verdor_core_v1_BrowserControlState__Output);
  'releaseReason': (string);
  'errorCode': (string);
  'hasScreenshot': (boolean);
  'tabCount': (number);
  'controlEpoch': (string);
  'subAction': (string);
  'previewOnly': (boolean);
}

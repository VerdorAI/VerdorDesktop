// Original file: proto/verdor/core/v1/plugin.proto

import type { BrowserTabInfo as _verdor_core_v1_BrowserTabInfo, BrowserTabInfo__Output as _verdor_core_v1_BrowserTabInfo__Output } from '../../../verdor/core/v1/BrowserTabInfo';
import type { Long } from '@grpc/proto-loader';

export interface BrowserWatchTabResponse {
  'tab'?: (_verdor_core_v1_BrowserTabInfo | null);
  'frameDataUrl'?: (string);
  'frameWidth'?: (number);
  'frameHeight'?: (number);
  'timestampUnixMs'?: (number | string | Long);
}

export interface BrowserWatchTabResponse__Output {
  'tab': (_verdor_core_v1_BrowserTabInfo__Output | null);
  'frameDataUrl': (string);
  'frameWidth': (number);
  'frameHeight': (number);
  'timestampUnixMs': (string);
}

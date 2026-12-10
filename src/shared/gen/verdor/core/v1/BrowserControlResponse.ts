// Original file: proto/verdor/core/v1/plugin.proto

import type { BrowserTabInfo as _verdor_core_v1_BrowserTabInfo, BrowserTabInfo__Output as _verdor_core_v1_BrowserTabInfo__Output } from '../../../verdor/core/v1/BrowserTabInfo';

export interface BrowserControlResponse {
  'ok'?: (boolean);
  'tab'?: (_verdor_core_v1_BrowserTabInfo | null);
}

export interface BrowserControlResponse__Output {
  'ok': (boolean);
  'tab': (_verdor_core_v1_BrowserTabInfo__Output | null);
}

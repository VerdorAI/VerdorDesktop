// Original file: proto/verdor/core/v1/browser.proto

import type { BrowserTabBinding as _verdor_core_v1_BrowserTabBinding, BrowserTabBinding__Output as _verdor_core_v1_BrowserTabBinding__Output } from '../../../verdor/core/v1/BrowserTabBinding';

export interface GetBrowserControlStatusResponse {
  'desktopClientAvailable'?: (boolean);
  'browserUseEnabled'?: (boolean);
  'fullCdpEnabled'?: (boolean);
  'sessionTabs'?: (_verdor_core_v1_BrowserTabBinding)[];
}

export interface GetBrowserControlStatusResponse__Output {
  'desktopClientAvailable': (boolean);
  'browserUseEnabled': (boolean);
  'fullCdpEnabled': (boolean);
  'sessionTabs': (_verdor_core_v1_BrowserTabBinding__Output)[];
}

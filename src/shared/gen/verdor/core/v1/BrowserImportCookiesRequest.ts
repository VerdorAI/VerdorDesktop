// Original file: proto/verdor/core/v1/plugin.proto

import type { BrowserCookieEntry as _verdor_core_v1_BrowserCookieEntry, BrowserCookieEntry__Output as _verdor_core_v1_BrowserCookieEntry__Output } from '../../../verdor/core/v1/BrowserCookieEntry';

export interface BrowserImportCookiesRequest {
  'cookies'?: (_verdor_core_v1_BrowserCookieEntry)[];
  'source'?: (string);
}

export interface BrowserImportCookiesRequest__Output {
  'cookies': (_verdor_core_v1_BrowserCookieEntry__Output)[];
  'source': (string);
}

// Original file: proto/verdor/core/v1/plugin.proto

import type { BrowserConsoleIssueInfo as _verdor_core_v1_BrowserConsoleIssueInfo, BrowserConsoleIssueInfo__Output as _verdor_core_v1_BrowserConsoleIssueInfo__Output } from '../../../verdor/core/v1/BrowserConsoleIssueInfo';

export interface BrowserTabInfo {
  'tabId'?: (string);
  'url'?: (string);
  'title'?: (string);
  'isLoading'?: (boolean);
  'canGoBack'?: (boolean);
  'canGoForward'?: (boolean);
  'viewportPreset'?: (string);
  'viewportWidth'?: (number);
  'viewportHeight'?: (number);
  'lastError'?: (string);
  'recentConsoleErrors'?: (_verdor_core_v1_BrowserConsoleIssueInfo)[];
}

export interface BrowserTabInfo__Output {
  'tabId': (string);
  'url': (string);
  'title': (string);
  'isLoading': (boolean);
  'canGoBack': (boolean);
  'canGoForward': (boolean);
  'viewportPreset': (string);
  'viewportWidth': (number);
  'viewportHeight': (number);
  'lastError': (string);
  'recentConsoleErrors': (_verdor_core_v1_BrowserConsoleIssueInfo__Output)[];
}

// Original file: proto/verdor/core/v1/plugin.proto


export interface BrowserCookieEntry {
  'name'?: (string);
  'value'?: (string);
  'domain'?: (string);
  'path'?: (string);
  'secure'?: (boolean);
  'httpOnly'?: (boolean);
  'sameSite'?: (string);
  'expirationUnixSec'?: (number | string);
}

export interface BrowserCookieEntry__Output {
  'name': (string);
  'value': (string);
  'domain': (string);
  'path': (string);
  'secure': (boolean);
  'httpOnly': (boolean);
  'sameSite': (string);
  'expirationUnixSec': (number);
}

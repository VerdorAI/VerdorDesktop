// Original file: proto/verdor/core/v1/plugin.proto

import type { Long } from '@grpc/proto-loader';

export interface MarketSourceInfo {
  'id'?: (string);
  'name'?: (string);
  'kind'?: (string);
  'url'?: (string);
  'enabled'?: (boolean);
  'builtin'?: (boolean);
  'pinnedPubkeys'?: (string)[];
  'authConfigured'?: (boolean);
  'itemCount'?: (number);
  'lastSyncedUnixMs'?: (number | string | Long);
  'lastError'?: (string);
  'scope'?: (string);
  'ecosystem'?: (string);
  'autoDiscovered'?: (boolean);
}

export interface MarketSourceInfo__Output {
  'id': (string);
  'name': (string);
  'kind': (string);
  'url': (string);
  'enabled': (boolean);
  'builtin': (boolean);
  'pinnedPubkeys': (string)[];
  'authConfigured': (boolean);
  'itemCount': (number);
  'lastSyncedUnixMs': (string);
  'lastError': (string);
  'scope': (string);
  'ecosystem': (string);
  'autoDiscovered': (boolean);
}

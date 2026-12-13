// Original file: proto/verdor/core/v1/plugin.proto


export interface UpsertMarketSourceRequest {
  'id'?: (string);
  'name'?: (string);
  'kind'?: (string);
  'url'?: (string);
  'enabled'?: (boolean);
  'pinnedPubkeys'?: (string)[];
  'authToken'?: (string);
  'clearAuth'?: (boolean);
  'scope'?: (string);
}

export interface UpsertMarketSourceRequest__Output {
  'id': (string);
  'name': (string);
  'kind': (string);
  'url': (string);
  'enabled': (boolean);
  'pinnedPubkeys': (string)[];
  'authToken': (string);
  'clearAuth': (boolean);
  'scope': (string);
}

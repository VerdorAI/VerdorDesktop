// Original file: proto/verdor/core/v1/plugin.proto


export interface SearchMarketRequest {
  'sourceId'?: (string);
  'section'?: (string);
  'kind'?: (string);
  'trustTier'?: (string);
  'verificationBadge'?: (string);
  'category'?: (string);
  'query'?: (string);
  'sort'?: (string);
  'cursor'?: (string);
  'limit'?: (number);
}

export interface SearchMarketRequest__Output {
  'sourceId': (string);
  'section': (string);
  'kind': (string);
  'trustTier': (string);
  'verificationBadge': (string);
  'category': (string);
  'query': (string);
  'sort': (string);
  'cursor': (string);
  'limit': (number);
}

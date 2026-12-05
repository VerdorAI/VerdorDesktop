// Original file: proto/verdor/core/v1/config.proto


export interface FetchProviderModelsRequest {
  'providerId'?: (string);
  'baseUrl'?: (string);
  'api'?: (string);
  'headers'?: ({[key: string]: string});
  'ephemeralApiKey'?: (string);
  'authOptional'?: (boolean);
}

export interface FetchProviderModelsRequest__Output {
  'providerId': (string);
  'baseUrl': (string);
  'api': (string);
  'headers': ({[key: string]: string});
  'ephemeralApiKey': (string);
  'authOptional': (boolean);
}

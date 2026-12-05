// Original file: proto/verdor/core/v1/config.proto


export interface TestProviderConnectionRequest {
  'providerId'?: (string);
  'modelId'?: (string);
  'baseUrl'?: (string);
  'api'?: (string);
  'headers'?: ({[key: string]: string});
  'ephemeralApiKey'?: (string);
  'authOptional'?: (boolean);
}

export interface TestProviderConnectionRequest__Output {
  'providerId': (string);
  'modelId': (string);
  'baseUrl': (string);
  'api': (string);
  'headers': ({[key: string]: string});
  'ephemeralApiKey': (string);
  'authOptional': (boolean);
}

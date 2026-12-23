// Original file: proto/verdor/core/v1/config.proto


export interface BambooCapabilitiesConfig {
  'enabled'?: (boolean);
  'providerId'?: (string);
  'modelId'?: (string);
  'thinkingLevel'?: (string);
  'features'?: ({[key: string]: boolean});
  'outputLocale'?: (string);
}

export interface BambooCapabilitiesConfig__Output {
  'enabled': (boolean);
  'providerId': (string);
  'modelId': (string);
  'thinkingLevel': (string);
  'features': ({[key: string]: boolean});
  'outputLocale': (string);
}

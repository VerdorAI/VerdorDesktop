// Original file: proto/verdor/core/v1/config.proto


export interface ModelCostConfig {
  'input'?: (number | string);
  'output'?: (number | string);
  'cacheRead'?: (number | string);
  'cacheWrite'?: (number | string);
}

export interface ModelCostConfig__Output {
  'input': (number);
  'output': (number);
  'cacheRead': (number);
  'cacheWrite': (number);
}

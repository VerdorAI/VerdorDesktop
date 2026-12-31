// Original file: proto/verdor/core/v1/plugin.proto


export interface PluginActivationResult {
  'pluginId'?: (string);
  'active'?: (boolean);
  'reasonCode'?: (string);
  'reasonMessage'?: (string);
  'inactiveAction'?: (string);
  'ttlMs'?: (number);
  'degraded'?: (boolean);
}

export interface PluginActivationResult__Output {
  'pluginId': (string);
  'active': (boolean);
  'reasonCode': (string);
  'reasonMessage': (string);
  'inactiveAction': (string);
  'ttlMs': (number);
  'degraded': (boolean);
}

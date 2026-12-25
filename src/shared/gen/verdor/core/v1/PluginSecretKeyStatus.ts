// Original file: proto/verdor/core/v1/plugin.proto

import type { Long } from '@grpc/proto-loader';

export interface PluginSecretKeyStatus {
  'key'?: (string);
  'configured'?: (boolean);
  'updatedUnixMs'?: (number | string | Long);
  'authMethod'?: (string);
  'accountLogin'?: (string);
  'accountHost'?: (string);
}

export interface PluginSecretKeyStatus__Output {
  'key': (string);
  'configured': (boolean);
  'updatedUnixMs': (string);
  'authMethod': (string);
  'accountLogin': (string);
  'accountHost': (string);
}

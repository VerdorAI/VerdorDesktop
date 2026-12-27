// Original file: proto/verdor/core/v1/plugin.proto

import type { PluginEnabledOverrideOp as _verdor_core_v1_PluginEnabledOverrideOp, PluginEnabledOverrideOp__Output as _verdor_core_v1_PluginEnabledOverrideOp__Output } from '../../../verdor/core/v1/PluginEnabledOverrideOp';

export interface SetPluginTrustRequest {
  'pluginId'?: (string);
  'workspaceRoot'?: (string);
  'manifestHash'?: (string);
  'trusted'?: (boolean);
  'enabled'?: (boolean);
  'grantedPermissions'?: (string)[];
  'enabledOverrideOp'?: (_verdor_core_v1_PluginEnabledOverrideOp);
}

export interface SetPluginTrustRequest__Output {
  'pluginId': (string);
  'workspaceRoot': (string);
  'manifestHash': (string);
  'trusted': (boolean);
  'enabled': (boolean);
  'grantedPermissions': (string)[];
  'enabledOverrideOp': (_verdor_core_v1_PluginEnabledOverrideOp__Output);
}

// Original file: proto/verdor/core/v1/plugin.proto


export interface SetPluginTrustRequest {
  'pluginId'?: (string);
  'workspaceRoot'?: (string);
  'manifestHash'?: (string);
  'trusted'?: (boolean);
  'enabled'?: (boolean);
  'grantedPermissions'?: (string)[];
}

export interface SetPluginTrustRequest__Output {
  'pluginId': (string);
  'workspaceRoot': (string);
  'manifestHash': (string);
  'trusted': (boolean);
  'enabled': (boolean);
  'grantedPermissions': (string)[];
}

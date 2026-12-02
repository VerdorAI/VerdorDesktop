// Original file: proto/zephyr/core/v1/plugin.proto


export interface ReadPluginAssetRequest {
  'pluginId'?: (string);
  'workspaceRoot'?: (string);
  'assetPath'?: (string);
  'ifNoneMatch'?: (string);
}

export interface ReadPluginAssetRequest__Output {
  'pluginId': (string);
  'workspaceRoot': (string);
  'assetPath': (string);
  'ifNoneMatch': (string);
}

// Original file: proto/verdor/core/v1/plugin.proto


export interface UpdateImportedPluginRequest {
  'pluginId'?: (string);
  'checkOnly'?: (boolean);
  'approveExecution'?: (boolean);
  'envValues'?: ({[key: string]: string});
}

export interface UpdateImportedPluginRequest__Output {
  'pluginId': (string);
  'checkOnly': (boolean);
  'approveExecution': (boolean);
  'envValues': ({[key: string]: string});
}

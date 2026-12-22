// Original file: proto/verdor/core/v1/plugin.proto


export interface SetPluginSecretsRequest {
  'pluginId'?: (string);
  'workspaceRoot'?: (string);
  'setValues'?: ({[key: string]: string});
  'deleteKeys'?: (string)[];
}

export interface SetPluginSecretsRequest__Output {
  'pluginId': (string);
  'workspaceRoot': (string);
  'setValues': ({[key: string]: string});
  'deleteKeys': (string)[];
}

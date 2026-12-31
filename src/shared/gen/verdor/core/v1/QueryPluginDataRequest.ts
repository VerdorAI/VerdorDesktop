// Original file: proto/verdor/core/v1/plugin.proto


export interface QueryPluginDataRequest {
  'pluginId'?: (string);
  'workspaceRoot'?: (string);
  'sessionId'?: (string);
  'dataKey'?: (string);
  'paramsJson'?: (string);
  'knownEtag'?: (string);
  'locale'?: (string);
  'repoIds'?: (string)[];
}

export interface QueryPluginDataRequest__Output {
  'pluginId': (string);
  'workspaceRoot': (string);
  'sessionId': (string);
  'dataKey': (string);
  'paramsJson': (string);
  'knownEtag': (string);
  'locale': (string);
  'repoIds': (string)[];
}

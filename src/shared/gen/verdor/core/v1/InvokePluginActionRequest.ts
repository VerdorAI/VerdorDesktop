// Original file: proto/verdor/core/v1/plugin.proto


export interface InvokePluginActionRequest {
  'pluginId'?: (string);
  'workspaceRoot'?: (string);
  'sessionId'?: (string);
  'viewId'?: (string);
  'actionId'?: (string);
  'payloadJson'?: (string);
  'stateJson'?: (string);
  'cursor'?: (string);
  'pageSize'?: (number);
  'repoIds'?: (string)[];
}

export interface InvokePluginActionRequest__Output {
  'pluginId': (string);
  'workspaceRoot': (string);
  'sessionId': (string);
  'viewId': (string);
  'actionId': (string);
  'payloadJson': (string);
  'stateJson': (string);
  'cursor': (string);
  'pageSize': (number);
  'repoIds': (string)[];
}

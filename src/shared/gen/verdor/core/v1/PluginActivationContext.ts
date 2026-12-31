// Original file: proto/verdor/core/v1/plugin.proto


export interface PluginActivationContext {
  'surface'?: (string);
  'contextKind'?: (string);
  'sessionId'?: (string);
  'workspaceRoot'?: (string);
  'repoIds'?: (string)[];
  'isArchivedSession'?: (boolean);
}

export interface PluginActivationContext__Output {
  'surface': (string);
  'contextKind': (string);
  'sessionId': (string);
  'workspaceRoot': (string);
  'repoIds': (string)[];
  'isArchivedSession': (boolean);
}

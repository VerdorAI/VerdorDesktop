// Original file: proto/verdor/core/v1/plugin.proto


export interface PluginActivationClause {
  'requiresWorkspace'?: (boolean);
  'requiresGitRepo'?: (boolean);
  'gitHostKinds'?: (string)[];
  'anyWorkspaceFiles'?: (string)[];
  'allWorkspaceFiles'?: (string)[];
  'requiredSettings'?: (string)[];
  'requiredSecrets'?: (string)[];
}

export interface PluginActivationClause__Output {
  'requiresWorkspace': (boolean);
  'requiresGitRepo': (boolean);
  'gitHostKinds': (string)[];
  'anyWorkspaceFiles': (string)[];
  'allWorkspaceFiles': (string)[];
  'requiredSettings': (string)[];
  'requiredSecrets': (string)[];
}

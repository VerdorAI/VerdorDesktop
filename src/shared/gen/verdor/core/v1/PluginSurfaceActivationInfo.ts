// Original file: proto/verdor/core/v1/plugin.proto

import type { PluginActivationClause as _verdor_core_v1_PluginActivationClause, PluginActivationClause__Output as _verdor_core_v1_PluginActivationClause__Output } from '../../../verdor/core/v1/PluginActivationClause';

export interface PluginSurfaceActivationInfo {
  'contexts'?: (string)[];
  'allowArchivedSession'?: (boolean);
  'requiresWorkspace'?: (boolean);
  'requiresGitRepo'?: (boolean);
  'gitHostKinds'?: (string)[];
  'anyWorkspaceFiles'?: (string)[];
  'allWorkspaceFiles'?: (string)[];
  'requiredSettings'?: (string)[];
  'requiredSecrets'?: (string)[];
  'anyOf'?: (_verdor_core_v1_PluginActivationClause)[];
  'dynamicCheck'?: (boolean);
  'inactiveHint'?: (string);
  'inactiveAction'?: (string);
  'requiresDaemonEvaluation'?: (boolean);
  '_allowArchivedSession'?: "allowArchivedSession";
}

export interface PluginSurfaceActivationInfo__Output {
  'contexts': (string)[];
  'allowArchivedSession'?: (boolean);
  'requiresWorkspace': (boolean);
  'requiresGitRepo': (boolean);
  'gitHostKinds': (string)[];
  'anyWorkspaceFiles': (string)[];
  'allWorkspaceFiles': (string)[];
  'requiredSettings': (string)[];
  'requiredSecrets': (string)[];
  'anyOf': (_verdor_core_v1_PluginActivationClause__Output)[];
  'dynamicCheck': (boolean);
  'inactiveHint': (string);
  'inactiveAction': (string);
  'requiresDaemonEvaluation': (boolean);
  '_allowArchivedSession'?: "allowArchivedSession";
}

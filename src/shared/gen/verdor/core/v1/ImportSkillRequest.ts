// Original file: proto/verdor/core/v1/workspace.proto


export interface ImportSkillRequest {
  'sourceKind'?: (string);
  'sourceUri'?: (string);
  'targetScope'?: (string);
  'workspaceRoot'?: (string);
  'overwrite'?: (boolean);
  'slug'?: (string);
}

export interface ImportSkillRequest__Output {
  'sourceKind': (string);
  'sourceUri': (string);
  'targetScope': (string);
  'workspaceRoot': (string);
  'overwrite': (boolean);
  'slug': (string);
}

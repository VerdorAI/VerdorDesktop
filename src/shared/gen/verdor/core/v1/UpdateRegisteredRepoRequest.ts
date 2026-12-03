// Original file: proto/verdor/core/v1/project.proto


export interface UpdateRegisteredRepoRequest {
  'repoId'?: (string);
  'displayName'?: (string);
  'originRootPath'?: (string);
  'description'?: (string);
  'tags'?: (string)[];
  'updateTags'?: (boolean);
}

export interface UpdateRegisteredRepoRequest__Output {
  'repoId': (string);
  'displayName': (string);
  'originRootPath': (string);
  'description': (string);
  'tags': (string)[];
  'updateTags': (boolean);
}

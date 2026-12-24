// Original file: proto/verdor/core/v1/project.proto


export interface RegisterRepoRequest {
  'originRootPath'?: (string);
  'displayName'?: (string);
  'description'?: (string);
  'tags'?: (string)[];
  'generateDescription'?: (boolean);
  'tagIds'?: (string)[];
}

export interface RegisterRepoRequest__Output {
  'originRootPath': (string);
  'displayName': (string);
  'description': (string);
  'tags': (string)[];
  'generateDescription': (boolean);
  'tagIds': (string)[];
}
